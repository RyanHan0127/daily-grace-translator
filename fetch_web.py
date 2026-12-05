"""Fetch the Daily Grace devotional from josephprince.org.

The website is the source of truth: the newsletter email is generated from the
same post, but some mornings the email never arrives while the post is up. So
the website is read first and the email is the fallback (see source.py).

The page is far easier to read than the email. The listing is server-rendered
HTML, newest first, one card per day:

    <a href="/blog/daily-grace-inspirations/<slug>" class="card-block-tag">
      ... <div class="card__date"> Dec 04, 2026 </div> ...

and each post marks its own parts:

    <p class="daily-grace__title">       The title
    <p class="daily-grace__verse">       The scripture, quoted
    <p class="daily-grace__verse daily-grace__verse__reference">  Psalm 129:3
    <p> ... </p>                         The devotional, one <p> per paragraph
    <div class="text-left ..."><small>   Prayer note, copyright -- dropped

So none of the email's repair heuristics are needed here -- no hard wraps to
undo, no paragraphs split at bold spans. Paragraphs are real paragraphs, and
running them through the email cleanup would do harm: a paragraph ending in
"(John 6:23)" with no full stop would be glued onto the next one.

Output is the same layout the email produces after cleanup -- scripture,
reference, date, title, then the body -- so translation, Telegram, the reading
view and the cache all work unchanged.

What is left out, on purpose:

  * Images, and any text that belongs to them. A <figure> is skipped whole,
    and so is the caption the site puts in the paragraph straight after it
    (a paragraph that is nothing but italics).
  * Everything after the book credit, "This devotional is adapted from the
    book ...". That sentence ends the devotional; anything after it, even in
    the same paragraph, is dropped.

    python fetch_web.py            # print the newest devotional as cleaned text
"""

from __future__ import annotations

import sys
import time
import urllib.error
import urllib.request
from datetime import datetime
from html.parser import HTMLParser

import daily_grace
import fetch_daily_grace as fetcher
from fetch_daily_grace import FetchError

BASE = "https://www.josephprince.org"
LISTING = BASE + "/blog/daily-grace-inspirations"
POST_PATH = "/blog/daily-grace-inspirations/"

# A plain browser string. Some sites refuse Python's default user agent, and
# this one is behind Cloudflare.
USER_AGENT = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
              "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")

TIMEOUT = 20
ATTEMPTS = 3
BACKOFF = (2, 5)          # seconds before the second and third attempts

# A real devotional body runs 2,000-4,000 characters. Anything this short
# means the page changed shape under us, and the email is a safer bet.
MIN_BODY_CHARS = 500

CACHE = fetcher.CACHE


class WebFetchError(FetchError):
    """The website could not be read, or did not look like a devotional."""


def get(url: str) -> str:
    """GET a page as text, retrying the transient failures."""
    request = urllib.request.Request(url, headers={
        "User-Agent": USER_AGENT,
        "Accept": "text/html,application/xhtml+xml",
        "Accept-Language": "en",
    })
    last = ""
    for attempt in range(ATTEMPTS):
        if attempt:
            time.sleep(BACKOFF[min(attempt - 1, len(BACKOFF) - 1)])
        try:
            with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
                charset = response.headers.get_content_charset() or "utf-8"
                return response.read().decode(charset, errors="replace")
        except urllib.error.HTTPError as exc:
            last = f"HTTP {exc.code} from {url}"
            # A 4xx other than rate limiting will not fix itself in seconds.
            if 400 <= exc.code < 500 and exc.code != 429:
                break
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            last = f"could not reach {url}: {getattr(exc, 'reason', exc)}"
    raise WebFetchError(last)


def _classes(attrs) -> set[str]:
    return set((dict(attrs).get("class") or "").split())


# --------------------------------------------------------------------------
# The listing: which posts exist, and their dates.
# --------------------------------------------------------------------------

