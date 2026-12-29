/**
 * Web endpoint (/bible) for managing the daily Bible reading queue and
 * translation version.
 *
 * Serves a lean HTML shell with live KV bootstrap data (`window.__BIBLE_BOOTSTRAP__`)
 * and loads the Vite-built React + Motion 3D Ivory & Oak Library bundle from
 * Cloudflare Workers Static Assets (`/bible-app/*`), while handling all
 * authenticated POST /bible API actions (`save`, `preview`, `deliver`).
 */

import { BIBLE_BOOKS, BIBLE_VERSIONS, BIBLE_SECTIONS, sectionForBookId, bookByCode } from "./bible-books.js";
import {
  getBibleState,
  saveBibleState,
  applyBibleUpdate,
  uniqueReaderCount,
  requiredReaders,
  runBible,
  BIBLE_LAST_RUN_KEY,
} from "./bible-pipeline.js";
import { BIBLE_APP_JS, BIBLE_APP_CSS } from "./bible-assets.js";

const esc = (s) =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const safeJson = (v) => JSON.stringify(v).replace(/</g, "\\u003c");

function formatLastRun(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Curated clothbound/leatherbound color palette by biblical section, with
 * spine (`bg`), deeper front-cover board (`cover`), and gold/cream foil (`foil`).
 */
const SECTION_PALETTES = {
  law: [
    { bg: "#2c4c3e", cover: "#213a2f", foil: "#efe0b4" },
    { bg: "#355949", cover: "#284538", foil: "#f4e6be" },
    { bg: "#234033", cover: "#1a3127", foil: "#ebd8a4" },
  ],
  history: [
    { bg: "#6c2c34", cover: "#532026", foil: "#f3e1b8" },
    { bg: "#7d353d", cover: "#61282f", foil: "#f7e9c7" },
    { bg: "#5a232a", cover: "#44191f", foil: "#eedab0" },
  ],
  wisdom: [
    { bg: "#2a3d5a", cover: "#1e2e45", foil: "#f0dfa8" },
    { bg: "#344a6b", cover: "#273852", foil: "#f5e7be" },
    { bg: "#21324a", cover: "#172437", foil: "#ebd8a0" },
  ],
  major: [
    { bg: "#6e4527", cover: "#55341c", foil: "#f4e3ba" },
    { bg: "#805331", cover: "#633f24", foil: "#f8eaca" },
    { bg: "#5c381f", cover: "#452915", foil: "#eedbb1" },
  ],
  minor: [
    { bg: "#4c5c3a", cover: "#39462b", foil: "#f1e4c0" },
    { bg: "#5a6b44", cover: "#455333", foil: "#f6ebcc" },
    { bg: "#3e4d2f", cover: "#2e3a22", foil: "#eadcb5" },
  ],
  gospels: [
    { bg: "#8d3b2b", cover: "#6f2c1f", foil: "#f9e9bc" },
    { bg: "#9e4634", cover: "#7c3526", foil: "#fcf1ce" },
    { bg: "#773022", cover: "#5b2318", foil: "#f3e0ab" },
  ],
  church_history: [
    { bg: "#8c5b28", cover: "#6c451d", foil: "#faecc4" },
  ],
  paul: [
    { bg: "#254d58", cover: "#1a3a43", foil: "#f0e2ba" },
    { bg: "#2f5d6a", cover: "#224651", foil: "#f6eac8" },
    { bg: "#1d3e47", cover: "#142d34", foil: "#ebd9ae" },
  ],
  general: [
    { bg: "#513356", cover: "#3d2541", foil: "#f4e3bc" },
    { bg: "#623e68", cover: "#4a2e4f", foil: "#f9ecd2" },
    { bg: "#432948", cover: "#311d35", foil: "#eedbb2" },
  ],
  prophecy: [
    { bg: "#692544", cover: "#4f1a33", foil: "#fbe8be" },
  ],
};

function bookStyleMeta(book) {
  const section = sectionForBookId(book.id);
  const palette = SECTION_PALETTES[section] || SECTION_PALETTES.law;
  const tone = palette[(book.id - 1) % palette.length];
  // Scale each book's physical thickness & height proportionally to chapter
  // count (1-ch letters are slim 34px x 158px; 150-ch Psalms is a stately
  // 56px x 194px hardcover). All 22 Row-1 books fit comfortably across the
  // unified oak library bookcase on desktop while staying rigid during flight.
  const weight = Math.pow(Math.min(book.chapters, 150) / 150, 0.42);
  const shelfW = Math.round(32 + weight * 24);   // 35px (1 ch) .. 56px (150 ch Psalms)
  const shelfH = Math.round(154 + weight * 40);  // 159px (1 ch) .. 194px (150 ch Psalms)
  return {
    section,
    bg: tone.bg,
    cover: tone.cover,
    foil: tone.foil,
    shelfW,
    shelfH,
  };
}

function renderHtml(state, lastRun, { hasRunKey, hasBibleChat, requiredCount, slotsLabel }) {
  const lastRunText = lastRun
    ? `Last sent: ${lastRun.reference} (${lastRun.version}) on ${lastRun.date}`
    : "No chapter delivered yet";

  const bootstrap = {
    state,
    requiredReaders: requiredCount,
    hasRunKey,
    hasBibleChat,
    slotsLabel,
    lastRunText,
    sections: BIBLE_SECTIONS,
    books: BIBLE_BOOKS.map((b) => ({
      id: b.id,
      code: b.code,
      name: b.name,
      chapters: b.chapters,
      testament: b.testament,
      ...bookStyleMeta(b),
    })),
    versions: BIBLE_VERSIONS.map(({ code, name }) => ({ code, name })),
  };

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Bible Reading Library — Under Father's Wings As One</title>
<script>(function(){var h=new Date().getHours();document.documentElement.dataset.theme=(h>=7&&h<18)?"light":"dark";})();</script>
${BIBLE_APP_CSS ? `<link rel="stylesheet" href="${esc(BIBLE_APP_CSS)}">` : ""}
</head>
<body>
<div id="root">
  <div class="wrap">
    <header>
      <div>
        <div class="eyebrow">Under Father's Wings As One</div>
        <h1>Bible Reading Library</h1>
        <p class="subtitle">Bible Queue Manager</p>
      </div>
    </header>
    <section class="card"><div id="queue-track">Loading bookshelf…</div></section>
    <section class="picker-grid">
      <div class="testament-col"><h2>Old Testament</h2></div>
      <div class="testament-col"><h2>New Testament</h2></div>
    </section>
  </div>
</div>
<script>window.__BIBLE_BOOTSTRAP__ = ${safeJson(bootstrap)};</script>
${BIBLE_APP_JS ? `<script type="module" src="${esc(BIBLE_APP_JS)}"></script>` : ""}
</body>
</html>`;
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function htmlResponse(html, status = 200) {
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function parseCodeList(raw) {
  return String(raw || "")
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
}

function parseIndexList(raw) {
  return String(raw || "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^\d+$/.test(s))
    .map(Number);
}

/**
 * Handle GET and POST /bible.
 * `sameSecret` is passed in from index.js so /run, /bible, and /telegram-webhook
 * share the exact same constant-time secret check.
 */
export async function handleBibleRoute(request, env, sameSecret) {
  const slotsLabel = `${(env.BIBLE_LOCAL_SLOTS || "17:30,18:00,19:00").split(",")[0].trim()} ${env.TIME_ZONE || "America/New_York"}`;

  if (request.method === "GET") {
    const [state, lastRaw] = env.STATE
      ? await Promise.all([getBibleState(env), env.STATE.get(BIBLE_LAST_RUN_KEY)])
      : [{ version: "NLT", current: null, queue: [], hasStarted: false, emptyNotified: false, awaiting: null }, null];
    return htmlResponse(
      renderHtml(state, formatLastRun(lastRaw), {
        hasRunKey: Boolean(env.RUN_KEY),
        hasBibleChat: Boolean(env.BIBLE_CHAT_ID),
        requiredCount: requiredReaders(env),
        slotsLabel,
      }),
    );
  }

  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  const wantsJson = (request.headers.get("accept") || "").includes("application/json");
  const respondError = (msg, status) =>
    wantsJson ? jsonResponse({ error: msg }, status) : htmlResponse(`<p>${esc(msg)}</p><p><a href="/bible">Back</a></p>`, status);

  if (!env.RUN_KEY) return respondError("RUN_KEY is not configured on the Worker.", 404);
  if (!env.STATE) return respondError("STATE KV namespace is not bound to the Worker.", 500);

  const form = await request.formData();
  if (!(await sameSecret(String(form.get("key") || ""), env.RUN_KEY))) {
    return respondError("Wrong key.", 403);
  }

  const action = String(form.get("action") || "save");

  if (action === "preview") {
    const logs = [];
    try {
      const origin = new URL(request.url).origin;
      const result = await runBible(env, { dryRun: true, baseUrl: origin, log: (l) => logs.push(l) });
      return jsonResponse({ ok: true, status: result.status, logs, previews: result.previews || [] });
    } catch (err) {
      return jsonResponse({ error: err.message || String(err), logs }, 500);
    }
  }

  if (action === "deliver") {
    const logs = [];
    try {
      const origin = new URL(request.url).origin;
      const result = await runBible(env, { dryRun: false, force: false, baseUrl: origin, log: (l) => logs.push(l) });
      const state = await getBibleState(env);
      const message = result.delivered
        ? `Sent ${result.reference} (${result.version}) to Telegram — now tracking reactions on this chapter before moving on.`
        : result.status === "already_delivered"
          ? "Today's chapter was already delivered — nothing sent."
          : result.status === "waiting_reactions"
            ? `Still waiting on both reactions (${result.reacted}/${result.required} reacted) — nothing sent.`
            : logs[logs.length - 1] || "Nothing to send right now.";
      return jsonResponse({ ok: true, status: result.status, delivered: result.delivered, state, logs, message });
    } catch (err) {
      return jsonResponse({ error: err.message || String(err), logs }, 500);
    }
  }

  try {
    const version = String(form.get("version") || "").trim();
    const appendBooks = parseCodeList(form.get("books"));
    const removeQueueIndices = parseIndexList(form.get("removeIndices"));
    const removeCurrent = String(form.get("removeCurrent") || "").trim() === "1";

    const current = await getBibleState(env);
    const updated = applyBibleUpdate(current, { version, appendBooks, removeCurrent, removeQueueIndices });
    const saved = await saveBibleState(env, updated);

    const addedNames = appendBooks.map((c) => bookByCode(c)?.name || c);
    const removedTotal = removeQueueIndices.length + (removeCurrent ? 1 : 0);
    const parts = [`Version set to ${saved.version}`];
    if (addedNames.length) parts.push(`added ${addedNames.join(" → ")} to shelf`);
    if (removedTotal) parts.push(`removed ${removedTotal} book(s) from shelf`);
    const message = parts.join(" · ") + ".";

    if (wantsJson) return jsonResponse({ ok: true, state: saved, message });

    const lastRaw = await env.STATE.get(BIBLE_LAST_RUN_KEY);
    return htmlResponse(
      renderHtml(saved, formatLastRun(lastRaw), {
        hasRunKey: true,
        hasBibleChat: Boolean(env.BIBLE_CHAT_ID),
        requiredCount: requiredReaders(env),
        slotsLabel,
      }),
    );
  } catch (err) {
    return respondError(err.message || String(err), 400);
  }
}

function adminPage(body, status = 200) {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Bible Reading Admin</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:720px;margin:0 auto;padding:16px;
background:#fafafa;color:#222}@media(prefers-color-scheme:dark){body{background:#161616;color:#eee}
input,button{background:#222;color:#eee;border-color:#555}}input,button{font:inherit;padding:10px;
border:1px solid #bbb;border-radius:8px;width:100%;box-sizing:border-box;margin:6px 0;cursor:pointer}
input{cursor:text}.meta{color:#666;font-size:.92rem;margin:0 0 14px}@media(prefers-color-scheme:dark){.meta{color:#aaa}}
pre{white-space:pre-wrap;background:rgba(127,127,127,.12);padding:12px;border-radius:8px}
.msg{border-left:3px solid #888;padding-left:12px;margin:12px 0;white-space:pre-wrap}
.links{display:flex;gap:14px;margin-top:16px;font-size:.9rem}</style>
</head><body>${body}</body></html>`, { status, headers: { "content-type": "text/html; charset=utf-8" } });
}

