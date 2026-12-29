/**
 * Offline checks for the Worker. Run: npm test (or node test/worker.test.mjs)
 *
 * No network: josephprince.org, Claude, Telegram, GitHub and Workers KV are
 * replaced with fakes that record what they were asked. The HTML copies the
 * structure of the real pages, with made-up words -- this repository is
 * public and the devotionals are not ours to republish.
 */
import * as text from "../src/text.js";
import { parseListing, parsePost, assemble, parseDate } from "../src/site.js";
import { markBlocks, unmarkBlocks, stripMarkers, translate, normalizeLang } from "../src/translate.js";
import { parseChats, render, split, messagesFor, post } from "../src/telegram.js";
import { runDaily, dateIn } from "../src/pipeline.js";
import { BIBLE_BOOKS, BIBLE_VERSIONS, bookByCode, versionByCode, bibleComUrl } from "../src/bible-books.js";
import { cleanVerseText, extractSectionHeadings, formatChapter, fetchChapter } from "../src/bible.js";
import {
  emptyBibleState,
  applyBibleUpdate,
  advanceAfterDelivery,
  getBibleState,
  saveBibleState,
  runBible,
} from "../src/bible-pipeline.js";
import worker, { localTime } from "../src/index.js";

let ok = 0, fails = 0;
function check(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { ok++; console.log(`  PASS  ${name}`); }
  else { fails++; console.log(`  FAIL  ${name}\n        got  ${g}\n        want ${w}`); }
}
async function rejects(name, fn, contains) {
  try { await fn(); } catch (err) {
    if (String(err.message).includes(contains)) { ok++; console.log(`  PASS  ${name}`); return err; }
    fails++; console.log(`  FAIL  ${name}\n        message ${JSON.stringify(err.message)}`); return err;
  }
  fails++; console.log(`  FAIL  ${name}\n        did not throw`);
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const card = (slug, when, title) => `
  <div class="card card--dgi col-lg-4"><div class="card-block card__inner">
    <a href="/blog/daily-grace-inspirations/${slug}" class="card-block-tag">
      <div class="row"><div class="col-12"><article>
        <div class="card__image-wrapper"><div class="card__image">
          <img class="imgix-bg" ix-path="x.jpg" ix-params='{"w": 545}' style="display:none" />
          <div class="card__date"> ${when} </div>
        </div></div>
        <div class="card__bottom"><h6 class="card__title">${title}</h6>
          <div class="card__verse"> Book 1:1 </div></div>
      </article></div></div>
    </a></div></div>`;

const LISTING = `<html><head><script>var s = '<a href="/blog/daily-grace-inspirations/fake" class="card-block-tag">';</script></head><body>
<a href="/blog/daily-grace-inspirations">All devotionals</a>
${card("second-day", "Dec 04, 2026", "The Second Day")}
${card("third-day", "Dec 03, 2026", "The Third Day")}
${card("first-day", "Dec 05, 2026", "The First &amp; Best Day")}
${card("first-day", "Dec 05, 2026", "The First &amp; Best Day")}
<a href="https://www.josephprince.org/blog/daily-grace-inspirations?page=2">2</a>
</body></html>`;

const FILLER = "Grace is sufficient for every need that rises in a day, and it does not run short before the evening comes. ".repeat(3);
const FOOTER = `<div class="text-left mt-3"><small> If you are facing a challenge today, we are praying for you.<br/> &copy; Copyright 2026 </small></div>`;

const postHtml = (body, { footer = FOOTER, reference = "Psalm 1:3" } = {}) => `<html><head><title>Daily Grace</title>
<script>var x = "<p>not text</p>";</script></head><body>
<h1>All around the world, people are searching for hope.</h1>
<article><div class="daily-grace margin-bottom"><div class="container">
<div class="row"><div class="col-12 col-md-8"><section><img class="daily-grace__banner" ix-path="b.jpg"/></section></div></div>
<div class="row justify-content-center"><div class="col-12 col-md-8 tfp mt-1">
  <p class="daily-grace__title"> A Tree by the   Water </p>
  <p class="daily-grace__verse"> &ldquo;He shall be like a tree planted by the rivers of water.&rdquo; </p>
  <p class="daily-grace__verse daily-grace__verse__reference"> ${reference} </p>
  ${body}
  ${footer}
</div></div>
<div class="row"><div class="col-12"><div class="share-buttons"><span>Share</span><p>Related posts you may like</p></div></div></div>
</div></div></article><p>Give a gift today</p></body></html>`;

const BODY = `
<p>The first paragraph sets the scene. ${FILLER}</p>
<p>The second has <em>an italic phrase</em> and a <strong>bold
   word</strong> in it. ${FILLER}</p>
<figure><img ix-path="tree.jpg" alt="a tree"/><figcaption>Caption inside the figure</figcaption></figure>
<p><em>A tree planted by water never fears the heat. </em><br/><em> The roots speak of a life hidden in Him.</em></p>
<p>He fed them in the place where they ate bread (John 6:23)</p>
<p>The last paragraph closes the thought. ${FILLER}</p>
<p>This devotional is adapted from the book <em>A Made-Up Book—100 Days</em>. Visit our store for more.</p>
<p>This paragraph is below the credit and must not appear.</p>`;

// ---------------------------------------------------------------------------
console.log("site: listing");
const cards = parseListing(LISTING);
check("only daily-grace cards, duplicates once, script ignored",
  cards.map((c) => c.url.split("/").pop()), ["second-day", "third-day", "first-day"]);
check("dates parsed", cards.map((c) => c.date), ["2026-12-04", "2026-12-03", "2026-12-05"]);
check("titles decoded and tidied", cards[2].title, "The First & Best Day");
check("full month names parse too", parseDate("December 5, 2026"), "2026-12-05");
await rejects("an unknown date format is refused", () => parseDate("5th of December"), "unrecognised date");

console.log("site: post");
const parsed = parsePost(postHtml(BODY));
check("title, verse, reference", [parsed.title, parsed.verse, parsed.reference],
  ["A Tree by the Water", "“He shall be like a tree planted by the rivers of water.”", "Psalm 1:3"]);
const assembled = assemble(parsed, "2026-12-05");
const blocks = text.splitBlocks(assembled);
check("layout: scripture, reference, date, title",
  blocks.slice(0, 4), [parsed.verse, "Psalm 1:3", "Dec 5, 2026", "A Tree by the Water"]);
check("headings recognised", text.headingCount(blocks), 4);
check("emphasis carried", assembled.includes("*an italic phrase*") && assembled.includes("**bold word**"), true);
check("image and figcaption dropped", /tree\.jpg|Caption inside/.test(assembled), false);
check("italic caption after the image dropped", /never fears the heat|roots speak/.test(assembled), false);
check("a paragraph with no full stop is not merged",
  blocks.includes("He fed them in the place where they ate bread (John 6:23)"), true);
check("ends exactly at the book credit", blocks.at(-1),
  "This devotional is adapted from the book *A Made-Up Book—100 Days*.");
check("nothing after the credit", /Visit our store|below the credit/.test(assembled), false);
check("footer and page furniture dropped",
  /praying for you|Copyright|Related posts|Give a gift|not text|searching for hope/.test(assembled), false);
const noFooter = assemble(parsePost(postHtml(`<p>One. ${FILLER}${FILLER}</p><p>Two ends here.</p>`, { footer: "" })), "2026-12-05");
check("a post with neither credit nor footer still ends at its column", text.splitBlocks(noFooter).at(-1), "Two ends here.");
const afterFigure = parsePost(postHtml(`<p>Before. ${FILLER}</p><figure><img ix-path="a.jpg"/></figure><p>After the image, ordinary. ${FILLER}</p>`));
check("an ordinary paragraph after an image is kept", afterFigure.paragraphs[1].startsWith("After the image"), true);
check("list items kept", parsePost(postHtml(`<p>Intro. ${FILLER}</p><ul><li>First point.</li><li>Second.</li></ul>`)).paragraphs.slice(1),
  ["First point.", "Second."]);
await rejects("no reference -> refused", () => parsePost(postHtml(BODY, { reference: " " })), "reference");
await rejects("a reference that is not chapter:verse -> refused", () => parsePost(postHtml(BODY, { reference: "Subscribe now" })), "scripture reference");
await rejects("too short to be real -> refused", () => assemble(parsePost(postHtml("<p>Hi.</p>")), "2026-12-05"), "suspiciously short");
await rejects("not a devotional page -> refused", () => parsePost("<html><body><p>Not found</p></body></html>"), "title");

console.log("text");
check("whole-block emphasis dropped", text.emphasisCleanup("**Psalm 1:3**"), "Psalm 1:3");
check("unpaired markers dropped", text.emphasisCleanup("a *b c"), "a b c");
check("inner emphasis kept", text.emphasisCleanup("a *b* c"), "a *b* c");
check("emphasis on punctuation alone is not emphasis", text.tidyEmphasis("word*,* next"), "word, next");
check("whitespace pulled outside markers", text.tidyEmphasis("a** bold **b"), "a **bold** b");
check("credit cut mid-paragraph", text.stopAtSourceCredit(["x", "End. This devotional is taken from the book *Y*. More."]),
  ["x", "End.", "This devotional is taken from the book *Y*."]);

console.log("translate");
const src = "Hebrews 10:22\n\nlet us draw near\n\nNov 6, 2026\n\nTitle\n\nThe blood has **already** cleansed you.";
const { marked, count } = markBlocks(src);
check("markers numbered", [count, marked.startsWith("[[1]]\nHebrews 10:22\n\n[[2]]")], [5, true]);
const perfect = Array.from({ length: 5 }, (_, i) => `[[${i + 1}]]\nRU${i + 1}`).join("\n\n");
check("perfect reply rebuilt", unmarkBlocks(perfect, 5), "RU1\n\nRU2\n\nRU3\n\nRU4\n\nRU5");
check("invented blank line inside a block rejoined",
  unmarkBlocks(perfect.replace("RU3", "RU3a\n\nRU3b"), 5).split("\n\n")[2], "RU3a RU3b");
check("a dropped marker gives up", unmarkBlocks(perfect.replace("[[4]]\n", ""), 5), null);
check("a repeated marker gives up", unmarkBlocks(perfect.replace("[[5]]", "[[4]]"), 5), null);
check("no markers gives up", unmarkBlocks("RU1\n\nRU2", 2), null);
check("a marker inside a sentence is text", unmarkBlocks("[[1]]\nsee [[2]] here", 1), "see [[2]] here");
check("strip_markers cleans the fallback path", stripMarkers("[[1]]\nalpha\n\n[[2]]\nbeta"), "alpha\n\nbeta");
check("languages normalise", ["Russian", "english", "Korean", "zh"].map(normalizeLang), ["ru", "en", "ko", "zh-CN"]);

const calls = [];
const fakeClient = (reply, stop = "end_turn") => ({
  beta: { messages: { create: async (req) => { calls.push(req); return { stop_reason: stop, stop_details: null, content: [{ type: "text", text: reply }] }; } } },
});
let t = await translate(src, "en", {}, fakeClient("unused"));
check("English is the original, with no model call", [t.text, t.backend, calls.length], [src, "original", 0]);
const ruReply = ["[[1]]\nЕвреям 10:22", "[[2]]\nда приступаем", "[[3]]\n6 нояб. 2026", "[[4]]\nЗаголовок", "[[5]]\nКровь **уже** очистила *вас."].join("\n\n");
t = await translate(src, "ru", { CLAUDE_MODEL: "claude-haiku-5-5" }, fakeClient(ruReply));
check("Russian rebuilt from markers, unpaired emphasis removed",
  t.text.split("\n\n").at(-1), "Кровь **уже** очистила вас.");
check("the request names the language, model, effort and fallback",
  [calls[0].system.includes("from English into Russian"), calls[0].model, calls[0].output_config, calls[0].fallbacks, calls[0].betas],
  [true, "claude-haiku-5-5", { effort: "medium" }, "default", ["server-side-fallback-2026-07-01"]]);
await rejects("a refusal is an error, not an empty post", () => translate(src, "ru", {}, fakeClient("", "refusal")), "declined");

console.log("telegram");
const MAIN = "-1001111111111", EN = "-1009999999999";
check("one plain id (today's secret) works, in TARGET_LANGUAGE", parseChats(MAIN), [["", MAIN]]);
check("JSON grouped by language", parseChats(`{"Russian": ["${MAIN}"], "English": ["${EN}"]}`),
  [["Russian", MAIN], ["English", EN]]);
check("numbers, single ids, several per language",
  parseChats(`{"Russian": [${MAIN}, "-222"], "English": "-333", "Korean": ["@somechannel"]}`),
  [["Russian", MAIN], ["Russian", "-222"], ["English", "-333"], ["Korean", "@somechannel"]]);
check("a plain JSON list is English", parseChats(`["${EN}"]`), [["English", EN]]);
const bad = await rejects("a bad id is named by language and position",
  () => parseChats(`{"Russian": ["${MAIN}"], "Korean": ["${MAIN}x"]}`), '1st entry under "Korean"');
check("... without echoing the id", bad.message.includes(MAIN), false);
await rejects("broken JSON says where, not what", () => parseChats('{"Russian": ["-418" "-555"]}'), "position");
await rejects("the same chat twice is refused", () => parseChats(`{"Russian": ["${MAIN}"], "English": ["${MAIN}"]}`), "more than once");
check("render escapes, then carries emphasis", render("a < b & **c** *d*"), "a &lt; b &amp; <b>c</b> <i>d</i>");
check("render bolds the standalone title line only", render("Intro Title here\n\nTitle", "Title"), "Intro Title here\n\n<b>Title</b>");
check("short text is one message", messagesFor("one\n\ntwo", ""), ["one\n\ntwo"]);
const long = Array.from({ length: 30 }, (_, i) => `Paragraph ${i} ` + "x".repeat(200)).join("\n\n");
const msgs = messagesFor(long, "");
check("long text splits between paragraphs, numbered",
  [msgs.length, msgs[0].endsWith("<i>(1/2)</i>"), msgs.every((m) => m.length < 4096)], [2, true, true]);

const sent = [];
let failNext = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  sent.push({ url: String(url), body: JSON.parse(init.body) });
  if (failNext > 0) { failNext--; return new Response(JSON.stringify({ ok: false, description: `bad /bot123:SECRET/x` }), { status: 500 }); }
  return new Response(JSON.stringify({ ok: true, result: {} }));
};
check("posts one message with HTML parse mode",
  [await post("123:SECRET", EN, "hello", "", { pause: async () => {} }), sent[0].body.parse_mode, sent[0].body.chat_id], [1, "HTML", EN]);
