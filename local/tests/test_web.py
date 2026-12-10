"""Checks on reading the devotional from the website. Run: python3 tests/test_web.py

No framework and no network, to match test_markers.py. The HTML below copies
the structure of josephprince.org's pages -- the class names, the column div,
the footer block, the figure and its caption -- but the words are made up:
this repository is public, and the devotionals are not ours to republish.
"""

from __future__ import annotations

import sys
from pathlib import Path

# The modules under test live one folder up, in local/.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from datetime import date, datetime

import daily_grace
import fetch_email
import fetch_web
import source
from fetch_email import FetchError

ok = fails = 0


def check(name, got, want):
    global ok, fails
    if got == want:
        ok += 1
        print(f"  PASS  {name}")
    else:
        fails += 1
        print(f"  FAIL  {name}")
        print(f"        got  {got!r}")
        print(f"        want {want!r}")


def raises(name, fn, error, contains=""):
    global ok, fails
    try:
        fn()
    except error as exc:
        if contains in str(exc):
            ok += 1
            print(f"  PASS  {name}")
            return
        fails += 1
        print(f"  FAIL  {name}\n        message {str(exc)!r}")
        return
    fails += 1
    print(f"  FAIL  {name}\n        did not raise {error.__name__}")


def card(slug, when, title):
    return f'''
    <div class="card card--dgi col-lg-4"><div class="card-block card__inner">
      <a href="/blog/daily-grace-inspirations/{slug}" class="card-block-tag">
        <div class="row"><div class="col-12"><article>
          <div class="card__image-wrapper"><div class="card__image">
            <img class="imgix-bg" ix-path="x.jpg" style="display:none" />
            <div class="card__date"> {when} </div>
          </div></div>
          <div class="card__bottom"><h6 class="card__title">{title}</h6>
            <div class="card__verse"> Book 1:1 </div></div>
        </article></div></div>
      </a></div></div>'''


LISTING = f'''<html><body>
<a href="/blog/daily-grace-inspirations">All devotionals</a>
<a href="/blog/other-series/not-this-one" class="card-block-tag">
  <div class="card__date"> Dec 09, 2026 </div></a>
{card("second-day", "Dec 04, 2026", "The Second Day")}
{card("third-day", "Dec 03, 2026", "The Third Day")}
{card("first-day", "Dec 05, 2026", "The First Day")}
{card("first-day", "Dec 05, 2026", "The First Day")}
<a href="https://www.josephprince.org/blog/daily-grace-inspirations?page=2">2</a>
</body></html>'''

FILLER = ("Grace is sufficient for every need that rises in a day, and it "
          "does not run short before the evening comes. ") * 3

FOOTER = '''<div class="text-left mt-3"><small> If you are facing a challenge
today, we are praying for you.<br/> &copy; Copyright 2026<br/> All rights
reserved. </small></div>'''


def post(body: str, footer: str = FOOTER, reference: str = "Psalm 1:3") -> str:
    return f'''<html><head><title>Daily Grace</title>
<script>var x = "<p>not text</p>";</script></head><body>
<h1>All around the world, people are searching for hope.</h1>
<article><div class="daily-grace margin-bottom"><div class="container">
<div class="row"><div class="col-12 col-md-8"><section>
  <img class="daily-grace__banner" ix-path="banner.jpg"/></section></div></div>
<div class="row justify-content-center">
<div class="col-12 col-md-8 tfp mt-1">
  <p class="daily-grace__title"> A Tree by the   Water </p>
  <p class="daily-grace__verse"> &ldquo;He shall be like a tree planted by the
     rivers of water.&rdquo; </p>
  <p class="daily-grace__verse daily-grace__verse__reference"> {reference} </p>
  {body}
  {footer}
</div></div>
<div class="row"><div class="col-12"><div class="share-buttons">
  <span>Share</span><p>Related posts you may like</p></div></div></div>
</div></div></article>
<p>Give a gift today</p>
</body></html>'''


