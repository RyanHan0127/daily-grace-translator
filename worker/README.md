# The Daily Grace Worker

One Cloudflare Worker does the whole morning job:

```
06:00 Eastern ─▶ read josephprince.org ─▶ translate once per language ─▶ post to each Telegram group
  (cron)            (site.js)               (translate.js, Claude)          (telegram.js)
                                     records per group in Workers KV (pipeline.js)
```

No server, no GitHub Actions, no mailbox. Logs stay private to the Cloudflare
account.

## Files

| File | Role |
|---|---|
| `src/index.js` | Entry points: the cron (06:00/06:30/07:30 Eastern, DST-aware), the status page, the `/run` form. |
| `src/pipeline.js` | The job: which groups still need today's, translate once per language, post, record. |
| `src/site.js` | Reads the listing and the post from josephprince.org. A port of `local/fetch_web.py`. |
| `src/text.js` | HTML tokenizer, whitespace and emphasis repair, the book-credit cut. Ports of the Python originals. |
| `src/translate.js` | The translation brief, numbered paragraph markers, the Claude call (Anthropic SDK). |
| `src/telegram.js` | The `TELEGRAM_CHAT_ID` JSON, Telegram HTML formatting, splitting, posting. |
| `test/worker.test.mjs` | Offline tests: everything outside the Worker is faked, including the Anthropic API under the real SDK. |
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
| `RUN_KEY` | Optional. Any long random string; turns on the `/run` form. |

Storage is the `STATE` KV namespace bound in `wrangler.toml`:

| Key | Holds |
|---|---|
| `delivered:<date>:<group>` | That group has that day. A retry skips it. Kept 60 days. |
| `translation:<date>:<lang>:<hash>` | The translation of that exact English text, so a retry does not pay twice. Kept 14 days. |
| `last-run` | A summary for the status page. |

`<group>` is a hash of the language and chat id; neither a chat id nor the
devotional is ever written to the log.

## The status page and `/run`

`https://daily-grace-cron.dailygrace.workers.dev` reports configuration and
the last run, and triggers nothing.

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
npm test                                  # 89 offline checks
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
