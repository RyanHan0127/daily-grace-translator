# Daily Grace

Fetches the **Daily Grace Inspiration** devotional from josephprince.org,
strips it back to just the devotional, translates it, and delivers it — to
Telegram groups at 06:00 Eastern each morning, each in its own language, by a
Cloudflare Worker; or locally, to a small reading view, a terminal command, or
a Claude Code slash command.

Built because reading a daily devotional in a second language meant copying it
out of Gmail by hand every morning, deleting the ads and footers, and pasting it
into a translator.

```mermaid
flowchart LR
    W["josephprince.org<br/>the post itself"] --> T["Translate<br/>Claude, once per language"]
    T --> M["Telegram groups<br/>06:00 Eastern, each in its language"]
    T <--> C[("Cloudflare KV<br/>delivery records, cache")]
    W --> L["Local tools<br/>reading view · terminal"]
```

The morning delivery is one Cloudflare Worker, in JavaScript
([`cron-trigger/`](cron-trigger/)). The local tools are Python; every core
script there is standard library only. A Claude or OpenAI key needs
one package and is worth having: as of October 2026 Google's free endpoint
answers with HTTP 429, so the keyless path is no longer dependable.

## What it does

- **Reads the website first.** The devotional is posted to
  josephprince.org every day, and the post is the source of truth: some
  mornings the newsletter email never arrives, but the post is still up. The
  post page marks its title, verse and reference, so it needs none of the
  email repairs below. Images and their captions are dropped, and the text
  ends at the book credit. If the site is down, has changed its layout, or has
  not posted for two days — or has not posted today's yet while the email
  already has it — the email is read instead (`source.py`).
