/**
 * Daily Grace, end to end on Cloudflare.
 *
 * At 06:00 America/New_York (retries 06:30 and 07:30) this Worker reads the
 * devotional from josephprince.org, translates it once per language with
 * Claude, and posts it to every Telegram group in TELEGRAM_CHAT_ID that has
 * not had it yet. See pipeline.js for the job and its delivery records.
 *
 * Cloudflare's cron is UTC-only and 06:00 Eastern is 11:00 UTC in winter but
 * 10:00 in summer, so the crons in wrangler.toml fire at both and this
 * decides which count: only firings that land on LOCAL_SLOTS in TIME_ZONE.
 * Nobody edits anything when the clocks change.
 *
 * The status page at / reports configuration only and triggers nothing. /run
 * is a small form for running the job by hand; it needs RUN_KEY, and a GET
 * never runs anything, so a link preview cannot set it off.
 */

import { runDaily, destinations, dateIn } from "./pipeline.js";
import { bookByCode } from "./bible-books.js";
import {
  runBible,
  getBibleState,
  resolveBibleChatId,
  recordReactionUpdate,
  uniqueReaderCount,
  requiredReaders,
  BIBLE_LAST_RUN_KEY,
} from "./bible-pipeline.js";
import { handleBibleRoute, handleBibleAdminRoute } from "./bible-ui.js";

/** "HH:MM" of a moment, on the wall clock of `timeZone`. */
export function localTime(ms, timeZone) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const get = (type) => parts.find((p) => p.type === type).value;
  return `${get("hour")}:${get("minute")}`;
}

function slots(env) {
  return (env.LOCAL_SLOTS || "").split(",").map((s) => s.trim()).filter(Boolean);
}

function bibleSlots(env) {
  return (env.BIBLE_LOCAL_SLOTS || "17:30,18:00,19:00").split(",").map((s) => s.trim()).filter(Boolean);
}

// ---------------------------------------------------------------------------
// The /run form
// ---------------------------------------------------------------------------

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;");

async function sameSecret(a, b) {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest("SHA-256", enc.encode(s))));
  const ua = new Uint8Array(x), ub = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < ua.length; i++) diff |= ua[i] ^ ub[i];
  return diff === 0;
}

