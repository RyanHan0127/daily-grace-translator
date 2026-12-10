/**
 * Read the Daily Grace devotional from josephprince.org.
 *
 * A port of local/fetch_web.py. The listing is server-rendered, newest first, one
 * card per day:
 *
 *     <a href="/blog/daily-grace-inspirations/<slug>" class="card-block-tag">
 *       ... <div class="card__date"> Dec 04, 2026 </div> ...
 *
 * and each post labels its parts:
 *
 *     <p class="daily-grace__title">       the title
 *     <p class="daily-grace__verse">       the scripture, quoted
 *     <p class="daily-grace__verse daily-grace__verse__reference">  Psalm 129:3
 *     <p> ... </p>                         the devotional, one <p> per paragraph
 *     <div class="text-left ..."><small>   prayer note, copyright -- dropped
 *
 * Output is the layout the rest of the pipeline expects: scripture,
 * reference, date, title, then the body, ending at the book credit. Images
 * are dropped along with the italic caption paragraph the site puts under
 * them.
 */

import {
  walkHtml, classesOf, tidy, collapse, emphasisCleanup, hasAlnum,
  looksLikeReference, stopAtSourceCredit,
} from "./text.js";

export const BASE = "https://www.josephprince.org";
export const LISTING = BASE + "/blog/daily-grace-inspirations";
const POST_PATH = "/blog/daily-grace-inspirations/";

// A plain browser string: the site is behind Cloudflare, and some sites
// refuse obvious scripts.
const USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0 Safari/537.36";

// A real devotional body runs 2,000-4,000 characters; much less means the
// page changed shape.
const MIN_BODY_CHARS = 500;

export class SiteError extends Error {}

export async function get(url, attempts = 3) {
  let last = "";
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, attempt === 1 ? 2000 : 5000));
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": USER_AGENT, Accept: "text/html", "Accept-Language": "en" },
      });
      if (res.ok) return await res.text();
      last = `HTTP ${res.status} from ${url}`;
      if (res.status >= 400 && res.status < 500 && res.status !== 429) break;
    } catch (err) {
      last = `could not reach ${url}: ${err.message || err}`;
    }
  }
  throw new SiteError(last);
}

