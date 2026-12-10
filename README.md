# Daily Grace

Every morning at 06:00 Eastern, this posts the **Daily Grace Inspiration**
devotional from josephprince.org to Telegram groups — translated into each
group's language by Claude, or in the original English. It runs as one
Cloudflare Worker, on the Free plan, with no machine left on.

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

There are two halves:

- **The morning delivery** — a Cloudflare Worker in JavaScript
  ([`cron-trigger/`](cron-trigger/)). This is what the groups get.
- **Local tools** — Python, standard library only: a reading view for the
  past week, a terminal command, and a Claude Code slash command.

## The morning delivery

- **Reads the website.** The devotional is posted to josephprince.org every
  day around midnight Eastern, and the post is the source of truth: it
  arrives even on mornings the newsletter email does not. The post page labels
  its title, verse and reference, so the text comes out clean. Images and
  their captions are dropped, and the text ends at the book credit.
- **Translates once per language**, with Claude Haiku, following a brief that
  keeps the Russian Synodal Bible's book names and Psalm numbering, one
  consistent form of address, and the author's bold and italics. English
  groups get the original and cost nothing.
- **Posts at 06:00 Eastern, all year.** Cloudflare's scheduler only speaks
  UTC, so the Worker fires at both the winter and the summer UTC times and
  acts on whichever is 06:00 in New York; nobody edits anything when the
  clocks change. Retries at 06:30 and 07:30.
- **Never posts twice.** Each group's delivery is recorded in the Worker's
  storage. A retry skips groups that already have the day, posts only to one
  that failed, and reuses the stored translation rather than paying for a
  second one.
