/**
 * Canonical 66-book Bible metadata (USFM codes, names, chapter counts, and
 * 1-based canonical book numbers used by bolls.life) plus supported Bible
 * versions and bible.com deep-link mappings.
 */

export const DEFAULT_VERSION = "NLT";

/**
 * Traditional Protestant Bible literary divisions arranged onto a 4-row
 * library bookcase:
 *   Rows 1–2: Old Testament (Law, History, Poetry & Wisdom / Major & Minor Prophets)
 *   Rows 3–4: New Testament (Gospels, Church History, Pauline Epistles / General Epistles, Prophecy)
 */
export const BIBLE_SECTIONS = [
  { id: "law", label: "The Law", testament: "OT", row: 1, startId: 1, endId: 5 },
  { id: "history", label: "History", testament: "OT", row: 1, startId: 6, endId: 17 },
  { id: "wisdom", label: "Poetry & Wisdom", testament: "OT", row: 1, startId: 18, endId: 22 },
  { id: "major", label: "Major Prophets", testament: "OT", row: 2, startId: 23, endId: 27 },
  { id: "minor", label: "Minor Prophets", testament: "OT", row: 2, startId: 28, endId: 39 },
  { id: "gospels", label: "The Gospels", testament: "NT", row: 3, startId: 40, endId: 43 },
  { id: "church_history", label: "Church History", testament: "NT", row: 3, startId: 44, endId: 44 },
  { id: "paul", label: "Pauline Epistles", testament: "NT", row: 3, startId: 45, endId: 57 },
  { id: "general", label: "General Epistles", testament: "NT", row: 4, startId: 58, endId: 65 },
  { id: "prophecy", label: "Prophecy", testament: "NT", row: 4, startId: 66, endId: 66 },
];

export function sectionForBookId(id) {
  return BIBLE_SECTIONS.find((s) => id >= s.startId && id <= s.endId)?.id || "law";
}

/**
 * Each entry's 1-based `id` matches the canonical book number expected by
 * bolls.life (`1` = Genesis ... `66` = Revelation), and `code` is the standard
 * USFM book code used in bible.com URLs (`EXO`, `LUK`, ...).
 */
export const BIBLE_BOOKS = [
  // Old Testament (39 books, 929 chapters)
  { id: 1, code: "GEN", name: "Genesis", chapters: 50, testament: "OT" },
  { id: 2, code: "EXO", name: "Exodus", chapters: 40, testament: "OT" },
  { id: 3, code: "LEV", name: "Leviticus", chapters: 27, testament: "OT" },
  { id: 4, code: "NUM", name: "Numbers", chapters: 36, testament: "OT" },
  { id: 5, code: "DEU", name: "Deuteronomy", chapters: 34, testament: "OT" },
  { id: 6, code: "JOS", name: "Joshua", chapters: 24, testament: "OT" },
  { id: 7, code: "JDG", name: "Judges", chapters: 21, testament: "OT" },
  { id: 8, code: "RUT", name: "Ruth", chapters: 4, testament: "OT" },
  { id: 9, code: "1SA", name: "1 Samuel", chapters: 31, testament: "OT" },
  { id: 10, code: "2SA", name: "2 Samuel", chapters: 24, testament: "OT" },
  { id: 11, code: "1KI", name: "1 Kings", chapters: 22, testament: "OT" },
  { id: 12, code: "2KI", name: "2 Kings", chapters: 25, testament: "OT" },
  { id: 13, code: "1CH", name: "1 Chronicles", chapters: 29, testament: "OT" },
  { id: 14, code: "2CH", name: "2 Chronicles", chapters: 36, testament: "OT" },
  { id: 15, code: "EZR", name: "Ezra", chapters: 10, testament: "OT" },
  { id: 16, code: "NEH", name: "Nehemiah", chapters: 13, testament: "OT" },
  { id: 17, code: "EST", name: "Esther", chapters: 10, testament: "OT" },
  { id: 18, code: "JOB", name: "Job", chapters: 42, testament: "OT" },
  { id: 19, code: "PSA", name: "Psalms", chapters: 150, testament: "OT" },
  { id: 20, code: "PRO", name: "Proverbs", chapters: 31, testament: "OT" },
  { id: 21, code: "ECC", name: "Ecclesiastes", chapters: 12, testament: "OT" },
  { id: 22, code: "SNG", name: "Song of Solomon", chapters: 8, testament: "OT" },
  { id: 23, code: "ISA", name: "Isaiah", chapters: 66, testament: "OT" },
  { id: 24, code: "JER", name: "Jeremiah", chapters: 52, testament: "OT" },
  { id: 25, code: "LAM", name: "Lamentations", chapters: 5, testament: "OT" },
  { id: 26, code: "EZK", name: "Ezekiel", chapters: 48, testament: "OT" },
  { id: 27, code: "DAN", name: "Daniel", chapters: 12, testament: "OT" },
  { id: 28, code: "HOS", name: "Hosea", chapters: 14, testament: "OT" },
  { id: 29, code: "JOL", name: "Joel", chapters: 3, testament: "OT" },
  { id: 30, code: "AMO", name: "Amos", chapters: 9, testament: "OT" },
  { id: 31, code: "OBA", name: "Obadiah", chapters: 1, testament: "OT" },
  { id: 32, code: "JON", name: "Jonah", chapters: 4, testament: "OT" },
  { id: 33, code: "MIC", name: "Micah", chapters: 7, testament: "OT" },
  { id: 34, code: "NAM", name: "Nahum", chapters: 3, testament: "OT" },
  { id: 35, code: "HAB", name: "Habakkuk", chapters: 3, testament: "OT" },
  { id: 36, code: "ZEP", name: "Zephaniah", chapters: 3, testament: "OT" },
  { id: 37, code: "HAG", name: "Haggai", chapters: 2, testament: "OT" },
  { id: 38, code: "ZEC", name: "Zechariah", chapters: 14, testament: "OT" },
  { id: 39, code: "MAL", name: "Malachi", chapters: 4, testament: "OT" },

  // New Testament (27 books, 260 chapters)
  { id: 40, code: "MAT", name: "Matthew", chapters: 28, testament: "NT" },
  { id: 41, code: "MRK", name: "Mark", chapters: 16, testament: "NT" },
  { id: 42, code: "LUK", name: "Luke", chapters: 24, testament: "NT" },
  { id: 43, code: "JHN", name: "John", chapters: 21, testament: "NT" },
  { id: 44, code: "ACT", name: "Acts", chapters: 28, testament: "NT" },
  { id: 45, code: "ROM", name: "Romans", chapters: 16, testament: "NT" },
  { id: 46, code: "1CO", name: "1 Corinthians", chapters: 16, testament: "NT" },
  { id: 47, code: "2CO", name: "2 Corinthians", chapters: 13, testament: "NT" },
  { id: 48, code: "GAL", name: "Galatians", chapters: 6, testament: "NT" },
  { id: 49, code: "EPH", name: "Ephesians", chapters: 6, testament: "NT" },
  { id: 50, code: "PHP", name: "Philippians", chapters: 4, testament: "NT" },
  { id: 51, code: "COL", name: "Colossians", chapters: 4, testament: "NT" },
  { id: 52, code: "1TH", name: "1 Thessalonians", chapters: 5, testament: "NT" },
  { id: 53, code: "2TH", name: "2 Thessalonians", chapters: 3, testament: "NT" },
  { id: 54, code: "1TI", name: "1 Timothy", chapters: 6, testament: "NT" },
  { id: 55, code: "2TI", name: "2 Timothy", chapters: 4, testament: "NT" },
  { id: 56, code: "TIT", name: "Titus", chapters: 3, testament: "NT" },
  { id: 57, code: "PHM", name: "Philemon", chapters: 1, testament: "NT" },
  { id: 58, code: "HEB", name: "Hebrews", chapters: 13, testament: "NT" },
  { id: 59, code: "JAS", name: "James", chapters: 5, testament: "NT" },
  { id: 60, code: "1PE", name: "1 Peter", chapters: 5, testament: "NT" },
  { id: 61, code: "2PE", name: "2 Peter", chapters: 3, testament: "NT" },
  { id: 62, code: "1JN", name: "1 John", chapters: 5, testament: "NT" },
  { id: 63, code: "2JN", name: "2 John", chapters: 1, testament: "NT" },
  { id: 64, code: "3JN", name: "3 John", chapters: 1, testament: "NT" },
  { id: 65, code: "JUD", name: "Jude", chapters: 1, testament: "NT" },
  { id: 66, code: "REV", name: "Revelation", chapters: 22, testament: "NT" },
];

