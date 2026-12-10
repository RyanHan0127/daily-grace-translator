# Automatic morning delivery

Set this up once and the devotional is posted to your Telegram groups at
06:00 Eastern every morning -- translated for each group's language, or in
the original English -- with nothing to launch and no machine left on.

It runs as one Cloudflare Worker, on the Free plan. How it is built is in
[cron-trigger/README.md](cron-trigger/README.md); what to do when a morning
goes wrong is in [AWAY.md](AWAY.md).

## What you need

- A **Telegram bot** in each group, and each group's chat id --
  [TELEGRAM.md](TELEGRAM.md), steps 1 to 3.
- An **Anthropic API key** for translation: console.anthropic.com → API Keys
  ("Somewhere else" if it asks where your code runs). English-only groups
  never use it. With Claude Haiku a translation costs about a tenth of a cent.
- A **Cloudflare account** (free).

## Setup

1. **Deploy the Worker.** Follow *Deploying* in
   [cron-trigger/README.md](cron-trigger/README.md): an API token from the
   **Edit Cloudflare Workers** template, a KV namespace for `STATE`, then
   `npx wrangler deploy`.
2. **Add the secrets** in the Cloudflare dashboard → **Workers & Pages** →
   `daily-grace-cron` → **Settings** → **Variables and Secrets**, type
   **Secret**: `ANTHROPIC_API_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`
   (JSON, chat ids by language), and `RUN_KEY` (any long random string) for
   the manual-run page.
3. **Check the status page**, `https://<worker>.workers.dev`: every line
   should read `configured` or `bound`, and `groups` should list each
   group's language.
4. **Test without posting**: `/run` → enter the run key → **Test**. It shows
   what each group would get and confirms the bot can reach each group.

The next 06:00 Eastern delivers. Retries at 06:30 and 07:30 only post to a
group that missed out.

## Changing things

| To change | Where |
|---|---|
| Groups, or a group's language | The `TELEGRAM_CHAT_ID` secret. Takes effect on the next run. |
| The delivery time | `TIME_ZONE` and `LOCAL_SLOTS` in `cron-trigger/wrangler.toml`, then redeploy. Every slot needs a matching UTC cron there in both seasons -- the table in that file shows how. |
| The model | `CLAUDE_MODEL` in `cron-trigger/wrangler.toml`, then redeploy. |
| The default language for plain chat ids | `TARGET_LANGUAGE` in `cron-trigger/wrangler.toml`. |

## Before December 2026

The job first ran on a Windows scheduled task, then on GitHub Actions
triggered by this Worker, with delivery records kept in a Gmail label. Those
pieces -- the workflow, `autotranslate.py`, `mailer.py`, the scheduled-task
and keep-awake scripts -- were removed when the Worker took over the whole
job. The measurements behind each step are in the git history.
