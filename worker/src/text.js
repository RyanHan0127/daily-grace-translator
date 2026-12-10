/**
 * Text helpers shared by the site reader, the translator and Telegram.
 *
 * These are ports of the Python originals (local/daily_grace.py,
 * local/fetch_email.py, local/translate.py), kept deliberately literal: the Python versions were tuned
 * against months of real devotionals, and test/equivalence.test.mjs checks
 * this port produces byte-identical output on real posts.
 */

// ---------------------------------------------------------------------------
// A small HTML tokenizer, in the spirit of Python's html.parser: it reports
// start tags, end tags and text, and knows nothing about the DOM. A
// self-closing tag (<br/>) is reported as a start and an end, as Python does.
// Script and style bodies are passed through as raw text, so markup inside a
// JavaScript string is never mistaken for the page's own.
// ---------------------------------------------------------------------------

const NAMED = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’",
  sbquo: "‚", bdquo: "„", laquo: "«", raquo: "»",
  mdash: "—", ndash: "–", hellip: "…", middot: "·",
  bull: "•", copy: "©", reg: "®", trade: "™",
  deg: "°", times: "×", divide: "÷", sect: "§",
  para: "¶", dagger: "†", prime: "′", Prime: "″",
  frac12: "½", frac14: "¼", frac34: "¾",
  zwnj: "‌", zwj: "‍", shy: "­",
  thinsp: " ", ensp: " ", emsp: " ",
  eacute: "é", egrave: "è", ecirc: "ê", aacute: "á",
  agrave: "à", acirc: "â", auml: "ä", iacute: "í",
  iuml: "ï", oacute: "ó", ouml: "ö", uacute: "ú",
  uuml: "ü", ntilde: "ñ", ccedil: "ç", szlig: "ß",
};

export function decodeEntities(s) {
  return s.replace(/&(#\d+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);/g,
    (whole, ref) => {
      if (ref[0] === "#") {
        const code = ref[1] === "x" || ref[1] === "X"
          ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
        try { return String.fromCodePoint(code); } catch { return whole; }
      }
      return Object.prototype.hasOwnProperty.call(NAMED, ref) ? NAMED[ref] : whole;
    });
}

const ATTR = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

function parseAttrs(inner) {
  const attrs = {};
  for (const m of inner.matchAll(ATTR)) {
    const value = m[2] ?? m[3] ?? m[4] ?? "";
    attrs[m[1].toLowerCase()] = decodeEntities(value);
  }
  return attrs;
}

/**
 * Walk `html`, calling handler.start(name, attrs), .end(name), .text(s).
 * If the handler has a finished() method, the walk stops once it returns true.
 */
export function walkHtml(html, handler) {
  const n = html.length;
  let i = 0;
  while (i < n) {
    if (handler.finished && handler.finished()) break;
    const lt = html.indexOf("<", i);
    if (lt === -1) { handler.text(decodeEntities(html.slice(i))); break; }
    if (lt > i) handler.text(decodeEntities(html.slice(i, lt)));

    if (html.startsWith("<!--", lt)) {
      const e = html.indexOf("-->", lt + 4);
      i = e === -1 ? n : e + 3;
      continue;
    }
    if (html.startsWith("<!", lt) || html.startsWith("<?", lt)) {
      const e = html.indexOf(">", lt);
      i = e === -1 ? n : e + 1;
      continue;
    }

    const m = /^<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)/.exec(html.slice(lt, lt + 80));
    if (!m) { handler.text("<"); i = lt + 1; continue; }

    // Find the closing ">", stepping over quoted attribute values.
    let j = lt + m[0].length;
    let quote = null;
    for (; j < n; j++) {
      const c = html[j];
      if (quote) { if (c === quote) quote = null; }
      else if (c === '"' || c === "'") quote = c;
      else if (c === ">") break;
    }
    const raw = html.slice(lt, j + 1);
    i = j + 1;
    const name = m[2].toLowerCase();

    if (m[1]) { handler.end(name); continue; }

    const selfClosing = /\/\s*>$/.test(raw);
    const inner = raw.slice(m[0].length, raw.length - (selfClosing ? 2 : 1));
    handler.start(name, parseAttrs(inner));
    if (selfClosing) { handler.end(name); continue; }

    if (name === "script" || name === "style") {
      const close = new RegExp(`</${name}\\s*>`, "ig");
      close.lastIndex = i;
      const found = close.exec(html);
      handler.text(html.slice(i, found ? found.index : n));
      if (found) { handler.end(name); i = found.index + found[0].length; }
      else i = n;
    }
  }
}

