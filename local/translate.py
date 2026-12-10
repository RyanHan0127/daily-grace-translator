"""Google Translate backends. Stdlib only.

Two backends, picked automatically:

  * `official` -- Google Cloud Translation API v2. Used when
    GOOGLE_TRANSLATE_API_KEY is set. Documented, stable, and the free tier
    (500K characters/month) is far more than this ever needs.
  * `free` -- the undocumented endpoint that translate.google.com's own web
    client calls. No key, no signup. It is not a supported API: Google can
    change or rate-limit it without notice, so treat breakage as expected
    rather than surprising.

Both chunk on paragraph boundaries; long requests get truncated or rejected.
"""

from __future__ import annotations

import html
import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request

# Google's own limit is higher, but short requests are less likely to be
# throttled and paragraph-sized chunks translate better anyway.
MAX_CHUNK = 3500

LANGUAGES = {
    "english": "en", "en": "en", "original": "en",
    "russian": "ru", "ru": "ru",
    "spanish": "es", "es": "es",
    "korean": "ko", "ko": "ko",
    "chinese": "zh-CN", "mandarin": "zh-CN", "zh": "zh-CN",
    "simplified chinese": "zh-CN", "zh-cn": "zh-CN",
    "traditional chinese": "zh-TW", "zh-tw": "zh-TW",
    "japanese": "ja", "ja": "ja",
    "french": "fr", "fr": "fr",
    "german": "de", "de": "de",
    "portuguese": "pt", "pt": "pt",
    "indonesian": "id", "id": "id",
    "tagalog": "tl", "filipino": "tl", "tl": "tl",
    "vietnamese": "vi", "vi": "vi",
    "thai": "th", "th": "th",
    "hindi": "hi", "hi": "hi",
    "arabic": "ar", "ar": "ar",
    "italian": "it", "it": "it",
    "polish": "pl", "pl": "pl",
    "ukrainian": "uk", "uk": "uk",
}

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/122.0 Safari/537.36"
)


class TranslationError(RuntimeError):
    pass


def normalize_lang(name: str) -> str:
    """'Russian' -> 'ru'. Unknown values pass through unchanged so that any
    valid ISO code still works even if it isn't in the table above."""
    key = (name or "").strip().lower()
    return LANGUAGES.get(key, key)


def chunk(text: str, limit: int = MAX_CHUNK) -> list[str]:
    """Split on blank lines, never mid-paragraph.

    A single paragraph longer than the limit is passed through whole rather
    than cut mid-sentence -- a slightly oversized request beats a mangled one.
    """
    paragraphs = text.split("\n\n")
    chunks: list[str] = []
    current = ""

    for para in paragraphs:
        candidate = f"{current}\n\n{para}" if current else para
        if len(candidate) <= limit:
            current = candidate
            continue
        if current:
            chunks.append(current)
        current = para

    if current:
        chunks.append(current)
    return chunks