- **Many groups, many languages.** The groups are one secret, JSON grouped by
  language — `{"Russian": [...], "English": [...]}`. See
  [TELEGRAM.md](TELEGRAM.md#more-than-one-group).
- **Checkable from a phone.** A status page reports the configuration and the
  last delivery, and triggers nothing. An optional `/run` page, off unless a
  `RUN_KEY` secret is set, can test the whole job without posting or deliver
  by hand.

| Doc | For |
|---|---|
| [AUTOMATION.md](AUTOMATION.md) | Setting it up from scratch. |
| [TELEGRAM.md](TELEGRAM.md) | The bot, chat ids, and several groups. |
| [AWAY.md](AWAY.md) | A morning that goes wrong: what to check and fix, from a phone. |
| [cron-trigger/README.md](cron-trigger/README.md) | How the Worker is built, configured, tested and deployed. |

It took three versions to get here — a Windows scheduled task on a machine
that would not wake, then GitHub Actions, whose scheduled runs started six to
ten hours late and once posted at 00:35, then GitHub triggered on time by the
Worker — before the Worker took the whole job in December 2026.
[cron-trigger/README.md](cron-trigger/README.md) has the measurements; the
earlier versions are in the git history.

## The local tools

Optional. The groups get the devotional without any of this.

- **Reading view** — the last 7 days in one press, newest in the centre and
  the week down the side; click any day to read it.
- **Terminal** — prints today's devotional, translated, and copies it.
- **Claude Code** — a `/daily-grace` slash command.
- **Translates** to Russian by default, or any of eight other languages, with
  **English — original** to skip translation entirely.
- **Caches everything** as plain `.txt` files, keyed by a fingerprint of the
  cleaned English. Re-pressing is instant.
- **Reads the website first, the email as a fallback.** If the site is down,
  has changed its layout, or has not posted today's yet while the email
  already has it, the newsletter is read from Gmail instead (`source.py`) —
  stripped of its tracking links, promotions and footers, with its broken
  paragraphs repaired. The mailbox is opened read-only.

### Requirements

- Python 3.9+
- A Claude or OpenAI key, in practice: as of October 2026 Google's free
  translation endpoint answers with HTTP 429, so the keyless path is no
  longer dependable.
- Optional: a Gmail account subscribed to the devotional and a Google App
  Password, for the email fallback.
- Optional: Claude Code, for the `/daily-grace` command.

### Setup

```bash
git clone https://github.com/RyanHan0127/daily-grace-translator.git
cd daily-grace-translator
./install.sh          # macOS/Linux
```

```powershell
powershell -ExecutionPolicy Bypass -File install.ps1   # Windows
```

Then fill in `.env` with the setup helper. It prompts for each value, hides
secrets as you type, writes `.env`, and tries the credentials so you know
straight away whether they work:

```bash
python3 setup_env.py            # or: python3 setup_env.py --check
pip install anthropic           # or: pip install openai -- whichever key you set
```

(Editing `.env` by hand works just as well — copy `.env.example`.) For the
email fallback, turn on 2-Step Verification and create an App Password at
<https://myaccount.google.com/apppasswords>: a single-purpose key that only
grants mail access and can be revoked on its own. `.env` is gitignored and
never leaves your machine.

macOS users: see [SETUP-MAC.md](SETUP-MAC.md) for a step-by-step walkthrough,
including the Gatekeeper warnings that trip up unsigned scripts.

### Usage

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

**Claude Code**:

```
/daily-grace
/daily-grace spanish
```

### Why the translator matters

Google Translate does not know that English *Psalm 103* is *Псалом 102* in the
Russian Synodal Bible, drifts between formal and informal address inside a
paragraph, and renders "devotional" as *молитва* (prayer). A model given the
translation brief in `translate.py` does not.

Locally, set `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` in `.env`: the reading
view and the terminal command both pick it up, and share one cache. Whichever
key is present wins; `TRANSLATOR` forces one, `CLAUDE_MODEL` picks the model.
The Worker uses the same brief, ported to JavaScript, with its own
`ANTHROPIC_API_KEY` secret and the model set in `cron-trigger/wrangler.toml`
(`claude-haiku-5-5`, about a tenth of a cent per translation).

## Project structure

| File | Role |
|---|---|
| `cron-trigger/` | The Cloudflare Worker: site → translate → Telegram at 06:00 Eastern, with its tests. Its own README lists its files. |
| `AUTOMATION.md`, `TELEGRAM.md`, `AWAY.md` | Setting up the morning delivery, the Telegram side, and the runbook. |
| `app.py` | Local web server for the reading view. Loopback only; one page and one API route. |
| `index.html` | The reading view. |
| `daily_grace.py` | Terminal entry point; boilerplate stripping, paragraph and emphasis repair. |
| `source.py` | Chooses the source for the local tools: the website, or the email if the website fails. |
| `fetch_web.py` | Reads the devotional from josephprince.org. `python3 fetch_web.py` prints today's. |
| `fetch_daily_grace.py` | The email fallback: IMAP fetch, MIME walking, HTML→text, emphasis extraction. |
| `translate.py` | Claude / OpenAI / Google backends, the translation brief, language codes. |
| `store.py` | Where translations live, and the fingerprinted cache. |
| `telegram.py` | Local helpers: `--discover` lists the chats the bot can see, `--test` posts a test message. |
| `setup_env.py` | Fills in `.env` with hidden prompts, then verifies the credentials. |
| `deliver.py` | Cross-platform clipboard (Win32 API / pbcopy / xclip). |
| `test_web.py`, `test_markers.py` | Offline checks for the website reader and the paragraph markers. |
| `install.sh`, `install.ps1` | Installers. |
| `command-template.md` | Source for the Claude Code slash command. |
| `translations/<lang>/<date>.txt` | Local output. Gitignored. |

## Design notes

The interesting problems were not the fetching.

**One reader, two languages.** The Worker's site reader is a literal port of
`fetch_web.py`, and a test checks it produces byte-identical output to the
Python on 27 real posts. It parses only the cards on the listing and the
article on the post, not the ~200 KB of menus and scripts around them: that
brings it to about a millisecond, inside the Free plan's 10 ms of CPU per
run. Retries that find every group already served answer from storage and
never load the site.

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
  ids are secrets on the Cloudflare Worker, and nowhere in this repository.
  Its logs are private to the Cloudflare account, and never contain a chat id
  or the devotional.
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
one public page posted each day — two requests a morning, the listing and the
post — and translates it for family groups. It does not crawl the site, and
this repository does not rehost or republish the devotional.
