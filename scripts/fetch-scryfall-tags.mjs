// Builds public/tags/scryfall-tags.json: every Scryfall Tagger tag name (function tags for otag:, art tags
// for art:), read from https://scryfall.com/docs/tagger-tags. The Browse filters offer them in a searchable list.
//
// Rebuilt on the weekly run (or a manual run); other runs republish the last file (REUSE_PREVIOUS=1), and a
// failed run keeps it too, so a bad fetch never empties the list.
//   env: PREVIOUS_URL, REUSE_PREVIOUS, TAGS_HTML (a saved copy of the page, for testing)

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const OUT = 'public/tags/scryfall-tags.json';
const PAGE = 'https://scryfall.com/docs/tagger-tags';
const PREVIOUS_URL = process.env.PREVIOUS_URL || '';
const UA = 'BagkeeperTags/1.0 (weekly personal collection app)';

async function previous() {
  if (!PREVIOUS_URL) return null;
  try {
    const res = await fetch(PREVIOUS_URL, { headers: { 'User-Agent': UA } });
    if (!res.ok) return null;
    const text = await res.text();
    return JSON.parse(text)?.function?.length ? text : null;
  } catch {
    return null;
  }
}

async function write(text) {
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, text);
}

/** Tag names linked as /search?q=<prefix>%3A<name> on the page, sorted and unique. */
function tagsOf(html, prefix) {
  const re = new RegExp(`href="/search\\?q=${prefix}%3A([^"&]+)`, 'g');
  const out = new Set();
  for (const m of html.matchAll(re)) out.add(decodeURIComponent(m[1]).toLowerCase());
  return [...out].sort();
}

async function main() {
  if (process.env.REUSE_PREVIOUS) {
    const prev = await previous();
    if (prev) {
      await write(prev);
      console.log('Scryfall tags: republished the previous list.');
      return;
    }
  }
  const html = process.env.TAGS_HTML
    ? await readFile(process.env.TAGS_HTML, 'utf8')
    : await fetch(PAGE, { headers: { 'User-Agent': UA, Accept: 'text/html' } }).then((r) => {
        if (!r.ok) throw new Error(`${PAGE}: HTTP ${r.status}`);
        return r.text();
      });
  const fn = tagsOf(html, 'oracletag');
  const art = tagsOf(html, 'art');
  if (fn.length < 500 || art.length < 500) throw new Error(`only ${fn.length} function and ${art.length} art tags found (page changed?)`);
  const text = JSON.stringify({ v: 1, fetchedAt: Date.now(), function: fn, art });
  await write(text);
  console.log(`Wrote ${OUT}: ${fn.length} function tags, ${art.length} art tags, ${(text.length / 1e3).toFixed(0)} kB`);
}

main().catch(async (err) => {
  console.warn(`Scryfall tags: ${err.message}`);
  const prev = await previous();
  if (prev) {
    await write(prev);
    console.log('Scryfall tags: republished the previous list.');
  }
});
