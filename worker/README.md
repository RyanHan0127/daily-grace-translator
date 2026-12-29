# The Daily Grace Worker

One Cloudflare Worker runs both daily jobs and hosts the management endpoints:

```
06:00 Eastern ─▶ read josephprince.org ─▶ translate once per language ─▶ post to TELEGRAM_CHAT_ID groups
  (cron)            (site.js)               (translate.js, Claude)          (telegram.js / pipeline.js)

17:30 Eastern ─▶ check reaction gate ─▶ fetch chapter (bolls.life) ─▶ post to BIBLE_CHAT_ID only + bible.com link
  (cron)         (bible-pipeline.js)         (bible.js)                  ▲
                                                                         └─ /telegram-webhook (message_reaction)
/bible        ─▶ manage custom book queue & translation version
/bible/admin  ─▶ admin testing page: dry-run preview & send today's chapter
```

No server, no GitHub Actions, no mailbox. Logs stay private to the Cloudflare
account.

## Files

| File | Role |
|---|---|
| `src/index.js` | Entry points: the cron (06:00 ET devotional + 17:30 ET Bible, DST-aware), status page, `/run`, `/bible`, and `/telegram-webhook`. |
| `src/pipeline.js` | The morning devotional job: which groups still need today's, translate once per language, post, record. |
| `src/site.js` | Reads the listing and the post from josephprince.org. A port of `local/fetch_web.py`. |
| `src/text.js` | HTML tokenizer, whitespace and emphasis repair, the book-credit cut. Ports of the Python originals. |
| `src/translate.js` | The translation brief, numbered paragraph markers, the Claude call (Anthropic SDK). |
| `src/telegram.js` | `TELEGRAM_CHAT_ID` parsing, Telegram HTML formatting, splitting, `post`/`postWithIds` (including `migrate_to_chat_id` detection), and webhook helpers. |
| `src/bible-books.js` | Canonical 66-book Bible metadata (USFM codes, chapter counts) and version catalog. |
| `src/bible.js` | Fetches a Bible chapter via `bolls.life` (plus section/pericope headings from `LSB` when omitted), cleans markup, and formats for Telegram with a `bible.com` link. |
| `src/bible-pipeline.js` | KV queue/chapter/reaction-gate state (`bible:*`), automatic supergroup migration persistence, webhook reaction tracking, and idempotent daily delivery to `BIBLE_CHAT_ID` only. |
| `src/bible-ui.js` | Serves the `/bible` HTML shell (bootstrapping live KV state + static assets + initial local-time theme), the `/bible/admin` testing form, and authenticated POST actions. |
| `web/` | React + Motion + React Bits (`-JS-CSS`) source for the 3D Ivory & Oak Bible Library (`/bible`), built with Vite into `public/bible-app/` (`npm run build:ui`). |
| `test/worker.test.mjs` | Offline tests: everything outside the Worker is faked, including Anthropic, `bolls.life`, and Telegram. |
| `test/equivalence.mjs` | Checks the site reader against the Python one on saved real pages (kept out of the repo). |

## Configuration

Non-secret settings are in `wrangler.toml`: the time zone and slots, the
default language for groups without one (`TARGET_LANGUAGE`), and the Claude
model.

Secrets are set in the dashboard (**Workers & Pages** → `daily-grace-cron` →
**Settings** → **Variables and Secrets**, type **Secret**) or with
`wrangler secret put`:

| Secret | What |
|---|---|
| `ANTHROPIC_API_KEY` | Translation. console.anthropic.com → API Keys. |
| `TELEGRAM_BOT_TOKEN` | @BotFather → `/mybots` → the bot → API Token. |
| `TELEGRAM_CHAT_ID` | JSON, chat ids by language: `{"Russian": ["-100…"], "English": ["-100…"]}`. See [docs/telegram.md](../docs/telegram.md). |
| `BIBLE_CHAT_ID` | Optional. Single chat id for the 17:30 Eastern daily Bible reading (never sent to `TELEGRAM_CHAT_ID` groups). |
| `TELEGRAM_WEBHOOK_SECRET` | Optional. Random string (`A-Za-z0-9_-`) verifying Telegram's `message_reaction` webhook on `/telegram-webhook`. |
| `RUN_KEY` | Optional. Any long random string; turns on `/run` and saving/previewing on `/bible`. |

