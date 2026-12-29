/**
 * Daily Bible Reading pipeline and KV state management.
 *
 * State lives in the shared Workers KV namespace (binding STATE) under a
 * dedicated `bible:` prefix, completely isolated from Daily Grace:
 *
 *   bible:state                  JSON: { version, current, queue, hasStarted, emptyNotified }
 *   bible:delivered:<YYYY-MM-DD> idempotency record for the day (60-day TTL)
 *   bible:last-run               summary for the / status page and /bible UI
 *
 * Posts ONLY to `BIBLE_CHAT_ID` ("Under Father's Wings As One"), never to
 * `TELEGRAM_CHAT_ID`.
 */

import { bookByCode, versionByCode, DEFAULT_VERSION } from "./bible-books.js";
import { fetchChapter as realFetchChapter } from "./bible.js";
import { postWithIds as realPostWithIds, post as realPost, reach as realReach, messagesFor } from "./telegram.js";
import { dateIn, ConfigError } from "./pipeline.js";
import { sha256Hex } from "./text.js";

const DAY = 86400;
const CHAT_ID = /^(-?\d+|@\w{4,})$/;
export const DEFAULT_REQUIRED_READERS = 2;

export const BIBLE_STATE_KEY = "bible:state";
export const BIBLE_LAST_RUN_KEY = "bible:last-run";
export const BIBLE_CHAT_MIGRATION_KEY = "bible:chat-migration";
export const bibleDeliveredKey = (date) => `bible:delivered:${date}`;

export function requiredReaders(env) {
  const n = Number(env?.BIBLE_REQUIRED_READERS);
  return Number.isInteger(n) && n >= 1 ? n : DEFAULT_REQUIRED_READERS;
}

export function uniqueReaderCount(awaiting) {
  if (!awaiting || typeof awaiting !== "object") return 0;
  const seen = new Set();
  for (const list of Object.values(awaiting.readersByMsg || {})) {
    if (Array.isArray(list)) {
      for (const h of list) if (typeof h === "string" && h) seen.add(h);
    }
  }
  return seen.size;
}

function normalizeAwaiting(raw) {
  if (!raw || typeof raw !== "object") return null;
  const book = bookByCode(raw.book);
  const ch = Number(raw.chapter);
  if (!book || !Number.isInteger(ch) || ch < 1 || ch > book.chapters) return null;

  const version = versionByCode(raw.version)?.code || DEFAULT_VERSION;
  const messageIds = Array.isArray(raw.messageIds)
    ? [...new Set(raw.messageIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))]
    : [];

  const readersByMsg = {};
  if (raw.readersByMsg && typeof raw.readersByMsg === "object") {
    for (const [mid, list] of Object.entries(raw.readersByMsg)) {
      if (!Array.isArray(list)) continue;
      const clean = [...new Set(list.filter((x) => typeof x === "string" && x.length > 0))];
      if (clean.length) readersByMsg[String(mid)] = clean;
    }
  }

  return {
    book: book.code,
    chapter: ch,
    version,
    sentDate: typeof raw.sentDate === "string" ? raw.sentDate : "",
    messageIds,
    readersByMsg,
    completed: Boolean(raw.completed),
    overridden: Boolean(raw.overridden),
  };
}

export function emptyBibleState() {
  return {
    version: DEFAULT_VERSION,
    current: null,
    queue: [],
    hasStarted: false,
    emptyNotified: false,
    awaiting: null,
  };
}

/** Normalize raw KV JSON into a guaranteed-valid bible:state object. */
export function normalizeBibleState(raw) {
  const base = emptyBibleState();
  if (!raw || typeof raw !== "object") return base;

  const version = versionByCode(raw.version)?.code || DEFAULT_VERSION;

  let current = null;
  if (raw.current && typeof raw.current === "object") {
    const book = bookByCode(raw.current.book);
    const ch = Number(raw.current.chapter);
    if (book && Number.isInteger(ch) && ch >= 1 && ch <= book.chapters) {
      current = { book: book.code, chapter: ch };
    }
  }

  const queue = Array.isArray(raw.queue)
    ? raw.queue.map((c) => bookByCode(c)?.code).filter(Boolean)
    : [];

  const awaiting = normalizeAwaiting(raw.awaiting);

  return {
    version,
    current,
    queue,
    hasStarted: Boolean(raw.hasStarted || current || queue.length > 0 || awaiting),
    emptyNotified: Boolean(raw.emptyNotified),
    awaiting,
  };
}

