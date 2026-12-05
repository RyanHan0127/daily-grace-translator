# Running unattended

A runbook for when the machine that normally delivers this is switched off,
and nobody is at it to notice a problem.

Nothing here needs that machine, a terminal, or this repository checked out.
Every check and every repair below can be done from a phone browser. That is
deliberate: the whole point of moving delivery off the desk was that a problem
far from the desk is only fixable if it is fixable from a browser.

## How it works now, in four lines

1. A Cloudflare Worker fires at **06:00 Eastern** and sends one HTTPS POST to
   GitHub, with retries at 06:30 and 07:30. It follows daylight saving by
   itself.
2. GitHub Actions starts the run immediately — measured at zero seconds, every
   time — reads the devotional from josephprince.org (the email if the site
   fails), translates it, and posts to the family Telegram group.
3. It lands around **06:01 Eastern**.
4. A delivery marker goes into the `Daily Grace` Gmail label, so the retries
   and GitHub's own backstop schedule find it and do nothing.

## Is it working?

Look at the Telegram group. If this morning's devotional is there, everything
in the chain is fine and there is nothing else to check. That single test
covers the cron, the token, the mailbox, the model and the bot.

## If it is not there

Three places, in this order. The first two need no login.

**1. Is the clock alive?**
<https://daily-grace-cron.dailygrace.workers.dev>

Expect `alive` and `token : configured`. If the page does not load, the Worker
is gone. If it says `token : MISSING`, skip to *The dispatch token* below.

**2. Did GitHub run anything?**
<https://github.com/RyanHan0127/daily-grace-translator/actions>

Each morning should show runs at roughly 06:00, 06:30 and 07:30 Eastern. Open the
newest one and read the `Fetch, translate and deliver` step — the log says in
plain words what happened. `already delivered: nothing to do` means it worked
earlier. Anything red is the real answer, and the four known causes are below.

**3. Force a delivery by hand.**
On that Actions page: **Daily Grace** → **Run workflow** → Run. This is the
same thing the Worker does, and it works even if the Worker is dead. If the
day was already delivered and you want it sent again, tick **force**.

That button is the single most useful thing on this page. It means a broken
clock costs punctuality, never a morning.

## The four things that break

### The dispatch token expired

*Symptom:* GitHub shows no runs at all, and the Worker's logs show `HTTP 401`.
This is the most likely failure of the whole system, because the token has an
expiry date and nothing announces its passing.

*Fix, all in a browser:*
1. New token at <https://github.com/settings/personal-access-tokens> —
   fine-grained, this repo only, **Actions: Read and write**, **Contents:
   Read-only**, expiry well past the period it needs to cover.
2. Cloudflare dashboard → **Workers & Pages** → `daily-grace-cron` →
   **Settings** → **Variables and Secrets** → edit `GITHUB_TOKEN`, paste, save.

No `wrangler`, no terminal. Meanwhile use **Run workflow** each morning.

### The Gmail App Password was revoked

*Symptom:* the Actions log shows `AUTHENTICATIONFAILED`. This has happened
once before, on 5 Nov 2026, with no warning and no explanation.

*Fix:* new App Password at <https://myaccount.google.com/apppasswords>, then
update the secret. Note it is an **environment** secret, not a repository one:
repo **Settings** → **Environments** → `Daily Devotional Translator` →
`GMAIL_APP_PASSWORD`. Putting it under repository secrets instead will look
right and change nothing, because the job names the environment.

### The model key ran out

*Symptom:* the Actions log fails in the translate step with a credit or quota
message.

*Fix:* top up the Anthropic account, or set `OPENAI_API_KEY` in the same
environment — the code falls back to it on its own.

### The devotional did not arrive

*Symptom:* the log says `newest devotional :` with yesterday's date, on every
run of the morning.

The devotional is read from josephprince.org first, so a missing email no
longer matters. The `source :` line says which one was used. If it says
`website`, the site has not posted today's yet; the retries and GitHub's own
backstop slots pick it up once it does. If it says `email (website failed:
...)`, the reason is on that line. An email that never came is the case the
website was added for. Worth knowing: the email's arrival window is
09:35–09:46 UTC, and the emails are *not* spam-filtered — Gmail's Spam folder
was empty when checked.

### The website reads wrong

*Symptom:* the family group gets something that is clearly not the
devotional, or is missing parts of it. The site has probably changed its
layout in a way the checks did not catch.

*Fix:* repo **Settings** → **Secrets and variables** → **Actions** →
**Variables** → new repository variable `DEVOTIONAL_SOURCE` = `email`. Every
run from then on reads the email instead, until the variable is deleted.

## Asking Claude for help from the browser

A Claude Code session in the browser cannot see the desktop conversation this
was written in — that transcript is a file on the machine itself. It does not
need to. Point a session at this repository and ask; this file, `AUTOMATION.md`
and the commit messages carry the reasoning, including why GitHub's own
schedule is only a backstop and what was measured to establish that.

The one thing worth saying up front in a new session: **the delivery machine is
switched off, so delivery runs on the Cloudflare Worker and GitHub Actions.**
Without that, a fresh session will reasonably suggest checking the local
scheduled task, which is not running and should not be.

## What is deliberately still armed

GitHub's own `schedule:` block, six slots a day. It is hours late — measured
at 13:40 to 19:45 UTC against nominal morning slots — so it is no use as the
primary. But its failure mode is unrelated to the Worker's, and a late
devotional beats a silent morning. Delete it once the machine is attended again; the Worker is the
punctual path and does not need it.