Storage is the `STATE` KV namespace bound in `wrangler.toml`:

| Key | Holds |
|---|---|
| `delivered:<date>:<group>` | That group has that day. A retry skips it. Kept 60 days. |
| `translation:<date>:<lang>:<hash>` | The translation of that exact English text, so a retry does not pay twice. Kept 14 days. |
| `last-run` | A summary for the status page. |
| `bible:state` | Daily Bible reading state: active `{ book, chapter }`, queued books, selected translation (default `NLT`), and `awaiting` reaction gate (`messageIds`, hashed reader IDs, `completed`). |
| `bible:delivered:<date>` | Idempotency marker for today's Bible chapter so 18:00/19:00 retries never double-post or double-advance. Kept 60 days. |
| `bible:last-run` | Summary of the last Bible chapter sent. |
| `bible:chat-migration` | Automatically saved supergroup chat id (bound to a hash of `BIBLE_CHAT_ID`) if Telegram upgrades the Bible group to a supergroup. |

`<group>` is a hash of the language and chat id; neither a chat id nor the
devotional is ever written to the log.

## The status page, `/run`, and `/bible`

`https://daily-grace-cron.dailygrace.workers.dev` reports configuration and
the last run (for both Daily Grace and Bible reading), and triggers nothing.

`/bible` hosts the React + Motion + React Bits 3D Ivory & Oak Bible Library:
a Reading Bookshelf above a 4-row oak bookcase divided into all 10 canonical
Bible sections (top 2 rows Old Testament, bottom 2 rows New Testament), set
over an interactive steeping-tea watercolor (`Grainient`) and window ray
(`SideRays`) backdrop that adapts automatically to local time (**Sunlight** at
7:00 AM, **Moonlight** at 6:00 PM). Click any book to fly it onto the Reading
Bookshelf (leaving its empty slot behind), click any queued book to return it,
pick a Bible translation (default `NLT`), and enter the **Passcode** (`RUN_KEY`)
to **Submit Changes**. Admin testing tools (**Preview Next Chapter** and **Send
Today's Chapter**) live on a separate `/bible/admin` page (also gated by
`RUN_KEY`). Once a chapter is sent, the Worker waits quietly for both readers
(`BIBLE_REQUIRED_READERS`, default 2) to react with any emoji in Telegram via
`/telegram-webhook` before sending the next chapter the following day.

`/run` is a form, behind `RUN_KEY`: **Test** runs the whole job without
posting and shows each group's message (and checks the bot can reach each
group); **Deliver now** posts to groups that have not had today's;
**Re-send** posts to all of them. A GET only shows the form, so a link
preview cannot set anything off.

## Deploying

Needs Node 18+ and a Cloudflare API token from the **Edit Cloudflare
Workers** template (Account resources: your account; no zone policy needed).

```bash
cd worker
npm install
npm run build:ui                          # rebuild React + Motion 3D UI into public/bible-app/
npm test                                  # 139 offline checks
CLOUDFLARE_API_TOKEN=... npx wrangler@4.40.0 deploy
```

Secrets survive a deploy. A newly registered cron takes a few minutes to
propagate, so give a test slot real headroom.

## Limits and cost

The Free plan covers this: a handful of runs a day, a few KV writes, one
Claude call per translated language (about $0.0015 a day each with Haiku).

The one tight limit is CPU: the Free plan allows 10 ms per run. The site
reader parses only the cards and the article rather than the ~200 KB around
them (about 1 ms warm), and the 06:30 and 07:30 retries answer from storage
without loading the site when the day is done. A full run with translation
has measured 20-50 ms, which Cloudflare has allowed so far. If it ever stops
a run (`exceeded CPU`, error 1102), Workers Paid ($5/month) lifts the limit
to 30 s.

## Why a Worker

GitHub Actions ran this job for its first weeks, and scheduled it badly:
every scheduled run on this repository started between six and ten hours
late, and on 10 Dec 2026 a late evening slot ran just after midnight and
posted the next day's devotional at 00:35. An API dispatch from a Cloudflare
cron started instantly, every time measured -- so for a while the Worker was
only the clock, and GitHub did the work. Moving the work into the Worker
removed the GitHub token, the Gmail password the delivery records needed,
and the public run logs. The history is in the git log.
