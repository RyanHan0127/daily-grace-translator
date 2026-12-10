/**
 * The morning job: read the devotional, translate it once per language, and
 * post it to every group that has not had it yet.
 *
 * State lives in Workers KV (binding STATE), not in a mailbox:
 *
 *   delivered:<date>:<key>         one per group per day; its presence means
 *                                  that group has the day, so a retry skips it
 *   translation:<date>:<lang>:<fp> the translation of that exact English text,
 *                                  so a retry for one failed group does not
 *                                  pay for a second translation
 *   last-run                       a summary for the status page
 *
 * <key> is a hash of the language and chat id: neither the id nor the
 * devotional itself is ever written to a log.
 *
 * Every group is delivered on its own. One that fails is not recorded, and is
 * the only one the next run retries; the others are never posted twice.
 */

import { fetchNewest as realFetchNewest, SiteError } from "./site.js";
import { translate as realTranslate, normalizeLang } from "./translate.js";
import { parseChats, post as realPost, reach as realReach, messagesFor } from "./telegram.js";
import { splitBlocks, headingCount, sha256Hex } from "./text.js";

export class ConfigError extends Error {}

const DAY = 86400;

/** 'YYYY-MM-DD' on the wall clock of `timeZone`. */
export function dateIn(ms, timeZone) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date(ms));
}

function daysBetween(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / (DAY * 1000));
}

/** The groups, each with the key its delivery record is filed under. */
export async function destinations(env) {
  const chats = parseChats(env.TELEGRAM_CHAT_ID);
  if (!chats.length) throw new ConfigError("TELEGRAM_CHAT_ID is not set on the Worker.");
  const defaultCode = normalizeLang(env.TARGET_LANGUAGE || "Russian");
  return Promise.all(chats.map(async ([language, chat], i) => {
    const code = language ? normalizeLang(language) : defaultCode;
    return {
      code, chat,
      key: "chat" + await sha256Hex(`${code}|${chat}`, 10),
      label: `group ${i + 1} (${code})`,
    };
  }));
}

/**
 * Run once. Options: dryRun (post and record nothing), force (ignore the
 * delivery records), log (a line sink). `deps` replaces the outside world in
 * tests: { fetchNewest, translate, post, now }.
 *
 * Returns { date, delivered: [labels], failed: [labels], previews } -- a
 * preview per group in a dry run: { label, code, messages: [html] }.
 */
export async function runDaily(env, { dryRun = false, force = false, log = console.log, deps = {} } = {}) {
  const fetchNewest = deps.fetchNewest || realFetchNewest;
  const translate = deps.translate || realTranslate;
  const post = deps.post || realPost;
  const reach = deps.reach || realReach;
  const now = deps.now ? deps.now() : Date.now();
  const zone = env.TIME_ZONE || "America/New_York";

  if (!env.STATE) throw new ConfigError("The STATE KV namespace is not bound to the Worker.");
  if (!env.TELEGRAM_BOT_TOKEN && !dryRun) throw new ConfigError("TELEGRAM_BOT_TOKEN is not set on the Worker.");
  const dests = await destinations(env);

  // 0. Already done today? The 06:30 and 07:30 retries usually are, and
  //    answering from storage alone keeps them to a couple of milliseconds
  //    of CPU -- the Free plan allows 10 per run, and reading the website is
  //    most of what a run costs.
  if (!force) {
    const today = dateIn(now, zone);
    const done = await Promise.all(dests.map((d) => env.STATE.get(`delivered:${today}:${d.key}`)));
    if (done.every((v) => v !== null)) {
      log(`already delivered: nothing to do (${today}, every group)`);
      return { date: today, delivered: [], failed: [], previews: [] };
    }
  }

  // 1. The newest devotional on the website.
  const devo = await fetchNewest();
  log(`newest devotional : ${devo.date}`);
  log(`source            : website (${devo.url})`);
  const age = daysBetween(devo.date, dateIn(now, zone));
  if (age > 1) {
    throw new SiteError(`the website's newest devotional is from ${devo.date}, ${age} days ago`);
  }

  // 2. Which groups still need it?
  let due = dests;
  if (force) log("forced            : skipping the delivery check");
  else {
    const done = await Promise.all(dests.map((d) => env.STATE.get(`delivered:${devo.date}:${d.key}`)));
    due = dests.filter((_, i) => done[i] === null);
    if (!due.length) {
      log("already delivered: nothing to do");
      return { date: devo.date, delivered: [], failed: [], previews: [] };
    }
    log(`not yet delivered : ${due.map((d) => d.label).join(", ")}`);
  }

  const parts = splitBlocks(devo.text);
  log(`cleaned           : ${devo.text.length} chars, ${parts.length} paragraphs`);

  // 3. Translate once per language.
  const fingerprint = await sha256Hex(devo.text, 16);
  const versions = new Map();
  for (const code of new Set(due.map((d) => d.code))) {
    try {
      let text, backend;
      const cacheKey = `translation:${devo.date}:${code}:${fingerprint}`;
      if (code === "en") ({ text, backend } = await translate(devo.text, code, env));
      else if ((text = await env.STATE.get(cacheKey)) !== null) backend = "cached";
      else {
        ({ text, backend } = await translate(devo.text, code, env));
        await env.STATE.put(cacheKey, text, { expirationTtl: 14 * DAY });
      }
      const out = splitBlocks(text);
      if (out.length !== parts.length) {
        log(`warning           : ${parts.length} paragraphs in, ${out.length} out for ${code}`);
      }
      const title = headingCount(parts) === 4 && out.length === parts.length ? out[3] : devo.title;
      versions.set(code, { text, title, backend });
      log(`translated        : -> ${code} via ${backend}`);
    } catch (err) {
      versions.set(code, { error: err });
      log(`ERROR (${code})        : translation failed: ${err.message}`);
    }
  }

  // 4. Deliver, one group at a time, each recording its own delivery.
  const delivered = [], failed = [], previews = [];
  for (const dest of due) {
    const version = versions.get(dest.code);
    if (version.error) { failed.push(dest.label); continue; }
    try {
      if (dryRun) {
        const messages = messagesFor(version.text, version.title);
        previews.push({ label: dest.label, code: dest.code, messages });
        // Prove the token and the bot's membership without posting.
        const kind = env.TELEGRAM_BOT_TOKEN ? await reach(env.TELEGRAM_BOT_TOKEN, dest.chat) : null;
        log(`${dest.label.padEnd(18)}: would post ${messages.length} message(s) via ${version.backend}` +
          (kind ? `; bot can reach this ${kind}` : "; bot token not set, Telegram not checked"));
      } else {
        const count = await post(env.TELEGRAM_BOT_TOKEN, dest.chat, version.text, version.title);
        await env.STATE.put(`delivered:${devo.date}:${dest.key}`,
          JSON.stringify({ at: new Date(now).toISOString(), title: version.title, group: dest.label }),
          { expirationTtl: 60 * DAY });
        log(`${dest.label.padEnd(18)}: posted ${count} message(s) via ${version.backend}, recorded`);
      }
      delivered.push(dest.label);
    } catch (err) {
      log(`ERROR (${dest.label}): ${err.message}`);
      failed.push(dest.label);
    }
  }

  if (failed.length) {
    log(`not delivered     : ${failed.join(", ")} -- the next run retries only these`);
  }
  if (!dryRun) {
    await env.STATE.put("last-run", JSON.stringify({
      at: new Date(now).toISOString(), date: devo.date, title: devo.title, delivered, failed,
    }));
  }
  return { date: devo.date, delivered, failed, previews };
}
