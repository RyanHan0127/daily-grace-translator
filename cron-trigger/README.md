# A clock for the workflow

GitHub Actions runs this job well and schedules it badly. This Worker does the
scheduling; GitHub still does the work.

## Why this exists

Measured on this repository over a week:

| Trigger | Lag between created and started |
|---|---|
| API dispatch | **0s**, four times out of four |
| `schedule:` | never fired before 13:40 UTC; drifted to 19:45 |

The scheduled runs were not queued and waiting — `createdAt` equalled
`startedAt` on every one, so GitHub was not working through a backlog. It was
discarding the morning slots outright and dispatching fresh, hours later.

Measured end to end on 6 Nov 2026, with a test trigger armed for 17:15:00 UTC:

| Leg | Result |
|---|---|
| Cloudflare cron → Worker | fired 17:15:22 UTC — **22 seconds** |
| Worker → GitHub dispatch | accepted on the first attempt |
| GitHub → run started | 0s, completed in 34s |
| GitHub's own `schedule:` that same day | fired 17:37 UTC, about **8 hours** after its 09:40 slot |

The Worker fired while the machine at home was in the middle of a reboot,
which is the argument for all of this stated about as plainly as it can be.

One practical note before redeploying: a newly registered cron takes a few
minutes to propagate. A trigger armed 4½ minutes after a deploy never fired,
and the identical trigger with 14 minutes of headroom fired 22 seconds late.
Give a test slot real headroom or it will look broken when it is not — and
remember that redeploying re-registers every trigger, so adding one test slot
resets the propagation clock on all of them.

The compute is punctual. Only the clock is broken. So: one HTTPS POST at
09:40 UTC, the run starts instantly, and the devotional posts by about 09:41
UTC — 04:41 Eastern. No machine at home, no electricity, nothing to leave
switched on.

## What holds which secret

| Secret | Lives in | This Worker can see it? |
|---|---|---|
| Gmail App Password | GitHub Actions secret | No |
| Model API key | GitHub Actions secret | No |
| Telegram bot token | GitHub Actions secret | No |
| GitHub dispatch token | Worker secret | Yes — and nothing else |

The dispatch token is scoped to one repository and cannot read Actions
secrets, which are write-only by design. The repository holds no credentials
either: `.env` is gitignored and only `.env.example` is tracked. The worst a
leaked dispatch token buys is the ability to make the bot post a devotional.

## Setup

### 1. Make the GitHub token

On GitHub: **Settings → Developer settings → Personal access tokens →
Fine-grained tokens → Generate new token**.

- **Resource owner:** `RyanHan0127`
- **Repository access:** Only select repositories → `daily-grace-translator`
- **Repository permissions:**
  - `Actions` → **Read and write**  ← the one that matters
  - `Contents` → **Read-only** (lets the token resolve the `main` ref)
- **Expiration:** a custom date comfortably past the period it needs to cover.

> That expiry is the quiet killer. A 30-day default dies mid-December and
> nothing announces it — the Worker starts logging `HTTP 401` into a dashboard
> nobody is reading. Set it long.

Copy the token once; GitHub will not show it again.

### 2. Deploy

```
cd cron-trigger
npx wrangler login
npx wrangler deploy
npx wrangler secret put GITHUB_TOKEN
```

`wrangler login` opens a browser for a free Cloudflare account — no card.
`secret put` prompts for the token and sends it straight to Cloudflare; it is
never echoed, never written to disk, and never enters shell history.

### 3. Prove it works before trusting it

Don't wait for 09:40 UTC to find out. Temporarily move the first cron in
`wrangler.toml` to a few minutes ahead, deploy, and watch:

```
npx wrangler tail
```

A success logs `dispatched daily-grace.yml on main (attempt 1)`, and a new
`workflow_dispatch` run appears within seconds:

```
gh run list --repo RyanHan0127/daily-grace-translator --limit 3
```

Then restore the real crons and `npx wrangler deploy` again.

Failures are specific, and the Worker stops rather than retrying the ones
retrying cannot fix:

| Log line | Cause |
|---|---|
| `HTTP 401` | token wrong, revoked, or expired |
| `HTTP 403` | token missing `Actions: write` |
| `HTTP 404` | wrong repo, renamed workflow file, or token can't see the repo |
| `HTTP 422` | `GIT_REF` is not a branch that exists |

### 4. Check it is alive, any time, from anywhere

The Worker's URL serves a plain status page. It reports configuration and
whether the token is set, and deliberately does **not** dispatch — an open
endpoint that could fire the workflow would hand the internet a button.

## Coverage

Three cron triggers, which is the Free plan's ceiling per Worker:

| UTC | Eastern |
|---|---|
| 09:55 | 04:56 |
| 10:30 | 05:31 |
| 11:30 | 06:31 |

These are timed from when Gmail actually **received** each devotional, read
off IMAP `INTERNALDATE` — not from the `Date` header the sender stamps, which
runs 3 to 17 minutes earlier. Measured receive times: 09:36, 09:35, 09:39,
09:37, 09:45 UTC. The first version of this file put the primary slot at
09:40, inside that window; it caught four mornings by luck and missed 7 Nov by
five minutes, costing that day its punctuality. 09:55 clears the range.

The second and third are for a devotional that arrives late. They are nearly
free: `autotranslate.py` checks the mailbox for a delivery marker before it
spends anything, so a run on a morning that already delivered exits in about
twenty seconds having sent nothing.

The sparse GitHub `schedule:` block stays armed behind all three, for the one
case these cannot cover — this Worker being the thing that broke.
