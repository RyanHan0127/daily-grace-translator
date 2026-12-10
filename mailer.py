"""Deliver the translated devotional back to the reader's own inbox.

The point of the automatic job is that nothing has to be opened or run in the
morning -- the devotional is simply there, in the language she reads, in the
app she already opens. So delivery is email, to herself.

Dedup lives here too. Every message carries an `X-Daily-Grace: <date>` header,
and `already_sent` looks for it before anything is translated. That makes the
job idempotent: it can run every twenty minutes and send exactly once. It is
also self-healing -- if a send fails, no marker exists, so the next run simply
tries again. No state file to keep in sync or corrupt.
"""

from __future__ import annotations

import imaplib
import os
import re
import smtplib
import ssl
import time
from email.message import EmailMessage
from email.utils import formatdate, make_msgid, parseaddr

import fetch_daily_grace as fetcher
from fetch_daily_grace import FetchError

SMTP_HOST = "smtp.gmail.com"
SMTP_PORT = 465
MARKER_HEADER = "X-Daily-Grace"

# Extra Telegram groups (TELEGRAM_EXTRA_CHATS) keep their own record, so a
# failure in one group is retried without posting twice to the others. A
# separate header name, not a longer value under MARKER_HEADER: IMAP HEADER
# search matches substrings, so "2026-12-10" would find "2026-12-10 <chat>"
# and take an extra group's record for the main group's.
EXTRA_HEADER = "X-Grace-Extra"

MONTHS_RU = {
    1: "января", 2: "февраля", 3: "марта", 4: "апреля", 5: "мая", 6: "июня",
    7: "июля", 8: "августа", 9: "сентября", 10: "октября", 11: "ноября",
    12: "декабря",
}


def pretty_date(date_label: str, code: str) -> str:
    """'2026-10-29' -> '29 октября' for Russian, ISO otherwise."""
    try:
        year, month, day = (int(p) for p in date_label.split("-"))
    except ValueError:
        return date_label
    if code == "ru":
        return f"{day} {MONTHS_RU.get(month, '')}".strip()
    return date_label


def _has_marker(imap, header: str, value: str) -> bool:
    try:
        status, data = imap.search(None, "HEADER", f'"{header}"', f'"{value}"')
    except imaplib.IMAP4.error as exc:
        raise FetchError(f"Could not check for an earlier delivery: {exc}")
    if status != "OK":
        raise FetchError(f"Delivery check failed: {status}")
    return bool(data and data[0].split())


def delivery_status(date_label: str,
                    extra_keys: list[str] = ()) -> tuple[bool, dict[str, bool]]:
    """Which destinations already have this date: (main, {extra key: done}).

    One login for all of them. Every Gmail sign-in from a datacentre IP is a
    small risk to the App Password, so an extra group must not add one.
    """
    imap, _ = fetcher.open_mailbox()
    try:
        main = _has_marker(imap, MARKER_HEADER, date_label)
        extras = {key: _has_marker(imap, EXTRA_HEADER, f"{date_label} {key}")
                  for key in extra_keys}
        return main, extras
    finally:
        try:
            imap.logout()
        except Exception:
            pass


def already_sent(date_label: str) -> bool:
    """Has a translation for this date already been delivered?"""
    return delivery_status(date_label)[0]


MARKER_MAILBOX = "Daily Grace"


def email_disabled() -> bool:
    """DELIVER_TO=none turns email delivery off entirely."""
    return os.environ.get("DELIVER_TO", "").strip().lower() in (
        "none", "off", "no", "disabled"
    )