class ListingParser(HTMLParser):
    """Collect (url, date text, title) from each card, in page order."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.cards: list[dict] = []
        self._card: dict | None = None
        self._field: str | None = None
        self._field_tag: str | None = None

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            href = dict(attrs).get("href") or ""
            path = href.replace(BASE, "")
            if (path.startswith(POST_PATH) and len(path) > len(POST_PATH)
                    and "card-block-tag" in _classes(attrs)):
                self._card = {"url": BASE + path.split("?")[0],
                              "date": "", "title": ""}
            return
        if self._card is None or self._field:
            return
        classes = _classes(attrs)
        if "card__date" in classes:
            self._field, self._field_tag = "date", tag
        elif "card__title" in classes:
            self._field, self._field_tag = "title", tag

    def handle_endtag(self, tag):
        if self._field and tag == self._field_tag:
            self._field = self._field_tag = None
        elif tag == "a" and self._card is not None:
            if self._card["date"]:
                self.cards.append(self._card)
            self._card = None

    def handle_data(self, data):
        if self._card is not None and self._field:
            self._card[self._field] += data


def parse_date(text: str) -> datetime:
    """'Dec 04, 2026' -> datetime(2026, 12, 4)."""
    cleaned = " ".join(text.split())
    for fmt in ("%b %d, %Y", "%B %d, %Y"):
        try:
            return datetime.strptime(cleaned, fmt)
        except ValueError:
            continue
    raise WebFetchError(f"unrecognised date on the listing: {cleaned!r}")


def parse_listing(html: str) -> list[dict]:
    """Cards in page order (newest first), each with a parsed date."""
    parser = ListingParser()
    parser.feed(html)
    cards, seen = [], set()
    for card in parser.cards:
        if card["url"] in seen:
            continue
        seen.add(card["url"])
        card["when"] = parse_date(card["date"])
        card["title"] = " ".join(card["title"].split())
        cards.append(card)
    return cards


# --------------------------------------------------------------------------
# A post: the devotional itself.
# --------------------------------------------------------------------------

class PostParser(HTMLParser):
    """Pull title, verse, reference and body paragraphs out of one post."""

    EMPHASIS = {"strong": "**", "b": "**", "em": "*", "i": "*"}
    HEAD = {"daily-grace__title": "title",
            "daily-grace__verse__reference": "reference",
            "daily-grace__verse": "verse"}
    SKIP = {"script", "style", "figure", "figcaption", "noscript", "svg"}
    # Every post so far uses only <p>, but a list or a subheading would
    # otherwise be dropped without a word, so they count as paragraphs too.
    PARAGRAPH = {"p", "li", "h2", "h3", "h4", "h5", "h6"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.title = self.verse = self.reference = ""
        self.paragraphs: list[str] = []

        self._div_depth = 0
        self._column: int | None = None   # div depth of the post's column
        self._head: str | None = None      # which heading <p> we are inside
        self._para: list[str] | None = None
        self._plain_chars = 0              # letters outside any emphasis
        self._emph = {"**": 0, "*": 0}
        self._skip = 0
        self._after_figure = False
        self._done = False

    # -- structure -----------------------------------------------------------

    def handle_starttag(self, tag, attrs):
        if self._done:
            return
        if tag == "div":
            self._div_depth += 1
            # The footer block (prayer note, copyright) follows the body.
            if self._column is not None and "text-left" in _classes(attrs):
                self._finish()
            return
        if tag == "small" and self._column is not None:
            self._finish()
            return
        if tag in self.SKIP:
            self._skip += 1
            if tag == "figure":
                self._close_paragraph()
            return
        if self._skip:
            return

        if tag in self.PARAGRAPH:
            classes = _classes(attrs)
            for cls, field in self.HEAD.items():
                if tag == "p" and cls in classes:
                    if self._column is None:
                        self._column = self._div_depth
                    self._head = field
                    return
            if self._column is not None and self.reference:
                self._close_paragraph()
                self._para = []
                self._plain_chars = 0
            return
        if tag == "br" and self._para is not None:
            self._para.append(" ")
            return
        if tag in self.EMPHASIS and self._para is not None:
            self._mark(self.EMPHASIS[tag], opening=True)

    def handle_endtag(self, tag):
        if self._done:
            return
        if tag == "div":
            if self._column is not None and self._div_depth == self._column:
                self._finish()
                return
            self._div_depth -= 1
            return
        if tag in self.SKIP:
            self._skip = max(0, self._skip - 1)
            if tag == "figure":
                self._after_figure = True
            return
        if self._skip:
            return
        if tag in self.PARAGRAPH:
            if self._head:
                self._head = None
            else:
                self._close_paragraph()
            return
        if tag in self.EMPHASIS and self._para is not None:
            self._mark(self.EMPHASIS[tag], opening=False)

    def handle_data(self, data):
        if self._done or self._skip:
            return
        if self._head:
            setattr(self, self._head, getattr(self, self._head) + data)
        elif self._para is not None:
            self._para.append(data)
            if not any(self._emph.values()):
                self._plain_chars += sum(ch.isalnum() for ch in data)

    # -- helpers -------------------------------------------------------------

    def _mark(self, marker: str, opening: bool) -> None:
        """Emit a marker only at the outermost level of a nested run."""
        if opening:
            if self._emph[marker] == 0:
                self._para.append(marker)
            self._emph[marker] += 1
        elif self._emph[marker] > 0:
            self._emph[marker] -= 1
            if self._emph[marker] == 0:
                self._para.append(marker)

    def _close_paragraph(self) -> None:
        if self._para is None:
            return
        text = " ".join(fetcher.tidy("".join(self._para)).split())
        text = daily_grace.emphasis_cleanup(text)
        # The site captions an image with a paragraph of italics directly
        # below it. With the image gone the caption describes nothing.
        is_caption = self._after_figure and self._plain_chars == 0
        if text:
            if not is_caption:
                self.paragraphs.append(text)
            self._after_figure = False
        self._para = None
        self._emph = {"**": 0, "*": 0}

    def _finish(self) -> None:
        self._close_paragraph()
        self._done = True


def parse_post(html: str) -> dict:
    """The devotional's parts, or WebFetchError if the page is not one."""
    parser = PostParser()
    parser.feed(html)
    parser.close()
    parser._finish()

    def plain(text: str) -> str:
        return " ".join(fetcher.tidy(text).split())

    post = {
        "title": plain(parser.title),
        "verse": plain(parser.verse),
        "reference": plain(parser.reference),
        "paragraphs": parser.paragraphs,
    }

    missing = [k for k in ("title", "verse", "reference") if not post[k]]
    if missing:
        raise WebFetchError("the post page has no " + ", ".join(missing)
                            + " -- the site layout may have changed")
    if not daily_grace.looks_like_reference(post["reference"]):
        raise WebFetchError(f"{post['reference']!r} does not look like a "
                            "scripture reference")
    return post


