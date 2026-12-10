"""Fill in .env without hand-editing it, and without the values leaving your terminal.

    python setup_env.py            # prompt for each value, then offer to verify
    python setup_env.py --check    # just verify what is already in .env

Secrets are read with getpass, so nothing is echoed to the screen, nothing
lands in your shell history, and nothing is printed back afterwards -- only
the length, so you can tell a value arrived without revealing it.

Existing comments and ordering in .env are preserved; only the keys you answer
are touched. Press Return at any prompt to leave that value as it is.
"""

from __future__ import annotations

import getpass
import os
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ENV = HERE / ".env"
EXAMPLE = HERE / ".env.example"

# (key, prompt, secret?, note)
FIELDS = [
    ("GMAIL_ADDRESS", "Gmail address that receives the devotional", False, ""),
    ("GMAIL_APP_PASSWORD", "Gmail App Password (16 characters)", True,
     "From https://myaccount.google.com/apppasswords -- not your Google password."),
    ("ANTHROPIC_API_KEY", "Anthropic API key", True,
     "Optional. From https://console.anthropic.com/settings/keys"),
    ("OPENAI_API_KEY", "OpenAI API key", True,
     "Optional. From https://platform.openai.com/api-keys -- note that a "
     "ChatGPT Plus\n    subscription does NOT include API access."),
    ("TELEGRAM_BOT_TOKEN", "Telegram bot token", True,
     "Optional. From @BotFather in Telegram. See TELEGRAM.md."),
    ("TELEGRAM_CHAT_ID", "Telegram chat id", False,
     "Optional, and negative for groups. Leave blank for now if you don't\n"
     "    know it -- `python telegram.py --discover` finds it once the token\n"
     "    above is set."),
]


def read_env() -> tuple[list[str], dict[str, str]]:
    """Return (lines, values). Missing file falls back to the example."""
    if ENV.is_file():
        lines = ENV.read_text(encoding="utf-8").splitlines()
    elif EXAMPLE.is_file():
        print(f"No .env yet -- starting from {EXAMPLE.name}\n")
        lines = EXAMPLE.read_text(encoding="utf-8").splitlines()
    else:
        lines = []

    values = {}
    for line in lines:
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            continue
        key, _, value = stripped.partition("=")
        values[key.strip()] = value.strip().strip("\"'")
    return lines, values


def write_env(lines: list[str], updates: dict[str, str]) -> None:
    """Replace the managed keys in place; append any that were missing."""
    remaining = dict(updates)
    out = []
    for line in lines:
        match = re.match(r"^(\s*)([A-Z0-9_]+)(\s*)=", line)
        if match and match.group(2) in remaining:
            key = match.group(2)
            out.append(f"{key}={remaining.pop(key)}")
        else:
            out.append(line)

    if remaining:
        if out and out[-1].strip():
            out.append("")
        for key, value in remaining.items():
            out.append(f"{key}={value}")

    ENV.write_text("\n".join(out).rstrip("\n") + "\n", encoding="utf-8")

    # Owner-only, where the OS has a concept of it.
    try:
        os.chmod(ENV, 0o600)
    except (OSError, NotImplementedError):
        pass


def describe(key: str, value: str, secret: bool) -> str:
    if not value:
        return "not set"
    if not secret:
        return value
    return f"set ({len(value.replace(' ', ''))} characters)"


def prompt_all(values: dict[str, str]) -> dict[str, str]:
    print("Press Return to keep the current value.\n")
    updates = {}

    for key, label, secret, note in FIELDS:
        current = values.get(key, "")
        print(f"{label}")
        if note:
            print(f"    {note}")
        print(f"    currently: {describe(key, current, secret)}")

        try:
            entered = (getpass.getpass("    > ") if secret
                       else input("    > ")).strip()
        except (EOFError, KeyboardInterrupt):
            print("\nCancelled; nothing written.")
            raise SystemExit(1)

        if entered:
            # Google prints App Passwords in groups of four; IMAP rejects the
            # spaces, so strip them here rather than making the user care.
            if key == "GMAIL_APP_PASSWORD":
                entered = entered.replace(" ", "")
            updates[key] = entered
            print(f"    -> {describe(key, entered, secret)}\n")
        else:
            print("    -> unchanged\n")

    return updates


def verify() -> int:
    """Try the credentials for real, printing no secrets."""
    failures = 0

    sys.path.insert(0, str(HERE))
    import fetch_daily_grace as fetcher
    from fetch_daily_grace import FetchError

    print("Gmail (IMAP read) ... ", end="", flush=True)
    try:
        imap, mailbox = fetcher.open_mailbox()
        try:
            count = len(fetcher.search_ids(imap))
        finally:
            try:
                imap.logout()
            except Exception:
                pass
        print(f"ok -- {count} devotionals found in {mailbox}")
    except FetchError as exc:
        print(f"FAILED\n    {exc}")
        failures += 1

    import translate as translator
    try:
        backend, _ = translator.pick_backend()
    except translator.TranslationError as exc:
        print(f"Translator        ... FAILED\n    {exc}")
        return failures + 1

    label = {"claude": "Anthropic", "openai": "OpenAI",
             "official": "Google Cloud Translation",
             "free": "Google Translate (free, no key)"}[backend]
    print(f"Translator        ... {label}")

    if backend in ("claude", "openai"):
        # Check the package separately. Folding it into the call below reports
        # a missing install as though the service were unreachable, which
        # sends you looking at your key and your network instead of at pip.
        package = "anthropic" if backend == "claude" else "openai"
        print(f"{package} package     ... ", end="", flush=True)
        try:
            __import__(package)
            print("installed")
        except ImportError:
            print(f"NOT INSTALLED\n    Run: pip install {package}")
            return failures + 1

        print(f"{label} translation ... ", end="", flush=True)
        try:
            out, _ = translator.translate("Grace and peace to you.", "ru")
            print(f"ok -- {len(out)} characters returned")
        except translator.TranslationError as exc:
            print(f"FAILED\n    {exc}")
            failures += 1

    # Telegram is optional, so an unset token is not a failure.
    import telegram
    token, chat = telegram.credentials()
    if not token:
        print("Telegram          ... not configured (optional)")
        return failures

    print("Telegram bot      ... ", end="", flush=True)
    try:
        me = telegram.whoami()
        print(f"ok -- @{me.get('username', '?')}")
    except telegram.TelegramError as exc:
        print(f"FAILED\n    {exc}")
        return failures + 1

    if not chat:
        print("Telegram chat id  ... not set")
        print("    Run: python telegram.py --discover")
    else:
        print(f"Telegram chat id  ... {chat}")

    return failures


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")

    check_only = "--check" in sys.argv

    if not check_only:
        print(f"Writing to {ENV}\n")
        lines, values = read_env()
        updates = prompt_all(values)
        if updates:
            write_env(lines, updates)
            print(f"Saved {len(updates)} value(s) to {ENV}\n")
        else:
            print("Nothing changed.\n")

    # Load whatever is now on disk before verifying.
    sys.path.insert(0, str(HERE))
    import fetch_daily_grace as fetcher
    for key in ("GMAIL_ADDRESS", "GMAIL_APP_PASSWORD", "ANTHROPIC_API_KEY",
                "OPENAI_API_KEY", "TRANSLATOR"):
        os.environ.pop(key, None)
    try:
        fetcher.load_env()
    except fetcher.FetchError as exc:
        print(f"{exc}")
        return 1

    print("Checking:\n")
    failures = verify()
    print()
    if failures:
        print(f"{failures} check(s) failed -- see above.")
        return 1
    print("All good. Next: python3 app.py  (the local reading view)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
