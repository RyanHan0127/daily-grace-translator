"""Checks on delivering to more than one Telegram group. Run: python test_delivery.py

No framework and no network. Gmail, Telegram, the website and the model are
replaced with recorders, so what is checked is the job's own bookkeeping: who
gets posted to, in which language, what gets recorded as delivered, and what
reaches the (public) log.
"""

from __future__ import annotations

import os
import sys

os.environ.update({
    "GMAIL_ADDRESS": "me@example.com", "GMAIL_APP_PASSWORD": "x",
    "DELIVER_TO": "none", "TELEGRAM_BOT_TOKEN": "123:abc",
    "TELEGRAM_CHAT_ID": "-4000000001",
})

import autotranslate  # noqa: E402
import mailer  # noqa: E402
import source  # noqa: E402
import store  # noqa: E402
import telegram  # noqa: E402
import translate as translator  # noqa: E402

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


ENGLISH = "\n\n".join([
    "“A made-up verse for testing.”", "Psalm 1:3", "Dec 10, 2026",
    "A Made-Up Title", "The first paragraph.", "The second paragraph.",
    "This devotional is adapted from the book *A Made-Up Book*.",
])
MAIN_CHAT = "-4000000001"
EXTRA_CHAT = "-1009999999999"

print("parsing TELEGRAM_CHAT_ID")


def parse(value):
    os.environ["TELEGRAM_CHAT_ID"] = value
    try:
        return (telegram.chats(), telegram.credentials()[1],
                telegram.extra_chats())
    except telegram.TelegramError as exc:
        return f"error: {exc}"
    finally:
        os.environ["TELEGRAM_CHAT_ID"] = MAIN_CHAT


def error(value):
    got = parse(value)
    return got if isinstance(got, str) else "no error"


JSON = f"""{{
  "Russian": ["{MAIN_CHAT}"],
  "English": ["{EXTRA_CHAT}"]
}}"""

check("today's single plain id still works, as the main group",
      parse(MAIN_CHAT), ([("", MAIN_CHAT)], MAIN_CHAT, []))
check("unset means no groups", parse(""), ([], "", []))
check("JSON grouped by language; the first chat is the main group",
      parse(JSON), ([("Russian", MAIN_CHAT), ("English", EXTRA_CHAT)],
                    MAIN_CHAT, [("English", EXTRA_CHAT)]))
check("several chats per language, numbers or strings, one-line JSON",
      parse(f'{{"Russian": [{MAIN_CHAT}, "-222"], "English": "-333", '
            f'"Korean": ["@somechannel"]}}')[0],
      [("Russian", MAIN_CHAT), ("Russian", "-222"), ("English", "-333"),
       ("Korean", "@somechannel")])
check("a plain JSON list is the default language, English",
      parse(f'["{EXTRA_CHAT}", "-222"]')[0],
      [("English", EXTRA_CHAT), ("English", "-222")])

bad = error('{"Russian": ["-418"], "English": ["-100123" "-100456"]}')
check("broken JSON says where, not what",
      bad.startswith("error:") and "line 1" in bad and "-100" not in bad, True)
bad = error(f'{{"Russian": ["{MAIN_CHAT}"], "Korean": ["{MAIN_CHAT}x"]}}')
check("a bad id is named by language and position",
      "1st entry under \"Korean\"" in bad, True)
check("... and is not echoed", MAIN_CHAT in bad, False)
check("the same chat in two languages is refused",
      "more than once" in error(f'{{"Russian": ["{MAIN_CHAT}"], '
                                f'"English": ["{MAIN_CHAT}"]}}'), True)
check("an empty language is refused",
      "no chat ids" in error('{"Russian": ["-418"], "English": []}'), True)
check("JSON that is neither object nor list is refused",
      error('"-418"').startswith("error:"), True)
check("a non-JSON value that is not an id points to the JSON form",
      "use JSON" in error(f"{MAIN_CHAT}, English:{EXTRA_CHAT}"), True)

