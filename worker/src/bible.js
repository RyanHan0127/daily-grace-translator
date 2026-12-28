/**
 * Fetch and format a single Bible chapter via the bolls.life JSON API, with a
 * direct bible.com link for opening the passage in YouVersion.
 */

import { bookByCode, versionByCode, bibleComUrl, DEFAULT_VERSION } from "./bible-books.js";
import { walkHtml, tidy } from "./text.js";

export class BibleError extends Error {}

const BOLLS_BASE = "https://bolls.life/get-chapter";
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
 * Format fetched verses into clean paragraphs ready for telegram.js post().
 * Grouping small stanzas separated by blank lines gives telegram.js natural
 * paragraph split points for long chapters (e.g., Psalm 119 or Exodus 12).
 */
export function formatChapter(book, chapter, version, verses) {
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
    // separated by <br/> before the verse body.
    const parts = cleaned.split("\n");
    if (parts.length > 1 && /^\*\*.+\*\*$/.test(parts[0])) {
      flushStanza();
      paragraphs.push(parts[0]);
      stanza.push(`**${num}** ${parts.slice(1).join(" ")}`);
    } else {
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

/**
 * Fetch one chapter from bolls.life with retries on transient failures.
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

  const apiUrl = `${BOLLS_BASE}/${version.bolls}/${book.id}/${ch}/`;
  let last = "";

  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt) await pause(attempt === 1 ? 2000 : 5000);
    try {
      const res = await fetch(apiUrl, { headers: { Accept: "application/json" } });
      if (res.ok) {
        const data = await res.json();
        return formatChapter(book, ch, version, data);
      }
      last = `HTTP ${res.status} from ${apiUrl}`;
      if (res.status >= 400 && res.status < 500 && res.status !== 429) break;
    } catch (err) {
      last = `could not fetch ${apiUrl}: ${err.message || err}`;
    }
  }
  throw new BibleError(last);
}