failNext = 1; sent.length = 0;
check("retries once", await post("123:SECRET", EN, "hello", "", { pause: async () => {} }), 1);
failNext = 2;
const tgErr = await rejects("fails after the retry", () => post("123:SECRET", EN, "hello", "", { pause: async () => {} }), "Telegram said");
check("... with the token redacted", tgErr.message.includes("SECRET"), false);
globalThis.fetch = realFetch;

// ---------------------------------------------------------------------------
console.log("pipeline");
const ENGLISH = [
  "“A made-up verse.”", "Psalm 1:3", "Dec 10, 2026", "A Made-Up Title",
  "The first paragraph.", "The second paragraph.", "This devotional is adapted from the book *A Made-Up Book*.",
].join("\n\n");

function kv() {
  const store = new Map();
  return { store, get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, v); } };
}
const logged = [], posts = [], translations = [];
let failChat = null;
const deps = {
  now: () => Date.parse("2026-12-10T11:00:30Z"),
  fetchNewest: async () => ({ date: "2026-12-10", url: "u", title: "A Made-Up Title", text: ENGLISH }),
  translate: async (t, code) => {
    if (code === "en") return { text: t, backend: "original" };
    translations.push(code);
    return { text: t.split("\n\n").map((b) => `RU ${b}`).join("\n\n"), backend: "claude" };
  },
  reach: async (token, chat) => {
    if (chat === failChat) throw new Error("Telegram said: Unauthorized");
    return "group";
  },
  post: async (token, chat, t, title) => {
    if (chat === failChat) throw new Error("Telegram said: Forbidden");
    posts.push({ chat, title, last: t.split("\n\n").at(-2) });
    return 1;
  },
};
const env = (over = {}) => ({
  TELEGRAM_BOT_TOKEN: "123:abc", TIME_ZONE: "America/New_York", TARGET_LANGUAGE: "Russian",
  TELEGRAM_CHAT_ID: `{"Russian": ["${MAIN}"], "English": ["${EN}"]}`, ...over,
});
async function job(e, opts = {}) {
  logged.length = 0; posts.length = 0; translations.length = 0;
  return runDaily(e, { log: (l) => logged.push(l), deps, ...opts });
}

