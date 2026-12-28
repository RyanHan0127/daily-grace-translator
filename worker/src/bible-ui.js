/**
 * Web endpoint (/bible) for managing the daily Bible reading queue and
 * translation version.
 *
 * Layout:
 * - Top horizontally scrollable queue rail (active book, saved queue, and
 *   pending selections waiting to be appended to the back of the queue).
 * - Two-column book picker (Old Testament | New Testament), each with its own
 *   independent vertical scroll container.
 * - Clicking a book animates a floating pill smoothly up into the queue rail.
 * - Clean token-based CSS variables ready to reskin with awesome-design-md.
 *
 * All write/preview actions require RUN_KEY (constant-time SHA-256 comparison).
 */

import { BIBLE_BOOKS, BIBLE_VERSIONS, bookByCode } from "./bible-books.js";
import {
  getBibleState,
  saveBibleState,
  applyBibleUpdate,
  markAwaitingRead,
  requiredReaders,
  runBible,
  BIBLE_LAST_RUN_KEY,
} from "./bible-pipeline.js";
import { setWebhook, getWebhookInfo } from "./telegram.js";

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

function renderHtml(state, lastRun, { hasRunKey, hasBibleChat, hasWebhookSecret, requiredCount, slotsLabel }) {
  const otBooks = BIBLE_BOOKS.filter((b) => b.testament === "OT");
  const ntBooks = BIBLE_BOOKS.filter((b) => b.testament === "NT");

  const bookButton = (b) =>
    `<button type="button" class="book-btn" data-code="${esc(b.code)}" data-name="${esc(b.name)}" data-chapters="${b.chapters}">` +
    `<span class="book-name">${esc(b.name)}</span>` +
    `<span class="book-meta"><span class="book-chapters">${b.chapters} ch</span><span class="book-badge" aria-hidden="true"></span></span>` +
    `</button>`;

  const versionOptions = BIBLE_VERSIONS.map(
    (v) =>
      `<option value="${esc(v.code)}"${v.code === state.version ? " selected" : ""}>` +
      `${esc(v.code)} — ${esc(v.name)}</option>`,
  ).join("");

  const lastRunText = lastRun
    ? `Last sent: ${lastRun.reference} (${lastRun.version}) on ${lastRun.date}`
    : "No chapter delivered yet";

  const chatWarning = !hasBibleChat
    ? `<div class="banner banner-warn">BIBLE_CHAT_ID secret is not set on the Worker yet — queue changes will save, and daily delivery will activate once BIBLE_CHAT_ID is added.</div>`
    : "";

  const keyWarning = !hasRunKey
    ? `<div class="banner banner-warn">RUN_KEY secret is not set on the Worker — saving changes is disabled until RUN_KEY is configured.</div>`
    : "";

  const bootstrap = {
    state,
    requiredReaders: requiredCount,
    books: BIBLE_BOOKS.map(({ code, name, chapters, testament }) => ({ code, name, chapters, testament })),
    versions: BIBLE_VERSIONS.map(({ code, name }) => ({ code, name })),
  };

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Bible Reading Queue — Under Father's Wings As One</title>
<style>
  /* Token-based minimal styling — ready for awesome-design-md reskinning */
  :root {
    --bg: #f8f7f4;
    --surface: #ffffff;
    --surface-subtle: #f1efe9;
    --ink: #1b1a18;
    --ink-muted: #64615a;
    --border: #dfdcd4;
    --border-strong: #c8c3b8;
    --accent: #2f5d50;
    --accent-hover: #244a3f;
    --accent-soft: #e6f0ec;
    --accent-ink: #ffffff;
    --pending: #9a5b25;
    --pending-soft: #fdf3e7;
    --danger: #b43b3b;
    --radius: 12px;
    --radius-sm: 8px;
    --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.05);
    --shadow-float: 0 12px 28px rgba(0, 0, 0, 0.18);
    --font-sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    --font-display: Georgia, "Times New Roman", serif;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #151513;
      --surface: #1e1e1b;
      --surface-subtle: #272622;
      --ink: #f0eee8;
      --ink-muted: #a39f95;
      --border: #33322c;
      --border-strong: #49473f;
      --accent: #5fa08c;
      --accent-hover: #74b4a0;
      --accent-soft: #1f332d;
      --accent-ink: #0f1916;
      --pending: #e3a25f;
      --pending-soft: #312518;
      --danger: #e26d6d;
      --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.25);
      --shadow-float: 0 14px 32px rgba(0, 0, 0, 0.5);
    }
  }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  html, body { margin: 0; padding: 0; }
  body {
    font: 15px/1.5 var(--font-sans);
    background: var(--bg);
    color: var(--ink);
    min-height: 100vh;
  }
  .wrap {
    max-width: 920px;
    margin: 0 auto;
    padding: 20px 16px 40px;
    display: flex;
    flex-direction: column;
    gap: 18px;
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px 16px;
  }
  h1 {
    margin: 0;
    font: 600 1.55rem/1.2 var(--font-display);
    letter-spacing: -0.01em;
  }
  .subtitle {
    margin: 4px 0 0;
    color: var(--ink-muted);
    font-size: 0.9rem;
  }
  .nav-links {
    display: flex;
    gap: 12px;
    font-size: 0.88rem;
  }
  .nav-links a {
    color: var(--ink-muted);
    text-decoration: none;
  }
  .nav-links a:hover { color: var(--ink); text-decoration: underline; }

  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 16px;
    box-shadow: var(--shadow-sm);
  }
  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 12px;
  }
  .section-title {
    margin: 0;
    font-size: 0.95rem;
    font-weight: 650;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 9px;
    border-radius: 999px;
    font-size: 0.78rem;
    font-weight: 600;
    background: var(--surface-subtle);
    color: var(--ink-muted);
    border: 1px solid var(--border);
  }
  .pill-accent {
    background: var(--accent-soft);
    color: var(--accent);
    border-color: transparent;
  }
  .pill-pending {
    background: var(--pending-soft);
    color: var(--pending);
    border-color: transparent;
  }

  /* Horizontal Queue Rail */
  .queue-controls {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .rail-btn {
    width: 30px;
    height: 30px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--ink);
    font-size: 1rem;
    line-height: 1;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: background 0.15s, border-color 0.15s;
  }
  .rail-btn:hover { background: var(--surface-subtle); border-color: var(--border-strong); }
  .rail-btn:disabled { opacity: 0.35; cursor: default; }

  .queue-track {
    display: flex;
    flex-direction: row;
    align-items: stretch;
    gap: 10px;
    overflow-x: auto;
    overflow-y: hidden;
    scroll-behavior: smooth;
    padding: 4px 2px 10px;
    scrollbar-width: thin;
    -webkit-overflow-scrolling: touch;
  }
  .queue-track::-webkit-scrollbar { height: 7px; }
  .queue-track::-webkit-scrollbar-thumb {
    background: var(--border-strong);
    border-radius: 999px;
  }
  .queue-track::-webkit-scrollbar-track { background: transparent; }

  .q-empty {
    flex: 1 0 auto;
    min-height: 76px;
    border: 1.5px dashed var(--border-strong);
    border-radius: var(--radius-sm);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 14px 20px;
    color: var(--ink-muted);
    font-size: 0.9rem;
    text-align: center;
  }
  .q-card {
    flex: 0 0 auto;
    min-width: 150px;
    max-width: 210px;
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--surface-subtle);
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 6px;
    position: relative;
    transition: transform 0.2s ease, border-color 0.2s ease, opacity 0.2s ease;
  }
  .q-card.is-current {
    background: var(--accent-soft);
    border-color: var(--accent);
  }
  .q-card.is-pending {
    background: var(--pending-soft);
    border: 1.5px dashed var(--pending);
  }
  .q-card.is-removed {
    opacity: 0.45;
    text-decoration: line-through;
  }
  .q-card.just-landed {
    animation: settle-pop 280ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  @keyframes settle-pop {
    0% { transform: scale(0.92); }
    60% { transform: scale(1.04); }
    100% { transform: scale(1); }
  }
  .q-card-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .q-tag {
    font-size: 0.72rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--ink-muted);
  }
  .q-card.is-current .q-tag { color: var(--accent); }
  .q-card.is-pending .q-tag { color: var(--pending); }

  .q-remove {
    border: none;
    background: transparent;
    color: var(--ink-muted);
    font-size: 1rem;
    line-height: 1;
    padding: 0 4px;
    cursor: pointer;
    border-radius: 4px;
  }
  .q-remove:hover { color: var(--danger); background: rgba(180, 59, 59, 0.1); }
  .q-name {
    font-weight: 650;
    font-size: 0.96rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .q-sub {
    font-size: 0.8rem;
    color: var(--ink-muted);
  }
  .queue-footer {
    margin-top: 6px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 0.83rem;
    color: var(--ink-muted);
  }
  .gate-bar {
    margin-bottom: 10px;
    padding: 9px 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--surface-subtle);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
    font-size: 0.86rem;
  }
  .gate-bar.is-waiting {
    border-color: var(--pending);
    background: var(--pending-soft);
  }
  .gate-bar.is-ready {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .gate-btn {
    font: inherit;
    font-size: 0.82rem;
    font-weight: 600;
    padding: 5px 11px;
    border-radius: 6px;
    border: 1px solid var(--border-strong);
    background: var(--surface);
    color: var(--ink);
    cursor: pointer;
  }
  .gate-btn:hover { background: var(--surface-subtle); }
  .link-btn {
    border: none;
    background: none;
    padding: 0;
    color: var(--accent);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
    text-decoration: underline;
  }
  .link-btn[hidden] { display: none; }

  /* Two-Column Independently Scrollable OT / NT Book Picker */
  .picker-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 14px;
  }
  .testament-col {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: var(--shadow-sm);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .testament-head {
    padding: 12px 14px;
    border-bottom: 1px solid var(--border);
    background: var(--surface);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .testament-head h2 {
    margin: 0;
    font-size: 0.95rem;
    font-weight: 650;
  }
  .book-scroll {
    height: clamp(280px, 44vh, 460px);
    overflow-y: auto;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    scrollbar-width: thin;
    -webkit-overflow-scrolling: touch;
  }
  .book-scroll::-webkit-scrollbar { width: 7px; }
  .book-scroll::-webkit-scrollbar-thumb {
    background: var(--border-strong);
    border-radius: 999px;
  }
  .book-btn {
    width: 100%;
    text-align: left;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 9px 11px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--ink);
    font: inherit;
    cursor: pointer;
    transition: background 0.14s, border-color 0.14s, transform 0.1s;
  }
  .book-btn:hover {
    background: var(--surface-subtle);
    border-color: var(--border-strong);
  }
  .book-btn:active { transform: scale(0.99); }
  .book-btn.is-selected {
    background: var(--pending-soft);
    border-color: var(--pending);
  }
  .book-btn.is-collapsing {
    overflow: hidden;
    pointer-events: none;
    transition: height 220ms cubic-bezier(0.22, 1, 0.36, 1),
                padding-top 220ms cubic-bezier(0.22, 1, 0.36, 1),
                padding-bottom 220ms cubic-bezier(0.22, 1, 0.36, 1),
                margin-top 220ms cubic-bezier(0.22, 1, 0.36, 1),
                margin-bottom 220ms cubic-bezier(0.22, 1, 0.36, 1),
                border-width 220ms cubic-bezier(0.22, 1, 0.36, 1),
                opacity 160ms ease;
  }
  .book-btn.just-returned {
    animation: return-pulse 520ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  .col-empty {
    padding: 20px 12px;
    text-align: center;
    font-size: 0.86rem;
    color: var(--ink-muted);
    border: 1.5px dashed var(--border);
    border-radius: var(--radius-sm);
  }
  @keyframes return-pulse {
    0% { background: var(--accent-soft); border-color: var(--accent); transform: scale(1.02); }
    65% { background: var(--accent-soft); border-color: var(--accent); transform: scale(1); }
    100% { background: var(--surface); border-color: var(--border); transform: scale(1); }
  }
  .footer-actions {
    display: inline-flex;
    align-items: center;
    gap: 12px;
  }
  .book-name {
    font-weight: 550;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .book-meta {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    flex-shrink: 0;
  }
  .book-chapters {
    font-size: 0.78rem;
    color: var(--ink-muted);
  }
  .book-badge {
    min-width: 22px;
    height: 22px;
    padding: 0 6px;
    border-radius: 999px;
    background: var(--pending);
    color: #fff;
    font-size: 0.76rem;
    font-weight: 700;
    display: none;
    align-items: center;
    justify-content: center;
  }
  .book-btn.is-selected .book-badge { display: inline-flex; }

  /* Flying book animation ghost */
  .flying-book {
    position: fixed;
    z-index: 9999;
    pointer-events: none;
    margin: 0;
    padding: 9px 12px;
    border-radius: var(--radius-sm);
    border: 1.5px solid var(--pending);
    background: var(--pending-soft);
    color: var(--ink);
    font: 600 0.92rem/1.2 var(--font-sans);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    box-shadow: var(--shadow-float);
    will-change: transform, width, height, opacity;
  }
  .flying-book.is-returning {
    border-color: var(--accent);
    background: var(--accent-soft);
  }

  /* Controls & Submit Form */
  .controls-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }
  @media (max-width: 600px) {
    .controls-grid { grid-template-columns: 1fr; }
    .picker-grid { gap: 8px; }
    .book-btn { padding: 8px 8px; font-size: 0.88rem; }
    .book-chapters { display: none; }
    .testament-head { padding: 10px; }
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .field label {
    font-size: 0.83rem;
    font-weight: 600;
    color: var(--ink-muted);
  }
  select, input[type="password"] {
    font: inherit;
    padding: 10px 12px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--ink);
    width: 100%;
  }
  .actions {
    margin-top: 14px;
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    align-items: center;
  }
  .btn-primary {
    font: inherit;
    font-weight: 600;
    padding: 10px 20px;
    border-radius: var(--radius-sm);
    border: none;
    background: var(--accent);
    color: var(--accent-ink);
    cursor: pointer;
    transition: background 0.15s;
  }
  .btn-primary:hover { background: var(--accent-hover); }
  .btn-primary:disabled { opacity: 0.5; cursor: not-allowed; }
  .btn-secondary {
    font: inherit;
    font-weight: 550;
    padding: 10px 16px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--surface);
    color: var(--ink);
    cursor: pointer;
  }
  .btn-secondary:hover { background: var(--surface-subtle); }

  .banner {
    padding: 10px 14px;
    border-radius: var(--radius-sm);
    font-size: 0.88rem;
    border: 1px solid var(--border);
    background: var(--surface-subtle);
  }
  .banner-warn {
    border-color: var(--pending);
    background: var(--pending-soft);
  }
  .banner-ok {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .banner-err {
    border-color: var(--danger);
    color: var(--danger);
  }
  #feedback[hidden] { display: none; }
  #preview-box[hidden] { display: none; }
  .preview-msg {
    border-left: 3px solid var(--accent);
    padding: 8px 12px;
    margin: 10px 0;
    white-space: pre-wrap;
    background: var(--surface-subtle);
    border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
    font-size: 0.92rem;
  }
  .preview-log {
    margin: 8px 0 0;
    padding: 10px;
    border-radius: var(--radius-sm);
    background: var(--surface-subtle);
    white-space: pre-wrap;
    font-size: 0.82rem;
    color: var(--ink-muted);
  }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>Bible Reading Queue</h1>
      <p class="subtitle">Under Father's Wings As One · Daily at ${esc(slotsLabel)} · ${esc(lastRunText)}</p>
    </div>
    <nav class="nav-links">
      <a href="/">Status</a>
      <a href="/run">Devotional Run</a>
    </nav>
  </header>

  ${chatWarning}
  ${keyWarning}

  <section class="card" aria-label="Reading queue">
    <div class="section-head">
      <h2 class="section-title">
        Reading Queue
        <span class="pill pill-accent" id="version-pill">${esc(state.version)}</span>
        <span class="pill pill-pending" id="pending-pill" hidden></span>
      </h2>
      <div class="queue-controls">
        <button type="button" class="rail-btn" id="rail-left" aria-label="Scroll queue left">&lsaquo;</button>
        <button type="button" class="rail-btn" id="rail-right" aria-label="Scroll queue right">&rsaquo;</button>
      </div>
    </div>

    <div class="gate-bar" id="gate-bar" hidden>
      <span id="gate-text"></span>
      <button type="button" class="gate-btn" id="mark-read-btn" hidden>Mark as Read</button>
    </div>

    <div class="queue-track" id="queue-track" tabindex="0" aria-live="polite"></div>

    <div class="queue-footer">
      <span id="queue-summary"></span>
      <span class="footer-actions">
        <button type="button" class="link-btn" id="undo-removals" hidden>Undo removals</button>
        <button type="button" class="link-btn" id="clear-pending" hidden>Clear new picks</button>
      </span>
    </div>
  </section>

  <section class="picker-grid" aria-label="Select Bible books in order">
    <div class="testament-col">
      <div class="testament-head">
        <h2>Old Testament</h2>
        <span class="pill" id="ot-count">${otBooks.length} books</span>
      </div>
      <div class="book-scroll" id="ot-list">
        ${otBooks.map(bookButton).join("")}
        <div class="col-empty" id="ot-empty" hidden>All Old Testament books are in your queue.</div>
      </div>
    </div>

    <div class="testament-col">
      <div class="testament-head">
        <h2>New Testament</h2>
        <span class="pill" id="nt-count">${ntBooks.length} books</span>
      </div>
      <div class="book-scroll" id="nt-list">
        ${ntBooks.map(bookButton).join("")}
        <div class="col-empty" id="nt-empty" hidden>All New Testament books are in your queue.</div>
      </div>
    </div>
  </section>

  <section class="card" aria-label="Version and submit">
    <form id="bible-form" method="post" action="/bible">
      <input type="hidden" name="books" id="books-input" value="">
      <input type="hidden" name="removeIndices" id="remove-input" value="">
      <input type="hidden" name="removeCurrent" id="remove-current-input" value="">

      <div class="controls-grid">
        <div class="field">
          <label for="version-select">Bible Version</label>
          <select id="version-select" name="version">${versionOptions}</select>
        </div>
        <div class="field">
          <label for="run-key">Run Key</label>
          <input type="password" id="run-key" name="key" placeholder="Enter RUN_KEY to save" autocomplete="current-password" required>
        </div>
      </div>

      <div class="actions">
        <button type="submit" class="btn-primary" id="submit-btn" ${hasRunKey ? "" : "disabled"}>Submit Changes</button>
        <button type="button" class="btn-secondary" id="preview-btn" ${hasRunKey ? "" : "disabled"}>Preview Next Chapter</button>
        <button type="button" class="btn-secondary" id="webhook-btn" ${hasRunKey && hasWebhookSecret ? "" : "disabled"} title="${hasWebhookSecret ? "Register Telegram reaction webhook" : "Set TELEGRAM_WEBHOOK_SECRET on Worker first"}">Setup Reaction Webhook</button>
      </div>
    </form>

    <div id="feedback" class="banner" hidden style="margin-top:12px"></div>
    <div id="preview-box" hidden style="margin-top:12px"></div>
  </section>
</div>

<script>
(() => {
  const BOOT = ${safeJson(bootstrap)};
  const BOOK_MAP = new Map(BOOT.books.map((b) => [b.code, b]));

  let savedState = BOOT.state;
  let pendingBooks = [];           // book codes clicked in order, to append to back of queue
  let pendingRemovals = new Set(); // indices in savedState.queue marked for removal
  let pendingRemoveCurrent = false;

  const track = document.getElementById("queue-track");
  const railLeft = document.getElementById("rail-left");
  const railRight = document.getElementById("rail-right");
  const summaryEl = document.getElementById("queue-summary");
  const versionPill = document.getElementById("version-pill");
  const pendingPill = document.getElementById("pending-pill");
  const clearPendingBtn = document.getElementById("clear-pending");
  const undoRemovalsBtn = document.getElementById("undo-removals");
  const versionSelect = document.getElementById("version-select");
  const keyInput = document.getElementById("run-key");
  const booksInput = document.getElementById("books-input");
  const removeInput = document.getElementById("remove-input");
  const removeCurrentInput = document.getElementById("remove-current-input");
  const form = document.getElementById("bible-form");
  const submitBtn = document.getElementById("submit-btn");
  const previewBtn = document.getElementById("preview-btn");
  const webhookBtn = document.getElementById("webhook-btn");
  const gateBar = document.getElementById("gate-bar");
  const gateText = document.getElementById("gate-text");
  const markReadBtn = document.getElementById("mark-read-btn");
  const feedbackEl = document.getElementById("feedback");
  const previewBox = document.getElementById("preview-box");
  const otCountEl = document.getElementById("ot-count");
  const ntCountEl = document.getElementById("nt-count");
  const otEmptyEl = document.getElementById("ot-empty");
  const ntEmptyEl = document.getElementById("nt-empty");
  const bookButtons = [...document.querySelectorAll(".book-btn")];
  const bookBtnMap = new Map(bookButtons.map((btn) => [btn.dataset.code, btn]));

  const reducedMotion = () => window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function booksInQueueSet() {
    const set = new Set();
    if (savedState.current && !pendingRemoveCurrent) set.add(savedState.current.book);
    savedState.queue.forEach((code, idx) => {
      if (!pendingRemovals.has(idx)) set.add(code);
    });
    for (const code of pendingBooks) set.add(code);
    return set;
  }

  function clearCollapseStyles(btn) {
    btn.classList.remove("is-collapsing");
    btn.style.height = "";
    btn.style.paddingTop = "";
    btn.style.paddingBottom = "";
    btn.style.borderWidth = "";
    btn.style.opacity = "";
    btn.style.marginTop = "";
    btn.style.marginBottom = "";
  }

  function collapseOutBookButton(btn) {
    if (!btn || reducedMotion()) {
      if (btn) btn.hidden = true;
      return;
    }
    const h = btn.getBoundingClientRect().height;
    btn.style.height = h + "px";
    btn.style.opacity = "0";
    btn.classList.add("is-collapsing");
    void btn.offsetHeight;
    btn.style.height = "0px";
    btn.style.paddingTop = "0px";
    btn.style.paddingBottom = "0px";
    btn.style.borderWidth = "0px";
    btn.style.marginBottom = "-6px";
    const finish = () => {
      // Only finalize hiding if the book is still in the queue (not immediately undone).
      if (booksInQueueSet().has(btn.dataset.code)) btn.hidden = true;
      clearCollapseStyles(btn);
    };
    btn.addEventListener("transitionend", finish, { once: true });
    setTimeout(finish, 260);
  }

  function showFeedback(message, kind) {
    feedbackEl.textContent = message;
    feedbackEl.className = "banner " + (kind === "ok" ? "banner-ok" : kind === "err" ? "banner-err" : "");
    feedbackEl.hidden = false;
  }

  function updateRailArrows() {
    railLeft.disabled = track.scrollLeft <= 2;
    railRight.disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 2;
  }

  function syncBookButtons({ skipHideCode = null, keepHiddenVisibilityCode = null } = {}) {
    const inQueue = booksInQueueSet();
    let otLeft = 0;
    let ntLeft = 0;

    for (const btn of bookButtons) {
      const code = btn.dataset.code;
      const b = BOOK_MAP.get(code);
      const queued = inQueue.has(code);

      if (queued) {
        if (code !== skipHideCode) {
          clearCollapseStyles(btn);
          btn.hidden = true;
          btn.style.visibility = "";
        }
      } else {
        clearCollapseStyles(btn);
        btn.hidden = false;
        if (code === keepHiddenVisibilityCode) btn.style.visibility = "hidden";
        else btn.style.visibility = "";
        if (b?.testament === "OT") otLeft++;
        else if (b?.testament === "NT") ntLeft++;
      }
      btn.classList.remove("is-selected");
      const badge = btn.querySelector(".book-badge");
      if (badge) badge.textContent = "";
    }

    otCountEl.textContent = otLeft + (otLeft === 1 ? " book" : " books");
    ntCountEl.textContent = ntLeft + (ntLeft === 1 ? " book" : " books");
    otEmptyEl.hidden = otLeft > 0;
    ntEmptyEl.hidden = ntLeft > 0;

    booksInput.value = pendingBooks.join(",");
    removeInput.value = [...pendingRemovals].join(",");
    removeCurrentInput.value = pendingRemoveCurrent ? "1" : "";
  }

  function scrollColumnToBook(targetBtn) {
    const scrollBox = targetBtn.closest(".book-scroll");
    if (!scrollBox) return;
    const boxRect = scrollBox.getBoundingClientRect();
    const btnRect = targetBtn.getBoundingClientRect();
    const alreadyVisible = btnRect.top >= boxRect.top + 4 && btnRect.bottom <= boxRect.bottom - 4;
    if (!alreadyVisible) {
      const relativeTop = btnRect.top - boxRect.top + scrollBox.scrollTop;
      const targetTop = relativeTop - scrollBox.clientHeight / 2 + btnRect.height / 2;
      scrollBox.scrollTop = Math.max(0, Math.min(targetTop, scrollBox.scrollHeight - scrollBox.clientHeight));
    }
  }

  function pulseReturnedBook(targetBtn) {
    targetBtn.classList.remove("just-returned");
    void targetBtn.offsetWidth;
    targetBtn.classList.add("just-returned");
    targetBtn.addEventListener("animationend", () => targetBtn.classList.remove("just-returned"), { once: true });
  }

  function animateQueueToBook(cardEl, bookCode, onStartRemoval) {
    const targetBtn = bookBtnMap.get(bookCode);
    const from = cardEl ? cardEl.getBoundingClientRect() : null;
    const book = BOOK_MAP.get(bookCode);

    // Update queue immediately so the removed card leaves the top rail as it lifts off,
    // while keeping targetBtn's canonical slot reserved (visibility: hidden) until arrival.
    onStartRemoval({ keepHiddenVisibilityCode: bookCode });

    if (!targetBtn || targetBtn.hidden) return;
    scrollColumnToBook(targetBtn);

    if (!from || reducedMotion() || !targetBtn.animate) {
      targetBtn.style.visibility = "";
      pulseReturnedBook(targetBtn);
      return;
    }

    const to = targetBtn.getBoundingClientRect();
    const ghost = document.createElement("div");
    ghost.className = "flying-book is-returning";
    const nameSpan = document.createElement("span");
    nameSpan.textContent = book ? book.name : bookCode;
    const chSpan = document.createElement("span");
    chSpan.className = "book-chapters";
    chSpan.textContent = book ? book.chapters + " ch" : "";
    ghost.append(nameSpan, chSpan);

    ghost.style.left = from.left + "px";
    ghost.style.top = from.top + "px";
    ghost.style.width = from.width + "px";
    ghost.style.height = from.height + "px";
    document.body.appendChild(ghost);

    const dx = to.left - from.left;
    const dy = to.top - from.top;
    const midX = dx * 0.45;
    const midY = dy * 0.45 - 18;

    const anim = ghost.animate(
      [
        {
          transform: "translate(0px, 0px) scale(1)",
          width: from.width + "px",
          height: from.height + "px",
          opacity: 0.98,
        },
        {
          transform: "translate(" + midX + "px, " + midY + "px) scale(1.03)",
          width: (from.width + to.width) / 2 + "px",
          height: (from.height + to.height) / 2 + "px",
          opacity: 1,
          offset: 0.5,
        },
        {
          transform: "translate(" + dx + "px, " + dy + "px) scale(1)",
          width: to.width + "px",
          height: to.height + "px",
          opacity: 0.9,
        },
      ],
      { duration: 400, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" },
    );

    anim.onfinish = () => {
      ghost.remove();
      targetBtn.style.visibility = "";
      pulseReturnedBook(targetBtn);
    };
  }

  function buildQueueCard({ tag, name, sub, cls, code, pendingIdx, onRemove, removeLabel }) {
    const card = document.createElement("div");
    card.className = "q-card " + (cls || "");
    if (code) card.dataset.code = code;
    if (pendingIdx !== undefined) card.dataset.pendingIdx = String(pendingIdx);
    const top = document.createElement("div");
    top.className = "q-card-top";
    const tagEl = document.createElement("span");
    tagEl.className = "q-tag";
    tagEl.textContent = tag;
    top.appendChild(tagEl);

    if (onRemove) {
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "q-remove";
      rm.textContent = "×";
      rm.title = removeLabel || "Remove";
      rm.setAttribute("aria-label", removeLabel || "Remove");
      rm.addEventListener("click", () => onRemove(card));
      top.appendChild(rm);
    }

    const nameEl = document.createElement("div");
    nameEl.className = "q-name";
    nameEl.textContent = name;

    const subEl = document.createElement("div");
    subEl.className = "q-sub";
    subEl.textContent = sub;

    card.append(top, nameEl, subEl);
    return card;
  }

  function countAwaitingReaders(awaiting) {
    if (!awaiting || !awaiting.readersByMsg) return 0;
    const seen = new Set();
    for (const list of Object.values(awaiting.readersByMsg)) {
      if (Array.isArray(list)) for (const id of list) seen.add(id);
    }
    return seen.size;
  }

  function renderGateBar() {
    const aw = savedState.awaiting;
    if (!aw) {
      gateBar.hidden = true;
      return;
    }
    const b = BOOK_MAP.get(aw.book);
    const label = (b ? b.name : aw.book) + " " + aw.chapter + " (" + aw.version + ")";
    const reacted = countAwaitingReaders(aw);
    const req = BOOT.requiredReaders || 2;
    gateBar.hidden = false;
    if (aw.completed) {
      gateBar.className = "gate-bar is-ready";
      gateText.textContent = aw.overridden
        ? "Marked read (override): " + label + " — next chapter ready at 5:30 PM."
        : "Both read " + label + " (" + reacted + "/" + req + " reacted) — next chapter ready at 5:30 PM.";
      markReadBtn.hidden = true;
    } else {
      gateBar.className = "gate-bar is-waiting";
      gateText.textContent = "Waiting on " + label + " (" + reacted + "/" + req + " reacted) — next chapter held until both react.";
      markReadBtn.hidden = false;
    }
  }

  function renderQueue({ hideLastPending = false } = {}) {
    renderGateBar();
    track.innerHTML = "";
    let lastPendingCard = null;
    let totalCards = 0;

    if (savedState.current && !pendingRemoveCurrent) {
      const b = BOOK_MAP.get(savedState.current.book);
      if (b) {
        track.appendChild(buildQueueCard({
          tag: "Next up",
          name: b.name,
          sub: "Ch " + savedState.current.chapter + " of " + b.chapters,
          cls: "is-current",
          code: b.code,
          removeLabel: "Remove " + b.name + " from queue",
          onRemove: (card) => {
            animateQueueToBook(card, b.code, (syncOpts) => {
              pendingRemoveCurrent = true;
              renderQueue();
              syncBookButtons(syncOpts);
            });
          },
        }));
        totalCards++;
      }
    }

    let visibleSavedPos = 0;
    savedState.queue.forEach((code, idx) => {
      if (pendingRemovals.has(idx)) return;
      const b = BOOK_MAP.get(code);
      if (!b) return;
      visibleSavedPos++;
      const promotedNext = pendingRemoveCurrent && visibleSavedPos === 1;
      track.appendChild(buildQueueCard({
        tag: promotedNext ? "Next up (unsaved)" : "Queued #" + visibleSavedPos,
        name: b.name,
        sub: promotedNext ? "Ch 1 of " + b.chapters : b.chapters + " chapters",
        cls: promotedNext ? "is-current" : "",
        code: b.code,
        removeLabel: "Remove " + b.name + " from queue",
        onRemove: (card) => {
          animateQueueToBook(card, b.code, (syncOpts) => {
            pendingRemovals.add(idx);
            renderQueue();
            syncBookButtons(syncOpts);
          });
        },
      }));
      totalCards++;
    });

    pendingBooks.forEach((code, idx) => {
      const b = BOOK_MAP.get(code);
      if (!b) return;
      const card = buildQueueCard({
        tag: "New +" + (idx + 1),
        name: b.name,
        sub: b.chapters + " chapters · unsaved",
        cls: "is-pending",
        code: b.code,
        pendingIdx: idx,
        removeLabel: "Remove " + b.name,
        onRemove: (cardEl) => {
          animateQueueToBook(cardEl, b.code, (syncOpts) => {
            pendingBooks.splice(idx, 1);
            renderQueue();
            syncBookButtons(syncOpts);
          });
        },
      });
      if (hideLastPending && idx === pendingBooks.length - 1) {
        card.style.visibility = "hidden";
      }
      track.appendChild(card);
      lastPendingCard = card;
      totalCards++;
    });

    if (totalCards === 0) {
      const empty = document.createElement("div");
      empty.className = "q-empty";
      empty.textContent = "Queue is empty — click books below in the order you want to read them.";
      track.appendChild(empty);
    }

    versionPill.textContent = savedState.version;
    const removedCount = pendingRemovals.size + (pendingRemoveCurrent ? 1 : 0);
    const pillParts = [];
    if (pendingBooks.length) pillParts.push("+" + pendingBooks.length + " to add");
    if (removedCount) pillParts.push("-" + removedCount + " to remove");
    if (pillParts.length) {
      pendingPill.textContent = pillParts.join(" · ");
      pendingPill.hidden = false;
    } else {
      pendingPill.hidden = true;
    }
    clearPendingBtn.hidden = pendingBooks.length === 0;
    undoRemovalsBtn.hidden = removedCount === 0;
    if (removedCount) undoRemovalsBtn.textContent = "Undo removals (" + removedCount + ")";

    const parts = [];
    if (savedState.current && !pendingRemoveCurrent) {
      const cur = BOOK_MAP.get(savedState.current.book);
      parts.push("Next chapter: " + (cur ? cur.name : savedState.current.book) + " " + savedState.current.chapter);
    } else if (visibleSavedPos > 0) {
      const firstKept = savedState.queue.find((_, idx) => !pendingRemovals.has(idx));
      const b = BOOK_MAP.get(firstKept);
      parts.push("Next after save: " + (b ? b.name : firstKept) + " 1");
    } else {
      parts.push("No active book yet");
    }
    const keptQueued = savedState.queue.length - pendingRemovals.size;
    parts.push(keptQueued + " saved in queue");
    if (removedCount) parts.push(removedCount + " pending removal (click Submit to save)");
    if (pendingBooks.length) {
      const names = pendingBooks.map((c, i) => (i + 1) + ". " + (BOOK_MAP.get(c)?.name || c)).join(" → ");
      parts.push("Appending: " + names);
    }
    summaryEl.textContent = parts.join(" · ");
    requestAnimationFrame(updateRailArrows);
    return lastPendingCard;
  }

  function animateBookToQueue(btn, from, targetCard, orderNum) {
    if (!targetCard || !from || reducedMotion() || !btn.animate) {
      if (targetCard) targetCard.style.visibility = "visible";
      return;
    }
    // Snap scroll to the end so targetCard's viewport coordinates are accurate.
    const prevBehavior = track.style.scrollBehavior;
    track.style.scrollBehavior = "auto";
    track.scrollLeft = track.scrollWidth;
    track.style.scrollBehavior = prevBehavior;

    const to = targetCard.getBoundingClientRect();

    const ghost = document.createElement("div");
    ghost.className = "flying-book";
    ghost.innerHTML =
      "<span></span><span class='book-badge' style='display:inline-flex'>" + orderNum + "</span>";
    ghost.firstChild.textContent = btn.dataset.name;
    ghost.style.left = from.left + "px";
    ghost.style.top = from.top + "px";
    ghost.style.width = from.width + "px";
    ghost.style.height = from.height + "px";
    document.body.appendChild(ghost);

    const dx = to.left - from.left;
    const dy = to.top - from.top;
    const midX = dx * 0.45;
    const midY = Math.min(dy * 0.55 - 32, dy - 18);

    const anim = ghost.animate(
      [
        {
          transform: "translate(0px, 0px) scale(1)",
          width: from.width + "px",
          height: from.height + "px",
          opacity: 0.96,
        },
        {
          transform: "translate(" + midX + "px, " + midY + "px) scale(1.04)",
          width: (from.width + to.width) / 2 + "px",
          height: (from.height + to.height) / 2 + "px",
          opacity: 1,
          offset: 0.55,
        },
        {
          transform: "translate(" + dx + "px, " + dy + "px) scale(0.98)",
          width: to.width + "px",
          height: to.height + "px",
          opacity: 0.9,
        },
      ],
      { duration: 380, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" },
    );

    anim.onfinish = () => {
      ghost.remove();
      targetCard.style.visibility = "visible";
      targetCard.classList.add("just-landed");
      updateRailArrows();
    };
  }

  for (const btn of bookButtons) {
    btn.addEventListener("click", () => {
      const code = btn.dataset.code;
      if (booksInQueueSet().has(code)) return;
      const from = btn.getBoundingClientRect();
      pendingBooks.push(code);
      syncBookButtons({ skipHideCode: code });
      collapseOutBookButton(btn);
      const targetCard = renderQueue({ hideLastPending: true });
      animateBookToQueue(btn, from, targetCard, pendingBooks.length);
    });
  }

  clearPendingBtn.addEventListener("click", () => {
    pendingBooks = [];
    renderQueue();
    syncBookButtons();
  });

  undoRemovalsBtn.addEventListener("click", () => {
    pendingRemovals.clear();
    pendingRemoveCurrent = false;
    renderQueue();
    syncBookButtons();
  });

  railLeft.addEventListener("click", () => { track.scrollBy({ left: -240, behavior: "smooth" }); });
  railRight.addEventListener("click", () => { track.scrollBy({ left: 240, behavior: "smooth" }); });
  track.addEventListener("scroll", updateRailArrows, { passive: true });
  window.addEventListener("resize", updateRailArrows);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    syncBookButtons();
    const key = keyInput.value.trim();
    if (!key) { showFeedback("Please enter RUN_KEY to save changes.", "err"); return; }

    submitBtn.disabled = true;
    try {
      const body = new URLSearchParams({
        action: "save",
        key,
        version: versionSelect.value,
        books: pendingBooks.join(","),
        removeIndices: [...pendingRemovals].join(","),
        removeCurrent: pendingRemoveCurrent ? "1" : "",
      });
      const res = await fetch("/bible", {
        method: "POST",
        headers: { Accept: "application/json" },
        body,
      });
      const data = await res.json();
      if (!res.ok) {
        showFeedback(data.error || "Could not save changes.", "err");
        return;
      }
      savedState = data.state;
      pendingBooks = [];
      pendingRemovals.clear();
      pendingRemoveCurrent = false;
      versionSelect.value = savedState.version;
      renderQueue();
      syncBookButtons();
      showFeedback(data.message || "Saved Bible reading queue and version.", "ok");
    } catch (err) {
      showFeedback("Network error: " + (err.message || err), "err");
    } finally {
      submitBtn.disabled = false;
    }
  });

  previewBtn.addEventListener("click", async () => {
    const key = keyInput.value.trim();
    if (!key) { showFeedback("Please enter RUN_KEY to preview the next chapter.", "err"); return; }

    previewBtn.disabled = true;
    previewBox.hidden = true;
    try {
      const body = new URLSearchParams({ action: "preview", key });
      const res = await fetch("/bible", {
        method: "POST",
        headers: { Accept: "application/json" },
        body,
      });
      const data = await res.json();
      if (!res.ok) {
        showFeedback(data.error || "Preview failed.", "err");
        return;
      }
      const chunks = [];
      if (data.logs && data.logs.length) {
        chunks.push("<pre class='preview-log'>" + data.logs.map((l) => l.replace(/&/g, "&amp;").replace(/</g, "&lt;")).join("\\n") + "</pre>");
      }
      for (const p of data.previews || []) {
        chunks.push("<h3 style='margin:12px 0 6px;font-size:0.95rem'>" + p.label.replace(/&/g, "&amp;").replace(/</g, "&lt;") + "</h3>");
        for (const m of p.messages || []) {
          chunks.push("<div class='preview-msg'>" + m + "</div>");
        }
      }
      previewBox.innerHTML = chunks.join("") || "<div class='banner'>Nothing queued to preview yet.</div>";
      previewBox.hidden = false;
      showFeedback("Preview ready (nothing posted, chapter not advanced).", "ok");
    } catch (err) {
      showFeedback("Preview failed: " + (err.message || err), "err");
    } finally {
      previewBtn.disabled = false;
    }
  });

  markReadBtn.addEventListener("click", async () => {
    const key = keyInput.value.trim();
    if (!key) { showFeedback("Please enter RUN_KEY to mark the current chapter read.", "err"); return; }

    markReadBtn.disabled = true;
    try {
      const res = await fetch("/bible", {
        method: "POST",
        headers: { Accept: "application/json" },
        body: new URLSearchParams({ action: "mark_read", key }),
      });
      const data = await res.json();
      if (!res.ok) {
        showFeedback(data.error || "Could not mark chapter read.", "err");
        return;
      }
      savedState = data.state;
      renderQueue();
      showFeedback(data.message || "Marked current chapter read.", "ok");
    } catch (err) {
      showFeedback("Network error: " + (err.message || err), "err");
    } finally {
      markReadBtn.disabled = false;
    }
  });

  webhookBtn.addEventListener("click", async () => {
    const key = keyInput.value.trim();
    if (!key) { showFeedback("Please enter RUN_KEY to register the Telegram webhook.", "err"); return; }

    webhookBtn.disabled = true;
    try {
      const res = await fetch("/bible", {
        method: "POST",
        headers: { Accept: "application/json" },
        body: new URLSearchParams({ action: "setup_webhook", key }),
      });
      const data = await res.json();
      if (!res.ok) {
        showFeedback(data.error || "Webhook registration failed.", "err");
        return;
      }
      showFeedback(data.message || "Telegram reaction webhook registered.", "ok");
    } catch (err) {
      showFeedback("Network error: " + (err.message || err), "err");
    } finally {
      webhookBtn.disabled = false;
    }
  });

  renderQueue();
  syncBookButtons();
})();
</script>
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
 * `sameSecret` is passed in from index.js so both /run and /bible share the
 * exact same constant-time secret check.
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
        hasWebhookSecret: Boolean(env.TELEGRAM_WEBHOOK_SECRET),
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

  if (action === "mark_read") {
    try {
      const { state: saved, updated } = await markAwaitingRead(env);
      return jsonResponse({
        ok: true,
        state: saved,
        message: updated
          ? "Marked current chapter read — next chapter will send at the next 5:30 PM ET slot."
          : "No chapter is currently waiting on reactions.",
      });
    } catch (err) {
      return jsonResponse({ error: err.message || String(err) }, 500);
    }
  }

  if (action === "setup_webhook") {
    if (!env.TELEGRAM_WEBHOOK_SECRET) {
      return jsonResponse({ error: "TELEGRAM_WEBHOOK_SECRET secret is not set on the Worker." }, 400);
    }
    try {
      const webhookUrl = `${new URL(request.url).origin}/telegram-webhook`;
      await setWebhook(env.TELEGRAM_BOT_TOKEN, webhookUrl, env.TELEGRAM_WEBHOOK_SECRET);
      const info = await getWebhookInfo(env.TELEGRAM_BOT_TOKEN);
      const allowed = Array.isArray(info?.allowed_updates) ? info.allowed_updates.join(", ") : "message_reaction";
      return jsonResponse({
        ok: true,
        message: `Webhook active at ${info?.url || webhookUrl} (allowed_updates: ${allowed}).`,
      });
    } catch (err) {
      return jsonResponse({ error: err.message || String(err) }, 500);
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
    if (addedNames.length) parts.push(`added ${addedNames.join(" → ")} to queue`);
    if (removedTotal) parts.push(`removed ${removedTotal} book(s) from queue`);
    const message = parts.join(" · ") + ".";

    if (wantsJson) return jsonResponse({ ok: true, state: saved, message });

    const lastRaw = await env.STATE.get(BIBLE_LAST_RUN_KEY);
    return htmlResponse(
      renderHtml(saved, formatLastRun(lastRaw), {
        hasRunKey: true,
        hasBibleChat: Boolean(env.BIBLE_CHAT_ID),
        hasWebhookSecret: Boolean(env.TELEGRAM_WEBHOOK_SECRET),
        requiredCount: requiredReaders(env),
        slotsLabel,
      }),
    );
  } catch (err) {
    return respondError(err.message || String(err), 400);
  }
}
