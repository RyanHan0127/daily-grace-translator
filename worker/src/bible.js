/**
 * Fetch and format a single Bible chapter via the bolls.life JSON API, with a
 * direct bible.com link for opening the passage in YouVersion.
 */

import { bookByCode, versionByCode, bibleComUrl, DEFAULT_VERSION } from "./bible-books.js";
import { walkHtml, tidy } from "./text.js";

export class BibleError extends Error {}

const BOLLS_BASE = "https://bolls.life/get-chapter";
const HEADINGS_SOURCE_VERSION = "LSB";
const VERSES_PER_STANZA = 5;

const SKIP_TAGS = new Set(["s", "sup", "script", "style"]);
const EMPHASIS_TAGS = { b: "**", strong: "**", i: "*", em: "*" };

/** Remove only unpaired emphasis markers while preserving intentional whole-line bold headings. */
function balanceLineEmphasis(line) {
  line = line.trim();
  for (const marker of ["**", "*"]) {
    const esc = marker.replace(/\*/g, "\\*");
    const pattern = new RegExp(`(?<!\\*)${esc}(?!\\*)`, "g");
    const count = (line.match(pattern) || []).length;
    if (count % 2) line = line.replace(pattern, "");
  }
  return line.trim();
}

/**
 * Convert one verse's HTML snippet from bolls.life into clean Markdown-ish
 * text safe for telegram.js's render() (which escapes HTML then restores
 * **bold** and *italic*).
 *
 * Strips Strong's concordance numbers (<S>1234</S>) and superscript footnotes
 * (<sup>...</sup>), converts <br> to newlines, and repairs unbalanced emphasis.
 */
export function cleanVerseText(raw) {
  if (!raw) return "";
  const out = [];
  let skip = 0;
  const emph = { "**": 0, "*": 0 };

  const mark = (marker, opening) => {
    if (opening) {
      if (emph[marker] === 0) out.push(marker);
      emph[marker] += 1;
    } else if (emph[marker] > 0) {
      emph[marker] -= 1;
      if (emph[marker] === 0) out.push(marker);
    }
  };

  walkHtml(String(raw), {
    start(tag) {
      if (SKIP_TAGS.has(tag)) { skip += 1; return; }
      if (skip) return;
      if (tag === "br") { out.push("\n"); return; }
      if (EMPHASIS_TAGS[tag]) mark(EMPHASIS_TAGS[tag], true);
    },
    end(tag) {
      if (SKIP_TAGS.has(tag)) { skip = Math.max(0, skip - 1); return; }
      if (skip) return;
      if (EMPHASIS_TAGS[tag]) mark(EMPHASIS_TAGS[tag], false);
    },
    text(data) {
      if (!skip) out.push(data);
    },
  });

  const lines = tidy(out.join(""))
    .split("\n")
    .map(balanceLineEmphasis)
    .filter(Boolean);

  return lines.join("\n");
}

/**
 * Extract per-verse section headings (e.g., LSB's `<b>Heading</b><br/>...`)
 * into a Map<verseNumber, "**Heading**">. Chapters that continue a story from
 * the previous chapter naturally have no entry for verse 1 and only list
 * mid-chapter section splits.
 */
export function extractSectionHeadings(verses) {
  const headings = new Map();
  if (!Array.isArray(verses)) return headings;
  for (const item of verses) {
    const cleaned = cleanVerseText(item?.text);
    if (!cleaned) continue;
    const parts = cleaned.split("\n");
    if (parts.length > 1 && /^\*\*.+\*\*$/.test(parts[0])) {
      const num = Number(item.verse);
      if (Number.isInteger(num) && num >= 1) headings.set(num, parts[0]);
    }
  }
  return headings;
}

function formatHeadingLine(raw) {
  const clean = balanceLineEmphasis(tidy(String(raw || "")));
  if (!clean) return "";
  return /^\*\*.+\*\*$/.test(clean) ? clean : `**${clean.replace(/^\*+|\*+$/g, "").trim()}**`;
}

/**
 * Format fetched verses into clean paragraphs ready for telegram.js post().
 * Grouping small stanzas separated by blank lines gives telegram.js natural
 * paragraph split points for long chapters (e.g., Psalm 119 or Exodus 12).
 *
 * Accepts an optional `headings` Map<verseNumber, headingText> for translations
 * whose API payload omits pericope/section titles (such as NLT on bolls.life).
 */
