"""Post the devotional to a Telegram chat.

    python telegram.py --discover     # find the chat id of a group
    python telegram.py --test         # post a short test message

Telegram's bot API is plain HTTP, so this needs nothing installed.

Configuration:

    TELEGRAM_BOT_TOKEN   from @BotFather
    TELEGRAM_CHAT_ID     the group's id, negative for groups

Both must be set for posting to happen at all; with either missing the
devotional is still emailed and Telegram is simply skipped.
"""

from __future__ import annotations

import html
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

API = "https://api.telegram.org/bot{token}/{method}"

# Telegram rejects anything over 4096 characters. Leave room for the markup
# we add and for a "(1/2)" style counter.
MAX_MESSAGE = 3800


class TelegramError(RuntimeError):
    pass


def _redact(text: str, token: str) -> str:
    """Keep the bot token out of error messages -- it is in every URL."""
    if token:
        text = text.replace(token, "<token>")
    return re.sub(r"/bot[0-9]+:[A-Za-z0-9_-]+", "/bot<token>", text)


def _call(method: str, token: str, payload: dict | None = None) -> dict:
    url = API.format(token=token, method=method)
    data = None
    headers = {"Accept": "application/json"}
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"

    request = urllib.request.Request(url, data=data, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            body = json.loads(response.read())
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        try:
            described = json.loads(detail).get("description", detail)
        except ValueError:
            described = detail
        raise TelegramError(_redact(f"Telegram said: {described}", token))
    except urllib.error.URLError as exc:
        raise TelegramError(_redact(f"Could not reach Telegram: {exc.reason}", token))
    except ValueError as exc:
        raise TelegramError(f"Telegram sent a response we could not read: {exc}")

    if not body.get("ok"):
        raise TelegramError(_redact(f"Telegram said: {body.get('description')}", token))
    return body["result"]


# A list of chat ids with no language is posted in this: the devotional's
# own language, untranslated.
DEFAULT_LANGUAGE = "English"

CHAT_ID = re.compile(r"-?\d+|@\w{4,}")


def _ordinal(n: int) -> str:
    return {1: "1st", 2: "2nd", 3: "3rd"}.get(n, f"{n}th")


def chats() -> list[tuple[str, str]]:
    """Every group to post to, from TELEGRAM_CHAT_ID: [(language, chat_id)].

    TELEGRAM_CHAT_ID is JSON, grouping chat ids by language:

        {
          "Russian": ["-1001111111111"],
          "English": ["-1001234567890"]
        }

    Any language TARGET_LANGUAGE accepts works as a key; English is the
    original and costs no model call. A plain JSON list, ["-100..."], is all
    DEFAULT_LANGUAGE. A single id may stand without its list brackets, and a
    number works as well as a string.

    The first chat listed is the main group: it is delivered alongside the
    email and keeps the original delivery record, so it should stay first.

    Not JSON at all -- one chat id, or several separated by commas -- is the
    older form, kept so an existing secret goes on working; those groups get
    TARGET_LANGUAGE (language comes back as "").

    The value is a secret, so a mistake in it is reported by position and
    language only, never echoed into a public log.
    """
    raw = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    if not raw:
        return []

    if raw[0] not in "[{":
        entries = [e.strip() for e in re.split(r"[,;\n]", raw) if e.strip()]
        for position, entry in enumerate(entries, start=1):
            if not CHAT_ID.fullmatch(entry):
                raise TelegramError(
                    f"TELEGRAM_CHAT_ID entry {position} of {len(entries)} is "
                    "not a chat id. To give groups their own languages, use "
                    'JSON: {"Russian": ["-100..."], "English": ["-100..."]}.')
        return [("", entry) for entry in entries]

    try:
        data = json.loads(raw)
    except ValueError as exc:
        # The decoder's message names the problem and where, never the text.
        where = (f" (line {exc.lineno}, column {exc.colno}: {exc.msg})"
                 if hasattr(exc, "lineno") else "")
        raise TelegramError(f"TELEGRAM_CHAT_ID is not valid JSON{where}.")

    if isinstance(data, list):
        groups = [(DEFAULT_LANGUAGE, data)]
    elif isinstance(data, dict):
        groups = list(data.items())
    else:
        raise TelegramError("TELEGRAM_CHAT_ID must be a JSON object of "
                            "languages, or a list of chat ids.")

    found: list[tuple[str, str]] = []
    for language, ids in groups:
        language = str(language).strip()
        if not language:
            raise TelegramError("TELEGRAM_CHAT_ID has an empty language name.")
        if not isinstance(ids, list):
            ids = [ids]
        if not ids:
            raise TelegramError(
                f'TELEGRAM_CHAT_ID lists no chat ids under "{language}".')
        for position, chat in enumerate(ids, start=1):
            chat = str(chat).strip() if isinstance(chat, (str, int)) else ""
            if isinstance(ids[position - 1], bool) or not CHAT_ID.fullmatch(chat):
                raise TelegramError(
                    f'TELEGRAM_CHAT_ID: the {_ordinal(position)} entry under '
                    f'"{language}" is not a chat id.')
            if any(chat == seen for _, seen in found):
                raise TelegramError(
                    f'TELEGRAM_CHAT_ID: the {_ordinal(position)} chat under '
                    f'"{language}" is listed more than once, so it would get '
                    "the devotional twice.")
            found.append((language, chat))
    return found


def credentials() -> tuple[str, str]:
    """The bot token and the main group's chat id."""
    token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    listed = chats()
    return token, (listed[0][1] if listed else "")


def configured() -> bool:
    token, chat = credentials()
    return bool(token and chat)


def main_language() -> str:
    """The main group's language prefix, or "" to use TARGET_LANGUAGE."""
    listed = chats()
    return listed[0][0] if listed else ""


def extra_chats() -> list[tuple[str, str]]:
    """The groups after the first: [(language or "", chat_id), ...]."""
    return chats()[1:]


def split(text: str, limit: int = MAX_MESSAGE) -> list[str]:
    """Break the devotional into messages Telegram will accept.

    Splits between paragraphs so a message never stops mid-sentence. A single
    paragraph longer than the limit is split on sentence ends as a last
    resort, which no devotional has needed so far.
    """
    paragraphs = [p for p in text.split("\n\n") if p.strip()]
    out: list[str] = []
    current = ""

    for para in paragraphs:
        candidate = f"{current}\n\n{para}" if current else para
        if len(candidate) <= limit:
            current = candidate
            continue
        if current:
            out.append(current)
            current = ""
        if len(para) <= limit:
            current = para
            continue
        # Pathological paragraph: fall back to sentence boundaries.
        piece = ""
        for sentence in re.split(r"(?<=[.!?…»”])\s+", para):
            trial = f"{piece} {sentence}".strip()
            if len(trial) <= limit:
                piece = trial
            else:
                if piece:
                    out.append(piece)
                piece = sentence
        current = piece

    if current:
        out.append(current)
    return out or [text[:limit]]


# The markers the extractor carried through from the newsletter's own
# <strong> and <em>, which Telegram takes as <b> and <i>.
EMPHASIS = re.compile(r"(\*\*|\*)(.+?)\1", re.S)


def _emphasis(match) -> str:
    return (f"<b>{match.group(2)}</b>" if match.group(1) == "**"
            else f"<i>{match.group(2)}</i>")


def render(text: str, title: str = "") -> str:
    """Escape for Telegram's HTML mode, carrying the author's emphasis over.

    Escaping happens first: the tags below are ours, and must not be escaped
    along with any angle brackets that were in the devotional.
    """
    escaped = EMPHASIS.sub(_emphasis, html.escape(text))
    if title:
        safe_title = html.escape(title)
        # Only the standalone title line, not a mention inside a paragraph.
        escaped = re.sub(
            rf"(?m)^{re.escape(safe_title)}$",
            f"<b>{safe_title}</b>",
            escaped,
            count=1,
        )
    return escaped


def post(text: str, title: str = "", dry_run: bool = False,
         chat: str | None = None) -> int:
    """Send the devotional. Returns how many messages were posted.

    `chat` picks a group other than TELEGRAM_CHAT_ID (see extra_chats).
    """
    token, default_chat = credentials()
    chat = chat or default_chat
    if not token or not chat:
        raise TelegramError(
            "TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID must both be set."
        )

    parts = split(render(text, title))
    if dry_run:
        return len(parts)

    for index, part in enumerate(parts, start=1):
        body = part
        if len(parts) > 1:
            body = f"{part}\n\n<i>({index}/{len(parts)})</i>"

        payload = {
            "chat_id": chat,
            "text": body,
            "parse_mode": "HTML",
            "disable_web_page_preview": True,
        }

        # One retry: Telegram occasionally rate-limits or blips, and a half
        # posted devotional in a family group is worse than a late one.
        for attempt in (1, 2):
            try:
                _call("sendMessage", token, payload)
                break
            except TelegramError:
                if attempt == 2:
                    raise
                time.sleep(3)

        if index < len(parts):
            time.sleep(1)      # keep well inside Telegram's rate limits

    return len(parts)


def whoami() -> dict:
    """Identify the bot the token belongs to. Validates without posting."""
    token, _ = credentials()
    if not token:
        raise TelegramError("TELEGRAM_BOT_TOKEN is not set.")
    return _call("getMe", token)


def discover() -> list[dict]:
    """List the chats the bot can currently see, for finding a group's id."""
    token, _ = credentials()
    if not token:
        raise TelegramError("TELEGRAM_BOT_TOKEN is not set.")

    seen: dict[int, dict] = {}
    for update in _call("getUpdates", token):
        for key in ("message", "channel_post", "my_chat_member"):
            chat = (update.get(key) or {}).get("chat")
            if chat and chat.get("id") not in seen:
                seen[chat["id"]] = chat
    return list(seen.values())


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

    import fetch_daily_grace as fetcher
    try:
        fetcher.load_env()
    except fetcher.FetchError:
        pass   # Telegram settings may be set without Gmail ones.

    token, chat = credentials()
    print(f"  bot token : {'set' if token else 'NOT SET'}")
    print(f"  chat id   : {chat or 'NOT SET'}")
    print()

    if "--discover" in sys.argv:
        if not token:
            print("  Set TELEGRAM_BOT_TOKEN first.")
            return 1
        try:
            chats = discover()
        except TelegramError as exc:
            print(f"  {exc}")
            return 1
        if not chats:
            print("  No chats visible yet. Add the bot to the group, then send")
            print("  a message starting with / in that group, then try again.")
            return 1
        print("  Chats the bot can see:")
        for c in chats:
            label = c.get("title") or c.get("username") or c.get("first_name") or ""
            print(f"    {c['id']:<16} {c.get('type',''):<12} {label}")
        print()
        print("  Use the id of the family group as TELEGRAM_CHAT_ID.")
        return 0

    if "--test" in sys.argv:
        if not configured():
            print("  Both TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID must be set.")
            return 1
        try:
            post("Daily Grace is connected.", dry_run=False)
        except TelegramError as exc:
            print(f"  FAILED: {exc}")
            return 1
        print("  Posted a test message.")
        return 0

    print("  Nothing to do. Pass --discover or --test.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
