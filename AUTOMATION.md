# Automatic morning delivery

Set this up once and the devotional arrives in your inbox, already in Russian,
before you open your laptop. Nothing to launch, nothing to run, nothing to
copy and paste.

It runs on GitHub's servers rather than your computer, so your laptop can stay
shut. Every twenty to thirty minutes through the morning it asks: *has a new
devotional arrived, and have I already sent the translation for it?* If a new
one has arrived and hasn't been sent, it translates it and mails it to you.
Otherwise it does nothing at all.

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
newest devotional : 2026-10-29
not yet delivered : continuing
cleaned           : 2268 chars, 8 paragraphs
translated        : -> ru via claude
would send        : 'Царствование начинается с получения · 29 октября'
```

That proves every piece works without sending anything. Now run it again with
**force** ticked but **dry run** unticked — and check your inbox.

After that, leave it alone. It runs by itself every morning.

---

## Changing things

**A different language.** Settings → Secrets and variables → Actions →
**Variables** tab → add `TARGET_LANGUAGE` with a value like `Korean`.

**A different time window.** The schedule lives in
`.github/workflows/daily-grace.yml`. The line `- cron: "*/30 7-14 * * *"`
means *every 30 minutes between 07:00 and 14:59 UTC*. Widen the hours if your
devotional arrives outside that.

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

Scheduled runs are also queued rather than exact — a job set for 09:00 may
start at 09:10 when GitHub is busy. That is normal and does not matter here,
since the devotional is waiting either way.