let e = env({ STATE: kv() });
let r = await job(e);
check("a fresh morning posts to both groups", posts.map((p) => p.chat), [MAIN, EN]);
check("Russian group gets the translation, English the original",
  posts.map((p) => p.last), ["RU The second paragraph.", "The second paragraph."]);
check("titles in each group's language", posts.map((p) => p.title), ["RU A Made-Up Title", "A Made-Up Title"]);
check("English costs no translation", translations, ["ru"]);
check("one delivery record per group, keyed by hash not id",
  [...e.STATE.store.keys()].filter((k) => k.startsWith("delivered:")).map((k) => k.includes(MAIN) || k.includes(EN)), [false, false]);
check("result lists both", r.delivered, ["group 1 (ru)", "group 2 (en)"]);
check("no chat id in the log", logged.some((l) => l.includes(MAIN) || l.includes(EN)), false);

r = await job(e);
check("second run: nothing posted, website not even read",
  [posts.length, logged.length, logged[0]], [0, 1, "already delivered: nothing to do (2026-12-10, every group)"]);

e = env({ STATE: kv() });
failChat = EN;
r = await job(e);
check("English group failing does not stop the Russian group", [posts.map((p) => p.chat), r.failed], [[MAIN], ["group 2 (en)"]]);
failChat = null;
r = await job(e);
check("the retry posts only to the failed group", posts.map((p) => p.chat), [EN]);
e = env({ STATE: kv() });
failChat = MAIN;
await job(e);
failChat = null;
await job(e);
check("a retry for a failed Russian group reuses the cached translation", [posts.map((p) => p.chat), translations], [[MAIN], []]);

e = env({ STATE: kv() });
r = await job(e, { dryRun: true });
check("a dry run posts and records nothing", [posts.length, e.STATE.store.has("last-run"),
  [...e.STATE.store.keys()].some((k) => k.startsWith("delivered:"))], [0, false, false]);
check("... but previews every group", r.previews.map((p) => [p.label, p.messages.length]), [["group 1 (ru)", 1], ["group 2 (en)", 1]]);
check("... and checks the bot can reach each group", logged.filter((l) => l.includes("bot can reach this group")).length, 2);
failChat = EN;
r = await job(env({ STATE: kv() }), { dryRun: true });
failChat = null;
check("a dry run reports a group the bot cannot reach", [r.failed, logged.some((l) => l.includes("Unauthorized"))], [["group 2 (en)"], true]);

e = env({ STATE: kv() });
await job(e);
r = await job(e, { force: true });
check("force re-sends to every group", posts.length, 2);
r = await job(env({ STATE: kv(), TELEGRAM_CHAT_ID: MAIN }));
check("today's single-id secret: one group, in Russian", posts.map((p) => p.last), ["RU The second paragraph."]);
await rejects("a stale website is an error, not a silent day",
  () => runDaily(env({ STATE: kv() }), { log: () => {}, deps: { ...deps, now: () => Date.parse("2026-12-13T11:00:00Z") } }), "3 days ago");
await rejects("missing storage is refused", () => job(env()), "STATE");
await rejects("a malformed chat list fails before anything is fetched",
  () => job(env({ STATE: kv(), TELEGRAM_CHAT_ID: `{"Russian": ["-5x"]}` })), '"Russian"');

