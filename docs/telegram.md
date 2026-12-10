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
python3 local/telegram.py --discover
```

It prints every chat the bot can see:

```
  -1001234567890   supergroup   Семья
```

That number, minus sign included, is your chat id.

> Nothing listed? The bot was added but no slash-message was sent, or it was
> sent before the bot joined. Send `/hello` again and re-run.

## 4. Save both values on the Worker

The Cloudflare Worker does the posting, so both values are secrets on it:
Cloudflare dashboard → **Workers & Pages** → `daily-grace-cron` →
**Settings** → **Variables and Secrets** → **Add**, type **Secret**.

| Name | Value |
|---|---|
| `TELEGRAM_BOT_TOKEN` | the token |
| `TELEGRAM_CHAT_ID` | the id, or JSON for several groups (below) |

The token is the credential: anyone holding it can post as the bot. The chat
id alone cannot read or post to the group, but it identifies a family chat,
so it is a secret too. Neither ever appears in the Worker's logs.

(For the local tools, the same two names in `.env` let `python3 local/telegram.py
--test` post a test message.)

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
work as strings or numbers. A single plain chat id, with no JSON, also works:
that group gets `TARGET_LANGUAGE` (Russian unless changed in
`worker/wrangler.toml`).

Each group keeps its own delivery record in the Worker's storage, so a group
that fails one morning is retried by the next run without the others getting
it twice. The order of the groups does not matter.

A mistake in the JSON stops the run before anything is posted, and the error
says where -- by position, or by language and entry -- without printing any
chat id.

For each new group: add the bot to it, then find its chat id. The simplest way
without a terminal is Telegram Web -- open the group at
<https://web.telegram.org/a/> and the id is the number at the end of the
address, after the `#`, minus sign included. With the repository on a
computer, `python3 local/telegram.py --discover` lists every chat the bot can see.

## 5. Test

Open `https://daily-grace-cron.dailygrace.workers.dev/run`, enter the run key,
and press **Test**. It reads today's devotional, translates it, shows exactly
what each group would get, and asks Telegram whether the bot can reach each
group -- without posting anything. Look for `bot can reach this group` on
every line.

## How it behaves

**Long devotionals are split.** Telegram caps a message at 4096 characters.
Most days fit in one; longer ones are split between paragraphs, never
mid-sentence, and numbered `(1/2)`.

**The title is bold**, and the author's bold and italics come through.

**No duplicate posts.** Once a group has the day, every later run that
morning skips it; the 06:30 and 07:30 retries only post to a group that
failed.

## If something goes wrong

The **Test** button above names the problem; so does the Worker's log in the
Cloudflare dashboard (`daily-grace-cron` → **Observability**).

| Message | Cause |
|---|---|
| `chat not found` | Wrong id, or the bot was removed from the group. |
| `bot was kicked` / `bot is not a member` | Add the bot to the group again. |
| `Unauthorized` | The token is wrong, or BotFather revoked it. Paste the current one into the Worker's `TELEGRAM_BOT_TOKEN`. |
| `TELEGRAM_CHAT_ID is not set` | The secret is missing on the Worker. |

The bot token never appears in logs or error messages -- it is stripped out
before anything is written.