BODY = f'''
<p>The first paragraph sets the scene. {FILLER}</p>
<p>The second has <em>an italic phrase</em> and a <strong>bold
   word</strong> in it. {FILLER}</p>
<figure><img ix-path="tree.jpg" alt="a tree"/>
  <figcaption>Caption inside the figure</figcaption></figure>
<p><em>A tree planted by water never fears the heat. </em><br/><em> The
   roots speak of a life hidden in Him.</em></p>
<p>He fed them in the place where they ate bread (John 6:23)</p>
<p>The last paragraph closes the thought. {FILLER}</p>
<p>This devotional is adapted from the book <em>A Made-Up Book—100 Days</em>. Visit our store for more.</p>
<p>This paragraph is below the credit and must not appear.</p>
'''

WHEN = datetime(2026, 12, 5)

print("listing")
cards = fetch_web.parse_listing(LISTING)
check("only daily-grace cards, duplicates once",
      [c["url"].rsplit("/", 1)[1] for c in cards],
      ["second-day", "third-day", "first-day"])
check("card date parsed", cards[2]["when"], datetime(2026, 12, 5))
check("card title tidied", cards[0]["title"], "The Second Day")
raises("an unknown date format is a website failure",
       lambda: fetch_web.parse_date("5th of December"),
       fetch_web.WebFetchError, "unrecognised date")

print("post")
parsed = fetch_web.parse_post(post(BODY))
check("title", parsed["title"], "A Tree by the Water")
check("verse", parsed["verse"],
      "“He shall be like a tree planted by the rivers of water.”")
check("reference", parsed["reference"], "Psalm 1:3")

text = fetch_web.assemble(parsed, WHEN)
blocks = daily_grace.split_blocks(text)
check("layout matches the email: scripture, reference, date, title",
      blocks[:4], [parsed["verse"], "Psalm 1:3", "Dec 5, 2026",
                   "A Tree by the Water"])
check("headings recognised as the email's", daily_grace.heading_count(blocks), 4)
check("emphasis carried as markers",
      "*an italic phrase*" in text and "**bold word**" in text, True)
check("image and its figcaption dropped",
      "tree.jpg" in text or "Caption inside" in text, False)
check("italic caption paragraph after the image dropped",
      "never fears the heat" in text or "roots speak" in text, False)
check("a paragraph without a full stop is not merged into the next",
      "He fed them in the place where they ate bread (John 6:23)" in blocks,
      True)
check("ends exactly at the book credit",
      blocks[-1],
      "This devotional is adapted from the book *A Made-Up Book—100 Days*.")
check("nothing after the credit, in or below its paragraph",
      "Visit our store" in text or "below the credit" in text, False)
check("footer, share buttons and page furniture dropped",
      any(s in text for s in ("praying for you", "Copyright", "Related posts",
                              "Give a gift", "not text", "searching for hope")),
      False)

no_credit = fetch_web.assemble(fetch_web.parse_post(post(
    f"<p>One. {FILLER}{FILLER}</p><p>Two ends with no credit at all.</p>")), WHEN)
check("a post with no credit ends at the footer",
      daily_grace.split_blocks(no_credit)[-1], "Two ends with no credit at all.")

after_figure = fetch_web.parse_post(post(
    f'<p>Before. {FILLER}</p><figure><img ix-path="a.jpg"/></figure>'
    f"<p>After the image, an ordinary paragraph. {FILLER}</p>"))
check("an ordinary paragraph after an image is kept",
      after_figure["paragraphs"][1].startswith("After the image"), True)

listed = fetch_web.parse_post(post(
    f"<p>Intro. {FILLER}</p><ul><li>First point.</li><li>Second.</li></ul>"))
check("list items are kept as paragraphs",
      listed["paragraphs"][1:], ["First point.", "Second."])

print("failures that should send us to the email")
raises("no reference -> website failure",
       lambda: fetch_web.parse_post(post(BODY, reference=" ")),
       fetch_web.WebFetchError, "reference")
raises("a reference that is not chapter:verse -> website failure",
       lambda: fetch_web.parse_post(post(BODY, reference="Subscribe now")),
       fetch_web.WebFetchError, "scripture reference")
raises("a body too short to be real -> website failure",
       lambda: fetch_web.assemble(fetch_web.parse_post(post("<p>Hi.</p>")), WHEN),
       fetch_web.WebFetchError, "suspiciously short")
raises("a page with no devotional at all -> website failure",
       lambda: fetch_web.parse_post("<html><body><p>Not found</p></body></html>"),
       fetch_web.WebFetchError, "title")

print("cleaned text")
check("website text is used as is",
      daily_grace.cleaned_text({"cleaned": "Already\n\nclean", "body": "x"}),
      "Already\n\nclean")
