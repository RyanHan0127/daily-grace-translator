# Daily Grace — local tools

Optional Python tools for reading the devotional on your own computer. The
Telegram groups get it from the Cloudflare Worker in [`../worker/`](../worker/)
without any of this; see the [main README](../README.md).

Everything here runs from this folder.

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

## Requirements

- Python 3.9+
- A Claude or OpenAI key, in practice: as of October 2026 Google's free
  translation endpoint answers with HTTP 429, so the keyless path is no
  longer dependable.
- Optional: a Gmail account subscribed to the devotional and a Google App
  Password, for the email fallback.
- Optional: Claude Code, for the `/daily-grace` command.

## Setup

```bash
git clone https://github.com/RyanHan0127/daily-grace-translator.git
cd daily-grace-translator/local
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

macOS users: see [docs/setup-mac.md](../docs/setup-mac.md) for a step-by-step walkthrough,
including the Gatekeeper warnings that trip up unsigned scripts.

## Usage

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

## Why the translator matters

Google Translate does not know that English *Psalm 103* is *Псалом 102* in the
Russian Synodal Bible, drifts between formal and informal address inside a
paragraph, and renders "devotional" as *молитва* (prayer). A model given the
translation brief in `translate.py` does not.

Locally, set `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` in `.env`: the reading
view and the terminal command both pick it up, and share one cache. Whichever
key is present wins; `TRANSLATOR` forces one, `CLAUDE_MODEL` picks the model.
The Worker uses the same brief, ported to JavaScript, with its own
`ANTHROPIC_API_KEY` secret and the model set in `worker/wrangler.toml`
(`claude-haiku-5-5`, about a tenth of a cent per translation).

## Files

| File | Role |
|---|---|
| `app.py` | Web server for the reading view. Loopback only; one page and one API route. |
| `index.html` | The reading view. |
| `daily_grace.py` | Terminal entry point; boilerplate stripping, paragraph and emphasis repair. |
| `source.py` | Chooses the source: the website, or the email if the website fails. |
| `fetch_web.py` | Reads the devotional from josephprince.org. `python3 fetch_web.py` prints today's. |
| `fetch_email.py` | The email fallback: IMAP fetch, MIME walking, HTML→text, emphasis extraction. |
| `translate.py` | Claude / OpenAI / Google backends, the translation brief, language codes. |
| `store.py` | Where translations live, and the fingerprinted cache. |
| `telegram.py` | `--discover` lists the chats the bot can see; `--test` posts a test message. |
| `deliver.py` | Cross-platform clipboard (Win32 API / pbcopy / xclip). |
| `setup_env.py` | Fills in `.env` with hidden prompts, then verifies the credentials. |
| `install.sh`, `install.ps1` | Installers; also install the Claude Code slash command. |
| `start.bat`, `start.command` | Double-click launchers for the reading view. |
| `command-template.md` | Source for the Claude Code slash command. |
| `tests/` | Offline checks: `python3 tests/test_web.py`, `python3 tests/test_markers.py`. |
| `translations/<lang>/<date>.txt` | Output. Gitignored. |