// Supergroup upgrade auto-migration in Daily Grace morning devotional pipeline
const migDevoStore = kv();
const OLD_EN = "-598765432";
const NEW_EN = "-1002999888777";
const migDevoPosts = [];
const migDevoEnv = env({
  STATE: migDevoStore,
  TELEGRAM_CHAT_ID: JSON.stringify({ Russian: [MAIN], English: [OLD_EN] }),
});
const migDevoDeps = {
  ...deps,
  post: async (_tok, chat) => {
    migDevoPosts.push(chat);
    if (chat === OLD_EN) {
      const err = new Error("Telegram said: Bad Request: group chat was upgraded to a supergroup chat");
      err.migrateToChatId = NEW_EN;
      throw err;
    }
    return 1;
  },
};
const migDevoR1 = await runDaily(migDevoEnv, { log: () => {}, deps: migDevoDeps });
migDevoPosts.length = 0;
const migDevoR2 = await runDaily(migDevoEnv, { force: true, log: () => {}, deps: migDevoDeps });
check("morning devotional auto-migrates upgraded supergroup and reuses new id next run",
  [migDevoR1.delivered, migDevoR1.failed, migDevoR2.delivered, migDevoPosts],
  [["group 1 (ru)", "group 2 (en)"], [], ["group 1 (ru)", "group 2 (en)"], [MAIN, NEW_EN]]);

// ---------------------------------------------------------------------------
console.log("worker");
check("New York time across daylight saving",
  ["2026-12-10T11:00:00Z", "2027-07-01T10:00:00Z", "2027-03-14T10:00:00Z"].map((s) => localTime(Date.parse(s), "America/New_York")),
  ["06:00", "06:00", "06:00"]);

// The whole Worker, with only the network faked: site pages, the real
// Anthropic SDK talking to a fake API, bolls.life, and Telegram.
const TODAY_ISO = dateIn(Date.now(), "America/New_York");
const [TY, TM, TD] = TODAY_ISO.split("-").map(Number);
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const TODAY_LABEL = `${MONTH_NAMES[TM - 1]} ${String(TD).padStart(2, "0")}, ${TY}`;
const LIVE_LISTING = card("a-tree-by-the-water", TODAY_LABEL, "A Tree by the Water");
const BIBLE_CHAT = "-1009998887777";
const FAKE_EXO_VERSES = [
  { pk: 1, verse: 1, text: "These are the names of the sons of Israel who moved to Egypt with their father:" },
  { pk: 2, verse: 2, text: "Reuben, Simeon, Levi, Judah," },
];
const FAKE_EXO_LSB_VERSES = [
  { pk: 1, verse: 1, text: "<b>Israel Multiplies in Egypt</b><br/>Now these are the names of the sons of Israel." },
  { pk: 2, verse: 2, text: "Reuben, Simeon, Levi, and Judah;" },
];
const network = [];
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === "string" ? input : input.url;
  const body = init.body ?? (input instanceof Request ? await input.text() : undefined);
  network.push({ url, headers: init.headers instanceof Headers ? Object.fromEntries(init.headers) : init.headers, body });
  if (url.endsWith("/blog/daily-grace-inspirations")) return new Response(`<html><body>${LIVE_LISTING}</body></html>`);
  if (url.includes("/blog/daily-grace-inspirations/")) return new Response(postHtml(BODY));
  if (url.startsWith("https://bolls.life/get-chapter/LSB/")) {
    return new Response(JSON.stringify(FAKE_EXO_LSB_VERSES), { headers: { "content-type": "application/json" } });
  }
  if (url.startsWith("https://bolls.life/get-chapter/")) {
    return new Response(JSON.stringify(FAKE_EXO_VERSES), { headers: { "content-type": "application/json" } });
  }
  if (url.startsWith("https://api.anthropic.com")) {
    const req = JSON.parse(body);
    const n = (req.messages[0].content.match(/^\[\[\d+\]\]$/gm) || []).length;
    const reply = Array.from({ length: n }, (_, i) => `[[${i + 1}]]\nПеревод ${i + 1}`).join("\n\n");
    return new Response(JSON.stringify({ id: "msg_1", type: "message", role: "assistant", model: req.model,
      content: [{ type: "text", text: reply }], stop_reason: "end_turn", stop_details: null,
      usage: { input_tokens: 10, output_tokens: 10 } }), { headers: { "content-type": "application/json" } });
  }
  if (url.startsWith("https://api.telegram.org")) {
    if (url.endsWith("/sendMessage")) {
      return new Response(JSON.stringify({ ok: true, result: { message_id: 500 + network.length } }));
    }
    if (url.endsWith("/getWebhookInfo")) {
      return new Response(JSON.stringify({
        ok: true,
        result: { url: "https://x/telegram-webhook", allowed_updates: ["message_reaction"] },
      }));
    }
    return new Response(JSON.stringify({ ok: true, result: { type: "supergroup" } }));
  }
  throw new Error(`unexpected fetch ${url}`);
};
const consoleLog = console.log, consoleErr = console.error;
const out = [];
const capture = () => { out.length = 0; console.log = (s) => out.push(s); console.error = (s) => out.push(`E ${s}`); };
const release = () => { console.log = consoleLog; console.error = consoleErr; };
const wenv = (over = {}) => ({ ...env({ STATE: kv(), ANTHROPIC_API_KEY: "sk-test", CLAUDE_MODEL: "claude-haiku-5-5",
  LOCAL_SLOTS: "06:00,06:30,07:30" }), ...over });

let we = wenv();
capture(); network.length = 0;
await worker.scheduled({ scheduledTime: Date.parse("2026-12-10T10:00:00Z") }, we);
release();
check("05:00 in winter: skipped, nothing fetched", [network.length, out[0].startsWith("skip: 05:00")], [0, true]);

capture(); network.length = 0;
await worker.scheduled({ scheduledTime: Date.parse("2026-12-10T11:00:00Z") }, we);
release();
const tg = network.filter((n) => n.url.startsWith("https://api.telegram.org")).map((n) => JSON.parse(n.body));
const anthropicCall = network.find((n) => n.url.startsWith("https://api.anthropic.com"));
check("06:00 live: reads the site, translates once, posts to both groups",
  [tg.map((m) => m.chat_id), tg[0].text.includes("Перевод 4"), tg[1].text.includes("A Tree by the Water")],
  [[MAIN, EN], true, true]);
check("the real SDK sends the beta header and fallback", [anthropicCall.url.includes("/v1/messages"),
  JSON.stringify(anthropicCall.headers).includes("server-side-fallback-2026-07-01"),
  JSON.parse(anthropicCall.body).fallbacks], [true, true, "default"]);