// ---------------------------------------------------------------------------
// The listing
// ---------------------------------------------------------------------------

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** 'Dec 04, 2026' -> '2026-12-04'. */
export function parseDate(text) {
  const m = /^([A-Za-z]+) (\d{1,2}), (\d{4})$/.exec(collapse(text));
  const month = m ? MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) : -1;
  const full = m && (m[1].length === 3 || m[1].toLowerCase().startsWith(MONTHS[month]));
  if (!m || month < 0 || !full || Number(m[2]) < 1 || Number(m[2]) > 31) {
    throw new SiteError(`unrecognised date on the listing: ${JSON.stringify(collapse(text))}`);
  }
  return `${m[3]}-${String(month + 1).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
}

/**
 * The part of a page worth parsing: from the `<tag` that opens the first
 * element containing `marker`, to `stop` (or `limit` characters on). The
 * pages are ~200 KB of menus, scripts and donation forms around a few KB of
 * content, and the Free plan allows 10 ms of CPU per run, so the rest is
 * never tokenized. Returns the whole page if `marker` is absent, so a page
 * that changed shape fails the same way it always would have.
 */
export function region(html, marker, stop, limit = Infinity) {
  const at = html.indexOf(marker);
  if (at === -1) return html;
  const start = html.lastIndexOf("<", at);       // the tag that carries `marker`
  if (start === -1) return html;
  let end = Math.min(html.length, start + limit);
  if (stop) {
    const s = html.indexOf(stop, at);
    if (s !== -1) end = html.lastIndexOf("<", s);  // just before the tag carrying `stop`
  }
  return html.slice(start, end);
}

export function parseListing(html) {
  // Cards are newest first, about 1.5 KB each; 60 KB holds the first page.
  html = region(html, "card-block-tag", null, 60000);
  const cards = [];
  let card = null;
  let field = null;
  let fieldTag = null;

  walkHtml(html, {
    start(tag, attrs) {
      if (tag === "a") {
        const path = (attrs.href || "").replace(BASE, "");
        if (path.startsWith(POST_PATH) && path.length > POST_PATH.length &&
            classesOf(attrs).has("card-block-tag")) {
          card = { url: BASE + path.split("?")[0], date: "", title: "" };
        }
        return;
      }
      if (!card || field) return;
      const classes = classesOf(attrs);
      if (classes.has("card__date")) { field = "date"; fieldTag = tag; }
      else if (classes.has("card__title")) { field = "title"; fieldTag = tag; }
    },
    end(tag) {
      if (field && tag === fieldTag) { field = fieldTag = null; }
      else if (tag === "a" && card) {
        if (card.date) cards.push(card);
        card = null;
      }
    },
    text(data) {
      if (card && field) card[field] += data;
    },
  });

  const seen = new Set();
  const out = [];
  for (const c of cards) {
    if (seen.has(c.url)) continue;
    seen.add(c.url);
    out.push({ url: c.url, date: parseDate(c.date), title: collapse(c.title) });
  }
  return out;
}

// ---------------------------------------------------------------------------
// A post
// ---------------------------------------------------------------------------

const EMPHASIS = { strong: "**", b: "**", em: "*", i: "*" };
// Order matters: the reference <p> carries both verse classes.
const HEAD = [
  ["daily-grace__title", "title"],
  ["daily-grace__verse__reference", "reference"],
  ["daily-grace__verse", "verse"],
];
const SKIP = new Set(["script", "style", "figure", "figcaption", "noscript", "svg"]);
// Every post so far uses only <p>, but a list or subheading would otherwise
// be dropped without a word.
const PARAGRAPH = new Set(["p", "li", "h2", "h3", "h4", "h5", "h6"]);

export function parsePost(html) {
  // From the title paragraph to the footer block that follows the body. The
  // column's opening <div> is outside the slice, so depth is counted from
  // here -- which is all the parser uses it for.
  html = region(html, "daily-grace__title", 'class="text-left') + "</div>";
  const st = {
    title: "", verse: "", reference: "", paragraphs: [],
    divDepth: 0, column: null, head: null, para: null, plainChars: 0,
    emph: { "**": 0, "*": 0 }, skip: 0, afterFigure: false, done: false,
  };

  const mark = (marker, opening) => {
    if (opening) {
      if (st.emph[marker] === 0) st.para.push(marker);
      st.emph[marker] += 1;
    } else if (st.emph[marker] > 0) {
      st.emph[marker] -= 1;
      if (st.emph[marker] === 0) st.para.push(marker);
    }
  };

  const closeParagraph = () => {
    if (st.para === null) return;
    let text = collapse(tidy(st.para.join("")));
    text = emphasisCleanup(text);
    // A caption is a paragraph of nothing but italics straight after an
    // image; with the image gone it describes nothing.
    const isCaption = st.afterFigure && st.plainChars === 0;
    if (text) {
      if (!isCaption) st.paragraphs.push(text);
      st.afterFigure = false;
    }
    st.para = null;
    st.emph = { "**": 0, "*": 0 };
  };

  const finish = () => { closeParagraph(); st.done = true; };

  walkHtml(html, {
    finished: () => st.done,
    start(tag, attrs) {
      if (st.done) return;
      if (tag === "div") {
        st.divDepth += 1;
        if (st.column !== null && classesOf(attrs).has("text-left")) finish();
        return;
      }
      if (tag === "small" && st.column !== null) { finish(); return; }
      if (SKIP.has(tag)) {
        st.skip += 1;
        if (tag === "figure") closeParagraph();
        return;
      }
      if (st.skip) return;
      if (PARAGRAPH.has(tag)) {
        const classes = classesOf(attrs);
        for (const [cls, field] of HEAD) {
          if (tag === "p" && classes.has(cls)) {
            if (st.column === null) st.column = st.divDepth;
            st.head = field;
            return;
          }
        }
        if (st.column !== null && st.reference) {
          closeParagraph();
          st.para = [];
          st.plainChars = 0;
        }
        return;
      }
      if (tag === "br" && st.para !== null) { st.para.push(" "); return; }
      if (EMPHASIS[tag] && st.para !== null) mark(EMPHASIS[tag], true);
    },
    end(tag) {
      if (st.done) return;
      if (tag === "div") {
        if (st.column !== null && st.divDepth === st.column) { finish(); return; }
        st.divDepth -= 1;
        return;
      }
      if (SKIP.has(tag)) {
        st.skip = Math.max(0, st.skip - 1);
        if (tag === "figure") st.afterFigure = true;
        return;
      }
      if (st.skip) return;
      if (PARAGRAPH.has(tag)) {
        if (st.head) st.head = null;
        else closeParagraph();
        return;
      }
      if (EMPHASIS[tag] && st.para !== null) mark(EMPHASIS[tag], false);
    },
    text(data) {
      if (st.done || st.skip) return;
      if (st.head) st[st.head] += data;
      else if (st.para !== null) {
        st.para.push(data);
        if (!st.emph["**"] && !st.emph["*"]) {
          st.plainChars += [...data].filter((ch) => hasAlnum(ch)).length;
        }
      }
    },
  });
  finish();

  const plain = (s) => collapse(tidy(s));
  const post = {
    title: plain(st.title), verse: plain(st.verse), reference: plain(st.reference),
    paragraphs: st.paragraphs,
  };
  const missing = ["title", "verse", "reference"].filter((k) => !post[k]);
  if (missing.length) {
    throw new SiteError(`the post page has no ${missing.join(", ")} -- the site layout may have changed`);
  }
  if (!looksLikeReference(post.reference)) {
    throw new SiteError(`${JSON.stringify(post.reference)} does not look like a scripture reference`);
  }
  return post;
}

const SHORT_MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The cleaned text, in the email's layout, ending at the book credit. */
export function assemble(post, date) {
  const [y, m, d] = date.split("-").map(Number);
  const dateLine = `${SHORT_MONTH[m - 1]} ${d}, ${y}`;
  const blocks = stopAtSourceCredit(
    [post.verse, post.reference, dateLine, post.title, ...post.paragraphs]);
  const body = blocks.slice(4);
  const chars = body.reduce((n, b) => n + b.length, 0);
  if (body.length < 2 || chars < MIN_BODY_CHARS) {
    throw new SiteError(`the post body is suspiciously short (${body.length} paragraphs, ` +
      `${chars} chars) -- the site layout may have changed`);
  }
  return blocks.join("\n\n");
}

/** The newest devotional: { date, url, title, text }. */
export async function fetchNewest() {
  const cards = parseListing(await get(LISTING));
  if (!cards.length) {
    throw new SiteError(`no devotionals listed on ${LISTING} -- the site layout may have changed`);
  }
  cards.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const newest = cards[0];
  const post = parsePost(await get(newest.url));
  return { date: newest.date, url: newest.url, title: post.title, text: assemble(post, newest.date) };
}