export function classesOf(attrs) {
  return new Set((attrs.class || "").split(/\s+/).filter(Boolean));
}

// ---------------------------------------------------------------------------
// Whitespace and emphasis (fetch_email.tidy / tidy_emphasis)
// ---------------------------------------------------------------------------

const ALNUM = /[\p{L}\p{N}]/u;

export function hasAlnum(s) {
  return ALNUM.test(s);
}

export function collapse(s) {
  return s.split(/\s+/).filter(Boolean).join(" ");
}

const EMPHASIS_PAIR = /(\*\*|\*)([\s\S]*?)\1/g;

/** Make extracted emphasis markers well formed: "** word **" -> " **word** ". */
export function tidyEmphasis(text) {
  return text.replace(EMPHASIS_PAIR, (whole, marker, inner) => {
    if (!hasAlnum(inner)) return inner;
    if (inner.includes("\n\n")) return inner;
    const lead = inner.match(/^\s*/)[0];
    const trail = inner.match(/\s*$/)[0];
    return `${lead}${marker}${inner.trim()}${marker}${trail}`;
  });
}

/** Normalise whitespace without destroying paragraph breaks. */
export function tidy(text) {
  text = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  text = text.replace(/ /g, " ").replace(/[‌​]/g, "");
  text = text.replace(/[ \t]+/g, " ");
  text = tidyEmphasis(text);
  text = text.split("\n").map((line) => line.trim()).join("\n");
  text = text.replace(/\n{3,}/g, "\n\n");
  return text.trim();
}

// ---------------------------------------------------------------------------
// Blocks (daily_grace.py)
// ---------------------------------------------------------------------------

export function splitBlocks(text) {
  return text.split("\n\n").map((b) => b.trim()).filter(Boolean);
}

/** 'Mark 2:5, 10-12', 'Romans 5:17' -- chapter:verse. */
export function looksLikeReference(block) {
  return block.length <= 60 && /\d+\s*:\s*\d+/.test(block);
}

/** How many leading blocks are scripture / reference / date / title. */
export function headingCount(blocks) {
  if (blocks.length >= 5 && looksLikeReference(blocks[1]) && blocks[2].length <= 40) {
    return 4;
  }
  return 0;
}

/**
 * Tidy one block's emphasis. Emphasis wrapping the whole block is dropped
 * (renderers already style headings), and markers that do not pair off are
 * removed -- plain is a better failure than mangled.
 */
export function emphasisCleanup(block) {
  block = block.trim();
  const whole = /^(\*\*|\*)([\s\S]+?)\1$/.exec(block);
  if (whole && !whole[2].includes(whole[1])) block = whole[2].trim();
  for (const marker of ["**", "*"]) {
    const esc = marker.replace(/\*/g, "\\*");
    const pattern = new RegExp(`(?<!\\*)${esc}(?!\\*)`, "g");
    const count = (block.match(pattern) || []).length;
    if (count % 2) block = block.replace(pattern, "");
  }
  return block.trim();
}

/** Make a translation's emphasis safe to render, block by block. */
export function balanceTranslation(text) {
  return splitBlocks(text).map(emphasisCleanup).join("\n\n");
}

// The book credit: "This devotional is adapted from the book <Title>." It is
// the last thing the devotional says. Anything after it is dropped, even in
// the same paragraph. No observed book title contains a full stop.
const SOURCE_CREDIT =
  /\s*This\s+(?:devotional|reading|excerpt|article|message)\s+is\s+(?:taken|adapted|excerpted)\s+from\b[^.!?]*[.!?]/i;

export function stopAtSourceCredit(blocks) {
  for (let i = 0; i < blocks.length; i++) {
    const found = SOURCE_CREDIT.exec(blocks[i]);
    if (!found) continue;
    const kept = blocks.slice(0, i);
    const before = blocks[i].slice(0, found.index).trim();
    if (before) kept.push(before);
    kept.push(found[0].trim());
    return kept;
  }
  return blocks;
}

/** A short hex digest, for cache keys and delivery-record keys. */
export async function sha256Hex(text, length = 64) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, length);
}
