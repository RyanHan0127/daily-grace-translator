/**
 * Telegram: which groups, how the devotional is formatted, and posting it.
 * A port of local/telegram.py.
 */

export class TelegramError extends Error {}

const MAX_MESSAGE = 3800;   // Telegram's limit is 4096; leave room for tags
const DEFAULT_LANGUAGE = "English";
const CHAT_ID = /^(-?\d+|@\w{4,})$/;

function ordinal(n) {
  return { 1: "1st", 2: "2nd", 3: "3rd" }[n] || `${n}th`;
}

/**
 * Every group to post to, from TELEGRAM_CHAT_ID: [[language, chatId], ...].
 *
 * JSON grouping chat ids by language:
 *
 *     { "Russian": ["-1001111111111"], "English": ["-1001234567890"] }
 *
 * A plain JSON list is all English. A single plain id (or several, comma
 * separated) gets TARGET_LANGUAGE -- language comes back as "".
 *
 * The value is a secret, so a mistake is reported by position and language,
 * never by echoing an id.
 */
export function parseChats(raw) {
  raw = (raw || "").trim();
  if (!raw) return [];

  if (raw[0] !== "[" && raw[0] !== "{") {
    const entries = raw.split(/[,;\n]/).map((e) => e.trim()).filter(Boolean);
    entries.forEach((entry, i) => {
      if (!CHAT_ID.test(entry)) {
        throw new TelegramError(`TELEGRAM_CHAT_ID entry ${i + 1} of ${entries.length} is not ` +
          'a chat id. To give groups their own languages, use JSON: ' +
          '{"Russian": ["-100..."], "English": ["-100..."]}.');
      }
    });
    return entries.map((e) => ["", e]);
  }

  let data;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    // V8's message names the problem and its position, not the text.
    const where = /position \d+.*$/.exec(err.message);
    throw new TelegramError(`TELEGRAM_CHAT_ID is not valid JSON${where ? ` (${where[0]})` : ""}.`);
  }

  let groups;
  if (Array.isArray(data)) groups = [[DEFAULT_LANGUAGE, data]];
  else if (data && typeof data === "object") groups = Object.entries(data);
  else throw new TelegramError("TELEGRAM_CHAT_ID must be a JSON object of languages, or a list of chat ids.");

  const found = [];
  for (let [language, ids] of groups) {
    language = String(language).trim();
    if (!language) throw new TelegramError("TELEGRAM_CHAT_ID has an empty language name.");
    if (!Array.isArray(ids)) ids = [ids];
    if (!ids.length) throw new TelegramError(`TELEGRAM_CHAT_ID lists no chat ids under "${language}".`);
    ids.forEach((id, i) => {
      const chat = typeof id === "string" || (typeof id === "number" && Number.isInteger(id))
        ? String(id).trim() : "";
      if (!CHAT_ID.test(chat)) {
        throw new TelegramError(`TELEGRAM_CHAT_ID: the ${ordinal(i + 1)} entry under "${language}" is not a chat id.`);
      }
      if (found.some(([, seen]) => seen === chat)) {
        throw new TelegramError(`TELEGRAM_CHAT_ID: the ${ordinal(i + 1)} chat under "${language}" is ` +
          "listed more than once, so it would get the devotional twice.");
      }
      found.push([language, chat]);
    });
  }
  return found;
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
}

const EMPHASIS = /(\*\*|\*)([\s\S]+?)\1/g;

