"""The autonomous job: fetch, translate, and deliver the devotional.

    python autotranslate.py                 # the real thing
    python autotranslate.py --dry-run       # translate and print, send nothing
    python autotranslate.py --force         # resend even if already delivered
    python autotranslate.py -l Korean

Designed to run unattended on a schedule (see .github/workflows/), so it is
built to be safe to run far more often than the devotional arrives:

  * It checks for an earlier delivery BEFORE translating, so repeat runs cost
    nothing -- no API call, no tokens.
  * The check reads the mailbox rather than a state file, so there is nothing
    to keep in sync, and a failed send simply retries on the next run.
  * It never prints the devotional unless asked, so scheduled logs stay free
    of content.

The devotional is read from josephprince.org, with the newsletter email as
the fallback (source.py). Gmail is still required either way: the delivery
marker lives in the mailbox.

Credentials come from the environment (or a local .env):

    GMAIL_ADDRESS, GMAIL_APP_PASSWORD   required
    ANTHROPIC_API_KEY or OPENAI_API_KEY recommended -- either one works
    TARGET_LANGUAGE                     defaults to Russian
"""

from __future__ import annotations

import argparse
import hashlib
import os
import sys
from datetime import datetime

import daily_grace
import fetch_daily_grace as fetcher
import mailer
import source
import store
import telegram
import translate as translator
from fetch_daily_grace import FetchError


def log(message: str) -> None:
    print(message, flush=True)


def now_in(zone: str) -> datetime:
    """The wall-clock time in `zone`. A function so tests can stand in a clock."""
    from zoneinfo import ZoneInfo   # imported here: only runs that set a window need tzdata
    return datetime.now(ZoneInfo(zone))


def too_early() -> str:
    """Why delivery must wait, or "" if it may go ahead.

    DELIVER_NOT_BEFORE="06:00 America/New_York" holds a run back until that
    time on the family's clock. The workflow sets it for GitHub's own
    `schedule:` runs, which start hours late: a slot meant for the evening
    can drift past midnight, after the website has posted the next day's
    devotional, and deliver it at 00:35. The Cloudflare Worker dispatches at
    06:00 and passes; a manual run is not held back.
    """
    spec = os.environ.get("DELIVER_NOT_BEFORE", "").strip()
    if not spec:
        return ""
    hhmm, _, zone = spec.partition(" ")
    try:
        hour, minute = (int(x) for x in hhmm.split(":"))
        now = now_in(zone.strip())
    except Exception:
        raise FetchError(f"DELIVER_NOT_BEFORE={spec!r} is not like "
                         '"06:00 America/New_York".')
    if (now.hour, now.minute) < (hour, minute):
        return (f"it is {now:%H:%M} in {zone.strip()}; deliveries start at "
                f"{hour:02d}:{minute:02d}")
    return ""


def extra_destinations(default_code: str) -> list[dict]:
    """The groups after the first in TELEGRAM_CHAT_ID, each with the key its
    delivery record is filed under. A group with no language prefix gets
    `default_code` (TARGET_LANGUAGE).

    The key is a hash, not the chat id: it lands in the mailbox and, with the
    language, in the public run log, and neither needs the id itself.
    """
    destinations = []
    for position, (language, chat) in enumerate(telegram.extra_chats(), start=1):
        code = translator.normalize_lang(language) if language else default_code
        digest = hashlib.sha256(f"{code}|{chat}".encode()).hexdigest()[:10]
        destinations.append({
            "code": code,
            "chat": chat,
            "key": f"chat{digest}",
            "label": f"group {position + 1} ({code})",
        })
    return destinations


