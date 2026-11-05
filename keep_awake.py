"""Hold the machine awake through the small hours, because it cannot be woken.

This board ignores every wake alarm it is offered. Windows arms one correctly
-- `powercfg /waketimers` names the task and the minute -- and nothing
happens; the firmware's own Resume by Alarm does nothing either; and BIOS F17
behaves exactly as F4 did. Five mornings and three controlled tests, all the
same: the machine sleeps straight through 01:30 and the devotional waits until
somebody touches the keyboard, which is how a family group ended up reading it
at nine in the morning.

So stop trying to wake it, and keep it from sleeping instead. A system power
request holds off Windows' idle timer from the evening until the devotional
has been delivered, then releases it so the machine sleeps for what is left of
the night -- typically a couple of hours later than it otherwise would.

Two things this deliberately does not do. It cannot defeat a deliberate sleep,
so choosing Sleep from the Start menu at bedtime still defeats it: the habit
to drop is sleeping the machine by hand, because this hands it back the moment
the work is done. And it never touches the mailbox -- it watches the job's own
log file, because polling Gmail every minute all night is the traffic that got
an App Password revoked once already.

Run by the "Daily Grace keep awake" task: daily in the evening, and again on
resume and at logon, so any evening use re-establishes the hold.
"""

from __future__ import annotations

import datetime
import re
import sys
import time
from pathlib import Path

# The power request already lives with the delivery entry point, which has
# used it since the first local run. One copy is enough.
from scheduled_run import keep_awake

HERE = Path(__file__).resolve().parent
LOGS = HERE / "logs"
LOGFILE = LOGS / "keep-awake.log"

START_HOUR = 21              # begin holding, if the machine is awake to hear it
DEADLINE = (2, 30)           # release regardless, delivered or not
POLL_SECONDS = 60
KEEP_LINES = 2000

BLOCK = re.compile(r"^=== (\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}) local ===$")


def log(message: str) -> None:
    print(f"{datetime.datetime.now():%Y-%m-%d %H:%M:%S}  {message}", flush=True)


def window(now: datetime.datetime):
    """The (start, deadline) pair for the night `now` falls in, or None.

    The window straddles midnight, so an evening run and a small-hours run
    have to agree about which night they belong to -- otherwise a run at one
    in the morning would look back at an evening that has not happened yet.
    """
    deadline_today = now.replace(hour=DEADLINE[0], minute=DEADLINE[1],
                                 second=0, microsecond=0)
    if now.hour >= START_HOUR:
        start = now.replace(hour=START_HOUR, minute=0, second=0, microsecond=0)
        return start, deadline_today + datetime.timedelta(days=1)
    if now < deadline_today:
        start = (now - datetime.timedelta(days=1)).replace(
            hour=START_HOUR, minute=0, second=0, microsecond=0)
        return start, deadline_today
    return None


def delivered_since(moment: datetime.datetime) -> bool:
    """Did a run log a Telegram post after `moment`?

    Two monthly files, because a night that begins on the 31st ends in the
    next month's log.
    """
    header = None
    for path in sorted(LOGS.glob("[0-9][0-9][0-9][0-9]-[0-9][0-9].log"))[-2:]:
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        for line in text.splitlines():
            found = BLOCK.match(line.strip())
            if found:
                try:
                    header = datetime.datetime.strptime(found.group(1),
                                                        "%Y-%m-%d %H:%M:%S")
                except ValueError:
                    header = None
            elif header and header >= moment and "posted" in line:
                return True
    return False


def trim() -> None:
    """This appends every night for years; keep it to a readable size."""
    try:
        lines = LOGFILE.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return
    if len(lines) > KEEP_LINES:
        LOGFILE.write_text("\n".join(lines[-KEEP_LINES:]) + "\n",
                           encoding="utf-8")


def main() -> int:
    LOGS.mkdir(exist_ok=True)
    trim()

    # pythonw has no console, so sys.stdout is None and the first print()
    # would raise. Redirect before logging anything.
    with LOGFILE.open("a", encoding="utf-8") as out:
        sys.stdout = sys.stderr = out

        span = window(datetime.datetime.now())
        if span is None:
            log("outside the window; nothing to do")
            return 0
        start, deadline = span

        if delivered_since(start):
            log("already delivered tonight; nothing to do")
            return 0

        log(f"holding awake until delivery, or {deadline:%H:%M} at the latest")
        keep_awake(True)
        try:
            while True:
                time.sleep(POLL_SECONDS)
                if delivered_since(start):
                    log("delivered; releasing the hold")
                    return 0
                if datetime.datetime.now() >= deadline:
                    log("deadline passed with nothing delivered; releasing")
                    return 0
        finally:
            keep_awake(False)


if __name__ == "__main__":
    raise SystemExit(main())
