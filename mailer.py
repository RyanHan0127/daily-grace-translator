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
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formatdate, make_msgid

import fetch_daily_grace as fetcher
from fetch_daily_grace import FetchError

SMTP_HOST = "smtp.gmail.com"
SMTP_PORT = 465
MARKER_HEADER = "X-Daily-Grace"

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


def already_sent(date_label: str) -> bool:
    """Has a translation for this date already been delivered?"""
    imap, _ = fetcher.open_mailbox()
    try:
        try:
            status, data = imap.search(
                None, "HEADER", f'"{MARKER_HEADER}"', f'"{date_label}"'
            )
        except imaplib.IMAP4.error as exc:
            raise FetchError(f"Could not check for an earlier delivery: {exc}")
        if status != "OK":
            raise FetchError(f"Delivery check failed: {status}")
        return bool(data and data[0].split())
    finally:
        try:
            imap.logout()
        except Exception:
            pass


def send(body: str, title: str, date_label: str, code: str,
         dry_run: bool = False) -> str:
    """Mail `body` to the account that received the devotional."""
    address, password = fetcher.load_env()

    when = pretty_date(date_label, code)
    subject = f"{title} · {when}" if title else f"Daily Grace · {when}"

    message = EmailMessage()
    message["From"] = address
    message["To"] = address
    message["Subject"] = subject
    message["Date"] = formatdate(localtime=True)
    message["Message-ID"] = make_msgid(domain="daily-grace.local")
    message[MARKER_HEADER] = date_label
    message.set_content(body, subtype="plain", charset="utf-8")

    if dry_run:
        return subject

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

    return subject