export async function getBibleState(env) {
  if (!env.STATE) throw new ConfigError("The STATE KV namespace is not bound to the Worker.");
  const raw = await env.STATE.get(BIBLE_STATE_KEY);
  if (!raw) return emptyBibleState();
  try {
    return normalizeBibleState(JSON.parse(raw));
  } catch {
    return emptyBibleState();
  }
}

export async function saveBibleState(env, state) {
  if (!env.STATE) throw new ConfigError("The STATE KV namespace is not bound to the Worker.");
  const clean = normalizeBibleState(state);
  await env.STATE.put(BIBLE_STATE_KEY, JSON.stringify(clean));
  return clean;
}

/**
 * Pure update applied on /bible submission:
 * - Updates version (when provided)
 * - Optionally removes an item from the saved queue by index
 * - Appends any newly clicked books (in order) to the BACK of the queue
 * - If nothing is currently active, promotes the front of the queue to `current`
 */
export function applyBibleUpdate(
  state,
  { version, appendBooks = [], removeCurrent = false, removeQueueIndex = null, removeQueueIndices = [] } = {},
) {
  const next = normalizeBibleState(state);

  if (version !== undefined && version !== null && String(version).trim() !== "") {
    const found = versionByCode(version);
    if (!found) throw new Error(`Unsupported Bible version: ${version}`);
    next.version = found.code;
  }

  if (removeCurrent) {
    next.current = null;
  }

  const removals = new Set();
  if (removeQueueIndex !== null && removeQueueIndex !== undefined) {
    const idx = Number(removeQueueIndex);
    if (Number.isInteger(idx)) removals.add(idx);
  }
  if (Array.isArray(removeQueueIndices)) {
    for (const raw of removeQueueIndices) {
      const idx = Number(raw);
      if (Number.isInteger(idx)) removals.add(idx);
    }
  }
  if (removals.size) {
    next.queue = next.queue.filter((_, idx) => !removals.has(idx));
  }

  if (Array.isArray(appendBooks) && appendBooks.length) {
    for (const rawCode of appendBooks) {
      const book = bookByCode(rawCode);
      if (!book) throw new Error(`Unknown Bible book code: ${rawCode}`);
      next.queue.push(book.code);
    }
  }

  if (!next.current && next.queue.length > 0) {
    const first = next.queue.shift();
    next.current = { book: first, chapter: 1 };
    next.hasStarted = true;
    next.emptyNotified = false;
  } else if (next.queue.length > 0) {
    next.emptyNotified = false;
  } else if (!next.current && (removeCurrent || removals.size > 0)) {
    // Manually cleared the whole queue: don't trigger a "finished!" reminder.
    next.hasStarted = false;
    next.emptyNotified = false;
    next.awaiting = null;
  }

  return next;
}

/**
 * Process one incoming Telegram `message_reaction` webhook update.
 * Tracks unique readers (by SHA-256 hash of user.id, never raw IDs) across
 * all message IDs belonging to the currently awaited chapter.
 */