check("nothing is sent to GitHub", network.some((n) => n.url.startsWith("https://api.github.com")), false);
capture(); network.length = 0;
await worker.scheduled({ scheduledTime: Date.parse("2026-12-10T11:30:00Z") }, we);
release();
check("06:30 retry after a full delivery: answered from storage, website not loaded",
  [network.length, out.some((l) => l.startsWith(`already delivered: nothing to do (${TODAY_ISO}`))], [0, true]);

const statusText = await (await worker.fetch(new Request("https://x/"), wenv())).text();
check("status page: groups by language, no ids, no secrets",
  [statusText.includes("groups     : 2 (ru, en)"), statusText.includes(MAIN), statusText.includes("sk-test"), statusText.includes("123:abc")],
  [true, false, false, false]);
check("/run is off without a RUN_KEY", (await worker.fetch(new Request("https://x/run"), wenv())).status, 404);
const form = (fields) => new Request("https://x/run", { method: "POST", body: new URLSearchParams(fields) });
check("/run GET runs nothing", [(await worker.fetch(new Request("https://x/run"), wenv({ RUN_KEY: "k" }))).status], [200]);
check("/run with a wrong key", (await worker.fetch(form({ key: "nope", action: "deliver" }), wenv({ RUN_KEY: "k" }))).status, 403);
network.length = 0;
const testPage = await (await worker.fetch(form({ key: "k", action: "test" }), wenv({ RUN_KEY: "k" }))).text();
const tgCalls = network.filter((n) => n.url.startsWith("https://api.telegram.org")).map((n) => n.url.split("/").pop());
check("/run test previews both groups, checks them, and posts nothing",
  [testPage.includes("group 1 (ru)"), testPage.includes("group 2 (en)"), tgCalls],
  [true, true, ["getChat", "getChat"]]);
network.length = 0;
await worker.fetch(form({ key: "k", action: "deliver" }), wenv({ RUN_KEY: "k" }));
check("/run deliver posts to both groups", network.filter((n) => n.url.endsWith("/sendMessage")).length, 2);

// ---------------------------------------------------------------------------
console.log("bible: books & formatter");
const ot = BIBLE_BOOKS.filter((b) => b.testament === "OT");
const nt = BIBLE_BOOKS.filter((b) => b.testament === "NT");
check("canonical 66 books (39 OT, 27 NT) and 1,189 chapters",
  [BIBLE_BOOKS.length, ot.length, nt.length,
    ot.reduce((s, b) => s + b.chapters, 0), nt.reduce((s, b) => s + b.chapters, 0)],
  [66, 39, 27, 929, 260]);
check("book & version lookup and bible.com URL",
  [bookByCode("exo").name, bookByCode("EXO").id, versionByCode("nlt").bibleComId, bibleComUrl("EXO", 1, "NLT")],
  ["Exodus", 2, 116, "https://www.bible.com/bible/116/EXO.1.NLT"]);
check("cleanVerseText strips Strong's numbers & footnotes and keeps emphasis",
  cleanVerseText("In the beginning<S>7225</S> God<sup>1</sup> <i>really</i> created<S>1254</S>."),
  "In the beginning God *really* created.");
check("cleanVerseText handles inline headings with <br/>",
  cleanVerseText("<b>Israel Multiplies</b><br/>Now these <i>are</i> the names."),
  "**Israel Multiplies**\nNow these *are* the names.");
const formatted = formatChapter(bookByCode("EXO"), 1, versionByCode("NLT"), FAKE_EXO_VERSES);
check("formatChapter includes title, verses, and bible.com link",
  [formatted.title, formatted.text.includes("**1** These are the names"),
    formatted.text.includes("https://www.bible.com/bible/116/EXO.1.NLT")],
  ["Daily Bible Reading — Exodus 1 (NLT)", true, true]);

// Mid-chapter-only section headings (no heading on verse 1, splits mid-chapter)
const midChapterVerses = [
  { pk: 1, verse: 1, text: "The Lord continued speaking to Moses." },
  { pk: 2, verse: 2, text: "Tell Aaron everything I command you." },
  { pk: 8, verse: 8, text: "Then the Lord said to Moses and Aaron," },
  { pk: 14, verse: 14, text: "Then the Lord said to Moses, Pharaoh's heart is stubborn." },
];
const midLsb = [
  { pk: 1, verse: 1, text: "And Yahweh spoke to Moses." },
  { pk: 8, verse: 8, text: "<b>Aaron’s Staff Becomes a Serpent</b><br/>Now Yahweh spoke to Moses and Aaron." },
  { pk: 14, verse: 14, text: "<b>The Plague of Water Turning to Blood</b><br/>Then Yahweh said to Moses." },
];
const midHeadings = extractSectionHeadings(midLsb);
const formattedMid = formatChapter(bookByCode("EXO"), 7, versionByCode("NLT"), midChapterVerses, { headings: midHeadings });
const midBlocks = formattedMid.text.split("\n\n");
check("mid-chapter headings split stanzas without forcing a verse-1 title",
  [midHeadings.has(1), midBlocks[2].startsWith("**1** "),
    midBlocks.includes("**Aaron’s Staff Becomes a Serpent**"),
    midBlocks.includes("**The Plague of Water Turning to Blood**"),
    midBlocks[midBlocks.indexOf("**Aaron’s Staff Becomes a Serpent**") + 1].startsWith("**8** ")],
  [false, true, true, true, true]);

// fetchChapter overlays supplemental LSB section headings onto NLT chapters
const fetchedWithHeadings = await fetchChapter("EXO", 1, "NLT");
check("fetchChapter overlays section headings onto NLT chapters",
  fetchedWithHeadings.text.includes("**Israel Multiplies in Egypt**\n\n**1** These are the names"),
  true);

await rejects("fetchChapter refuses out-of-range chapter", () => fetchChapter("EXO", 41, "NLT"), "Invalid chapter");
await rejects("fetchChapter refuses unknown version", () => fetchChapter("EXO", 1, "NOPE"), "Unsupported Bible version");

// ---------------------------------------------------------------------------
console.log("bible: queue & pipeline");
let st = emptyBibleState();
check("starts empty with NLT default", [st.version, st.current, st.queue, st.hasStarted], ["NLT", null, [], false]);
st = applyBibleUpdate(st, { version: "NLT", appendBooks: ["EXO", "LUK"] });
check("first submit promotes Exodus 1 to current and queues Luke",
  [st.current, st.queue, st.hasStarted], [{ book: "EXO", chapter: 1 }, ["LUK"], true]);
st = applyBibleUpdate(st, { version: "ESV", appendBooks: ["ROM", "PSA"] });
check("second submit appends to BACK of queue and updates version",
  [st.version, st.current, st.queue], ["ESV", { book: "EXO", chapter: 1 }, ["LUK", "ROM", "PSA"]]);