/** Verified English translations available on bolls.life + their bible.com IDs. */
export const BIBLE_VERSIONS = [
  { code: "NLT", name: "New Living Translation", bolls: "NLT", bibleComId: 116, bibleComAbbr: "NLT" },
  { code: "ESV", name: "English Standard Version", bolls: "ESV", bibleComId: 59, bibleComAbbr: "ESV" },
  { code: "NKJV", name: "New King James Version", bolls: "NKJV", bibleComId: 114, bibleComAbbr: "NKJV" },
  { code: "KJV", name: "King James Version", bolls: "KJV", bibleComId: 1, bibleComAbbr: "KJV" },
  { code: "NASB", name: "New American Standard Bible (1995)", bolls: "NASB", bibleComId: 100, bibleComAbbr: "NASB1995" },
  { code: "CSB", name: "Christian Standard Bible", bolls: "CSB17", bibleComId: 1713, bibleComAbbr: "CSB" },
  { code: "AMP", name: "Amplified Bible", bolls: "AMP", bibleComId: 1588, bibleComAbbr: "AMP" },
  { code: "MSG", name: "The Message", bolls: "MSG", bibleComId: 97, bibleComAbbr: "MSG" },
  { code: "BSB", name: "Berean Standard Bible", bolls: "BSB", bibleComId: 3034, bibleComAbbr: "BSB" },
  { code: "NET", name: "New English Translation", bolls: "NET", bibleComId: 107, bibleComAbbr: "NET" },
  { code: "LSB", name: "Legacy Standard Bible", bolls: "LSB", bibleComId: 3345, bibleComAbbr: "LSB" },
];

const BOOK_MAP = new Map(BIBLE_BOOKS.map((b) => [b.code, b]));
const VERSION_MAP = new Map(BIBLE_VERSIONS.map((v) => [v.code, v]));

export function bookByCode(code) {
  return BOOK_MAP.get(String(code || "").trim().toUpperCase()) || null;
}

export function versionByCode(code) {
  return VERSION_MAP.get(String(code || "").trim().toUpperCase()) || null;
}

export function bibleComUrl(bookCode, chapter, versionCode = DEFAULT_VERSION) {
  const book = bookByCode(bookCode);
  const version = versionByCode(versionCode) || versionByCode(DEFAULT_VERSION);
  if (!book) throw new Error(`Unknown Bible book code: ${bookCode}`);
  return `https://www.bible.com/bible/${version.bibleComId}/${book.code}.${chapter}.${version.bibleComAbbr}`;
}
