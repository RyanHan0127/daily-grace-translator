# Automatic morning delivery

Set this up once and the devotional arrives in your inbox, already in Russian,
before you open your laptop. Nothing to launch, nothing to run, nothing to
copy and paste.

> **How it runs today (December 2026).** The devotional is read from
> josephprince.org, with the email as fallback, and posted to Telegram at
> **06:00 Eastern** by GitHub Actions, started by the Cloudflare Worker in
> [`cron-trigger/`](cron-trigger/) — the punctual path, needing no machine.
> GitHub's own `schedule:` is a backstop behind it. The machine-based setup
> below still works and is how this began, but the table that follows
> describes that era: if you run the local task alongside the Worker, it
> fires at its own time and will post before 06:00. See the README's
> *Automatic delivery* for the current picture.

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

### Sleep, and the wake that does not work

`WakeToRun` only asks; the firmware decides. On the machine this was built for
it never once decided yes, and it is worth knowing how thoroughly that was
established before trusting your own board either way:

| What was tried | Result |
|---|---|
| Windows wake timer, BIOS F4 | armed and named in `powercfg /waketimers`, never fired -- 5 mornings |
| Windows wake timer, controlled test | machine genuinely asleep across the alarm, no wake |
| Firmware "Resume by Alarm" | enabled and set, no wake from S3 |
| Windows wake timer, BIOS F17 | flashed 13 versions forward, identical result |

Every wake recorded across all of it came from a USB device -- the keyboard.
Check yours before relying on it:

```powershell
Get-WinEvent -FilterHashtable @{LogName='System';
  ProviderName='Microsoft-Windows-Power-Troubleshooter'} -MaxEvents 5 |
  ForEach-Object { $_.TimeCreated; ($_.Message -split "`n" |
  Select-String "Wake Source") }
```

`Wake Source: Timer` means it works. Only `Device` lines, on mornings the task
should have run, means the board is ignoring the alarm. **ErP** under the BIOS
power settings is the usual culprit, since it cuts the standby power RTC wake
depends on -- but it was already disabled here, so do not expect it to be the
answer.

### What to do when the wake does not work

Stop trying to wake the machine and stop it sleeping instead. The
**Daily Grace keep awake** task holds a system power request from 21:00 until
the devotional has been delivered, then releases it so the machine sleeps for
the rest of the night -- typically a couple of hours later than it otherwise
would. `keep_awake.py` has the detail.

It watches the job's own log rather than the mailbox. Polling Gmail every
minute all night is the traffic that got an App Password revoked once already.

**The habit to drop is sleeping the machine by hand at bedtime.** A power
request cannot override a deliberate sleep, and that is the one thing that
defeats this. Leave the machine alone and it will sleep itself once the work
is done.

### The other two triggers

The job also runs **on resume from sleep** and **at logon**, one minute after
either. These are the safety net for a night the keep-awake task never started
-- the machine was off at 21:00, say. A morning it misses is then delivered
the moment you next touch the machine, which is hours better than nothing.

`StartWhenAvailable` is not what saves you, and the reason is worth knowing:
it resurrects a missed trigger, but once the three-hour repetition window has
expired there is no trigger left to resurrect. A machine woken at nine did
nothing at all, and the day fell through to GitHub six to ten hours late.

The job also **retries five times at two minutes apart**. The one-minute
trigger delay turned out not to be enough: a run beginning at the instant of a
wake died on `getaddrinfo failed` because the resolver was not up, the delay
having been skipped -- `StartWhenAvailable` replays a start missed during a
brief sleep, and replays it at once.

### Shutdown and signing out

Neither works. The task runs in your logged-on session -- which is how it
avoids storing your Windows password -- so a machine that is powered off, or
signed out, has nothing to run it until someone signs in. The logon trigger
covers that case, a minute after you do.

### Leaving it for weeks

Turn the machine off. There is nothing to leave running.

`cron-trigger/` holds a Cloudflare Worker that sends one HTTPS POST to
GitHub's dispatch API at 09:40 UTC. GitHub starts the run with zero seconds of
lag — measured, four times out of four — so the devotional posts by about
04:41 Eastern. That is what the machine at home was managing, without the
machine at home, for free and on no electricity.

`cron-trigger/README.md` has the token scopes and the deploy steps. The one
thing worth repeating here: give the GitHub token an expiry well past the
longest stretch the machine will be unattended. A token that dies
mid-absence fails silently, logging `HTTP 401` into a dashboard nobody is
reading.

#### If you would rather leave the machine on

The local task is still the punctual path when someone is home, and it can
carry an absence too — but not by being left alone. On AC the machine sleeps
15 minutes after you stop touching it (`STANDBYIDLE` = 0x384) and nothing
wakes it, so you get one delivered morning and then silence:

```
powercfg /change standby-timeout-ac 0
```

That closes the only route to sleep this board has: `powercfg -a` reports S3 as
the sole state available, with hibernate, hybrid sleep, fast startup and Modern
Standby all unavailable. Confirmed over a full night — 21 hours of unbroken
uptime, no `kernel-power 42`, and the 01:30 calendar trigger delivering at
01:40 with nobody awake. Costs roughly $25–30 over a long absence.

Two failures it still cannot survive unattended, both ending with nobody
signed in:

- **A power cut.** The machine returns to the lock screen, and an interactive
  task has no session to run in.
- **A Windows Update restart.** Active hours here are 8am–1am, so Windows
  restarts inside the 1am–8am window the delivery sits in. Automatic sign-in
  after an update normally restores the session — `AutoLogonSID` is set under
  `Winlogon` and no `DisableAutomaticRestartSignOn` policy is present — and
  "normally" is thin cover over a long absence.

Neither is fixable from a thousand miles away. That is the argument for the
Worker over this.

### One Windows detail the job handles itself

After an unattended wake, Windows returns the machine to sleep two minutes
later -- counting idle time, not whether anything is still running. A full run
with an uncached translation measures about 50 seconds, mostly waiting on the
network, so the margin is real but not generous. `scheduled_run.py` holds a
system power request while it works and drops it on the way out.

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

Hence a local task as the primary trigger — and no amount of dense cron is an
answer to a dense GitHub outage. The 35-run schedule was retired on 5 Nov 2026
for that reason and for a second one: 35 daily Gmail logins from rotating
datacentre addresses is a standing risk to the App Password, which was in fact
revoked that same morning.

Six slots a day went back in its place, armed for as long as the machine is
unattended. The arithmetic is different for a backup than
for a primary. Its failure mode — a busy scheduler — is unrelated to the local
one's, which is a machine with nobody signed in to it. The delivery marker
lives in the mailbox rather than in a state file, so the two paths can never
both send the same morning, and a run on a morning that already delivered
finds the marker and exits in about twenty seconds having sent nothing. Six
hours late only ever happens on a morning that would otherwise have been
silent.

One distinction is worth holding onto: all of the above is about GitHub's
`schedule:` event, not about GitHub. An API dispatch to the same workflow
starts in zero seconds, every time, and `cron-trigger/` is built on precisely
that difference. So while the machine is away GitHub *is* the primary — a
Cloudflare Worker supplies the punctuality `schedule:` cannot — and the six
slots stay armed behind it for the one case the Worker cannot cover, which is
the Worker being what broke.

Delete the schedule block from the workflow once the machine is attended again.