st = applyBibleUpdate(st, { removeQueueIndices: [1] });
check("removing a queued index removes only that book", st.queue, ["LUK", "PSA"]);
const removedCurrent = applyBibleUpdate(st, { removeCurrent: true });
check("removing current book promotes next queued book at ch 1",
  [removedCurrent.current, removedCurrent.queue], [{ book: "LUK", chapter: 1 }, ["PSA"]]);
const clearedAll = applyBibleUpdate({ version: "NLT", current: { book: "EXO", chapter: 1 }, queue: [], hasStarted: true },
  { removeCurrent: true });
check("removing the only book resets cleanly without triggering finished reminder",
  [clearedAll.current, clearedAll.queue, clearedAll.hasStarted], [null, [], false]);
st = advanceAfterDelivery(st);
check("advancing mid-book increments chapter", [st.current, st.queue], [{ book: "EXO", chapter: 2 }, ["LUK", "PSA"]]);
st = advanceAfterDelivery({ ...st, current: { book: "EXO", chapter: 40 } });
check("finishing last chapter of book promotes next queued book at ch 1",
  [st.current, st.queue], [{ book: "LUK", chapter: 1 }, ["PSA"]]);
st = advanceAfterDelivery({ ...st, current: { book: "PSA", chapter: 150 }, queue: [] });
check("finishing final queued book leaves current null", [st.current, st.queue], [null, []]);

// Live pipeline & schedule isolation
const bStore = kv();
const bEnv = wenv({ STATE: bStore, BIBLE_CHAT_ID: BIBLE_CHAT, RUN_KEY: "k", BIBLE_LOCAL_SLOTS: "17:30,18:00,19:00" });

// 1. Empty initial state at 17:30 does nothing (no posts, no fetches).
capture(); network.length = 0;
await worker.scheduled({ scheduledTime: Date.parse("2026-12-10T22:30:00Z") }, bEnv);
release();
check("17:30 ET with empty initial state posts nothing", network.length, 0);

// 2. /bible GET renders 2-column OT/NT picker & horizontal queue rail
const bibleGet = await worker.fetch(new Request("https://x/bible"), bEnv);
const bibleHtml = await bibleGet.text();
check("/bible GET renders OT, NT, and horizontal queue track",
  [bibleGet.status, bibleHtml.includes("Old Testament"), bibleHtml.includes("New Testament"),
    bibleHtml.includes('id="queue-track"'), bibleHtml.includes(BIBLE_CHAT)],
  [200, true, true, true, false]);

// 3. /bible POST enforces RUN_KEY
const bibleForm = (fields) => new Request("https://x/bible", {
  method: "POST",
  headers: { Accept: "application/json" },
  body: new URLSearchParams(fields),
});
check("/bible POST rejects wrong key", (await worker.fetch(bibleForm({ key: "bad", version: "NLT", books: "EXO" }), bEnv)).status, 403);
check("/bible POST returns 404 without RUN_KEY", (await worker.fetch(bibleForm({ key: "k", version: "NLT", books: "EXO" }), wenv({ STATE: bStore }))).status, 404);

// 4. /bible POST saves Exodus -> Luke and NLT, then appends Romans to back
const save1Res = await worker.fetch(bibleForm({ key: "k", version: "NLT", books: "EXO,LUK" }), bEnv);
const save1 = await save1Res.json();
check("/bible POST saves initial ordered selection",
  [save1Res.status, save1.state.version, save1.state.current, save1.state.queue],
  [200, "NLT", { book: "EXO", chapter: 1 }, ["LUK"]]);

const save2 = await (await worker.fetch(bibleForm({ key: "k", version: "NLT", books: "ROM" }), bEnv)).json();
check("/bible POST appends subsequent selection to back of queue",
  [save2.state.current, save2.state.queue],
  [{ book: "EXO", chapter: 1 }, ["LUK", "ROM"]]);

// 4b. /bible POST can remove saved queued books and/or current book
const rmEnv = wenv({ STATE: kv(), BIBLE_CHAT_ID: BIBLE_CHAT, RUN_KEY: "k" });
await worker.fetch(bibleForm({ key: "k", version: "NLT", books: "EXO,LUK,ROM" }), rmEnv);
const rmRes = await (await worker.fetch(bibleForm({ key: "k", version: "NLT", removeCurrent: "1", removeIndices: "0" }), rmEnv)).json();
check("/bible POST removes active and queued books and promotes remaining book",
  [rmRes.ok, rmRes.state.current, rmRes.state.queue],
  [true, { book: "ROM", chapter: 1 }, []]);

// 5. /bible preview does not post and does not advance chapter
network.length = 0;
const prevRes = await (await worker.fetch(bibleForm({ key: "k", action: "preview" }), bEnv)).json();
const stateAfterPreview = await getBibleState(bEnv);
check("/bible preview returns Exodus 1 preview without posting or advancing",
  [prevRes.ok, prevRes.previews[0].label, stateAfterPreview.current.chapter,
    network.some((n) => n.url.endsWith("/sendMessage"))],
  [true, "Exodus 1 (NLT)", 1, false]);

// 6. 17:30 ET winter (22:30 UTC) posts ONLY to BIBLE_CHAT_ID (never TELEGRAM_CHAT_ID) and advances to ch 2
capture(); network.length = 0;
await worker.scheduled({ scheduledTime: Date.parse("2026-12-10T22:30:00Z") }, bEnv);
release();
const bibleSends = network.filter((n) => n.url.endsWith("/sendMessage")).map((n) => JSON.parse(n.body));
const stateAfterSend = await getBibleState(bEnv);
check("17:30 ET posts ONLY to BIBLE_CHAT_ID and advances Exodus to ch 2",
  [bibleSends.map((m) => m.chat_id), bibleSends[0].text.includes("Exodus 1 (NLT)"),
    bibleSends[0].text.includes("https://www.bible.com/bible/116/EXO.1.NLT"),
    network.some((n) => n.url.includes("josephprince.org")), stateAfterSend.current],
  [[BIBLE_CHAT], true, true, false, { book: "EXO", chapter: 2 }]);

// 7. 18:00 ET retry (23:00 UTC) skips because today was already delivered
capture(); network.length = 0;
await worker.scheduled({ scheduledTime: Date.parse("2026-12-10T23:00:00Z") }, bEnv);
release();
check("18:00 ET retry after delivery skips with zero network calls and does not double-advance",
  [network.length, (await getBibleState(bEnv)).current],
  [0, { book: "EXO", chapter: 2 }]);

// 8. Summer EDT 17:30 (21:30 UTC) matches Bible slot
check("17:30 ET in winter and summer UTC slots",
  [localTime(Date.parse("2026-12-10T22:30:00Z"), "America/New_York"),
    localTime(Date.parse("2027-07-01T21:30:00Z"), "America/New_York")],
  ["17:30", "17:30"]);