- **Delivers itself.** At 06:00 Eastern each morning the translated
  devotional is posted to a Telegram group. Nothing to open. More groups can
  be added, each in its own language — or in the original English, which
  needs no translation at all ([TELEGRAM.md](TELEGRAM.md#more-than-one-group)).
- **Pulls the last 7 days** in one press, newest in the centre and the week
  listed down the side; click any day to read it.
- **Strips the newsletter furniture** from the email fallback — tracking
  links, book promotions,
  the offer blocks, the pastor's sign-off note, unsubscribe footer, and postal
  address. The book credit that closes the devotional is **kept**, and doubles
  as the stopping point: everything below it belongs to the newsletter.
- **Repairs the formatting.** These emails break paragraphs mid-sentence at
  bold spans, and separate paragraphs with a single newline rather than a blank
  line. Both are reconstructed (see [Design notes](#design-notes)).
- **Keeps the author's emphasis.** Bold and italic survive from the email
  through translation to Telegram and the reading view, wrapping the words in
  the target language that carry the emphasis of the English ones.
- **Translates** to Russian by default, or any of eight other languages, with
  **English — original** to skip translation entirely.
- **Caches everything** as plain `.txt` files, keyed by a fingerprint of the
  cleaned English. Re-pressing is instant; tomorrow only tomorrow's devotional
  is translated.
- **Never modifies your mailbox.** IMAP is opened read-only, so nothing is
  marked read, moved, or deleted.

## Automatic delivery

[AUTOMATION.md](AUTOMATION.md) sets it up; [TELEGRAM.md](TELEGRAM.md) covers
the bot and the groups; [AWAY.md](AWAY.md) is the runbook for a morning that
goes wrong.

**At 06:00 Eastern every morning** a Cloudflare Worker reads the devotional
from josephprince.org, translates it once per language with Claude, and posts
it to every Telegram group it is given — `{"Russian": [...], "English":
[...]}` — about a minute later. English groups get the original and cost
nothing. Retries at 06:30 and 07:30 post only to a group that missed out.
Cloudflare's scheduler only speaks UTC, so the Worker fires at both the
winter and the summer UTC times and acts on whichever is 06:00 in New York;
nobody edits anything when the clocks change.

Each group's delivery is recorded in the Worker's storage, so every run and
retry is safe to repeat: a group that already has the day is skipped, and a
group that failed is the only one retried. A status page reports the
configuration and the last run, and a key-protected `/run` page can test the
whole job without posting, or deliver by hand.

It runs on Cloudflare's Free plan. Getting there took three versions — a
Windows scheduled task on a machine that would not wake, then GitHub Actions,
whose scheduled runs started six to ten hours late and once posted at 00:35,
then GitHub triggered on time by the Worker — before the Worker took the
whole job. [cron-trigger/README.md](cron-trigger/README.md) has the
measurements; the earlier versions are in the git history.

## Requirements

- Python 3.9+
- A Claude or OpenAI key, in practice — see below
- Optional, for the local tools only: a Gmail account subscribed to the
  devotional and a Google App Password, so the reading view can fall back to
  the newsletter email when the website cannot be read

The morning delivery needs none of this — see [AUTOMATION.md](AUTOMATION.md).

Optional: Claude Code, if you want the `/daily-grace` command.

## Setup

```bash
git clone https://github.com/RyanHan0127/daily-grace-translator.git
cd daily-grace-translator
./install.sh          # macOS/Linux
```

```powershell
powershell -ExecutionPolicy Bypass -File install.ps1   # Windows
```

Then create your credentials:

1. Enable 2-Step Verification — <https://myaccount.google.com/signinoptions/two-step-verification>
2. Create an App Password — <https://myaccount.google.com/apppasswords>
3. Run the setup helper:

```bash
python3 setup_env.py
```

It prompts for each value, hides the secrets as you type them, writes `.env`
for you, and then actually tries the credentials so you find out immediately
whether they work. Nothing is echoed back and nothing reaches your shell
history. To re-check later without changing anything:

```bash
python3 setup_env.py --check
```

(Editing `.env` by hand works just as well — copy `.env.example` and fill it in.)

If you set a Claude or OpenAI key, install the matching package once — the key
alone is not enough, and the checker will tell you so:

```bash
pip install anthropic     # or: pip install openai
```

An App Password is a single-purpose 16-character key. It is not your Google
password, it only grants mail access, and it can be revoked on its own at any
time. `.env` is gitignored and never leaves your machine.

macOS users: see [SETUP-MAC.md](SETUP-MAC.md) for a step-by-step walkthrough,
including the Gatekeeper warnings that trip up unsigned scripts.

## Usage

Most days you use none of these — the morning job has already delivered.

**Reading view** — the week, in a browser:

```bash
python3 app.py
```

Opens at `http://localhost:8765`. Also reachable at
`http://daily-grace.localhost:8765` in Chrome, Edge, Opera, Brave and Firefox
(not Safari, which defers to the system resolver).

**Terminal** — prints the devotional and copies it:

```bash
python3 daily_grace.py                 # Russian
python3 daily_grace.py -l Korean
python3 daily_grace.py -l English      # no translation, just cleaned
python3 daily_grace.py --fresh         # ignore the cache for today
```

**The morning job**, by hand: the Worker's `/run` page (see [AWAY.md](AWAY.md))
can test it without posting, or deliver now.

**Claude Code**:

```
/daily-grace
/daily-grace spanish
```

### Why the translator matters

Google Translate does not know that English *Psalm 103* is *Псалом 102* in the
Russian Synodal Bible, drifts between formal and informal address inside a
paragraph, and renders "devotional" as *молитва* (prayer).

Set `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` in `.env` and those problems go
away everywhere at once — the reading view, the terminal command, and the
automatic job all pick it up, because the translator is chosen from the
environment rather than wired into each entry point. Whichever key is present
wins; set `TRANSLATOR` to force a particular one, and `CLAUDE_MODEL` to pick a
model (`claude-haiku-5-5` costs a few cents a month and is plenty for this).
All entry points share one cache.

## Project structure

| File | Role |
|---|---|
| `telegram.py` | Posting to a Telegram group, plus chat-id discovery. |
| `setup_env.py` | Fills in `.env` with hidden prompts, then verifies the credentials. |
| `cron-trigger/` | The Cloudflare Worker that does the morning delivery: site → translate → Telegram, at 06:00 Eastern. Its own README lists its files. |
| `AWAY.md` | Runbook for a morning that goes wrong: what to check and how to repair it, all from a phone browser. |
| `app.py` | Local web server. Loopback only; serves one page and one API route. |
| `index.html` | The reading view. |
| `source.py` | Chooses the source: the website, or the email if the website fails. |
| `fetch_web.py` | Reads the devotional from josephprince.org. `python fetch_web.py` prints today's. |
| `fetch_daily_grace.py` | The email fallback: IMAP fetch, MIME walking, HTML→text, emphasis extraction. |
| `daily_grace.py` | Boilerplate stripping, paragraph and emphasis repair, terminal entry point. |
| `translate.py` | Claude / OpenAI / Google backends, the translation brief, language codes. |
| `test_markers.py` | Checks the block-marker round trip. `python test_markers.py`. |
| `test_web.py` | Checks the website reader and the fallback, offline. `python test_web.py`. |
| `store.py` | Where translations live, and the fingerprinted cache. |
| `deliver.py` | Cross-platform clipboard (Win32 API / pbcopy / xclip). |
| `install.sh`, `install.ps1` | Installers. |
| `command-template.md` | Source for the Claude Code slash command. |
| `translations/<lang>/<date>.txt` | Output. Gitignored. |

## Design notes

The interesting problems were not the fetching.

**The website needed none of what follows.** Its post page labels the title,
verse and reference, and every paragraph is a real `<p>`. So website text
skips the email repairs entirely — they would do harm: a paragraph ending
"(John 6:23)" with no full stop would be glued onto the next. Images go, along
with the italic caption paragraph the site puts under them, and the text ends
at the book credit even mid-paragraph. Checked against 27 consecutive posts:
all parse, all end at the credit. The notes below are about the email, which
is now the fallback.

**The email's paragraphs are broken twice over.** Paragraphs are split
mid-sentence wherever a bold span starts — one lands directly after an opening
quotation mark. Elsewhere, real paragraph breaks are marked with a single
newline instead of a blank line, so naive splitting collapses a whole
devotional into one 2,600-character block. The cleaner distinguishes the two: a
line ending mid-sentence is a wrap and gets joined, a line ending in terminal
punctuation ends a paragraph. A trailing colon counts as closing, so section
headers do not swallow the paragraph beneath them.

**The HTML part is better than the plain-text part.** Measured across 30 days,
the HTML gave more paragraphs on 23 days and fewer on none. Extraction falls
back to plain text if the HTML ever yields a suspiciously short result.

**Emphasis survives as Markdown-ish markers**, converted to `<b>`/`<i>` for
Telegram and `<strong>`/`<em>` for the reading view, always after escaping so
the devotional cannot inject markup. Three cases needed handling, and all three
were found by replaying a month rather than reading one email: the scripture
reference and date arrive wrapped end to end in `<strong>`, which every renderer
already styles as a heading, so whole-block emphasis is dropped; an `<em>`
around a bare comma is editor junk that lands against its neighbour as a triple
asterisk, so emphasis containing no letter or digit is dropped; and a block
whose markers do not pair off — in the source or in the model's output — is
rendered plain, because mangled is worse than unformatted.

**Structure is detected on the English, not the translation.** Every devotional
is scripture / reference / date / title / body, but that shape is only reliably
visible before translating — Russian runs longer than English, so
length-based detection mislabels the date as the title. Positions are found in
the source and applied to the translated blocks.

**The cache is keyed by a fingerprint of the cleaned English**, not by date
alone. An earlier version compared paragraph counts, which silently missed edits
*inside* a paragraph and served stale text after the stripping rules changed.

Verified against the last 60 devotionals: zero boilerplate leaks, structure
detected on all 60, zero unjoined fragments, no paragraph over 990 characters.
Re-verified over 30 days after emphasis was added: no unbalanced markers, no
stray triple asterisks, and the book credit present on every one.

## Privacy

- The morning delivery's keys (Claude, the Telegram bot) and the group chat
  ids are secrets on the Cloudflare Worker. Its logs are private to the
  Cloudflare account, and never contain a chat id or the devotional.
- For the local tools, an App Password lives in `.env`, gitignored, and is
  sent only to Gmail. The mailbox is opened **read-only**.
- The web server binds to `127.0.0.1` — unreachable from your network — and
  whitelists exactly two routes, so `.env` cannot be served.
- Devotional text is sent to whichever translator you configure — Anthropic,
  OpenAI, or Google — unless you select English, which sends nothing anywhere.
- Fetched devotionals and translations are gitignored, and the tests use
  made-up text; this repository contains code only and redistributes none of
  the devotional content.

## Notes

The devotional is written and published by Joseph Prince Ministries. This is a
personal reading tool for a devotional you already subscribe to: it reads the
one public page posted each day — two requests per run (the listing and the
post), and a handful of runs a morning — and translates it for a family group. It does not crawl the site, and
this repository does not rehost or republish the devotional.