def render(cleaned: str, code: str, message: dict) -> tuple[str, str, str]:
    """(text, title, backend) for one language, reusing a cached translation.

    English is the cleaned original itself: translate() hands it back without
    a network call, so an English group costs no model tokens.
    """
    date_label = message["date_label"]
    digest = store.fingerprint(cleaned)
    text = store.read(date_label, code, digest)
    if text:
        backend = "cached"
    else:
        text, backend = translator.translate(cleaned, code)
        text = daily_grace.balance_translation(text)
        store.write(date_label, code, text, digest)

    parts = daily_grace.split_blocks(cleaned)
    out = daily_grace.split_blocks(text)
    if len(out) != len(parts):
        log(f"warning           : {len(parts)} paragraphs in, {len(out)} out "
            f"for {code} -- the reading view will fall back to plain paragraphs")

    title = ""
    if daily_grace.heading_count(parts) == 4 and len(out) == len(parts):
        title = out[3]
    if not title:
        subject = message.get("subject", "")
        _, sep, tail = subject.partition(":")
        title = (tail if sep else subject).strip()
    return text, title, backend


def deliver_main(cleaned: str, code: str, message: dict, dry_run: bool,
                 show: bool, skip_telegram: bool) -> None:
    """The main group (first in TELEGRAM_CHAT_ID) and email, then the main
    record."""
    date_label = message["date_label"]
    translated, title, backend = render(cleaned, code, message)
    log(f"translated        : -> {code} via {backend}")

    # Telegram first, then email.
    #
    # The sent email IS the delivery marker, so it has to be written last. If
    # Telegram fails and we emailed anyway, the marker would exist and the
    # group would silently never get that day. Failing before the email keeps
    # one source of truth: no marker means nothing was delivered, so the next
    # run retries both.
    #
    # The cost is that a Telegram outage also holds up the email. Use
    # --skip-telegram to deliver by email alone if that ever happens.
    if skip_telegram:
        log("telegram          : skipped (--skip-telegram)")
    elif telegram.configured():
        count = telegram.post(translated, title, dry_run=dry_run)
        verb = "would post" if dry_run else "posted"
        log(f"telegram          : {verb} {count} message(s)")
    else:
        log("telegram          : not configured, skipping")

    if mailer.email_disabled():
        # Telegram is the delivery; the marker still has to be written or
        # every run this morning would post the devotional again.
        where = mailer.mark_delivered(date_label, title, dry_run=dry_run)
        verb = "would record" if dry_run else "recorded"
        log("email             : off (DELIVER_TO=none)")
        log(f"marker            : {verb} in the {where!r} label")
    else:
        subject, to = mailer.send(translated, title, date_label, code,
                                  dry_run=dry_run)
        # Masked: logs are readable by anyone who can see the repository.
        log(f"recipients        : {', '.join(mailer.mask(a) for a in to)}")
        log(f"{'would send' if dry_run else 'sent'}        : {subject!r}")

    if show or dry_run:
        log("")
        log(translated)


def deliver_extra(dest: dict, cleaned: str, message: dict,
                  dry_run: bool) -> None:
    """One extra group: post in its language, then file its own record."""
    text, title, backend = render(cleaned, dest["code"], message)
    count = telegram.post(text, title, dry_run=dry_run, chat=dest["chat"])
    mailer.mark_delivered(message["date_label"], title, dry_run=dry_run,
                          key=dest["key"])
    verb = "would post" if dry_run else "posted"
    log(f"{dest['label']:<18}: {verb} {count} message(s) via {backend}, "
        f"{'would record' if dry_run else 'recorded'}")


