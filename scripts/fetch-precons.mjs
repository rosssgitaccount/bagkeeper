// Builds public/decks/precons.json: the card lists of preconstructed decks (Commander precons, Archenemy,
// Planechase, Duel Decks, Challenger decks, theme decks, Secret Lair drops, …) so the app can show how
// close you are to putting each one back together.
//
// Source: MTGJSON (https://mtgjson.com): DeckList.json (which decks exist, with their type) and
// AllDeckFiles.tar.xz (every deck's cards, with exact printings). Digital-only decks are left out.
// The archive is unpacked with the system `tar` (needs xz) into a temporary folder.
//
// Runs in the deploy workflow on the weekly schedule; other runs republish the previous file
// (REUSE_PREVIOUS=1), and a failed run keeps it too, so a bad fetch never empties the screen.
//
// Usage: node scripts/fetch-precons.mjs
//   env: PREVIOUS_URL, REUSE_PREVIOUS, DECKS_TARBALL (local AllDeckFiles.tar.xz, for testing)
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';

const OUT = 'public/decks/precons.json';
const BASE = 'https://mtgjson.com/api/v5';
const PREVIOUS_URL = process.env.PREVIOUS_URL || '';
const UA = 'BagkeeperPrecons/1.0 (weekly personal collection check)';

/** Deck kinds that aren't physical products you could own (or aren't decks). */
const SKIP_TYPES = new Set([
  'MTGO Redemption',
  'MTGO Theme Deck',
  'MTGO Commander Deck',
  'MTGO Duel Deck',
  'Arena Starter Deck',
  'Arena Starter Kit',
  'Arena Promotional Deck',
  'Historic Brawl Precon Deck',
  'Shandalar Enemy Deck',
  'Duel Of The Planeswalkers Deck',
  'Sample Deck',
  'Demo Deck',
  'Bundle Land Pack',
  'Welcome Booster',
  'Booster Battle Pack Packet',
  'Dandan Deck',
  'Enemy Deck',
]);

/** Boards kept, and their code in the output: m = main, c = commander, s = sideboard, x = schemes / planes. */
const BOARDS = [
  ['commander', 'c'],
  ['mainBoard', 'm'],
  ['sideBoard', 's'],
  ['schemes', 'x'],
  ['planes', 'x'],
];

async function previous() {
  if (!PREVIOUS_URL) return null;
  try {
    const res = await fetch(PREVIOUS_URL, { headers: { 'User-Agent': UA } });
    if (!res.ok) return null;
    const text = await res.text();
    return JSON.parse(text)?.decks?.length ? text : null;
  } catch {
    return null;
  }
}

async function keep(text, why) {
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, text);
  console.log(`Precons: ${why}; republished the previous file.`);
}

/** Unpacks AllDeckFiles.tar.xz (local file or download) into a temporary folder. */
async function unpack() {
  const dir = await mkdtemp(join(tmpdir(), 'precons-'));
  // On Windows (Git's GNU tar), "C:\…" reads as a remote host: use forward slashes and --force-local.
  const win = process.platform === 'win32';
  const tar = spawn('tar', ['-xJ', ...(win ? ['--force-local'] : []), '-C', win ? dir.replace(/\\/g, '/') : dir], { stdio: ['pipe', 'inherit', 'inherit'] });
  let source;
  if (process.env.DECKS_TARBALL) source = createReadStream(process.env.DECKS_TARBALL);
  else {
    const res = await fetch(`${BASE}/AllDeckFiles.tar.xz`, { headers: { 'User-Agent': UA } });
    if (!res.ok || !res.body) throw new Error(`AllDeckFiles.tar.xz: HTTP ${res.status}`);
    source = Readable.fromWeb(res.body);
  }
  source.pipe(tar.stdin);
  await new Promise((resolve, reject) => tar.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`tar exited with ${code}`)))));
  return dir;
}

async function filesIn(dir) {
  const out = new Map();
  for (const e of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (e.isFile() && e.name.endsWith('.json')) out.set(e.name.replace(/\.json$/, ''), join(e.parentPath ?? e.path, e.name));
  }
  return out;
}

async function main() {
  const prev = await previous();
  if (process.env.REUSE_PREVIOUS && prev) return keep(prev, 'not the weekly run');

  const started = Date.now();
  const listRes = await fetch(`${BASE}/DeckList.json`, { headers: { 'User-Agent': UA } });
  if (!listRes.ok) throw new Error(`DeckList.json: HTTP ${listRes.status}`);
  const list = (await listRes.json()).data.filter((d) => !SKIP_TYPES.has(d.type));
  const dir = await unpack();
  try {
    const files = await filesIn(dir);
    console.log(`Unpacked ${files.size} deck files (${((Date.now() - started) / 1000).toFixed(0)} s)`);
    const names = [];
    const nameIdx = new Map();
    const idOf = (n) => {
      if (!nameIdx.has(n)) {
        nameIdx.set(n, names.length);
        names.push(n);
      }
      return nameIdx.get(n);
    };
    const decks = [];
    for (const d of list) {
      const path = files.get(d.fileName);
      if (!path) continue;
      const data = JSON.parse(await readFile(path, 'utf8')).data;
      const cards = [];
      for (const [key, code] of BOARDS) {
        for (const c of data[key] ?? []) {
          const sid = c.identifiers?.scryfallId;
          if (!sid || !c.name) continue;
          // [count, name index, Scryfall id, board, foil?]
          const row = [c.count ?? 1, idOf(c.name), sid, code];
          if (c.isFoil) row.push(1);
          cards.push(row);
        }
      }
      if (!cards.length) continue;
      decks.push({ id: d.fileName, name: d.name, code: d.code, type: d.type, date: d.releaseDate, cards });
    }
    decks.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || a.name.localeCompare(b.name));
    const text = JSON.stringify({ v: 1, fetchedAt: Date.now(), source: 'MTGJSON', names, decks });
    await mkdir(dirname(OUT), { recursive: true });
    await writeFile(OUT, text);
    console.log(`Wrote ${OUT}: ${decks.length} decks, ${names.length} card names, ${(text.length / 1e6).toFixed(1)} MB (${((Date.now() - started) / 1000).toFixed(0)} s)`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

main().catch(async (err) => {
  console.warn(`Precons: ${err.message}`);
  const prev = await previous();
  if (prev) await keep(prev, 'the fetch failed');
});