print("record headers")
check("extra records use their own header",
      mailer.EXTRA_HEADER.lower().startswith(mailer.MARKER_HEADER.lower()),
      False)

# ---------------------------------------------------------------------------
# The job, with everything outside it recorded instead of called.
# ---------------------------------------------------------------------------

posts, records, translations, logged = [], [], [], []
state = {"done_main": False, "done_extra": set(), "fail_chat": None}


def fake_fetch(count, log=print, today=None):
    return [{"date_label": "2026-12-10", "source": "website", "url": "u",
             "subject": "Daily Grace Inspiration: A Made-Up Title",
             "body": ENGLISH, "cleaned": ENGLISH}]


def fake_status(date_label, keys=()):
    return state["done_main"], {k: k in state["done_extra"] for k in keys}


def fake_mark(date_label, title="", dry_run=False, key=""):
    records.append(key or "main")
    return "Daily Grace"


def fake_post(text, title="", dry_run=False, chat=None):
    target = chat or telegram.credentials()[1]
    if target == state["fail_chat"]:
        raise telegram.TelegramError("Telegram said: Forbidden")
    posts.append((target, title, text.split("\n\n")[-2]))
    return 1


real_translate = translator.translate


def fake_translate(text, target, **kwargs):
    if translator.normalize_lang(target) == "en":
        return real_translate(text, target)     # the real no-network path
    translations.append(target)
    return "\n\n".join("RU " + b for b in text.split("\n\n")), "stub"


source.fetch_messages = fake_fetch
mailer.delivery_status = fake_status
mailer.mark_delivered = fake_mark
telegram.post = fake_post
translator.translate = fake_translate
store.read = lambda *a: None
store.write = lambda *a, **k: None
autotranslate.log = logged.append


def job(chats=JSON, done_main=False,
        done_extra=(), fail_chat=None, force=False):
    posts.clear(); records.clear(); translations.clear(); logged.clear()
    state.update(done_main=done_main, fail_chat=fail_chat)
    os.environ["TELEGRAM_CHAT_ID"] = chats
    try:
        dests = autotranslate.extra_destinations("ru")
        state["done_extra"] = {d["key"] for d in dests} if done_extra else set()
        return autotranslate.run("Russian", dry_run=False, force=force,
                                 show=False)
    finally:
        os.environ["TELEGRAM_CHAT_ID"] = MAIN_CHAT


print("delivery")
rc = job()
check("a fresh morning posts to both groups", sorted(p[0] for p in posts),
      sorted([MAIN_CHAT, EXTRA_CHAT]))
by_chat = {p[0]: p for p in posts}
check("the main group gets Russian", by_chat[MAIN_CHAT][2].startswith("RU "),
      True)
check("the extra group gets the English original, untranslated",
      by_chat[EXTRA_CHAT][2], "The second paragraph.")
check("English costs no model call", translations, ["ru"])
check("the English title is bolded from the English text",
      by_chat[EXTRA_CHAT][1], "A Made-Up Title")
check("each group gets its own record", records[0], "main")
check("... the extra's keyed by a hash, not the chat id",
      records[1].startswith("chat") and EXTRA_CHAT not in records[1], True)
check("exit code 0", rc, 0)
check("no chat id in the log",
      any(EXTRA_CHAT in line or MAIN_CHAT in line for line in logged), False)

rc = job(done_main=True)
check("main already done -> only the extra group is posted",
      [p[0] for p in posts], [EXTRA_CHAT])
check("... and nothing is translated", translations, [])
check("... and only its record is written", [r == "main" for r in records],
      [False])

rc = job(done_main=True, done_extra=True)
check("both done -> nothing posted, nothing recorded, exit 0",
      (posts, records, rc), ([], [], 0))
check("... and the log says so", "already delivered: nothing to do" in logged,
      True)