export function formatChapter(book, chapter, version, verses, { headings = null } = {}) {
  if (!Array.isArray(verses) || !verses.length) {
    throw new BibleError(`No verses returned for ${book.name} ${chapter} (${version.code}).`);
  }

  const reference = `${book.name} ${chapter}`;
  const title = `Daily Bible Reading — ${reference} (${version.code})`;
  const url = bibleComUrl(book.code, chapter, version.code);

  const paragraphs = [title, `Chapter ${chapter} of ${book.chapters}`];
  let stanza = [];

  const flushStanza = () => {
    if (stanza.length) {
      paragraphs.push(stanza.join("\n"));
      stanza = [];
    }
  };

  for (const item of verses) {
    const num = item.verse;
    const cleaned = cleanVerseText(item.text);
    if (!cleaned) continue;

    // Some translations (e.g., LSB) prepend an inline bold section heading
    // separated by <br/> before the verse body. When absent, fall back to any
    // supplemental section heading mapped to this verse number.
    const parts = cleaned.split("\n");
    if (parts.length > 1 && /^\*\*.+\*\*$/.test(parts[0])) {
      flushStanza();
      paragraphs.push(parts[0]);
      stanza.push(`**${num}** ${parts.slice(1).join(" ")}`);
    } else {
      const extraHeading = headings?.get(Number(num));
      if (extraHeading) {
        const line = formatHeadingLine(extraHeading);
        if (line) {
          flushStanza();
          paragraphs.push(line);
        }
      }
      stanza.push(`**${num}** ${parts.join(" ")}`);
    }

    if (stanza.length >= VERSES_PER_STANZA) flushStanza();
  }
  flushStanza();

  paragraphs.push(`Read on Bible.com: ${url}`);

  return {
    book,
    chapter,
    version,
    reference,
    url,
    title,
    text: paragraphs.join("\n\n"),
    verseCount: verses.length,
  };
}

async function fetchBollsVerses(bollsCode, bookId, ch, { attempts = 3, pause }) {
  const apiUrl = `${BOLLS_BASE}/${bollsCode}/${bookId}/${ch}/`;
  let last = "";

  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt) await pause(attempt === 1 ? 2000 : 5000);
    try {
      const res = await fetch(apiUrl, { headers: { Accept: "application/json" } });
      if (res.ok) return await res.json();
      last = `HTTP ${res.status} from ${apiUrl}`;
      if (res.status >= 400 && res.status < 500 && res.status !== 429) break;
    } catch (err) {
      last = `could not fetch ${apiUrl}: ${err.message || err}`;
    }
  }
  throw new BibleError(last);
}

/**
 * Best-effort fetch of section/pericope titles from LSB on bolls.life so
 * translations that strip section headings (like NLT, ESV, CSB) still display
 * top-of-chapter and mid-chapter story titles cleanly.
 */
async function fetchSupplementalHeadings(bookId, ch) {
  try {
    const res = await fetch(`${BOLLS_BASE}/${HEADINGS_SOURCE_VERSION}/${bookId}/${ch}/`, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return new Map();
    const data = await res.json();
    return extractSectionHeadings(data);
  } catch {
    return new Map();
  }
}

/**
 * Fetch one chapter from bolls.life with retries on transient failures.
 * Fetches section headings in parallel when the chosen translation omits them.
 */
export async function fetchChapter(
  bookCode,
  chapter,
  versionCode = DEFAULT_VERSION,
  { attempts = 3, pause = (ms) => new Promise((r) => setTimeout(r, ms)) } = {},
) {
  const book = bookByCode(bookCode);
  if (!book) throw new BibleError(`Unknown Bible book: ${bookCode}`);
  const ch = Number(chapter);
  if (!Number.isInteger(ch) || ch < 1 || ch > book.chapters) {
    throw new BibleError(`Invalid chapter ${chapter} for ${book.name} (1–${book.chapters}).`);
  }
  const version = versionByCode(versionCode);
  if (!version) throw new BibleError(`Unsupported Bible version: ${versionCode}`);

  const primaryPromise = fetchBollsVerses(version.bolls, book.id, ch, { attempts, pause });
  const headingsPromise = version.bolls === HEADINGS_SOURCE_VERSION
    ? Promise.resolve(new Map())
    : fetchSupplementalHeadings(book.id, ch);

  const [data, supplementalHeadings] = await Promise.all([primaryPromise, headingsPromise]);
  const nativeHeadings = extractSectionHeadings(data);
  const headings = nativeHeadings.size > 0 ? null : supplementalHeadings;

  return formatChapter(book, ch, version, data, { headings });
}
