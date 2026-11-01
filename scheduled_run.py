"""Entry point for the Windows scheduled task. Not meant to be run by hand.

Task Scheduler launches this with pythonw.exe so that nothing flashes on
screen at two in the morning. pythonw has no console, which means sys.stdout
is None and the first print() would raise -- so output is redirected to a log
file before autotranslate is imported, and the log is the only record of what
happened.

The job itself is unchanged: same arguments as a bare `python autotranslate.py`,
so the delivery marker still makes repeat runs free.
"""

from __future__ import annotations

import ctypes
import datetime
import os
import sys
import traceback
from pathlib import Path

HERE = Path(__file__).resolve().parent
LOGS = HERE / "logs"
KEEP_MONTHS = 6

ES_CONTINUOUS = 0x80000000
ES_SYSTEM_REQUIRED = 0x00000001


def keep_awake(on: bool) -> None:
    """Hold the machine awake for as long as the job is working.

    The task wakes the machine from sleep, and Windows puts an unattended
    machine back to sleep two minutes later -- counting idle time, not
    whether anything is still running. A full run with an uncached
    translation measures around fifty seconds, most of it spent waiting on
    the network, so the margin is thinner than it looks: sleeping mid-run
    kills the connections and loses the morning to a retry.

    A system power request pauses that timer, and is dropped when cleared or
    when this process exits -- so a crash cannot leave the machine awake.
    Nothing here blocks a deliberate sleep; only the idle timer is held off.
    """
    try:
        ctypes.windll.kernel32.SetThreadExecutionState(
            ES_CONTINUOUS | (ES_SYSTEM_REQUIRED if on else 0)
        )
    except (AttributeError, OSError):
        pass        # not Windows, or unavailable -- the job still runs


def prune() -> None:
    """Keep the last few monthly logs; this runs unattended for years."""
    files = sorted(LOGS.glob("[0-9][0-9][0-9][0-9]-[0-9][0-9].log"))
    for old in files[:-KEEP_MONTHS]:
        try:
            old.unlink()
        except OSError:
            pass


def main() -> int:
    os.chdir(HERE)
    sys.path.insert(0, str(HERE))
    LOGS.mkdir(exist_ok=True)

    started = datetime.datetime.now()
    logfile = LOGS / f"{started:%Y-%m}.log"

    with logfile.open("a", encoding="utf-8") as out:
        sys.stdout = out
        sys.stderr = out
        print(f"\n=== {started:%Y-%m-%d %H:%M:%S} local ===")
        keep_awake(True)
        try:
            # Same defaults as running the script with no arguments.
            sys.argv = ["autotranslate.py"]
            import autotranslate
            code = autotranslate.main()
        except Exception:
            # Anything autotranslate did not already turn into a tidy error --
            # a dropped connection on wake, say. Nobody is watching, so the
            # traceback has to survive in the log.
            traceback.print_exc()
            code = 1
        finally:
            keep_awake(False)
        took = (datetime.datetime.now() - started).total_seconds()
        print(f"--- exit {code} after {took:.0f}s ---")
        prune()
        return code


if __name__ == "__main__":
    raise SystemExit(main())
