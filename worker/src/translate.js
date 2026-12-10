/**
 * Translate the devotional with Claude. A port of local/translate.py's Claude path.
 *
 * English is the original and costs nothing: it is handed back unchanged.
 * Every other language goes out in one request with numbered paragraph
 * markers, and comes back rebuilt from those numbers rather than from blank
 * lines -- see "Block markers" in local/translate.py for the two mornings that
 * taught that.
 */

import Anthropic from "@anthropic-ai/sdk";
import { balanceTranslation, splitBlocks } from "./text.js";

export class TranslationError extends Error {}

const LANGUAGES = {
  english: "en", en: "en", original: "en",
  russian: "ru", ru: "ru",
  spanish: "es", es: "es",
  korean: "ko", ko: "ko",
  chinese: "zh-CN", mandarin: "zh-CN", zh: "zh-CN",
  "simplified chinese": "zh-CN", "zh-cn": "zh-CN",
  "traditional chinese": "zh-TW", "zh-tw": "zh-TW",
  japanese: "ja", ja: "ja",
  french: "fr", fr: "fr",
  german: "de", de: "de",
  portuguese: "pt", pt: "pt",
  indonesian: "id", id: "id",
  tagalog: "tl", filipino: "tl", tl: "tl",
  vietnamese: "vi", vi: "vi",
  thai: "th", th: "th",
  hindi: "hi", hi: "hi",
  arabic: "ar", ar: "ar",
  italian: "it", it: "it",
  polish: "pl", pl: "pl",
  ukrainian: "uk", uk: "uk",
};

const LANGUAGE_NAMES = {
  ru: "Russian", ko: "Korean", es: "Spanish", "zh-CN": "Simplified Chinese",
  "zh-TW": "Traditional Chinese", ja: "Japanese", fr: "French",
  de: "German", pt: "Portuguese", id: "Indonesian", tl: "Tagalog",
  vi: "Vietnamese", th: "Thai", hi: "Hindi", ar: "Arabic",
  it: "Italian", pl: "Polish", uk: "Ukrainian", en: "English",
};

/** 'Russian' -> 'ru'. Unknown values pass through, so any ISO code works. */
export function normalizeLang(name) {
  const key = (name || "").trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(LANGUAGES, key) ? LANGUAGES[key] : key;
}

export function languageName(code) {
  return LANGUAGE_NAMES[code] || code;
}

export const TRANSLATION_BRIEF = `You are translating a Christian daily devotional from English into {language}.

Follow these rules exactly:

1. Translate the entire text. Never summarize, omit, abridge, or add any
   commentary of your own.
2. Every paragraph is preceded by a marker alone on its own line, like [[1]]
   and [[2]]. Reproduce each marker exactly as given, alone on its own line,
   immediately before your translation of the paragraph that followed it.
   Keep them in order, invent none, drop none, and translate nothing inside
   the brackets. One marker, one paragraph: never put two source paragraphs
   under a single marker, and never reorder them -- a quoted verse that comes
   before its reference must stay before it.
3. Emphasis is marked with asterisks: **bold** and *italic*. Reproduce every
   marker, wrapping the words in your translation that carry the emphasis of
   the English words they wrapped. Add no emphasis that is not in the source,
   and never leave a marker unclosed.
4. Scripture references must use the conventional book names and versification
   of the standard Bible in the target language. For Russian that means the
   Synodal text: "Hebrews" is "Евреям", "Mark" is "От Марка", and the Psalms
   are numbered differently -- English "Psalm 103" is "Псалом 102".
5. Render quoted verses in the register that language's traditional Bible uses.
   Translate the sense faithfully; never substitute a different passage.
6. Use one consistent form of address throughout. Do not alternate between
   formal and informal within the text.
7. Leave the titles of English-language books untranslated, so they can still
   be searched for.
8. Keep the warm, pastoral tone of the original. Do not make it clinical.
9. Reply with the translation and nothing else: no preamble, no notes, no
   markdown fences, no explanation.
`;

// ---------------------------------------------------------------------------
// Block markers
// ---------------------------------------------------------------------------

// Anchored to a whole line: a marker is structure; one inside a sentence is text.
const MARKER_RE = /^[ \t]*\[\[(\d+)\]\][ \t]*$/gm;
const INNER_BREAK = /\n[ \t]*\n+/g;

export function markBlocks(text) {
  const blocks = splitBlocks(text);
  return {
    marked: blocks.map((b, i) => `[[${i + 1}]]\n${b}`).join("\n\n"),
    count: blocks.length,
  };
}

/** Rebuild from the markers, or null if the shape is lost (never guess). */
export function unmarkBlocks(reply, expected) {
  const found = [...reply.matchAll(MARKER_RE)];
  if (!found.length) return null;
  const blocks = new Map();
  for (let i = 0; i < found.length; i++) {
    const startBody = found[i].index + found[i][0].length;
    const end = i + 1 < found.length ? found[i + 1].index : reply.length;
    const body = reply.slice(startBody, end).replace(INNER_BREAK, " ").trim();
    if (!body) continue;
    const n = Number(found[i][1]);
    if (blocks.has(n)) return null;
    blocks.set(n, body);
  }
  if (blocks.size !== expected) return null;
  for (let n = 1; n <= expected; n++) if (!blocks.has(n)) return null;
  return Array.from({ length: expected }, (_, i) => blocks.get(i + 1)).join("\n\n");
}

/** Remove markers from a reply used as-is, so no "[[4]]" reaches a group. */
export function stripMarkers(text) {
  return text.replace(MARKER_RE, "").replace(/\n{3,}/g, "\n\n").trim();
}

// ---------------------------------------------------------------------------
// The call
// ---------------------------------------------------------------------------

/** Translate `text` into `code`. Returns { text, backend }. */
export async function translate(text, code, env, client = null) {
  if (code === "en") return { text, backend: "original" };
  if (!env.ANTHROPIC_API_KEY && !client) {
    throw new TranslationError("ANTHROPIC_API_KEY is not set on the Worker.");
  }
  client = client || new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const model = env.CLAUDE_MODEL || "claude-opus-5-5";
  const effort = env.CLAUDE_EFFORT || "medium";
  const { marked, count } = markBlocks(text);

  let response;
  try {
    // Server-side fallback: a safety classifier's decline is re-run on
    // another model inside the same call, rather than returning nothing.
    response = await client.beta.messages.create({
      model,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort },
      system: TRANSLATION_BRIEF.replace("{language}", languageName(code)),
      messages: [{ role: "user", content: marked }],
    });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) {
      throw new TranslationError("Anthropic rejected the API key.");
    }
    if (err instanceof Anthropic.NotFoundError) {
      throw new TranslationError(`Anthropic has no model named ${JSON.stringify(model)}.`);
    }
    if (err instanceof Anthropic.APIConnectionError) {
      throw new TranslationError(`Could not reach the Anthropic API: ${err.message}`);
    }
    if (err instanceof Anthropic.APIError) {
      throw new TranslationError(`Anthropic API error ${err.status}: ${err.message}`);
    }
    throw err;
  }

  if (response.stop_reason === "refusal") {
    const detail = response.stop_details?.explanation || "";
    throw new TranslationError(`The model declined to translate this. ${detail}`.trim());
  }
  if (response.stop_reason === "max_tokens") {
    throw new TranslationError("The translation was cut off at max_tokens.");
  }
  const out = response.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
  if (!out) throw new TranslationError("Anthropic returned an empty translation.");

  const rebuilt = unmarkBlocks(out, count);
  return { text: balanceTranslation(rebuilt ?? stripMarkers(out)), backend: "claude" };
}
