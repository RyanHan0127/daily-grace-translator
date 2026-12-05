"""Where the devotional comes from: the website first, the email as fallback.

The website is the source of truth -- the newsletter is generated from the same
post, and some mornings the email never arrives while the post is up. But the
email path is kept, because it fails for different reasons: a site redesign or
an outage at josephprince.org costs nothing worse than reading the email.

The website counts as failed, and the email is tried, when:

  * the site cannot be reached or refuses the request,
  * the page does not look like a devotional (no title, verse or reference,
    or a body too short to be real) -- i.e. the layout changed, or
  * its newest post is more than a day old. Before the morning's post goes
    up, the newest is yesterday's, which is normal; two days old means the
    site has stopped updating while the email may not have.

And one case where the website works but the email is checked anyway: the
site has not posted today's devotional yet. The family gets it at a fixed
hour, so if the email already carries today's, it is used rather than
making them wait for the site. Both are dated the same way (the devotional's
US date; the email lands mid-morning UTC), so the delivery marker cannot
tell them apart and the same day is never posted twice.

DEVOTIONAL_SOURCE overrides the choice: "website" or "email" uses only that
one, with no fallback. Unset, or "auto", is the behaviour above. It exists so
a bad morning can be steered from GitHub's settings page alone.
"""

from __future__ import annotations

import os
from datetime import datetime, timezone
from typing import Callable

import fetch_daily_grace
import fetch_web
from fetch_daily_grace import FetchError

STALE_AFTER_DAYS = 1


def _quiet(_: str) -> None:
    pass


def mode() -> str:
    value = os.environ.get("DEVOTIONAL_SOURCE", "").strip().lower()
    if value in ("", "auto"):
        return "auto"
    if value in ("website", "web", "site"):
        return "website"
    if value in ("email", "gmail", "mail"):
        return "email"
    raise FetchError(f"DEVOTIONAL_SOURCE={value!r} is not one of auto, "
                     "website, email.")


def _from_website(count: int, today) -> list[dict]:
    messages = fetch_web.fetch_messages(count)
    newest = datetime.strptime(messages[0]["date_label"], "%Y-%m-%d").date()
    age = (today - newest).days
    if age > STALE_AFTER_DAYS:
        raise fetch_web.WebFetchError(
            f"its newest devotional is from {newest}, {age} days ago")
    return messages


def fetch_messages(count: int = 1, log: Callable[[str], None] = _quiet,
                   today=None) -> list[dict]:
    """The newest `count` devotionals, newest first, from the best source.

    Every message has a "source" of "website" or "email". Website messages
    also carry "cleaned": text that is already stripped and must not go
    through the email cleanup again (see daily_grace.cleaned_text).
    """
    chosen = mode()
    today = today or datetime.now(timezone.utc).date()

    if chosen == "email":
        log("source            : email (DEVOTIONAL_SOURCE=email)")
        return _tag(fetch_daily_grace.fetch_messages(count), "email")

    try:
        messages = _from_website(count, today)
    except Exception as exc:
        # Deliberately broad. Any surprise from the website path -- a parse
        # error on a page that changed shape included -- is a reason to try
        # the email, not to lose the morning.
        if chosen == "website":
            raise FetchError(f"Website fetch failed: {exc}") from exc
        reason = str(exc) or type(exc).__name__
        log(f"source            : email (website failed: {reason})")
        try:
            return _tag(fetch_daily_grace.fetch_messages(count), "email")
        except FetchError as email_exc:
            raise FetchError(f"Both sources failed. Website: {reason}. "
                             f"Email: {email_exc}") from email_exc

    newest = messages[0]["date_label"]
    if count == 1 and chosen == "auto" and newest < today.isoformat():
        try:
            emails = fetch_daily_grace.fetch_messages(1)
        except FetchError as exc:
            log(f"source            : website (today's is not posted yet, "
                f"and the email could not be read: {exc})")
            return messages
        if emails[0]["date_label"] > newest:
            log(f"source            : email (the website has not posted "
                f"{emails[0]['date_label']} yet)")
            return _tag(emails, "email")

    log(f"source            : website ({messages[0]['url']})")
    return messages


def _tag(messages: list[dict], name: str) -> list[dict]:
    for message in messages:
        message.setdefault("source", name)
    return messages
