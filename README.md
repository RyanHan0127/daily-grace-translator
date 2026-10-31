# Daily Grace

Fetches the **Daily Grace Inspiration** devotional email, strips it back to just
the devotional, translates it, and hands it to you as clean text — in a small
local web app, a terminal command, or a Claude Code slash command.

Built because reading a daily devotional in a second language meant copying it
out of Gmail by hand every morning, deleting the ads and footers, and pasting it
into a translator.

```mermaid
flowchart LR
    G["Gmail<br/>IMAP, read-only"] --> S["Strip<br/>promos, notes, footers"]
    S --> R["Repair<br/>paragraph breaks"]
    R --> T["Translate<br/>Claude · ChatGPT · Google"]
    T --> O["Text file<br/>+ clipboard"]
    T --> M["Your inbox<br/>automatically, each morning"]
    T <--> C[("Cached<br/>translations")]
```

**No API keys required, and nothing to install.** Every core script is Python
standard library only. Supplying a Claude or OpenAI key is optional — it buys
better translation and needs one package — but the whole thing works without
one.

## What it does

- **Pulls the last 7 days** of devotionals in one press, newest in the centre and
  the week listed down the side; click any day to read it.
- **Strips the newsletter furniture** — tracking links, book promotions,
  "Today's Offer", the pastor's sign-off note, the source-book credit,
  unsubscribe footer, and postal address.
- **Repairs the formatting.** These emails break paragraphs mid-sentence at bold
  spans, and separate paragraphs with a single newline rather than a blank line.
  Both are reconstructed (see [Design notes](#design-notes)).
- **Translates** to Russian by default, or any of eight other languages, with
  **English — original** to skip translation entirely.
- **Caches everything** as plain `.txt` files. Re-pressing is instant; tomorrow
  only tomorrow's devotional is translated.
- **Never modifies your mailbox.** IMAP is opened read-only, so nothing is
  marked read, moved, or deleted.

## Automatic delivery

The app above still asks you to open it. [AUTOMATION.md](AUTOMATION.md) sets up
the version that doesn't: a scheduled job that watches for the devotional and
**mails the translation back to your own inbox**, so it is waiting on your
phone before you open a laptop.

It can also post to a **Telegram group** — see [TELEGRAM.md](TELEGRAM.md) —
so a family chat gets the devotional without anyone opening email at all. Set
`DELIVER_TO=none` and Telegram becomes the only delivery; the job then files
its "already done today" record into a label in your own mailbox rather than
sending anything.

Two triggers run it, and either is enough. A **scheduled task on your own
machine** is the punctual one; **GitHub Actions** is the backup covering a
morning the machine is off. Each asks, every few minutes through the morning,
whether a new devotional has arrived and whether it has already been
delivered. If the answers are yes and no, it translates and delivers;
otherwise it exits having done nothing.

GitHub is the backup rather than the primary because its cron is not punctual
— measured at 4, 6 and 21 hours late on the first three mornings, with the
whole morning's attempts failing together rather than independently.
[AUTOMATION.md](AUTOMATION.md) has the numbers and the reasoning.

There is no state file. The job marks each message it sends with an
`X-Daily-Grace: <date>` header and searches the mailbox for that marker before
doing any work. That makes it idempotent — safe to run every twenty minutes,
sends exactly once — and self-healing, because a failed send leaves no marker
and the next run simply retries.

## Requirements

- Python 3.9+
- A Gmail account that receives the devotional
- A Google App Password (2-Step Verification must be on)

Optional: Claude Code, if you want the `/daily-grace` command and its better
translation quality.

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

**Web app** — the main way to use it:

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

**Claude Code** — slower, but noticeably better translation:

```
/daily-grace
/daily-grace spanish
```

Google Translate does not know that English *Psalm 103* is *Псалом 102* in the
Russian Synodal Bible, drifts between formal and informal address inside a
paragraph, and renders "devotional" as *молитва* (prayer).

Set `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` in `.env` and those problems go
away everywhere at once — the web app, the terminal command, and the automatic
job all pick it up, because the translator is chosen from the environment
rather than wired into each entry point. Whichever key is present wins; set
`TRANSLATOR` to force a particular one. All entry points share one cache.

## Project structure

| File | Role |
|---|---|
| `autotranslate.py` | The autonomous job: fetch → dedup → clean → translate → mail. |
| `mailer.py` | SMTP delivery and the dedup marker search. |
| `telegram.py` | Posting to a Telegram group, plus chat-id discovery. |
| `setup_env.py` | Fills in `.env` with hidden prompts, then verifies the credentials. |
| `.github/workflows/` | The backup schedule, on GitHub Actions. |
| `install_task.ps1` | Registers the punctual Windows scheduled task. |
| `scheduled_run.py` | What that task runs: logs to a file, since there is no console. |
| `app.py` | Local web server. Loopback only; serves one page and one API route. |
| `index.html` | The interface. |
| `fetch_daily_grace.py` | IMAP fetch, MIME walking, HTML→text extraction. |
| `daily_grace.py` | Boilerplate stripping, paragraph repair, terminal entry point. |
| `translate.py` | Google Translate backends, language codes, chunking. |
| `store.py` | Where translations live, and the fingerprinted cache. |
| `deliver.py` | Cross-platform clipboard (Win32 API / pbcopy / xclip). |
| `install.sh`, `install.ps1` | Installers. |
| `command-template.md` | Source for the Claude Code slash command. |
| `translations/<lang>/<date>.txt` | Output. Gitignored. |

## Design notes

The interesting problems were not the fetching.

**The email's paragraphs are broken twice over.** Paragraphs are split
mid-sentence wherever a bold span starts — one lands directly after an opening
quotation mark (`the enemy is quick to whisper, "`). Elsewhere, real paragraph
breaks are marked with a single newline instead of a blank line, so naive
splitting collapses a whole devotional into one 2,600-character block. The
cleaner distinguishes the two: a line ending mid-sentence is a wrap and gets
joined, a line ending in terminal punctuation ends a paragraph. A trailing colon
counts as closing, so section headers do not swallow the paragraph beneath them.

**The HTML part is better than the plain-text part.** Measured across 30 days,
the HTML gave more paragraphs on 23 days and fewer on none. Extraction falls
back to plain text if the HTML ever yields a suspiciously short result.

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

## Privacy

- Your App Password lives in `.env`, gitignored, and is sent only to Gmail.
- The mailbox is opened **read-only**.
- The web server binds to `127.0.0.1` — unreachable from your network — and
  whitelists exactly two routes, so `.env` cannot be served.
- Devotional text goes to Google Translate unless you select English.
- Fetched emails and translations are gitignored; this repository contains code
  only and redistributes none of the devotional content.

## Notes

The devotional is written and published by Joseph Prince Ministries. This is a
personal reading tool for mail you already subscribe to; it does not scrape,
rehost, or redistribute anything.