def _post(url: str, data: bytes | None, headers: dict) -> bytes:
    request = urllib.request.Request(url, data=data, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.read()
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")[:400]
        raise TranslationError(f"HTTP {exc.code} from {url.split('?')[0]}: {detail}")
    except urllib.error.URLError as exc:
        raise TranslationError(f"Network error reaching Google: {exc.reason}")


def translate_official(text: str, target: str, source: str, api_key: str) -> str:
    url = "https://translation.googleapis.com/language/translate/v2"
    payload = urllib.parse.urlencode({
        "key": api_key,
        "q": text,
        "target": target,
        "source": source,
        "format": "text",
    }).encode("utf-8")

    raw = _post(url, payload, {
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": USER_AGENT,
    })

    try:
        body = json.loads(raw)
        translated = body["data"]["translations"][0]["translatedText"]
    except (ValueError, KeyError, IndexError) as exc:
        raise TranslationError(f"Unexpected response from Google API: {exc}")

    # Returned text is HTML-escaped even with format=text.
    return html.unescape(translated)


def translate_free(text: str, target: str, source: str) -> str:
    query = urllib.parse.urlencode({
        "client": "gtx",
        "sl": source,
        "tl": target,
        "dt": "t",
        "q": text,
    })
    url = f"https://translate.googleapis.com/translate_a/single?{query}"

    raw = _post(url, None, {"User-Agent": USER_AGENT})

    try:
        body = json.loads(raw)
        # Shape: [[[translated, original, ...], [translated, original, ...]], ...]
        segments = [seg[0] for seg in body[0] if seg and seg[0]]
    except (ValueError, IndexError, TypeError) as exc:
        raise TranslationError(
            f"Could not parse the free endpoint's response ({exc}). It may have "
            "changed or rate-limited you; set GOOGLE_TRANSLATE_API_KEY to use "
            "the official API instead."
        )

    return "".join(segments)


# ---------------------------------------------------------------------------
# LLM backends
#
# Google Translate is fast and free but makes the same mistakes every time on
# this material: it numbers the Psalms the English way (Russian Bibles run one
# behind from Psalm 10), drifts between formal and informal address inside a
# paragraph, and renders "devotional" as "prayer". A model given the rules
# below does not.
# ---------------------------------------------------------------------------

LANGUAGE_NAMES = {
    "ru": "Russian", "ko": "Korean", "es": "Spanish", "zh-CN": "Simplified Chinese",
    "zh-TW": "Traditional Chinese", "ja": "Japanese", "fr": "French",
    "de": "German", "pt": "Portuguese", "id": "Indonesian", "tl": "Tagalog",
    "vi": "Vietnamese", "th": "Thai", "hi": "Hindi", "ar": "Arabic",
    "it": "Italian", "pl": "Polish", "uk": "Ukrainian", "en": "English",
}

TRANSLATION_BRIEF = """You are translating a Christian daily devotional from English into {language}.

Follow these rules exactly:

1. Translate the entire text. Never summarize, omit, abridge, or add any
   commentary of your own.
2. Every paragraph is preceded by a marker alone on its own line, like [[1]]
   and [[2]]. Reproduce each marker exactly as given, alone on its own line,
   immediately before your translation of the paragraph that followed it.
   Keep them in order, invent none, drop none, and translate nothing inside
   the brackets. One marker, one paragraph: never put two source paragraphs
   under a single marker, and never reorder them -- a quoted verse that comes
   before its reference must stay before it.
3. Emphasis is marked with asterisks: **bold** and *italic*. Reproduce every
   marker, wrapping the words in your translation that carry the emphasis of
   the English words they wrapped. Add no emphasis that is not in the source,
   and never leave a marker unclosed.
4. Scripture references must use the conventional book names and versification
   of the standard Bible in the target language. For Russian that means the
   Synodal text: "Hebrews" is "Евреям", "Mark" is "От Марка", and the Psalms
   are numbered differently -- English "Psalm 103" is "Псалом 102".
5. Render quoted verses in the register that language's traditional Bible uses.
   Translate the sense faithfully; never substitute a different passage.
6. Use one consistent form of address throughout. Do not alternate between
   formal and informal within the text.
7. Leave the titles of English-language books untranslated, so they can still
   be searched for.
8. Keep the warm, pastoral tone of the original. Do not make it clinical.
9. Reply with the translation and nothing else: no preamble, no notes, no
   markdown fences, no explanation.
"""

DEFAULT_CLAUDE_MODEL = "claude-opus-5-5"
DEFAULT_OPENAI_MODEL = "gpt-4o"


def language_name(code: str) -> str:
    return LANGUAGE_NAMES.get(code, code)


# ---------------------------------------------------------------------------
# Block markers
#
# Rule 2 used to ask the model to preserve the blank lines between paragraphs,
# and mostly it did -- but blank lines are invisible structure, and asking a
# model to count them is asking for exactly the failure that showed up twice
# in one week: 5 Nov came back with a paragraph too many, 6 Nov with one too
# few. The reading view pairs each English paragraph with its translation, so
# any mismatch drops the whole day back to undifferentiated text.
#
# So stop asking. Each source block goes out wrapped in a numbered marker the
# model can see and is told to copy, and the translation is rebuilt by index.
# Two things follow from that. A blank line the model invents *inside* a
# paragraph stops mattering at all, because the split is on markers rather
# than on blank lines -- which is the "one too many" case gone outright. And a
# marker the model drops is detectable by number, instead of silently merging
# two paragraphs into one.
# ---------------------------------------------------------------------------

MARKER = "[[{n}]]"

# Anchored to a whole line: a marker is structure, and something that merely
# looks like one inside a sentence is text.
MARKER_RE = re.compile(r"^[ \t]*\[\[(\d+)\]\][ \t]*$", re.MULTILINE)

RUN_OF_BLANKS = re.compile(r"\n{3,}")

# A blank line *inside* one marked block. Splitting on markers already keeps
# the count right, but everything downstream still splits text on blank lines,
# so an invented one left in place would be counted later and undo the whole
# point. The two halves are rejoined with a space: the source block was one
# paragraph of prose, and that is what it goes back to being.
INNER_BREAK = re.compile(r"\n[ \t]*\n+")


def mark_blocks(text: str) -> tuple[str, int]:
    """Number the paragraphs for the model. Returns the text and the count."""
    blocks = [b.strip() for b in text.split("\n\n") if b.strip()]
    marked = "\n\n".join(
        MARKER.format(n=i) + "\n" + block
        for i, block in enumerate(blocks, 1)
    )
    return marked, len(blocks)


def unmark_blocks(reply: str, expected: int) -> str | None:
    """Rebuild a translation from its markers, or None if it cannot be.

    Returning None rather than guessing is deliberate. The caller falls back
    to the reply as it arrived, which is the behaviour this code replaces, so
    a model that ignores the markers is left no worse off than before. A
    half-understood reply is the one case where a guess could reorder someone's
    scripture, and there is no version of that worth risking.
    """
    found = list(MARKER_RE.finditer(reply))
    if not found:
        return None

    blocks: dict[int, str] = {}
    for i, match in enumerate(found):
        end = found[i + 1].start() if i + 1 < len(found) else len(reply)
        body = INNER_BREAK.sub(" ", reply[match.end():end]).strip()
        if not body:
            continue
        number = int(match.group(1))
        if number in blocks:
            return None        # a repeated marker means the shape is lost
        blocks[number] = body

    # Exactly 1..expected, each once, each non-empty -- or give up.
    if sorted(blocks) != list(range(1, expected + 1)):
        return None
    return "\n\n".join(blocks[i] for i in range(1, expected + 1))


def strip_markers(text: str) -> str:
    """Remove markers from a reply that is being used as-is.

    Only reached on the fallback path, and only to be certain a stray `[[4]]`
    never reaches the family group.
    """
    return RUN_OF_BLANKS.sub("\n\n", MARKER_RE.sub("", text)).strip()


def translate_claude(text: str, target: str, api_key: str,
                     model: str | None = None,
                     effort: str | None = None) -> str:
    """Translate via the Anthropic API. Requires `pip install anthropic`."""
    try:
        import anthropic
    except ImportError:
        raise TranslationError(
            "The anthropic package is not installed. Run: pip install anthropic"
        )

    model = model or os.environ.get("CLAUDE_MODEL", "").strip() or DEFAULT_CLAUDE_MODEL
    effort = effort or os.environ.get("CLAUDE_EFFORT", "").strip() or "medium"

    client = anthropic.Anthropic(api_key=api_key)
    try:
        # Server-side fallback: if a safety classifier declines the request,
        # the API re-runs it on another model inside the same call rather than
        # returning nothing.
        response = client.beta.messages.create(
            model=model,
            max_tokens=16000,
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
            output_config={"effort": effort},
            system=TRANSLATION_BRIEF.format(language=language_name(target)),
            messages=[{"role": "user", "content": text}],
        )
    except anthropic.AuthenticationError:
        raise TranslationError("Anthropic rejected the API key.")
    except anthropic.NotFoundError:
        raise TranslationError(
            f"Anthropic has no model named {model!r}. Set CLAUDE_MODEL to one "
            "your account can use."
        )
    except anthropic.APIStatusError as exc:
        raise TranslationError(f"Anthropic API error {exc.status_code}: {exc.message}")
    except anthropic.APIConnectionError as exc:
        raise TranslationError(f"Could not reach the Anthropic API: {exc}")

    if response.stop_reason == "refusal":
        detail = getattr(response.stop_details, "explanation", "") or ""
        raise TranslationError(f"The model declined to translate this. {detail}".strip())
    if response.stop_reason == "max_tokens":
        raise TranslationError("The translation was cut off at max_tokens.")

    out = "".join(b.text for b in response.content if b.type == "text").strip()
    if not out:
        raise TranslationError("Anthropic returned an empty translation.")
    return out


def translate_openai(text: str, target: str, api_key: str,
                     model: str | None = None) -> str:
    """Translate via the OpenAI API. Requires `pip install openai`."""
    try:
        from openai import OpenAI
        import openai as openai_pkg
    except ImportError:
        raise TranslationError(
            "The openai package is not installed. Run: pip install openai"
        )

    model = model or os.environ.get("OPENAI_MODEL", "").strip() or DEFAULT_OPENAI_MODEL

    client = OpenAI(api_key=api_key)
    try:
        response = client.chat.completions.create(
            model=model,
            messages=[
                {"role": "system",
                 "content": TRANSLATION_BRIEF.format(language=language_name(target))},
                {"role": "user", "content": text},
            ],
        )
    except openai_pkg.AuthenticationError:
        raise TranslationError("OpenAI rejected the API key.")
    except openai_pkg.NotFoundError:
        raise TranslationError(
            f"OpenAI has no model named {model!r}. Set OPENAI_MODEL to one your "
            "account can use."
        )
    except openai_pkg.APIStatusError as exc:
        raise TranslationError(f"OpenAI API error {exc.status_code}: {exc.message}")
    except openai_pkg.APIConnectionError as exc:
        raise TranslationError(f"Could not reach the OpenAI API: {exc}")

    out = (response.choices[0].message.content or "").strip()
    if not out:
        raise TranslationError("OpenAI returned an empty translation.")
    return out


def pick_backend() -> tuple[str, str]:
    """Decide which translator to use. Returns (backend_name, key).

    Priority: an explicit TRANSLATOR setting, then whichever LLM key exists,
    then Google. This is what lets the same code run with either Claude or
    ChatGPT credentials -- whoever has a key, that's the one that gets used.
    """
    forced = os.environ.get("TRANSLATOR", "").strip().lower()
    claude = os.environ.get("ANTHROPIC_API_KEY", "").strip()
    openai_key = os.environ.get("OPENAI_API_KEY", "").strip()
    google = os.environ.get("GOOGLE_TRANSLATE_API_KEY", "").strip()

    if forced in ("claude", "anthropic"):
        if not claude:
            raise TranslationError("TRANSLATOR=claude but ANTHROPIC_API_KEY is not set.")
        return "claude", claude
    if forced in ("openai", "chatgpt", "gpt"):
        if not openai_key:
            raise TranslationError("TRANSLATOR=openai but OPENAI_API_KEY is not set.")
        return "openai", openai_key
    if forced in ("google", "free"):
        return ("official", google) if google else ("free", "")

    if claude:
        return "claude", claude
    if openai_key:
        return "openai", openai_key
    if google:
        return "official", google
    return "free", ""


def translate(text: str, target: str, source: str = "en",
              api_key: str | None = None) -> tuple[str, str]:
    """Translate `text`, returning (translated_text, backend_used).

    `api_key` is the Google Cloud Translation key, kept for callers that pass
    it explicitly. Claude and OpenAI keys are read from the environment, so
    adding one to .env upgrades every entry point at once.
    """
    target = normalize_lang(target)
    if not target:
        raise TranslationError("No target language given.")

    # Asking for the language it's already in: hand back the cleaned original.
    # No network call, nothing to fail, nothing to get wrong.
    if target == normalize_lang(source):
        return text, "original"

    backend, key = pick_backend()
    if backend == "official" and api_key:
        key = api_key          # an explicitly passed Google key wins
    elif backend == "free" and api_key:
        backend, key = "official", api_key

    # The LLM backends take the whole devotional in one request: paragraph
    # structure and consistent register both depend on seeing all of it. The
    # paragraphs go out numbered, and the reply is rebuilt from those numbers
    # rather than from its blank lines -- see "Block markers" above.
    if backend in ("claude", "openai"):
        marked, count = mark_blocks(text)
        if backend == "claude":
            reply = translate_claude(marked, target, key)
        else:
            reply = translate_openai(marked, target, key)
        rebuilt = unmark_blocks(reply, count)
        if rebuilt is None:
            return strip_markers(reply), backend
        return rebuilt, backend

    pieces = []
    for piece in chunk(text):
        if not piece.strip():
            pieces.append(piece)
            continue
        if backend == "official":
            pieces.append(translate_official(piece, target, source, key))
        else:
            pieces.append(translate_free(piece, target, source))

    return "\n\n".join(pieces), backend