// 9. Status page shows Bible status without leaking BIBLE_CHAT_ID
const bStatus = await (await worker.fetch(new Request("https://x/"), bEnv)).text();
check("status page reports Bible status without leaking chat id",
  [bStatus.includes("bible chat : configured"), bStatus.includes("bible next : Exodus 2 (NLT)"),
    bStatus.includes("bible queue: Luke -> Romans"), bStatus.includes(BIBLE_CHAT)],
  [true, true, true, false]);

// 10. Exhausted queue sends one-time reminder only once
const emptyKv = kv();
const emptyEnv = wenv({ STATE: emptyKv, BIBLE_CHAT_ID: BIBLE_CHAT });
await saveBibleState(emptyEnv, { version: "NLT", current: null, queue: [], hasStarted: true, emptyNotified: false });
network.length = 0;
const r1 = await runBible(emptyEnv, { log: () => {}, baseUrl: "https://example.workers.dev" });
const r2 = await runBible(emptyEnv, { log: () => {}, baseUrl: "https://example.workers.dev" });
check("finished queue sends reminder once then stays quiet",
  [r1.delivered, r2.delivered, network.filter((n) => n.url.endsWith("/sendMessage")).length],
  [true, false, 1]);

// ---------------------------------------------------------------------------
console.log("bible: reaction gate & webhook");
const rxKv = kv();
const rxEnv = wenv({
  STATE: rxKv,
  BIBLE_CHAT_ID: BIBLE_CHAT,
  RUN_KEY: "k",
  TELEGRAM_WEBHOOK_SECRET: "wh_secret_123",
  BIBLE_REQUIRED_READERS: "2",
});
await saveBibleState(rxEnv, { version: "NLT", current: { book: "EXO", chapter: 2 }, queue: ["LEV"], hasStarted: true });

// Day 1: sends Exodus 2 and creates awaiting gate with returned message_id
network.length = 0;
const day1 = await runBible(rxEnv, { log: () => {}, deps: { now: () => Date.parse("2026-12-28T22:30:00Z") } });
const day1State = await getBibleState(rxEnv);
const sentMsgId = day1.messageIds[0];
check("Day 1 posts Exodus 2, captures message_id, and starts awaiting 0/2",
  [day1.delivered, Number.isInteger(sentMsgId), day1State.current, day1State.awaiting.completed, day1State.awaiting.messageIds],
  [true, true, { book: "EXO", chapter: 3 }, false, [sentMsgId]]);

// Webhook rejects missing/wrong secret
const whReq = (payload, secret = "wh_secret_123") => new Request("https://x/telegram-webhook", {
  method: "POST",
  headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": secret },
  body: JSON.stringify(payload),
});
check("webhook rejects wrong secret token",
  (await worker.fetch(whReq({ message_reaction: {} }, "wrong"), rxEnv)).status, 403);
check("webhook returns 404 when secret not configured",
  (await worker.fetch(whReq({ message_reaction: {} }), wenv({ STATE: rxKv }))).status, 404);

// Reaction from another chat (e.g. Alina's family chat) is ignored
const otherChatRes = await (await worker.fetch(whReq({
  message_reaction: {
    chat: { id: Number(MAIN) },
    message_id: sentMsgId,
    user: { id: 111, is_bot: false },
    old_reaction: [],
    new_reaction: [{ type: "emoji", emoji: "👍" }],
  },
}), rxEnv)).json();
check("webhook ignores reactions from other chats", otherChatRes.handled, false);

// Partner 1 reacts 👍, then changes to ❤️ -> still 1/2
await worker.fetch(whReq({
  message_reaction: {
    chat: { id: Number(BIBLE_CHAT) },
    message_id: sentMsgId,
    user: { id: 1001, is_bot: false },
    old_reaction: [],
    new_reaction: [{ type: "emoji", emoji: "👍" }],
  },
}), rxEnv);
await worker.fetch(whReq({
  message_reaction: {
    chat: { id: Number(BIBLE_CHAT) },
    message_id: sentMsgId,
    user: { id: 1001, is_bot: false },
    old_reaction: [{ type: "emoji", emoji: "👍" }],
    new_reaction: [{ type: "emoji", emoji: "❤️" }],
  },
}), rxEnv);

// Day 2 with only 1/2 reacted: stays completely quiet and holds Exodus 3
network.length = 0;
const day2Hold = await runBible(rxEnv, { log: () => {}, deps: { now: () => Date.parse("2026-12-29T22:30:00Z") } });
check("Day 2 with 1/2 reacted stays completely quiet and does not send",
  [day2Hold.status, day2Hold.delivered, day2Hold.reacted, network.length],
  ["waiting_reactions", false, 1, 0]);

// Partner 2 reacts 🙏 -> 2/2 complete, then un-reacts -> back to 1/2, then reacts again -> 2/2 complete
await worker.fetch(whReq({
  message_reaction: {
    chat: { id: Number(BIBLE_CHAT) },
    message_id: sentMsgId,
    user: { id: 2002, is_bot: false },
    old_reaction: [],
    new_reaction: [{ type: "emoji", emoji: "🙏" }],
  },
}), rxEnv);
check("2 distinct readers mark awaiting complete", (await getBibleState(rxEnv)).awaiting.completed, true);

await worker.fetch(whReq({
  message_reaction: {
    chat: { id: Number(BIBLE_CHAT) },
    message_id: sentMsgId,
    user: { id: 2002, is_bot: false },
    old_reaction: [{ type: "emoji", emoji: "🙏" }],
    new_reaction: [],
  },
}), rxEnv);
check("un-reacting reverts awaiting back to incomplete", (await getBibleState(rxEnv)).awaiting.completed, false);

await worker.fetch(whReq({
  message_reaction: {
    chat: { id: Number(BIBLE_CHAT) },
    message_id: sentMsgId,
    user: { id: 2002, is_bot: false },
    old_reaction: [],
    new_reaction: [{ type: "emoji", emoji: "🔥" }],
  },
}), rxEnv);

// Day 3 after both reacted: sends Exodus 3 and starts fresh awaiting for Exodus 3
network.length = 0;
const day3 = await runBible(rxEnv, { log: () => {}, deps: { now: () => Date.parse("2026-12-30T22:30:00Z") } });
const day3State = await getBibleState(rxEnv);
check("Day 3 after 2/2 reacted sends Exodus 3 and resets awaiting for Exodus 3",
  [day3.delivered, day3.reference, day3State.current, day3State.awaiting.chapter, day3State.awaiting.completed],
  [true, "Exodus 3", { book: "EXO", chapter: 4 }, 3, false]);

// Status page reports gate & webhook without leaking secrets
const rxStatus = await (await worker.fetch(new Request("https://x/"), rxEnv)).text();
check("status page shows reaction gate and webhook status without leaking secret",
  [rxStatus.includes("bible gate : Exodus 3 -- 0/2 reacted (waiting)"),
    rxStatus.includes("webhook    : configured (/telegram-webhook)"),
    rxStatus.includes("wh_secret_123")],
  [true, true, false]);