rc = job(fail_chat=EXTRA_CHAT)
check("the extra group failing does not stop the main group",
      [p[0] for p in posts], [MAIN_CHAT])
check("... the main group is still recorded, the extra is not",
      records, ["main"])
check("... and the run fails so the retry picks it up", rc, 1)

rc = job(fail_chat=MAIN_CHAT)
check("the main group failing does not stop the extra group",
      [p[0] for p in posts], [EXTRA_CHAT])
check("... only the extra is recorded", [r == "main" for r in records], [False])
check("... exit 1", rc, 1)

rc = job(chats=MAIN_CHAT)
check("with one group the job is what it was",
      ([p[0] for p in posts], records, rc), ([MAIN_CHAT], ["main"], 0))

rc = job(chats=f'{{"Russian": ["{MAIN_CHAT}"], "English": ["{EXTRA_CHAT}"], '
               '"Korean": ["-1008888888888"]}')
check("a third group in another language is translated for it",
      sorted(translations), ["ko", "ru"])
check("... and posted", len(posts), 3)

rc = job(chats=f"{MAIN_CHAT}, -1007777777777")
check("old comma form: every group gets TARGET_LANGUAGE",
      [p[2].startswith("RU ") for p in posts], [True, True])

rc = job(chats=f'{{"English": ["{MAIN_CHAT}"]}}')
check("the main group's language overrides TARGET_LANGUAGE",
      (posts[0][2], translations), ("The second paragraph.", []))

posts.clear(); records.clear()
os.environ["TELEGRAM_CHAT_ID"] = f'{{"Russian": ["{MAIN_CHAT}"], "Korean": ["-5x"]}}'
try:
    autotranslate.run("Russian", dry_run=False, force=False, show=False)
    outcome = "ran"
except telegram.TelegramError as exc:
    outcome = '"Korean"' in str(exc) and "-5x" not in str(exc)
finally:
    os.environ["TELEGRAM_CHAT_ID"] = MAIN_CHAT
check("a malformed list fails with a clear error, before anything is posted",
      (outcome, posts, records), (True, [], []))

rc = job(done_main=True, done_extra=True, force=True)
check("--force redelivers everywhere", len(posts), 2)

print("not before 06:00")
from datetime import datetime as _dt  # noqa: E402
real_now_in = autotranslate.now_in


def at(hour, minute):
    autotranslate.now_in = lambda zone: _dt(2026, 12, 10, hour, minute)


os.environ["DELIVER_NOT_BEFORE"] = "06:00 America/New_York"
try:
    at(0, 35)
    rc = job()
    check("a late backup run at 00:35 posts nothing and records nothing",
          (posts, records, rc), ([], [], 0))
    check("... and says why", any(line.startswith("too early") and "00:35" in line
                                  for line in logged), True)
    at(5, 59)
    rc = job()
    check("05:59 is still too early", posts, [])
    at(6, 0)
    rc = job()
    check("06:00 delivers to both groups", len(posts), 2)
    at(0, 35)
    rc = job(force=True)
    check("--force overrides the window", len(posts), 2)
    os.environ["DELIVER_NOT_BEFORE"] = "six o'clock"
    posts.clear()
    try:
        autotranslate.run("Russian", dry_run=False, force=False, show=False)
        outcome = "ran"
    except autotranslate.FetchError as exc:
        outcome = "not like" in str(exc)
    check("a malformed window is refused before anything is posted",
          (outcome, posts), (True, []))
finally:
    os.environ.pop("DELIVER_NOT_BEFORE", None)
    autotranslate.now_in = real_now_in

at_unset = job()
check("with no window set (Worker and manual runs) it delivers any time",
      len(posts), 2)
check("the real clock reads New York time",
      real_now_in("America/New_York").tzinfo is not None, True)

print()
print(f"{ok} passed, {fails} failed")
sys.exit(1 if fails else 0)