def run(language: str, dry_run: bool, force: bool, show: bool,
        skip_telegram: bool = False) -> int:
    code = translator.normalize_lang(language)

    # Load .env before inspecting any of it -- the checks below read settings
    # that live there, and nothing has populated the environment yet.
    fetcher.load_env()

    # Refuse to run with every channel switched off. Otherwise the job would
    # translate, deliver to nobody, and still record the day as done -- so
    # the devotional would be lost silently, and turning a channel back on
    # tomorrow would not recover today. Fail before spending anything.
    telegram_off = skip_telegram or not telegram.configured()
    if mailer.email_disabled() and telegram_off:
        reason = ("--skip-telegram was passed" if skip_telegram
                  else "TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is not set")
        raise FetchError(
            "Nothing would be delivered: email is off (DELIVER_TO=none) and "
            f"Telegram is unavailable ({reason}). Set a Telegram chat id, or "
            "put an address back in DELIVER_TO."
        )

    # Read before fetching, so a malformed TELEGRAM_CHAT_ID fails at once.
    # A language prefix on the first group overrides TARGET_LANGUAGE for it.
    default_code = code
    if not skip_telegram and telegram.main_language():
        code = translator.normalize_lang(telegram.main_language())
    extras = [] if skip_telegram else extra_destinations(default_code)

    # Not before the morning slot, however late GitHub ran this. Checked
    # before fetching, so a held-back run costs nothing. --force overrides.
    waiting = too_early()
    if waiting and not force:
        log(f"too early         : {waiting} -- nothing to do")
        return 0

    # 1. What is the newest devotional? The website first, the email if the
    #    website cannot be read (see source.py).
    messages = source.fetch_messages(1, log=log)
    message = messages[0]
    date_label = message["date_label"]
    log(f"newest devotional : {date_label}")

    # 2. Already delivered -- and to which groups? One mailbox check covers
    #    all of them, before anything is spent on translation.
    if force:
        log("forced            : skipping the delivery check")
        main_due, extras_due = True, extras
    else:
        main_done, extras_done = mailer.delivery_status(
            date_label, [d["key"] for d in extras])
        main_due = not main_done
        extras_due = [d for d in extras if not extras_done[d["key"]]]
        if not main_due and not extras_due:
            log("already delivered: nothing to do")
            return 0
        pending = (["main"] if main_due else []) + [d["label"] for d in extras_due]
        log(f"not yet delivered : {', '.join(pending)}")

    # 3. Strip it back to the devotional itself. Website text arrives clean.
    cleaned = daily_grace.cleaned_text(message)
    source_blocks = len(daily_grace.split_blocks(cleaned))
    log(f"cleaned           : {len(cleaned)} chars, {source_blocks} paragraphs")
    if len(cleaned) < 500:
        log("warning           : that is suspiciously short; the "
            f"{message.get('source', 'email')} layout may have changed")

    # 4. Translate and deliver, one destination at a time. Each records its
    #    own delivery, so a failure in one group is retried by the next run
    #    without posting twice to a group that already has it.
    failed: list[str] = []
    if main_due:
        try:
            deliver_main(cleaned, code, message, dry_run, show, skip_telegram)
        except (translator.TranslationError, telegram.TelegramError,
                FetchError) as exc:
            log(f"ERROR (main)      : {exc}")
            failed.append("main")
    for dest in extras_due:
        try:
            deliver_extra(dest, cleaned, message, dry_run)
        except (translator.TranslationError, telegram.TelegramError,
                FetchError) as exc:
            log(f"ERROR ({dest['label']}): {exc}")
            failed.append(dest["label"])

    if failed:
        log(f"not delivered     : {', '.join(failed)} -- the next run retries "
            "only these")
        return 1
    return 0


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("-l", "--language",
                        default=os.environ.get("TARGET_LANGUAGE") or "Russian")
    parser.add_argument("--dry-run", action="store_true",
                        help="Translate and print, but send no email.")
    parser.add_argument("--force", action="store_true",
                        help="Send even if this date was already delivered.")
    parser.add_argument("--show", action="store_true",
                        help="Print the translation as well as sending it.")
    parser.add_argument("--skip-telegram", action="store_true",
                        help="Email only; do not post to Telegram.")
    args = parser.parse_args()

    try:
        return run(args.language, args.dry_run, args.force, args.show,
                   args.skip_telegram)
    except FetchError as exc:
        log(f"ERROR: {exc}")
        return 1
    except translator.TranslationError as exc:
        log(f"ERROR: translation failed: {exc}")
        return 1
    except telegram.TelegramError as exc:
        log(f"ERROR: telegram: {exc}")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