def mark_delivered(date_label: str, title: str = "",
                   dry_run: bool = False, key: str = "") -> str:
    """Record that this day was delivered, without sending anything.

    When Telegram replaces email there is no sent message to serve as the
    marker, and without a marker every run of the morning would post the
    devotional again. So a one-line record is APPENDed straight into a
    dedicated label in your own mailbox -- it is never transmitted to anyone,
    never reaches an inbox, and arrives already read.

    The alternatives were worse: a state file means a commit to the repository
    every morning, and the Actions cache is evicted after a week, which would
    show up as a duplicate post in a family group.
    """
    address, password = fetcher.load_env()

    record = EmailMessage()
    record["From"] = address
    record["To"] = address
    record["Subject"] = (f"[delivered] {date_label}"
                         + (f" ({key})" if key else "")
                         + (f" - {title}" if title else ""))
    record["Date"] = formatdate(localtime=True)
    record["Message-ID"] = make_msgid(domain="daily-grace.local")
    # `key` names an extra Telegram group; without one this is the main record.
    if key:
        record[EXTRA_HEADER] = f"{date_label} {key}"
    else:
        record[MARKER_HEADER] = date_label
    record.set_content(
        "Delivery record for Daily Grace. Nothing was emailed; this note\n"
        "exists so the job knows this day is done and does not post it twice.\n"
    )

    if dry_run:
        return MARKER_MAILBOX

    try:
        imap = imaplib.IMAP4_SSL("imap.gmail.com", 993)
    except Exception as exc:
        raise FetchError(f"Could not reach imap.gmail.com: {exc}")

    try:
        try:
            imap.login(address, password)
        except imaplib.IMAP4.error as exc:
            detail = exc.args[0] if exc.args else str(exc)
            if isinstance(detail, bytes):
                detail = detail.decode("utf-8", errors="replace")
            raise FetchError(f"Gmail rejected the login: {detail}")

        # CREATE fails harmlessly if the label already exists.
        try:
            imap.create(f'"{MARKER_MAILBOX}"')
        except imaplib.IMAP4.error:
            pass

        status, _ = imap.append(
            f'"{MARKER_MAILBOX}"', r"(\Seen)",
            imaplib.Time2Internaldate(time.time()),
            record.as_bytes(),
        )
        if status != "OK":
            raise FetchError(f"Could not write the delivery record: {status}")
    finally:
        try:
            imap.logout()
        except Exception:
            pass

    return MARKER_MAILBOX


def recipients(default: str) -> list[str]:
    """Who gets the translation.

    DELIVER_TO is a comma- or semicolon-separated list; unset means just the
    mailbox the devotional came from. Addresses are validated here rather than
    at send time, so a typo fails loudly before anything is translated instead
    of quietly mailing a stranger every morning.
    """
    raw = os.environ.get("DELIVER_TO", "").strip()
    if not raw:
        return [default]

    found: list[str] = []
    for part in re.split(r"[,;]", raw):
        candidate = part.strip()
        if not candidate:
            continue
        _, address = parseaddr(candidate)
        if "@" not in address or address.startswith("@") or address.endswith("@"):
            raise FetchError(
                f"DELIVER_TO contains {candidate!r}, which is not an email address."
            )
        if address not in found:
            found.append(address)

    return found or [default]


def mask(address: str) -> str:
    """'someone@gmail.com' -> 's*****e@gmail.com'.

    Scheduled runs log where the devotional went, and on a public repository
    those logs are world-readable. Enough of the address to tell the
    recipients apart, not enough to harvest.
    """
    local, _, domain = address.partition("@")
    if not domain:
        return "***"
    if len(local) <= 2:
        return f"{local[:1]}*@{domain}"
    return f"{local[0]}{'*' * (len(local) - 2)}{local[-1]}@{domain}"


def send(body: str, title: str, date_label: str, code: str,
         dry_run: bool = False) -> tuple[str, list[str]]:
    """Mail `body` to everyone in DELIVER_TO (default: the mailbox itself)."""
    address, password = fetcher.load_env()
    to = recipients(address)

    when = pretty_date(date_label, code)
    subject = f"{title} · {when}" if title else f"Daily Grace · {when}"

    message = EmailMessage()
    message["From"] = address
    message["To"] = ", ".join(to)
    message["Subject"] = subject
    message["Date"] = formatdate(localtime=True)
    message["Message-ID"] = make_msgid(domain="daily-grace.local")
    message[MARKER_HEADER] = date_label
    message.set_content(body, subtype="plain", charset="utf-8")

    if dry_run:
        return subject, to

    try:
        with smtplib.SMTP_SSL(SMTP_HOST, SMTP_PORT,
                              context=ssl.create_default_context()) as server:
            server.login(address, password)
            server.send_message(message)
    except smtplib.SMTPAuthenticationError as exc:
        raise FetchError(
            f"Gmail rejected the SMTP login: {exc.smtp_error.decode('utf-8', 'replace') if isinstance(exc.smtp_error, bytes) else exc.smtp_error}. "
            "The App Password that works for reading mail should also work for "
            "sending it -- check that it was copied in full."
        )
    except (smtplib.SMTPException, OSError) as exc:
        raise FetchError(f"Could not send the email: {exc}")

    return subject, to
