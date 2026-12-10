/**
 * The JavaScript site reader must produce exactly what the Python one did.
 *
 *   node test/equivalence.mjs <fixtures-dir>
 *
 * <fixtures-dir> holds real pages saved from josephprince.org plus the
 * Python reader's output (expected.json). They are not committed: this
 * repository is public and the devotionals are not ours to republish.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseListing, parsePost, assemble } from "../src/site.js";

const dir = process.argv[2];
if (!dir) { console.log("usage: node test/equivalence.mjs <fixtures-dir>"); process.exit(2); }
const expected = JSON.parse(readFileSync(join(dir, "expected.json"), "utf8"));
let ok = 0, fails = 0;

const listing = parseListing(readFileSync(join(dir, "blog_daily-grace-inspirations"), "utf8"));
if (JSON.stringify(listing) === JSON.stringify(expected.listing)) ok++;
else { fails++; console.log("FAIL listing", listing.slice(0, 2), expected.listing.slice(0, 2)); }

for (const name of readdirSync(join(dir, "posts")).sort()) {
  const want = expected.posts[name];
  const got = assemble(parsePost(readFileSync(join(dir, "posts", name), "utf8")), want.date);
  if (got === want.text) { ok++; continue; }
  fails++;
  const a = got.split("\n\n"), b = want.text.split("\n\n");
  const i = a.findIndex((x, k) => x !== b[k]);
  console.log(`FAIL ${name}: block ${i}\n  js: ${JSON.stringify(a[i])}\n  py: ${JSON.stringify(b[i])}`);
}
console.log(`${ok} identical, ${fails} different`);
process.exit(fails ? 1 : 0);