function page(body, status = 200) {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Daily Grace</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:720px;margin:0 auto;padding:16px;
background:#fafafa;color:#222}@media(prefers-color-scheme:dark){body{background:#161616;color:#eee}
input,button{background:#222;color:#eee;border-color:#555}}input,button{font:inherit;padding:10px;
border:1px solid #bbb;border-radius:8px;width:100%;box-sizing:border-box;margin:6px 0}
pre{white-space:pre-wrap;background:rgba(127,127,127,.12);padding:12px;border-radius:8px}
.msg{border-left:3px solid #888;padding-left:12px;margin:12px 0;white-space:pre-wrap}</style>
</head><body>${body}</body></html>`, { status, headers: { "content-type": "text/html; charset=utf-8" } });
}

const FORM = `<h1>Daily Grace</h1>
<form method="post" action="/run">
<input type="password" name="key" placeholder="Run key" autocomplete="current-password" required>
<button name="action" value="test">Test: show what each group would get (posts nothing)</button>
<button name="action" value="deliver">Deliver now (only groups that have not had today's)</button>
<button name="action" value="force">Re-send today's to every group</button>
</form>`;

async function runPage(request, env) {
  if (!env.RUN_KEY) return page("<p>Manual runs are off: set a RUN_KEY secret on the Worker to turn them on.</p>", 404);
  if (request.method === "GET") return page(FORM);
  if (request.method !== "POST") return page("<p>Method not allowed.</p>", 405);

  const form = await request.formData();
  if (!(await sameSecret(String(form.get("key") || ""), env.RUN_KEY))) {
    return page(`<p>Wrong key.</p>${FORM}`, 403);
  }
  const action = String(form.get("action") || "test");
  const dryRun = action === "test";

  const lines = [];
  let result = null, error = null;
  try {
    result = await runDaily(env, { dryRun, force: action !== "deliver", log: (l) => lines.push(l) });
  } catch (err) {
    error = err;
  }
  for (const l of lines) console.log(`[manual ${action}] ${l}`);
  if (error) console.error(`[manual ${action}] ERROR: ${error.message}`);

  const previews = (result?.previews || []).map((p) => `<h2>${esc(p.label)}</h2>` +
    p.messages.map((m) => `<div class="msg">${m}</div>`).join("")).join("");
  return page(`<h1>Daily Grace: ${esc(action)}</h1>
<pre>${esc(lines.join("\n"))}${error ? `\nERROR: ${esc(error.message)}` : ""}</pre>${previews}
<p><a href="/run">Back</a></p>`, error ? 500 : 200);
}

// ---------------------------------------------------------------------------
// Telegram webhook (message_reaction updates only)
// ---------------------------------------------------------------------------

async function telegramWebhook(request, env) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!env.TELEGRAM_WEBHOOK_SECRET) return new Response("Webhook secret not configured", { status: 404 });

  const header = request.headers.get("x-telegram-bot-api-secret-token") || "";
  if (!(await sameSecret(header, env.TELEGRAM_WEBHOOK_SECRET))) {
    return new Response("Forbidden", { status: 403 });
  }

  let update;
  try {
    update = await request.json();
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }

  const res = await recordReactionUpdate(env, update);
  if (res.handled) {
    console.log(
      `[webhook] reaction on ${res.book} ${res.chapter}: ${res.reacted}/${res.required} (completed=${res.completed})`,
    );
  }
  return new Response(JSON.stringify({ ok: true, handled: res.handled }), {
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

async function status(env) {
  let groups;
  try {
    const dests = await destinations(env);
    groups = `${dests.length} (${dests.map((d) => d.code).join(", ")})`;
  } catch (err) {
    groups = `PROBLEM: ${err.message}`;
  }
  let last = "none yet";
  if (env.STATE) {
    const raw = await env.STATE.get("last-run");
    if (raw) {
      const r = JSON.parse(raw);
      last = `${r.date} at ${r.at} -- delivered: ${r.delivered.join(", ") || "none"}` +
        (r.failed.length ? `; FAILED: ${r.failed.join(", ")}` : "");
    }
  }
  let bibleChat;
  try {
    const resolved = await resolveBibleChatId(env);
    bibleChat = resolved.chatId
      ? (resolved.migrated ? "configured (migrated to supergroup)" : "configured")
      : "not set (bible reading off)";
  } catch (err) {
    bibleChat = `PROBLEM: ${err.message}`;
  }
  let bibleNext = "none yet (/bible)";
  let bibleQueue = "empty";
  let bibleGate = `ready (${requiredReaders(env)} reactions required)`;
  let bibleLast = "none yet";
  if (env.STATE) {
    const bState = await getBibleState(env);
    const req = requiredReaders(env);
    if (bState.current) {
      const b = bookByCode(bState.current.book);
      bibleNext = `${b ? b.name : bState.current.book} ${bState.current.chapter} (${bState.version})`;
    } else {
      bibleNext = `none yet (${bState.version}, /bible)`;
    }
    if (bState.queue.length) {
      bibleQueue = bState.queue.map((c) => bookByCode(c)?.name || c).join(" -> ");
    }
    if (bState.awaiting) {
      const ab = bookByCode(bState.awaiting.book);
      const reacted = uniqueReaderCount(bState.awaiting);
      const label = bState.awaiting.completed
        ? (bState.awaiting.overridden ? "ready via override" : "ready for next day")
        : "waiting";
      bibleGate = `${ab ? ab.name : bState.awaiting.book} ${bState.awaiting.chapter} -- ${reacted}/${req} reacted (${label})`;
    }
    const bRaw = await env.STATE.get(BIBLE_LAST_RUN_KEY);
    if (bRaw) {
      const br = JSON.parse(bRaw);
      bibleLast = `${br.date} at ${br.at} -- ${br.reference} (${br.version})`;
    }
  }
  const set = (v) => (v ? "configured" : "MISSING");
  const now = Date.now();
  const lines = [
    "daily-grace: alive",
    "",
    `slots      : ${env.LOCAL_SLOTS} ${env.TIME_ZONE}`,
    `now        : ${dateIn(now, env.TIME_ZONE)} ${localTime(now, env.TIME_ZONE)} ${env.TIME_ZONE}`,
    `groups     : ${groups}`,
    `bot token  : ${set(env.TELEGRAM_BOT_TOKEN)}`,
    `claude key : ${set(env.ANTHROPIC_API_KEY)}`,
    `storage    : ${env.STATE ? "bound" : "MISSING"}`,
    `run key    : ${env.RUN_KEY ? "configured (/run, /bible, /bible/admin)" : "not set (/run and /bible writes off)"}`,
    `last run   : ${last}`,
    "",
    `bible slots: ${bibleSlots(env).join(",")} ${env.TIME_ZONE}`,
    `bible chat : ${bibleChat}`,
    `bible next : ${bibleNext}`,
    `bible queue: ${bibleQueue}`,
    `bible gate : ${bibleGate}`,
    `webhook    : ${env.TELEGRAM_WEBHOOK_SECRET ? "configured (/telegram-webhook)" : "not set"}`,
    `bible last : ${bibleLast}`,
    "",
    "This page reports status only. It does not run anything.",
  ];
  return new Response(lines.join("\n") + "\n", { headers: { "content-type": "text/plain; charset=utf-8" } });
}

export default {
  async scheduled(event, env) {
    // scheduledTime is the slot itself, not when the Worker woke up: the
    // cron can fire twenty seconds late, which must not move it off the slot.
    const local = localTime(event.scheduledTime, env.TIME_ZONE);
    const runDevo = slots(env).includes(local);
    const runBibleSlot = bibleSlots(env).includes(local);

    if (!runDevo && !runBibleSlot) {
      console.log(`skip: ${local} ${env.TIME_ZONE} is not a delivery slot (${env.LOCAL_SLOTS}; bible: ${bibleSlots(env).join(",")}); ` +
        "this is the other side of daylight saving");
      return;
    }

    const errors = [];
    if (runDevo) {
      try {
        const result = await runDaily(env, { log: (l) => console.log(l) });
        // A failure shows in Cloudflare's metrics and logs; the next slot retries.
        if (result.failed.length) errors.push(`not delivered: ${result.failed.join(", ")}`);
      } catch (err) {
        console.error(`[devotional] ERROR: ${err.message}`);
        errors.push(`devotional: ${err.message}`);
      }
    }

    if (runBibleSlot) {
      try {
        await runBible(env, { log: (l) => console.log(l) });
      } catch (err) {
        console.error(`[bible] ERROR: ${err.message}`);
        errors.push(`bible: ${err.message}`);
      }
    }

    if (errors.length) throw new Error(errors.join("; "));
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/telegram-webhook") return telegramWebhook(request, env);
    if (url.pathname === "/run") return runPage(request, env);
    if (url.pathname === "/bible/admin" || url.pathname === "/bible/admin/") {
      return handleBibleAdminRoute(request, env, sameSecret);
    }
    if (url.pathname === "/bible" || url.pathname === "/bible/") {
      return handleBibleRoute(request, env, sameSecret);
    }
    return status(env);
  },
};
