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
import { runDaily } from "../src/pipeline.js";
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
check("second run: nothing posted", [posts.length, logged.at(-1)], [0, "already delivered: nothing to do"]);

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

// ---------------------------------------------------------------------------
console.log("worker");
check("New York time across daylight saving",
  ["2026-12-10T11:00:00Z", "2027-07-01T10:00:00Z", "2027-03-14T10:00:00Z"].map((s) => localTime(Date.parse(s), "America/New_York")),
  ["06:00", "06:00", "06:00"]);

// The whole Worker, with only the network faked: site pages, the real
// Anthropic SDK talking to a fake API, Telegram and GitHub.
const LIVE_LISTING = card("a-tree-by-the-water", "Dec 10, 2026", "A Tree by the Water");
const network = [];
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === "string" ? input : input.url;
  const body = init.body ?? (input instanceof Request ? await input.text() : undefined);
  network.push({ url, headers: init.headers instanceof Headers ? Object.fromEntries(init.headers) : init.headers, body });
  if (url.endsWith("/blog/daily-grace-inspirations")) return new Response(`<html><body>${LIVE_LISTING}</body></html>`);
  if (url.includes("/blog/daily-grace-inspirations/")) return new Response(postHtml(BODY));
  if (url.startsWith("https://api.anthropic.com")) {
    const req = JSON.parse(body);
    const n = (req.messages[0].content.match(/^\[\[\d+\]\]$/gm) || []).length;
    const reply = Array.from({ length: n }, (_, i) => `[[${i + 1}]]\nПеревод ${i + 1}`).join("\n\n");
    return new Response(JSON.stringify({ id: "msg_1", type: "message", role: "assistant", model: req.model,
      content: [{ type: "text", text: reply }], stop_reason: "end_turn", stop_details: null,
      usage: { input_tokens: 10, output_tokens: 10 } }), { headers: { "content-type": "application/json" } });
  }
  if (url.startsWith("https://api.telegram.org")) return new Response(JSON.stringify({ ok: true, result: {} }));
  if (url.startsWith("https://api.github.com")) return new Response(null, { status: 204 });
  throw new Error(`unexpected fetch ${url}`);
};
const consoleLog = console.log, consoleErr = console.error;
const out = [];
const capture = () => { out.length = 0; console.log = (s) => out.push(s); console.error = (s) => out.push(`E ${s}`); };
const release = () => { console.log = consoleLog; console.error = consoleErr; };
const wenv = (over = {}) => ({ ...env({ STATE: kv(), ANTHROPIC_API_KEY: "sk-test", CLAUDE_MODEL: "claude-haiku-5-5",
  LOCAL_SLOTS: "06:00,06:30,07:30", GITHUB_REPO: "o/r", WORKFLOW_FILE: "w.yml", GITHUB_TOKEN: "ghp_x" }), ...over });

let we = wenv({ MODE: "live" });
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
check("no GitHub dispatch in live mode", network.some((n) => n.url.startsWith("https://api.github.com")), false);

we = wenv({ MODE: "shadow" });
capture(); network.length = 0;
await worker.scheduled({ scheduledTime: Date.parse("2026-12-10T11:00:00Z") }, we);
release();
check("shadow: dispatches GitHub, posts nothing, rehearses the whole job",
  [network.some((n) => n.url.startsWith("https://api.github.com")),
   network.some((n) => n.url.includes("/sendMessage")),
   out.filter((l) => l.startsWith("[rehearsal] group")).length,
   [...we.STATE.store.keys()].some((k) => k.startsWith("delivered:"))],
  [true, false, 2, false]);

const statusText = await (await worker.fetch(new Request("https://x/"), wenv({ MODE: "live" }))).text();
check("status page: groups by language, no ids, no secrets",
  [statusText.includes("groups     : 2 (ru, en)"), statusText.includes(MAIN), statusText.includes("sk-test"), statusText.includes("123:abc")],
  [true, false, false, false]);
check("/run is off without a RUN_KEY", (await worker.fetch(new Request("https://x/run"), wenv())).status, 404);
const form = (fields) => new Request("https://x/run", { method: "POST", body: new URLSearchParams(fields) });
check("/run GET runs nothing", [(await worker.fetch(new Request("https://x/run"), wenv({ RUN_KEY: "k" }))).status], [200]);
check("/run with a wrong key", (await worker.fetch(form({ key: "nope", action: "deliver" }), wenv({ RUN_KEY: "k" }))).status, 403);
network.length = 0;
const testPage = await (await worker.fetch(form({ key: "k", action: "test" }), wenv({ RUN_KEY: "k", MODE: "live" }))).text();
const tgCalls = network.filter((n) => n.url.startsWith("https://api.telegram.org")).map((n) => n.url.split("/").pop());
check("/run test previews both groups, checks them, and posts nothing",
  [testPage.includes("group 1 (ru)"), testPage.includes("group 2 (en)"), tgCalls],
  [true, true, ["getChat", "getChat"]]);
check("/run deliver is refused in shadow mode",
  (await worker.fetch(form({ key: "k", action: "deliver" }), wenv({ RUN_KEY: "k", MODE: "shadow" }))).status, 409);
globalThis.fetch = realFetch;

console.log(`\n${ok} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