def assemble(post: dict, when: datetime) -> str:
    """The cleaned text, in the email's layout, ending at the book credit."""
    date_line = f"{when:%b} {when.day}, {when.year}"
    blocks = [post["verse"], post["reference"], date_line, post["title"],
              *post["paragraphs"]]
    blocks = daily_grace.stop_at_source_credit(blocks)
    body = blocks[4:]
    if len(body) < 2 or sum(len(b) for b in body) < MIN_BODY_CHARS:
        raise WebFetchError(
            f"the post body is suspiciously short ({len(body)} paragraphs, "
            f"{sum(len(b) for b in body)} chars) -- the site layout may have "
            "changed")
    return "\n\n".join(blocks)


# --------------------------------------------------------------------------
# Public interface -- the same shape fetch_daily_grace.fetch_messages returns.
# --------------------------------------------------------------------------

def fetch_messages(count: int = 1) -> list[dict]:
    """Return the newest `count` devotionals from the website, newest first.

    The newest must succeed. An older one that fails is skipped rather than
    sinking the whole archive.
    """
    cards: list[dict] = []
    page = 1
    while len(cards) < count:
        url = LISTING if page == 1 else f"{LISTING}?page={page}"
        found = parse_listing(get(url))
        new = [c for c in found if c["url"] not in {x["url"] for x in cards}]
        if not new:
            break
        cards.extend(new)
        page += 1

    if not cards:
        raise WebFetchError(f"no devotionals listed on {LISTING} -- the site "
                            "layout may have changed")

    # Newest first by the date on the card, not by page position, and one per
    # day: if a day somehow has two posts, the one listed first wins.
    cards.sort(key=lambda c: c["when"], reverse=True)
    by_day: dict[str, dict] = {}
    for card in cards:
        by_day.setdefault(card["when"].strftime("%Y-%m-%d"), card)
    days = list(by_day.values())[:count]

    CACHE.mkdir(parents=True, exist_ok=True)
    results: list[dict] = []
    for index, card in enumerate(days):
        try:
            post = parse_post(get(card["url"]))
            text = assemble(post, card["when"])
        except WebFetchError:
            if index == 0:
                raise
            continue

        label = card["when"].strftime("%Y-%m-%d")
        path = CACHE / f"source-{label}.txt"
        path.write_text(text, encoding="utf-8")
        results.append({
            "subject": f"Daily Grace Inspiration: {post['title']}",
            "from": card["url"],
            "date": card["when"].date().isoformat(),
            "date_label": label,
            "source": "website",
            "url": card["url"],
            "chars": len(text),
            "source_path": str(path),
            "body": text,
            # Already clean: callers must not run the email cleanup on it.
            "cleaned": text,
        })
        if index + 1 < len(days):
            time.sleep(0.3)        # be polite when pulling an archive

    return results


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        message = fetch_messages(1)[0]
    except WebFetchError as exc:
        raise SystemExit(f"Website fetch failed: {exc}")
    print(f"{message['date_label']}  {message['url']}")
    print()
    print(message["cleaned"])


if __name__ == "__main__":
    main()