export async function recordReactionUpdate(env, update) {
  const rx = update?.message_reaction;
  if (!rx || typeof rx !== "object") return { handled: false, reason: "not_reaction" };

  const { chatId: targetChat } = await resolveBibleChatId(env);
  if (!targetChat || String(rx.chat?.id ?? "") !== targetChat) {
    return { handled: false, reason: "other_chat" };
  }

  const user = rx.user;
  if (!user || user.is_bot || user.id === undefined || user.id === null) {
    return { handled: false, reason: "no_user" };
  }

  const state = await getBibleState(env);
  if (!state.awaiting) return { handled: false, reason: "not_awaiting" };

  const messageId = Number(rx.message_id);
  if (!state.awaiting.messageIds.includes(messageId)) {
    return { handled: false, reason: "other_message" };
  }

  const userHash = await sha256Hex(String(user.id), 12);
  const key = String(messageId);
  const readers = new Set(state.awaiting.readersByMsg[key] || []);
  const hasReaction = Array.isArray(rx.new_reaction) && rx.new_reaction.length > 0;

  if (hasReaction) readers.add(userHash);
  else readers.delete(userHash);

  if (readers.size) state.awaiting.readersByMsg[key] = [...readers].sort();
  else delete state.awaiting.readersByMsg[key];

  const count = uniqueReaderCount(state.awaiting);
  const req = requiredReaders(env);
  state.awaiting.completed = Boolean(state.awaiting.overridden || count >= req);

  await saveBibleState(env, state);
  return {
    handled: true,
    book: state.awaiting.book,
    chapter: state.awaiting.chapter,
    reacted: count,
    required: req,
    completed: state.awaiting.completed,
  };
}

/** Manual override on /bible to unblock tomorrow's chapter when reactions were skipped. */
export async function markAwaitingRead(env) {
  const state = await getBibleState(env);
  if (!state.awaiting) return { state, updated: false };
  state.awaiting.overridden = true;
  state.awaiting.completed = true;
  const saved = await saveBibleState(env, state);
  return { state: saved, updated: true };
}

/**
 * Advance reading pointer after a chapter has been delivered.
 * Moves to chapter + 1 within the current book, or pops the next queued book
 * at chapter 1 once the current book finishes.
 */
export function advanceAfterDelivery(state) {
  const next = normalizeBibleState(state);
  if (!next.current) return next;

  const book = bookByCode(next.current.book);
  if (book && next.current.chapter < book.chapters) {
    next.current = { book: book.code, chapter: next.current.chapter + 1 };
  } else if (next.queue.length > 0) {
    const upcoming = next.queue.shift();
    next.current = { book: upcoming, chapter: 1 };
  } else {
    next.current = null;
    next.emptyNotified = false;
  }
  return next;
}

/** Validate and return the single target chat id for Bible readings. */
export function bibleChatId(env) {
  const raw = String(env.BIBLE_CHAT_ID || "").trim();
  if (!raw) return null;
  if (!CHAT_ID.test(raw)) {
    throw new ConfigError("BIBLE_CHAT_ID is not a valid Telegram chat id.");
  }
  return raw;
}

/**
 * Resolve the effective Bible chat id, following any saved Telegram
 * group -> supergroup migration tied to the current BIBLE_CHAT_ID secret.
 */
export async function resolveBibleChatId(env) {
  const raw = bibleChatId(env);
  if (!raw) return { chatId: null, migrated: false };
  if (!env.STATE) return { chatId: raw, migrated: false };

  const stored = await env.STATE.get(BIBLE_CHAT_MIGRATION_KEY);
  if (!stored) return { chatId: raw, migrated: false };
  try {
    const rec = JSON.parse(stored);
    const expectedHash = await sha256Hex(raw, 16);
    if (rec?.fromHash === expectedHash && typeof rec.to === "string" && CHAT_ID.test(rec.to)) {
      return { chatId: rec.to, migrated: rec.to !== raw };
    }
  } catch {
    // Ignore malformed migration entry and fall back to configured secret.
  }
  return { chatId: raw, migrated: false };
}

async function persistBibleChatMigration(env, rawChatId, migratedChatId) {
  if (!env.STATE || !rawChatId || !CHAT_ID.test(String(migratedChatId))) return;
  const fromHash = await sha256Hex(rawChatId, 16);
  await env.STATE.put(
    BIBLE_CHAT_MIGRATION_KEY,
    JSON.stringify({ fromHash, to: String(migratedChatId), at: new Date().toISOString() }),
  );
}

