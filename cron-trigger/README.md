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
06:00 Eastern, the run starts instantly, and the devotional posts about a
minute later. No machine at home, no electricity, nothing to leave switched
on.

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

The devotional posts at **06:00 Eastern**, all year, with retries at 06:30
and 07:30 for a morning the website is late. Those slots are `LOCAL_SLOTS` in
`TIME_ZONE`, in `wrangler.toml`.

Cloudflare's cron is UTC-only, and 06:00 Eastern is 11:00 UTC in winter but
10:00 UTC in summer. So the crons cover both seasons' UTC times, and the
Worker dispatches only on the firings that land on a slot; the others log
`skip:` and do nothing. Nothing needs editing when the clocks change.

| UTC | Winter (EST) | Summer (EDT) |
|---|---|---|
| 10:00 | 05:00 skip | **06:00** |
| 10:30 | 05:30 skip | 06:30 |
| 11:00 | **06:00** | 07:00 skip |
| 11:30 | 06:30 | 07:30 |
| 12:30 | 07:30 | 08:30 skip |

That is two cron expressions — `0 10,11 * * *` and `30 10,11,12 * * *` —
inside the Free plan's limit of three per Worker.

The retries are nearly free: `autotranslate.py` checks for a delivery marker
before it spends anything, so a run on a morning that already delivered
exits in about twenty seconds having sent nothing.

Until December 2026 these chased the newsletter email instead, firing at
09:55 UTC because Gmail received it between 09:35 and 09:46 UTC (read off
IMAP `INTERNALDATE`; the sender's `Date` header runs 3 to 17 minutes early).
The devotional now comes from the website, and is posted at an hour the
family chose rather than as early as it exists.

The sparse GitHub `schedule:` block stays armed behind all three, for the one
case these cannot cover — this Worker being the thing that broke.