const ADMIN_FORM = `<form method="post" action="/bible/admin">
<input type="password" name="key" placeholder="Passcode" autocomplete="current-password" required>
<button name="action" value="preview">Preview Next Chapter (posts nothing)</button>
<button name="action" value="deliver">Send Today's Chapter (respects daily guard &amp; reaction gate)</button>
</form>
<div class="links"><a href="/bible">Bible Library</a><a href="/">Status</a><a href="/run">Devotional Run</a></div>`;

/**
 * Simple admin testing page (/bible/admin) for previewing or manually sending
 * today's Bible chapter without cluttering the customer-facing /bible library.
 */
export async function handleBibleAdminRoute(request, env, sameSecret) {
  if (!env.RUN_KEY) {
    return adminPage("<p>Bible admin tools are off: set a RUN_KEY secret on the Worker to turn them on.</p>", 404);
  }
  if (!env.STATE) {
    return adminPage("<p>STATE KV namespace is not bound to the Worker.</p>", 500);
  }

  if (request.method === "GET") {
    const state = await getBibleState(env);
    const req = requiredReaders(env);
    const nextLabel = state.current
      ? `${bookByCode(state.current.book)?.name || state.current.book} ${state.current.chapter} (${state.version})`
      : `none queued (${state.version})`;
    let gateLabel = "ready";
    if (state.awaiting) {
      const ab = bookByCode(state.awaiting.book)?.name || state.awaiting.book;
      const reacted = uniqueReaderCount(state.awaiting);
      gateLabel = `${ab} ${state.awaiting.chapter} (${reacted}/${req} reacted${state.awaiting.completed ? ", ready" : ", waiting"})`;
    }
    return adminPage(`<h1>Bible Reading Admin</h1>
<p class="meta">Next: ${esc(nextLabel)} · Gate: ${esc(gateLabel)}</p>${ADMIN_FORM}`);
  }

  if (request.method !== "POST") {
    return adminPage("<p>Method not allowed.</p>", 405);
  }

  const form = await request.formData();
  if (!(await sameSecret(String(form.get("key") || ""), env.RUN_KEY))) {
    return adminPage(`<p>Wrong passcode.</p>${ADMIN_FORM}`, 403);
  }

  const action = String(form.get("action") || "preview") === "deliver" ? "deliver" : "preview";
  const dryRun = action === "preview";
  const origin = new URL(request.url).origin;
  const lines = [];
  let result = null;
  let error = null;

  try {
    result = await runBible(env, { dryRun, force: false, baseUrl: origin, log: (l) => lines.push(l) });
  } catch (err) {
    error = err;
  }

  for (const l of lines) console.log(`[bible admin ${action}] ${l}`);
  if (error) console.error(`[bible admin ${action}] ERROR: ${error.message}`);

  const previews = (result?.previews || []).map((p) =>
    `<h2>${esc(p.label)}</h2>` + p.messages.map((m) => `<div class="msg">${m}</div>`).join("")
  ).join("");

  return adminPage(`<h1>Bible Reading Admin: ${esc(action)}</h1>
<pre>${esc(lines.join("\n"))}${error ? `\nERROR: ${esc(error.message)}` : ""}</pre>${previews}
<div class="links"><a href="/bible/admin">Back</a><a href="/bible">Bible Library</a><a href="/">Status</a></div>`, error ? 500 : 200);
}