async function withChatMigration(env, rawChatId, chatId, fn, log) {
  try {
    return await fn(chatId);
  } catch (err) {
    const migrated = err?.migrateToChatId;
    if (!migrated || migrated === chatId || !CHAT_ID.test(migrated)) throw err;
    await persistBibleChatMigration(env, rawChatId, migrated);
    if (log) log("bible: group chat was upgraded to a supergroup; saved migrated chat id and retrying");
    return await fn(migrated);
  }
}

/**
 * Run the daily Bible reading job once.
 *
 * Options:
 * - dryRun: fetch and preview without posting, recording, or advancing chapter
 * - force: ignore today's bible:delivered:<date> guard
 * - baseUrl: optional Worker origin so empty-queue reminders link to /bible
 * - log: line sink
 * - deps: test doubles { fetchChapter, post, reach, now }
 */
export async function runBible(
  env,
  { dryRun = false, force = false, baseUrl = "", log = console.log, deps = {} } = {},
) {
  const fetchChapter = deps.fetchChapter || realFetchChapter;
  const postWithIds = deps.postWithIds || (deps.post
    ? async (...args) => ({ count: await deps.post(...args), messageIds: [] })
    : realPostWithIds);
  const post = deps.post || realPost;
  const reach = deps.reach || realReach;
  const now = deps.now ? deps.now() : Date.now();
  const zone = env.TIME_ZONE || "America/New_York";
  const today = dateIn(now, zone);
  const reqReaders = requiredReaders(env);

  if (!env.STATE) throw new ConfigError("The STATE KV namespace is not bound to the Worker.");

  const rawChatId = bibleChatId(env);
  if (!rawChatId) {
    log("bible: BIBLE_CHAT_ID is not set; skipping");
    return { status: "unconfigured", date: today, delivered: false, previews: [] };
  }
  const { chatId } = await resolveBibleChatId(env);
  if (!env.TELEGRAM_BOT_TOKEN && !dryRun) {
    throw new ConfigError("TELEGRAM_BOT_TOKEN is not set on the Worker.");
  }

  // 0. Idempotency check so 18:00 and 19:00 retries skip after 17:30 succeeds.
  if (!force && !dryRun) {
    const already = await env.STATE.get(bibleDeliveredKey(today));
    if (already !== null) {
      log(`bible: already delivered today (${today}); nothing to do`);
      return { status: "already_delivered", date: today, delivered: false, previews: [] };
    }
  }

  // 1. Load state and check reaction gate on the last sent chapter.
  let state = await getBibleState(env);
  const waitingOn = state.awaiting && !state.awaiting.completed ? state.awaiting : null;
  if (waitingOn && !force) {
    const reacted = uniqueReaderCount(waitingOn);
    const waitBook = bookByCode(waitingOn.book)?.name || waitingOn.book;
    if (!dryRun) {
      // Stay completely quiet until both readers react.
      log(`bible: waiting on ${waitBook} ${waitingOn.chapter} (${reacted}/${reqReaders} reacted); staying quiet until tomorrow`);
      return {
        status: "waiting_reactions",
        date: today,
        delivered: false,
        reacted,
        required: reqReaders,
        previews: [],
      };
    }
    log(`bible: currently waiting on ${waitBook} ${waitingOn.chapter} (${reacted}/${reqReaders} reacted) — previewing next chapter below`);
  }

  if (!state.current && state.queue.length > 0) {
    const first = state.queue.shift();
    state.current = { book: first, chapter: 1 };
    state.hasStarted = true;
    state.emptyNotified = false;
  }

  // 2. Empty queue handling.
  if (!state.current) {
    if (!state.hasStarted) {
      log("bible: no books queued yet; waiting for first selection on /bible");
      return { status: "empty_not_started", date: today, delivered: false, previews: [] };
    }
    if (state.emptyNotified && !force && !dryRun) {
      log("bible: queue is empty (reminder already sent); skipping");
      return { status: "empty_notified", date: today, delivered: false, previews: [] };
    }

    const link = baseUrl ? `${baseUrl.replace(/\/$/, "")}/bible` : "";
    const title = "Daily Bible Reading — Queue Complete";
    const body = [
      title,
      "We finished every book in our Bible reading queue!",
      link
        ? `Pick the next books we want to read here: ${link}`
        : "Open the /bible page to queue the next books we want to read.",
    ].join("\n\n");

    if (dryRun) {
      const messages = messagesFor(body, title);
      log("bible: queue finished; would send empty-queue reminder");
      return {
        status: "empty_preview",
        date: today,
        delivered: false,
        previews: [{ label: "Bible reading (queue complete)", messages }],
      };
    }

    await withChatMigration(
      env,
      rawChatId,
      chatId,
      (target) => post(env.TELEGRAM_BOT_TOKEN, target, body, title),
      log,
    );
    state.emptyNotified = true;
    state.awaiting = null;
    await saveBibleState(env, state);
    await env.STATE.put(BIBLE_LAST_RUN_KEY, JSON.stringify({
      at: new Date(now).toISOString(),
      date: today,
      reference: "Queue complete",
      version: state.version,
      status: "empty_notified",
    }));
    log("bible: sent one-time queue-complete reminder");
    return { status: "empty_notified", date: today, delivered: true, previews: [] };
  }

  // 3. Fetch the chapter passage.
  const { book: bookCode, chapter } = state.current;
  const passage = await fetchChapter(bookCode, chapter, state.version);
  log(`bible: fetched ${passage.reference} (${passage.version.code}), ${passage.verseCount} verses`);

  // 4. Preview or deliver.
  if (dryRun) {
    const messages = messagesFor(passage.text, passage.title);
    const kind = env.TELEGRAM_BOT_TOKEN
      ? await withChatMigration(env, rawChatId, chatId, (target) => reach(env.TELEGRAM_BOT_TOKEN, target), log)
      : null;
    log(
      `bible: would post ${messages.length} message(s) for ${passage.reference} (${passage.version.code})` +
        (kind ? `; bot can reach this ${kind}` : "; bot token not set, Telegram not checked"),
    );
    return {
      status: waitingOn ? "waiting_preview" : "preview",
      date: today,
      reference: passage.reference,
      version: passage.version.code,
      delivered: false,
      previews: [{ label: `${passage.reference} (${passage.version.code})`, messages }],
    };
  }

  const { count, messageIds } = await withChatMigration(
    env,
    rawChatId,
    chatId,
    (target) => postWithIds(env.TELEGRAM_BOT_TOKEN, target, passage.text, passage.title),
    log,
  );
  await env.STATE.put(
    bibleDeliveredKey(today),
    JSON.stringify({
      at: new Date(now).toISOString(),
      book: bookCode,
      chapter,
      version: passage.version.code,
      messages: count,
      messageIds,
    }),
    { expirationTtl: 60 * DAY },
  );

  const nextState = advanceAfterDelivery(state);
  nextState.awaiting = {
    book: bookCode,
    chapter,
    version: passage.version.code,
    sentDate: today,
    messageIds,
    readersByMsg: {},
    completed: false,
    overridden: false,
  };
  await saveBibleState(env, nextState);
  await env.STATE.put(BIBLE_LAST_RUN_KEY, JSON.stringify({
    at: new Date(now).toISOString(),
    date: today,
    reference: passage.reference,
    version: passage.version.code,
    messages: count,
    status: "delivered",
  }));

  const nextLabel = nextState.current
    ? `${bookByCode(nextState.current.book)?.name} ${nextState.current.chapter}`
    : "none (queue finished)";
  log(`bible: posted ${count} message(s) for ${passage.reference} (${passage.version.code}); waiting for ${reqReaders} reactions before ${nextLabel}`);

  return {
    status: "delivered",
    date: today,
    reference: passage.reference,
    version: passage.version.code,
    delivered: true,
    next: nextState.current,
    messageIds,
    previews: [],
  };
}