// ---------------------------------------------------------------------------
console.log("bible: Telegram group -> supergroup migration");
const OLD_GROUP_CHAT = "-512345678";
const NEW_SUPERGROUP_CHAT = "-1003999888777";
const migKv = kv();
const migEnv = wenv({
  STATE: migKv,
  BIBLE_CHAT_ID: OLD_GROUP_CHAT,
  RUN_KEY: "k",
  TELEGRAM_WEBHOOK_SECRET: "wh_secret_123",
  BIBLE_REQUIRED_READERS: "2",
});
await saveBibleState(migEnv, { version: "NLT", current: { book: "EXO", chapter: 2 }, queue: ["LEV"], hasStarted: true });

// Wrap fetch mock so OLD_GROUP_CHAT returns Telegram's real 400 migrate_to_chat_id response
const prevMockFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const s = String(url);
  if (s.endsWith("/sendMessage") && init.body) {
    const body = JSON.parse(init.body);
    if (String(body.chat_id) === OLD_GROUP_CHAT) {
      network.push({ url: s, body: init.body });
      return new Response(JSON.stringify({
        ok: false,
        error_code: 400,
        description: "Bad Request: group chat was upgraded to a supergroup chat",
        parameters: { migrate_to_chat_id: Number(NEW_SUPERGROUP_CHAT) },
      }), { status: 400, headers: { "content-type": "application/json" } });
    }
  }
  return prevMockFetch(url, init);
};

network.length = 0;
const migRun = await runBible(migEnv, { log: () => {}, deps: { now: () => Date.parse("2026-12-28T23:00:00Z") } });
const migSends = network.filter((n) => n.url.endsWith("/sendMessage")).map((n) => JSON.parse(n.body).chat_id);
check("supergroup migration error auto-saves new chat id and retries immediately",
  [migRun.delivered, migSends],
  [true, [OLD_GROUP_CHAT, NEW_SUPERGROUP_CHAT]]);

// Reaction webhook from the upgraded supergroup chat id is accepted
const migRxRes = await (await worker.fetch(whReq({
  message_reaction: {
    chat: { id: Number(NEW_SUPERGROUP_CHAT) },
    message_id: migRun.messageIds[0],
    user: { id: 3003, is_bot: false },
    old_reaction: [],
    new_reaction: [{ type: "emoji", emoji: "❤️" }],
  },
}), migEnv)).json();
check("webhook accepts reactions from migrated supergroup chat id", migRxRes.handled, true);

// Status page notes migration without leaking either chat id
const migStatus = await (await worker.fetch(new Request("https://x/"), migEnv)).text();
check("status page reports supergroup migration without leaking chat ids",
  [migStatus.includes("bible chat : configured (migrated to supergroup)"),
    migStatus.includes(OLD_GROUP_CHAT), migStatus.includes(NEW_SUPERGROUP_CHAT)],
  [true, false, false]);

// Changing BIBLE_CHAT_ID invalidates old migration mapping
const differentChatEnv = wenv({ STATE: migKv, BIBLE_CHAT_ID: BIBLE_CHAT });
const diffStatus = await (await worker.fetch(new Request("https://x/"), differentChatEnv)).text();
check("changing BIBLE_CHAT_ID ignores stale migration mapping",
  diffStatus.includes("bible chat : configured\n"), true);

// /bible POST action=deliver sends once, sets awaiting gate, and blocks duplicate sends same day
const delEnv = wenv({ STATE: kv(), BIBLE_CHAT_ID: BIBLE_CHAT, RUN_KEY: "k", BIBLE_REQUIRED_READERS: "2" });
await saveBibleState(delEnv, { version: "NLT", current: { book: "EXO", chapter: 2 }, queue: ["LEV"], hasStarted: true });
network.length = 0;
const del1 = await (await worker.fetch(bibleForm({ key: "k", action: "deliver" }), delEnv)).json();
const del2 = await (await worker.fetch(bibleForm({ key: "k", action: "deliver" }), delEnv)).json();
check("/bible deliver posts chapter, sets awaiting gate on it, and prevents double-send same day",
  [del1.ok, del1.delivered, del1.state.current, del1.state.awaiting.chapter, del1.state.awaiting.completed,
    del2.ok, del2.delivered, del2.status],
  [true, true, { book: "EXO", chapter: 3 }, 2, false, true, false, "already_delivered"]);

// /bible/admin testing page: GET, auth, preview, and deliver
const adminEnv = wenv({ STATE: kv(), BIBLE_CHAT_ID: BIBLE_CHAT, RUN_KEY: "k", BIBLE_REQUIRED_READERS: "2" });
await saveBibleState(adminEnv, { version: "NLT", current: { book: "EXO", chapter: 3 }, queue: ["LEV"], hasStarted: true });
check("/bible/admin returns 404 without RUN_KEY",
  (await worker.fetch(new Request("https://x/bible/admin"), wenv({ STATE: kv() }))).status, 404);
const adminGet = await worker.fetch(new Request("https://x/bible/admin"), adminEnv);
const adminGetHtml = await adminGet.text();
check("/bible/admin GET renders Preview and Send Today's Chapter form",
  [adminGet.status, adminGetHtml.includes("Preview Next Chapter"), adminGetHtml.includes("Send Today's Chapter"),
    adminGetHtml.includes("Exodus 3 (NLT)")],
  [200, true, true, true]);
const adminForm = (fields) => new Request("https://x/bible/admin", { method: "POST", body: new URLSearchParams(fields) });
check("/bible/admin POST rejects wrong passcode",
  (await worker.fetch(adminForm({ key: "nope", action: "preview" }), adminEnv)).status, 403);
network.length = 0;
const adminPrev = await (await worker.fetch(adminForm({ key: "k", action: "preview" }), adminEnv)).text();
check("/bible/admin preview shows passage without posting or advancing",
  [adminPrev.includes("Exodus 3 (NLT)"), network.some((n) => n.url.endsWith("/sendMessage")),
    (await getBibleState(adminEnv)).current.chapter],
  [true, false, 3]);
network.length = 0;
const adminDel = await worker.fetch(adminForm({ key: "k", action: "deliver" }), adminEnv);
const adminDelHtml = await adminDel.text();
check("/bible/admin deliver posts Exodus 3, advances to ch 4, and sets reaction gate on ch 3",
  [adminDel.status, adminDelHtml.includes("posted 1 message(s)"),
    (await getBibleState(adminEnv)).current, (await getBibleState(adminEnv)).awaiting.chapter],
  [200, true, { book: "EXO", chapter: 4 }, 3]);

globalThis.fetch = realFetch;

console.log(`\n${ok} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