/** Escape for Telegram's HTML mode, then carry the author's emphasis over. */
export function render(text, title = "") {
  let escaped = escapeHtml(text).replace(EMPHASIS,
    (_, marker, inner) => (marker === "**" ? `<b>${inner}</b>` : `<i>${inner}</i>`));
  if (title) {
    const safe = escapeHtml(title);
    const line = new RegExp(`^${safe.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m");
    escaped = escaped.replace(line, () => `<b>${safe}</b>`);
  }
  return escaped;
}

/** Break into messages Telegram accepts, between paragraphs where possible. */
export function split(text, limit = MAX_MESSAGE) {
  const paragraphs = text.split("\n\n").filter((p) => p.trim());
  const out = [];
  let current = "";
  for (const para of paragraphs) {
    const candidate = current ? `${current}\n\n${para}` : para;
    if (candidate.length <= limit) { current = candidate; continue; }
    if (current) { out.push(current); current = ""; }
    if (para.length <= limit) { current = para; continue; }
    let piece = "";
    for (const sentence of para.split(/(?<=[.!?…»”])\s+/)) {
      const trial = `${piece} ${sentence}`.trim();
      if (trial.length <= limit) piece = trial;
      else { if (piece) out.push(piece); piece = sentence; }
    }
    current = piece;
  }
  if (current) out.push(current);
  return out.length ? out : [text.slice(0, limit)];
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

function redact(message, token) {
  if (token) message = message.split(token).join("<token>");
  return message.replace(/\/bot[0-9]+:[A-Za-z0-9_-]+/g, "/bot<token>");
}

async function call(method, token, payload) {
  let res;
  try {
    res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    throw new TelegramError(redact(`Could not reach Telegram: ${err.message || err}`, token));
  }
  let body;
  try { body = await res.json(); } catch {
    throw new TelegramError(`Telegram sent a response we could not read (HTTP ${res.status}).`);
  }
  if (!body.ok) {
    const err = new TelegramError(redact(`Telegram said: ${body.description}`, token));
    const migrated = body.parameters?.migrate_to_chat_id;
    if (migrated !== undefined && migrated !== null) err.migrateToChatId = String(migrated);
    throw err;
  }
  return body.result;
}

/**
 * Can the bot reach this chat? Asks Telegram about the chat without posting:
 * it fails if the token is wrong or revoked, or the bot is not in the group.
 * Returns the chat's type ("group", "supergroup", ...), never its name.
 */
export async function reach(token, chat) {
  if (!token) throw new TelegramError("TELEGRAM_BOT_TOKEN is not set on the Worker.");
  const result = await call("getChat", token, { chat_id: chat });
  return result.type || "chat";
}

/** The messages a post becomes, ready to send: [html, ...]. */
export function messagesFor(text, title) {
  const parts = split(render(text, title));
  return parts.length > 1
    ? parts.map((p, i) => `${p}\n\n<i>(${i + 1}/${parts.length})</i>`)
    : parts;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Post to one chat and return { count, messageIds } so callers can track
 * reactions on every part of a split message.
 */
export async function postWithIds(token, chat, text, title, { pause = sleep } = {}) {
  if (!token) throw new TelegramError("TELEGRAM_BOT_TOKEN is not set on the Worker.");
  const messages = messagesFor(text, title);
  const messageIds = [];
  for (let i = 0; i < messages.length; i++) {
    const payload = {
      chat_id: chat, text: messages[i], parse_mode: "HTML", disable_web_page_preview: true,
    };
    // One retry: a half-posted devotional in a family group is worse than a late one.
    let result;
    try {
      result = await call("sendMessage", token, payload);
    } catch (err) {
      if (err?.migrateToChatId) throw err;
      await pause(3000);
      result = await call("sendMessage", token, payload);
    }
    if (result && Number.isInteger(result.message_id)) messageIds.push(result.message_id);
    if (i + 1 < messages.length) await pause(1000);
  }
  return { count: messages.length, messageIds };
}

/** Post to one chat. Returns how many messages were sent. */
export async function post(token, chat, text, title, opts) {
  const { count } = await postWithIds(token, chat, text, title, opts);
  return count;
}

/**
 * Register a Telegram webhook subscribed ONLY to `message_reaction` updates,
 * authenticated with Telegram's X-Telegram-Bot-Api-Secret-Token header.
 */
export async function setWebhook(token, url, secretToken) {
  if (!token) throw new TelegramError("TELEGRAM_BOT_TOKEN is not set on the Worker.");
  if (!secretToken) throw new TelegramError("TELEGRAM_WEBHOOK_SECRET is not set on the Worker.");
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(secretToken)) {
    throw new TelegramError("TELEGRAM_WEBHOOK_SECRET may only contain letters, digits, '_' and '-' (1–256 chars).");
  }
  return call("setWebhook", token, {
    url,
    secret_token: secretToken,
    allowed_updates: ["message_reaction"],
  });
}

/** Inspect the bot's current webhook registration without exposing the token. */
export async function getWebhookInfo(token) {
  if (!token) throw new TelegramError("TELEGRAM_BOT_TOKEN is not set on the Worker.");
  return call("getWebhookInfo", token, {});
}