check("email text still goes through the email cleanup",
      daily_grace.cleaned_text({"body": "Hello there.\nUnsubscribe here"}),
      "Hello there.")

print("source choice")
calls = []


def web_ok(count):
    calls.append("web")
    return [{"date_label": "2026-12-05", "url": "https://example/x",
             "source": "website", "body": "w", "cleaned": "w"}]


def web_down(count):
    calls.append("web")
    raise fetch_web.WebFetchError("HTTP 503")


def web_bug(count):
    calls.append("web")
    raise AttributeError("'NoneType' object has no attribute 'group'")


def email_ok(count):
    calls.append("email")
    return [{"date_label": "2026-12-05", "body": "e"}]


def email_down(count):
    calls.append("email")
    raise FetchError("Gmail rejected the login")


def pick(web, email, env="", today=date(2026, 12, 5)):
    calls.clear()
    fetch_web.fetch_messages = web
    fetch_email.fetch_messages = email
    if env:
        source.os.environ["DEVOTIONAL_SOURCE"] = env
    else:
        source.os.environ.pop("DEVOTIONAL_SOURCE", None)
    lines = []
    try:
        return source.fetch_messages(1, log=lines.append, today=today)[0], lines
    finally:
        source.os.environ.pop("DEVOTIONAL_SOURCE", None)


real_web, real_email = fetch_web.fetch_messages, fetch_email.fetch_messages
try:
    msg, lines = pick(web_ok, email_ok)
    check("website first, email untouched", (msg["source"], calls),
          ("website", ["web"]))
    check("the log names the source", lines[0].startswith("source") and
          "website" in lines[0], True)

    msg, lines = pick(web_down, email_ok)
    check("website down -> email", (msg["source"], calls), ("email", ["web", "email"]))
    check("the log says why", "HTTP 503" in lines[0], True)

    msg, _ = pick(web_bug, email_ok)
    check("an unexpected bug in the website path still falls back",
          msg["source"], "email")

    def email_yesterday(count):
        calls.append("email")
        return [{"date_label": "2026-12-05", "body": "e"}]

    def email_today(count):
        calls.append("email")
        return [{"date_label": "2026-12-06", "body": "e"}]

    msg, _ = pick(web_ok, email_yesterday, today=date(2026, 12, 6))
    check("site and email both on yesterday's -> website, nothing newer",
          (msg["source"], calls), ("website", ["web", "email"]))

    msg, lines = pick(web_ok, email_today, today=date(2026, 12, 6))
    check("site not posted yet but the email has today's -> email",
          (msg["source"], msg["date_label"]), ("email", "2026-12-06"))
    check("... and the log says so", "has not posted 2026-12-06" in lines[0], True)

    msg, lines = pick(web_ok, email_down, today=date(2026, 12, 6))
    check("site not posted yet and the email is down -> website, no error",
          msg["source"], "website")

    msg, _ = pick(web_ok, email_today, today=date(2026, 12, 5))
    check("site already has today's -> the email is not even read",
          calls, ["web"])

    msg, _ = pick(web_ok, email_today, env="website", today=date(2026, 12, 6))
    check("DEVOTIONAL_SOURCE=website never consults the email", calls, ["web"])

    msg, lines = pick(web_ok, email_ok, today=date(2026, 12, 7))
    check("a post two days old means the site stalled -> email",
          (msg["source"], "2 days ago" in lines[0]), ("email", True))

    msg, _ = pick(web_ok, email_ok, env="email")
    check("DEVOTIONAL_SOURCE=email skips the website", calls, ["email"])

    raises("DEVOTIONAL_SOURCE=website has no fallback",
           lambda: pick(web_down, email_ok, env="website"),
           FetchError, "Website fetch failed")
    check("... and never touched the email", calls, ["web"])

    raises("both down -> one error naming both",
           lambda: pick(web_down, email_down), FetchError,
           "Website: HTTP 503. Email: Gmail rejected")
    raises("a typo in DEVOTIONAL_SOURCE is refused",
           lambda: pick(web_ok, email_ok, env="websight"), FetchError,
           "not one of")
finally:
    fetch_web.fetch_messages, fetch_email.fetch_messages = real_web, real_email

print()
print(f"{ok} passed, {fails} failed")
sys.exit(1 if fails else 0)
