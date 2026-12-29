# If a morning goes wrong

Everything below can be checked and fixed from a phone browser. Nothing needs
a computer, a terminal, or this repository checked out.

## How it works, in four lines

1. A Cloudflare Worker wakes at **06:00 Eastern**, with retries at 06:30 and
   07:30. It follows daylight saving by itself.
2. It reads the day's devotional from josephprince.org, translates it once
   per language with Claude (English is posted as it is), and posts it to
   every Telegram group in its `TELEGRAM_CHAT_ID` secret.
3. Each group's delivery is recorded in the Worker's storage, so a retry only
   posts to a group that missed out.
4. It lands around **06:01 Eastern**.
5. At **17:30 Eastern** (5:30 PM, retries at 18:00 and 19:00), if `BIBLE_CHAT_ID` is set and books are queued on `/bible`, it posts the next Bible chapter to that chat only — and then waits quietly until both readers react with any emoji before sending the next chapter the following day.

## Is it working?

Look at the Telegram groups. If this morning's devotional is there, there is
nothing else to check.

## If it is not there

**1. The status page** -- no login:
<https://daily-grace-cron.dailygrace.workers.dev>

Every line should read `configured` or `bound`, `groups` should list each
group's language, and `last run` shows the last delivery and anything that
failed. A line saying `MISSING` or `PROBLEM` is the answer.

**2. The Test button** -- needs the run key:
<https://daily-grace-cron.dailygrace.workers.dev/run>

This page is off unless the Worker has a `RUN_KEY` secret. To turn it on:
dashboard → `daily-grace-cron` → **Settings** → **Variables and Secrets** →
**Add** → type **Secret**, name `RUN_KEY`, value any long password of your
own. Delete the secret to turn the page off again. Without it, a missed
morning is retried at 06:30 and 07:30 and otherwise waits for the next day.

**Test** runs the whole job without posting: it reads the site, translates,
shows each group's message, and checks the bot can reach each group. Any
error is printed in plain words.

**3. Deliver it by hand** -- same page. **Deliver now** posts to every group
that has not had today's devotional; groups that already have it are
skipped, so it is safe to press. **Re-send** posts to every group again.

**3b. Bible reading queue & admin testing** -- <https://daily-grace-cron.dailygrace.workers.dev/bible> (queue & translation) and <https://daily-grace-cron.dailygrace.workers.dev/bible/admin> (admin testing).
Use `/bible` to queue or remove books and switch Bible versions with **Passcode** (`RUN_KEY`). Use `/bible/admin` to **Preview Next Chapter** (dry run, posts nothing and does not advance the chapter) or **Send Today's Chapter** (respects today's delivery guard and the Telegram emoji reaction gate). If Telegram upgrades the Bible group to a supergroup, the Worker automatically saves the migrated chat ID and retries. Both readers must react with any emoji in Telegram to unlock the next day's chapter.

**4. The log** -- Cloudflare dashboard → **Workers & Pages** →
`daily-grace-cron` → **Observability**. Each morning's run writes a few
lines: `newest devotional`, `not yet delivered`, `translated`, and one line
per group.

## The things that break

### The bot token was revoked

*Symptom:* `Unauthorized` on the Test page or in the log.

*Fix:* in Telegram, @BotFather → `/mybots` → the bot → **API Token**. Paste
it into the Worker: dashboard → `daily-grace-cron` → **Settings** →
**Variables and Secrets** → `TELEGRAM_BOT_TOKEN` → edit. Then **Deliver now**.

### The bot was removed from a group

*Symptom:* `chat not found` or `bot is not a member` for one group; the
others are fine.

*Fix:* add the bot to that group again, then **Deliver now**: only the
group that missed out gets it.

### The Claude key stopped working

*Symptom:* `translation failed` -- `rejected the API key`, or a credit or
billing message. English groups still get theirs; translated ones do not.

*Fix:* top up the account at console.anthropic.com, or create a new key there
and paste it into the Worker's `ANTHROPIC_API_KEY` secret. Then
**Deliver now**.

### The website changed or is down

*Symptom:* `could not reach`, `the site layout may have changed`, or `the
website's newest devotional is from ... days ago`.

*Fix:* nothing to set. If the site is down, the 06:30 and 07:30 retries try
again, and **Deliver now** works any time later. A layout change needs the
reader in `worker/src/site.js` updated -- a job for a Claude Code
session pointed at this repository.

### Cloudflare stopped a run for using too much CPU

*Symptom:* the log shows `exceeded CPU` or error 1102, and nothing was
posted.

The Free plan allows 10 ms of CPU per run; a full morning run has measured
about 20-50 ms, which Cloudflare has so far allowed. If it starts refusing,
switch the account to Workers Paid ($5/month): dashboard → **Workers &
Pages** → **Plans**. Then **Deliver now**.

## Asking Claude for help from the browser

Point a Claude Code session at this repository and describe what you see on
the status page or the Test page. [worker/README.md](../worker/README.md) explains how the
Worker is built and deployed.
