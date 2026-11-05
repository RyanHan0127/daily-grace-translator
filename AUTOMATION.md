# Automatic morning delivery

Set this up once and the devotional arrives in your inbox, already in Russian,
before you open your laptop. Nothing to launch, nothing to run, nothing to
copy and paste.

Two triggers run the same job, and either one on its own is enough:

| Trigger | Fires | Role |
|---|---|---|
| A scheduled task on your own machine | on time, every time | primary |
| GitHub Actions | when it gets round to it | backup |

Every few minutes through the morning each asks: *has a new devotional
arrived, and has the translation already been delivered?* If a new one has
arrived and hasn't been delivered, it translates and sends it. Otherwise it
exits having done nothing, which costs about two seconds.

Running both is safe. Each delivery is recorded in your own mailbox and the
job looks for that record before doing any work, so whichever trigger gets
there first delivers and the other finds the day already done.

Total setup: about fifteen minutes, once.

---

## 1. Make your own private copy

Go to <https://github.com/new/import>.

- **Your old repository's clone URL**: `https://github.com/RyanHan0127/daily-grace-translator.git`
- **Repository name**: `daily-grace`
- Choose **Private**

Click **Begin import** and wait for it to finish.

> Why your own copy: the next step puts your email password and your AI key
> into it as encrypted secrets. Those should live in a repository you own and
> can change, not someone else's.

## 2. Get a Gmail App Password

1. Turn on 2-Step Verification: <https://myaccount.google.com/signinoptions/two-step-verification>
2. Create an App Password: <https://myaccount.google.com/apppasswords> — name it `daily-grace`
3. Copy the 16 characters. Google shows them once.

This is a single-purpose key that only grants mail access and can be revoked on
its own. It is not your Google password.

The same key is used for both halves of the job: reading the devotional, and
sending you the translation.

## 3. Get an AI key

You need **one** of these. Either works; the job uses whichever it finds.

**Claude** — <https://console.anthropic.com/settings/keys>
Create an account, add a little credit, create a key.

**OpenAI** — <https://platform.openai.com/api-keys>

> **Important if you already pay for ChatGPT:** a ChatGPT Plus subscription
> does **not** include API access. They are separate products with separate
> billing. You would need an account at platform.openai.com and a small credit
> top-up there, even if you already pay for ChatGPT every month. If that is a
> surprise, use Claude instead — or skip this step entirely and the job falls
> back to Google Translate, which is free and still removes the copy-pasting.

Either way the cost is small, and the model you pick matters more than the
provider. On Claude, add a repository **variable** (not a secret) named
`CLAUDE_MODEL` with the value `claude-haiku-5-5`:

| Model | Roughly per month | What a $5 top-up buys |
|---|---|---|
| `claude-haiku-5-5` | $0.04 | years |
| `claude-sonnet-5-5` | $0.80 | months |
| `claude-opus-5-5` *(default)* | $1.60 | a few months |

Haiku is plenty for this. Getting the Russian book names and a consistent form
of address right is a matter of following instructions, not hard reasoning,
and it handles both.

## 4. Add the secrets

In **your** new repository: **Settings** → **Secrets and variables** →
**Actions** → **New repository secret**.

Add these, one at a time:

| Name | Value |
|---|---|
| `GMAIL_ADDRESS` | the address that receives the devotional |
| `GMAIL_APP_PASSWORD` | the 16 characters from step 2 |
| `ANTHROPIC_API_KEY` *or* `OPENAI_API_KEY` | your key from step 3 |

Add only the AI key you actually have. Skip it entirely to use free Google
Translate.

Secrets are encrypted. Nobody can read them back out, including you — you can
only replace them.

## 5. Turn on Actions

Click the **Actions** tab. Imported repositories have workflows switched off,
so you will see a button to enable them. Click it.

## 6. Test it

Still in **Actions**, choose **Daily Grace** on the left, then **Run workflow**
on the right. Tick **dry run** and **force**, and run it.

Open the run and read the log. You want to see something like:

```
newest devotional : 2026-10-31
not yet delivered : continuing
cleaned           : 3059 chars, 17 paragraphs
translated        : -> ru via claude
telegram          : would post 1 message(s)
email             : off (DELIVER_TO=none)
marker            : would record in the 'Daily Grace' label
```

That proves every piece works without sending anything — and the `env:` block
at the top of the step is worth reading too, since it shows which secrets and
variables actually reached the job. A credential that was never set arrives
empty rather than failing loudly.

Now run it again with **force** ticked but **dry run** unticked, and check
that it arrived.

## 7. Add a punctual trigger

GitHub's cron is best-effort, and in practice that is not good enough — see
**Why GitHub is only the backup** below. On Windows, add a local task that
fires on time:

```powershell
.\install_task.ps1
```

It registers a task named **Daily Grace** that runs at 01:30 local, retries
every ten minutes for three hours, and wakes the machine to do it. Local time
means it follows daylight saving by itself, so the clocks changing needs no
edit — something a UTC cron cannot do.

Wake-from-sleep needs one power setting that Windows ships disabled:

```powershell
powercfg /SETACVALUEINDEX SCHEME_CURRENT SUB_SLEEP bd3b718a-0680-4d9d-8ab2-e1d2b4ac806d 1
powercfg /SETACTIVE SCHEME_CURRENT
```

Check it took, from an **admin** prompt:

```powershell
powercfg /waketimers
```

You want a line naming `NT TASK\Daily Grace`. Then test the task itself:

