# Daily Grace

Fetches the **Daily Grace Inspiration** devotional from josephprince.org (or,
if the site cannot be read, from the newsletter email), strips it back to just
the devotional, translates it, and delivers it — to a Telegram group each
morning, or to a small local reading view, a terminal command, or a Claude Code
slash command.

Built because reading a daily devotional in a second language meant copying it
out of Gmail by hand every morning, deleting the ads and footers, and pasting it
into a translator.

```mermaid
flowchart LR
    W["josephprince.org<br/>the post itself"] --> T
    G["Gmail<br/>fallback, IMAP read-only"] --> S["Strip<br/>promos, notes, footers"]
    S --> R["Repair<br/>paragraphs and emphasis"]
    R --> T["Translate<br/>Claude · ChatGPT · Google"]
    T --> M["Telegram<br/>the family group, each morning"]
    T --> O["Reading view<br/>+ clipboard"]
    T <--> C[("Cached<br/>translations")]
```

Every core script is Python standard library only. A Claude or OpenAI key needs
one package and is worth having: as of October 2026 Google's free endpoint
answers with HTTP 429, so the keyless path is no longer dependable.

## What it does

- **Reads the website first.** The devotional is posted to
  josephprince.org every day, and the post is the source of truth: some
  mornings the newsletter email never arrives, but the post is still up. The
  post page marks its title, verse and reference, so it needs none of the
  email repairs below. Images and their captions are dropped, and the text
  ends at the book credit. If the site is down, has changed its layout, or has
  not posted for two days, the email is read instead (`source.py`).
- **Delivers itself.** Each morning the translated devotional is posted to a
  Telegram group before anyone is awake to ask for it. Nothing to open.
- **Pulls the last 7 days** in one press, newest in the centre and the week
  listed down the side; click any day to read it.
- **Strips the newsletter furniture** — tracking links, book promotions,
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

[AUTOMATION.md](AUTOMATION.md) sets up the version that needs nobody to open
anything. [TELEGRAM.md](TELEGRAM.md) covers the group.

Delivery goes to a **Telegram group**, so a family chat gets the devotional
without anyone opening email at all. Email delivery to one or more inboxes is
still supported; `DELIVER_TO=none` turns it off and leaves Telegram as the only
destination.

A **scheduled task on your own machine** runs the job. Through the morning it
asks, every few minutes, whether a new devotional has arrived and whether it
has already been delivered; if the answers are yes and no it translates and
delivers, and otherwise exits having done nothing.

Getting that to fire on time turned out to be the hard part, and the answer is
specific to the machine. This board ignores every wake alarm it is given —
Windows' own, armed and visible in `powercfg /waketimers`, and the firmware's
`Resume by Alarm`, on two BIOS versions thirteen releases apart. So rather
than wake the machine, a second task **holds it awake** from the evening until
the devotional has been delivered, then releases it to sleep for the rest of
the night. The job also runs **on resume and at logon** as a safety net, and
**retries five times** on a transient failure such as a resolver that is not
up yet.

**GitHub Actions is manual-only.** The workflow is still there and can be run
from the Actions tab for a morning the machine is genuinely off, but its
schedule is retired: every day it delivered, it ran between six and ten hours
late, because scheduled runs queue behind the platform's load and the drops
are correlated rather than independent — so dense retries bought nothing. It
also signs in to Gmail from datacentre IPs that move between runs, which is
poor company for an App Password. [AUTOMATION.md](AUTOMATION.md) has the
measurements.

There is no state file. Each delivery is recorded in the mailbox it came from —
as an `X-Daily-Grace: <date>` header on the sent email, or, when email is off,
as a one-line note filed into a label and never transmitted. The job searches
for that marker before doing any work. That makes it idempotent, so both
triggers can run freely, and self-healing, because a failed delivery leaves no
marker and the next run retries.

## Requirements

- Python 3.9+
- A Gmail account that receives the devotional
- A Google App Password (2-Step Verification must be on)
- A Claude or OpenAI key, in practice — see above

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

**The job itself**, by hand:

```bash
python3 autotranslate.py --dry-run     # translate and print, deliver nothing
python3 autotranslate.py --force       # deliver even if today is already done
```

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
| `autotranslate.py` | The autonomous job: fetch → dedup → clean → translate → deliver. |
| `telegram.py` | Posting to a Telegram group, plus chat-id discovery. |
| `mailer.py` | SMTP delivery, the dedup marker, and the no-email marker. |
| `setup_env.py` | Fills in `.env` with hidden prompts, then verifies the credentials. |
| `install_task.ps1` | Registers the punctual Windows scheduled task. |
| `scheduled_run.py` | What that task runs: logs to a file, since there is no console. |
| `keep_awake.py` | Holds the machine awake overnight, for a board that will not wake. |
| `.github/workflows/` | The job on GitHub Actions: manual, plus a sparse backstop schedule. |
| `cron-trigger/` | Cloudflare Worker that dispatches that workflow on time, so no machine need be left on. |
| `AWAY.md` | Runbook for when the delivery machine is unattended: what to check and how to repair it, all from a browser. |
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

- Your App Password lives in `.env`, gitignored, and is sent only to Gmail.
- The mailbox is opened **read-only**. The one exception is the delivery marker,
  which is filed into a label of your own mailbox when email delivery is off.
- The web server binds to `127.0.0.1` — unreachable from your network — and
  whitelists exactly two routes, so `.env` cannot be served.
- Devotional text is sent to whichever translator you configure — Anthropic,
  OpenAI, or Google — unless you select English, which sends nothing anywhere.
- Scheduled runs log where a delivery went with the address masked, because
  Actions logs are readable by anyone who can see the repository.
- Fetched emails and translations are gitignored; this repository contains code
  only and redistributes none of the devotional content.

## Notes

The devotional is written and published by Joseph Prince Ministries. This is a
personal reading tool for mail you already subscribe to; it does not scrape,
rehost, or redistribute anything.
