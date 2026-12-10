# Posting to a Telegram group

Adds the family group chat as a second destination. The devotional still
arrives by email; Telegram just means nobody has to open one.

Optional — with either value below unset, the job emails as usual and skips
Telegram.

About ten minutes, once.

---

## 1. Create the bot

In Telegram, open a chat with **@BotFather** and send:

```
/newbot
```

It asks for a display name (anything, e.g. `Daily Grace`) and then a username,
which must end in `bot` — `alina_daily_grace_bot`, say.

BotFather replies with a **token** that looks like
`8123456789:AAH...`. Keep it; it is the bot's password. Anyone holding it can
post as the bot.

## 2. Add the bot to the family group

**Someone already in the group has to do this.** A bot cannot add itself and
cannot be given an invite link — the Bot API has no "join" method, only
`leaveChat`. So there is no way to do it from outside, and no reason to join
the group yourself just to let the bot in.

Whoever is in the group: open it → group name → **Add members** → search the
bot's username → add it.

A normal member is enough; it does not need to be an admin. The one exception
is a group where ordinary members cannot post — there the bot needs admin too.

## 3. Find the group's id

Telegram identifies chats by number, and group ids are negative.

In the group, someone sends any message **starting with a slash** — `/hello`
will do. That matters: by default bots only see messages addressed to them, so
without it the group stays invisible. The bot will not reply; it does not need
to.

Then, on whichever machine holds the token — not necessarily one in the group
— in the project folder:

```bash
python3 telegram.py --discover
```

It prints every chat the bot can see:

```
  -1001234567890   supergroup   Семья
```

That number, minus sign included, is your chat id.

> Nothing listed? The bot was added but no slash-message was sent, or it was
> sent before the bot joined. Send `/hello` again and re-run.

## 4. Save both values

**Locally** — add to `.env`:

```
TELEGRAM_BOT_TOKEN=8123456789:AAH...
TELEGRAM_CHAT_ID=-1001234567890
```

**On GitHub**, so the scheduled job can post:

| Where | Name | Value |
|---|---|---|
| **Secrets** | `TELEGRAM_BOT_TOKEN` | the token |
| **Secrets** | `TELEGRAM_CHAT_ID` | the id |

Both go under the `Daily Devotional Translator` environment (repo
**Settings** → **Environments**), not repository secrets: the job names the
environment, so only its secrets reach the run.

The token is the credential: anyone holding it can post as the bot. The chat
id alone cannot read or post to the group, but it identifies a family chat,
and every value the job reads from Variables is printed in plain text in the
run log -- which anyone can read on a public repository. Secrets are masked
as `***`. (A `TELEGRAM_CHAT_ID` variable still works, as a fallback.)

## More than one group

One bot can post to as many groups as you like, each in its own language.
`TELEGRAM_CHAT_ID` takes JSON, with the chat ids grouped by language:

```json
{
  "Russian": ["-1001111111111"],
  "English": ["-1001234567890"]
}
```

Any language `TARGET_LANGUAGE` accepts works as a key, and a language can
list several groups. **English** is the cleaned original: no translation, no
model call, no cost. A plain list, `["-100…", "-200…"]`, is all English. Ids
work as strings or numbers, and a GitHub secret can hold the JSON on several
lines; in `.env` it has to be on one.

**Keep the main group first.** The first chat listed is delivered alongside
the email and keeps the original delivery record; moving another group into
first place would make the job think that group already had the morning's
post, or post twice to the old first group, for one day.

A mistake in the JSON stops the run before anything is posted, and the error
says where -- by line and column, or by language and position -- without
printing any chat id into the public log.

A single plain chat id, with no JSON, still works: that group gets
`TARGET_LANGUAGE`.

For each new group: add the bot to it, then find its chat id. The simplest way
without a terminal is Telegram Web — open the group at <https://web.telegram.org/a/>
and the id is the number at the end of the address, after the `#`, minus sign
included. With the repository on a computer, `python telegram.py --discover`
lists every chat the bot can see.

Each group keeps its own delivery record, filed in the same Gmail label, so a
group that fails one morning is retried by the next run without the other
groups getting it twice. All groups are checked in a single Gmail sign-in.

## 5. Test

```bash
python3 telegram.py --test
```

Posts "Daily Grace is connected." to the group. Then a full rehearsal that
sends nothing:

```bash
python3 autotranslate.py --dry-run --force
```

Look for `telegram : would post 1 message(s)`.

---

## Turning email off

Once the group is getting the devotional, the email is probably redundant.
Set the recipient list to `none` -- in `.env` locally, and as the
`DELIVER_TO` variable on GitHub:

```
DELIVER_TO=none
```

Telegram then becomes the only delivery.

The job still has to know which days it has already done, or every run of the
morning would post the devotional again -- sixteen copies in the family chat.
With no sent email to serve as that record, it files a one-line note into a
**Daily Grace** label in your own mailbox instead. Nothing is transmitted,
nothing arrives in an inbox, and it is marked read on arrival. You can ignore
the label entirely; deleting it only causes one duplicate post.

## How it behaves

**Long devotionals are split.** Telegram caps a message at 4096 characters.
Most days fit in one; longer ones are split between paragraphs, never
mid-sentence, and numbered `(1/2)`.

**The title is bold**, the rest is plain text.

**Telegram is posted before the email.** The sent email is what marks the day
as delivered, so if Telegram fails there is no marker and the next run — five
minutes later — retries both. Nothing is silently skipped.

The trade-off: while Telegram is failing, the email waits too. If Telegram is
down and you just want the email:

```bash
python3 autotranslate.py --skip-telegram
```

**No duplicate posts.** Once a day is delivered the marker exists, and every
later run that morning exits without posting.

## If something goes wrong

| Message | Cause |
|---|---|
| `chat not found` | Wrong id, or the bot was removed from the group. Re-run `--discover`. |
| `bot was blocked by the user` / `bot is not a member` | The bot was kicked. Add it again. |
| `Unauthorized` | The token is wrong, or BotFather revoked it. |
| `not configured, skipping` | One of the two values is missing. |

The bot token never appears in logs or error messages — it is stripped out
before anything is printed.
