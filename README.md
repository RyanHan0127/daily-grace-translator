# Daily Grace

Every morning at 06:00 Eastern, this posts the **Daily Grace Inspiration**
devotional from josephprince.org to Telegram groups — translated into each
group's language by Claude, or in the original English. Every evening at 17:30
Eastern, the same Worker can also post one chapter of a **Daily Bible Reading**
plan to a dedicated Telegram chat, controlled by a custom book queue at `/bible`
and gated on emoji reactions so both readers stay on the same chapter. It runs
as one Cloudflare Worker, on the Free plan, with no machine left on.

Built because reading a daily devotional in a second language meant copying it
out of Gmail by hand every morning, deleting the ads and footers, and pasting it
into a translator.

```mermaid
flowchart LR
    W["josephprince.org<br/>the post itself"] --> T["Translate<br/>Claude, once per language"]
    T --> M["Telegram groups<br/>06:00 Eastern, each in its language"]
    T <--> C[("Cloudflare KV<br/>delivery records, cache, Bible queue")]
    W --> L["Local tools<br/>reading view · terminal"]
    B["bolls.life API<br/>+ bible.com link"] --> BP["Bible pipeline<br/>17:30 Eastern, 1 chapter/day"]
    UI["/bible Web UI<br/>book queue &amp; version"] --> C
    BP <--> C
    BP --> BM["Dedicated Bible chat<br/>(BIBLE_CHAT_ID only)"]
    BM -. "message_reaction webhook" .-> C
```

There are two halves:

- **The Cloudflare Worker** — JavaScript, in [`worker/`](worker/). Handles both
  the morning devotional delivery (`06:00` Eastern) and the evening Bible
  reading delivery (`17:30` Eastern), plus the `/`, `/run`, `/bible`, and
  `/telegram-webhook` endpoints.
- **Local tools** — Python, standard library only, in [`local/`](local/): a
  reading view for the past week, a terminal command, and a Claude Code slash
  command. Optional; see [local/README.md](local/README.md).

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
  [docs/telegram.md](docs/telegram.md#more-than-one-group).
- **Checkable from a phone.** A status page reports the configuration and the
  last delivery, and triggers nothing. An optional `/run` page, off unless a
  `RUN_KEY` secret is set, can test the whole job without posting or deliver
  by hand.

## Daily Bible reading

- **Isolated to one chat.** Posts only to the single `BIBLE_CHAT_ID` secret —
  completely separate from `TELEGRAM_CHAT_ID`, so family devotional groups
  never receive Bible chapters.
- **3D Bible Library & queue picker (`/bible`).** Built with React, Motion,
  and React Bits (`-JS-CSS`) and served from the Worker's static assets
  (`/bible-app/*`): an Ivory & Oak Reading Bookshelf above a 4-row oak Bible
  bookcase (top 2 rows Old Testament, bottom 2 rows New Testament) grouped
  into all 10 canonical biblical divisions (Law, History, Poetry & Wisdom,
  Major/Minor Prophets, Gospels, Church History, Pauline/General Epistles,
  Prophecy). Books are sized proportionally by chapter count, leave empty
  slots behind when moved onto the Reading Bookshelf, tuck upright smoothly on
  submit, and can be clicked right back off the shelf. Features a calm
  steeping-tea watercolor (`Grainient`) + window ray (`SideRays`) backdrop
  that adapts automatically to each viewer's local clock (**Sunlight** light
  mode at **7:00 AM**, **Moonlight** dark mode at **6:00 PM**, with a header
  preview toggle). Supports 11 translations (default **NLT**, plus ESV, NKJV,
  KJV, NASB, CSB, AMP, MSG, BSB, NET, LSB) saved via the **Passcode**
  (`RUN_KEY`). Admin testing tools (**Preview Next Chapter** and **Send
  Today's Chapter**) live separately at `/bible/admin`.
- **Full chapter text, section headings + `bible.com` link.** Fetches clean
  chapter JSON via the free `bolls.life` API (since `bible.com` returns HTTP
  403 to non-browser fetches), overlays top-of-chapter and mid-chapter story
  section titles from `LSB` whenever the selected translation omits them,
  formats verses into readable stanzas (auto-splitting long chapters for
  Telegram), and includes a direct `bible.com` link at the bottom. Zero Claude
  API cost.
- **Posts at 17:30 Eastern (5:30 PM), DST-aware.** Shares the Worker's two UTC
  cron triggers with retries at `18:00` and `19:00` Eastern, running in
  separate invocations from the `06:00` devotional so neither competes for CPU.
  Automatically follows and remembers Telegram's `migrate_to_chat_id` if the
  group upgrades to a supergroup.
- **Reaction-gated progression (`/telegram-webhook`).** After sending a
  chapter, the Worker tracks unique emoji reactions (any emoji on any part of
  that chapter, stored as hashed user IDs) via a Telegram webhook subscribed
  *only* to `message_reaction` updates (authenticated by
  `TELEGRAM_WEBHOOK_SECRET`). Until `BIBLE_REQUIRED_READERS` (default `2`)
  distinct readers react in Telegram, the bot stays completely quiet the next
  day and holds the next chapter; once both react, the next chapter sends on
  the following day at 17:30 Eastern. `/bible` displays live read progress
  with no manual bypass.

| Doc | For |
|---|---|
| [docs/setup.md](docs/setup.md) | Setting it up from scratch. |
| [docs/telegram.md](docs/telegram.md) | The bot, chat ids, and several groups. |
| [docs/runbook.md](docs/runbook.md) | A morning that goes wrong: what to check and fix, from a phone. |
| [worker/README.md](worker/README.md) | How the Worker is built, configured, tested and deployed. |

It took three versions to get here — a Windows scheduled task on a machine
that would not wake, then GitHub Actions, whose scheduled runs started six to
ten hours late and once posted at 00:35, then GitHub triggered on time by the
Worker — before the Worker took the whole job in December 2026.
[worker/README.md](worker/README.md) has the measurements; the
earlier versions are in the git history.

## Project layout

```
daily-grace-translator/
├── worker/     Cloudflare Worker (JavaScript): morning devotional, evening Bible reading, /bible UI, webhook, and tests
├── local/      optional tools for your own computer: reading view, terminal, slash command (Python)
└── docs/       setup, Telegram groups, and the runbook for a bad morning
```

## Design notes

The interesting problems were not the fetching.

**One reader, two languages.** The Worker's site reader is a literal port of
`local/fetch_web.py`, and a test checks it produces byte-identical output to the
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

- The Worker's keys (Claude, Telegram bot, `RUN_KEY`,
  `TELEGRAM_WEBHOOK_SECRET`) and chat ids (`TELEGRAM_CHAT_ID`, `BIBLE_CHAT_ID`)
  are secrets on Cloudflare, and nowhere in this repository. Its logs are
  private to the Cloudflare account, and never contain chat ids, raw user ids,
  or devotional text.
- The Telegram webhook subscribes only to `message_reaction` updates (never
  ordinary chat messages), ignores any chat other than `BIBLE_CHAT_ID`, and
  stores only short SHA-256 hashes of reacting user ids.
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