```powershell
Start-ScheduledTask -TaskName "Daily Grace"
Get-Content logs\*.log -Tail 10
```

### Sleep, shutdown, and whether the wake really works

Sleep the machine as usual. `powercfg /a` lists the states it can be woken
from; with hibernation off, "Sleep" from the Start menu is the one you want
and "Shut down" is not, since a powered-off machine leaves no timer to fire.
Signing out misses it too, because the task runs in your logged-on session --
which is how it avoids storing your Windows password.

**Do not assume the wake works.** `WakeToRun` only asks; the firmware decides.
On the machine this was built for -- a Z790 board, "Allow wake timers" enabled,
the armed timer visible in `powercfg /waketimers` -- the wake never once
happened. A single sleep ran for three days straight through three morning
windows, and every wake in the event log came from a USB device. Verify it on
yours rather than trusting the setting:

```powershell
Get-WinEvent -FilterHashtable @{LogName='System';
  ProviderName='Microsoft-Windows-Power-Troubleshooter'} -MaxEvents 5 |
  ForEach-Object { $_.TimeCreated; ($_.Message -split "`n" |
  Select-String "Wake Source") }
```

A working wake shows `Wake Source: Timer`. Only `Device` lines, across
mornings the task should have run, means the board is ignoring the alarm --
look for **ErP** and **Resume by Alarm** under the BIOS power settings, since
ErP cuts the standby power that RTC wake depends on.

That failure is survivable, because the wake is not the only trigger. The task
also runs **on resume from sleep** and **at logon**, one minute after either,
so a morning the alarm misses is delivered the moment you next touch the
machine. Both are cheap on a day already delivered -- the marker check exits
in seconds without translating or posting.

It also **retries five times at two-minute intervals**. The minute of delay
turned out not to be enough: a run that began at the instant of a wake died on
`getaddrinfo failed`, because the resolver was not up yet and the delay had
been skipped -- `StartWhenAvailable` replays a start missed during a brief
sleep, and replays it at once. The retries cover that, and every other
transient failure with it.

`StartWhenAvailable` is not what saves you here, and it is worth knowing why:
it resurrects a missed trigger, but once the three-hour repetition window has
expired there is no trigger left to resurrect. A machine woken at nine in the
morning did nothing at all, and the day fell through to GitHub six to ten
hours late. The resume and logon triggers exist precisely because that gap is
otherwise invisible.

One Windows detail the job handles itself: after a wake-timer wake, Windows
returns an unattended machine to sleep two minutes later -- counting idle time,
not whether anything is still running. A full run with an uncached translation
measures about 50 seconds, mostly waiting on the network, so the margin is
real but not generous. `scheduled_run.py` therefore holds a system power
request while it works and drops it on the way out. It blocks the idle timer
only; your own sleep still works, and a crash cannot leave the machine awake.

After that, leave it alone. It runs by itself every morning.

---

## Changing things

**A different language.** Settings → Secrets and variables → Actions →
**Variables** tab → add `TARGET_LANGUAGE` with a value like `Korean`.

**A different time window.** Two places now. The local task's start time and
retry window are near the top of `install_task.ps1`; edit and re-run it. The
backup schedule lives in the `cron:` lines of
`.github/workflows/daily-grace.yml`, which are **UTC** and take no account of
daylight saving. Both are built around a devotional that arrives at 09:32 UTC;
widen them if yours does not.

**Stop it.** Actions tab → **Daily Grace** → the `...` menu → **Disable
workflow**. Or delete the `GMAIL_APP_PASSWORD` secret and it simply fails
harmlessly.

---

## If something goes wrong

The Actions log says what happened. The usual causes:

| Log says | Cause |
|---|---|
| `Gmail rejected the login` | The App Password is wrong, or Google revoked it. Generate a new one and update the secret. This happens after a password change or a security event. |
| `Anthropic rejected the API key` / `OpenAI rejected the API key` | Wrong key, or no credit on the account. |
| `has no model named ...` | Your account cannot use the default model. Add a `CLAUDE_MODEL` or `OPENAI_MODEL` variable naming one it can. |
| `No email found` | That mailbox has never received a Daily Grace Inspiration email. Check you used the right address. |
| Nothing runs at all | Actions were never enabled (step 5), or GitHub paused the schedule — see below. |

**GitHub pauses scheduled workflows after 60 days with no activity in the
repository.** It emails you first. Any commit un-pauses it; so does pressing
**Run workflow** by hand.

## Why GitHub is only the backup

GitHub documents scheduled workflows as best effort, with no guarantee a run
happens at the requested minute — or at all. Measured here over the first
three mornings, against a devotional that arrived at 09:32 UTC to the minute:

| Devotional | Delivered | Late by |
|---|---|---|
| 29 Oct | 30 Oct 06:55 UTC | 21h 23m |
| 30 Oct | 13:41 UTC | 4h 09m |
| 31 Oct | 15:30 UTC | 5h 57m |

On the third morning not one of the 29 scheduled slots between 09:37 and 14:37
UTC ran; the first job of the day started at 15:29.

The tempting fix is more attempts, and it does not work. Twenty-nine attempts
only beat a one-in-three failure rate if the attempts fail *independently*,
and these don't — GitHub's scheduler backs up for hours, so every slot in the
window fails together. Twenty-nine attempts inside one outage is one attempt.

Hence a local task as the primary trigger. GitHub stays enabled because its
failure mode — a busy scheduler — is unrelated to the local one's, which is a
machine that is switched off.
