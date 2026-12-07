// Fetches popular decklists into public/decks/popular.json, which the app's Decks screen reads.
//   - MTGGoldfish metagame: every archetype on each format's full metagame page, with its latest sample
//     list and that list's date.
//   - EDHREC: average decks for the most popular commanders.
//   - Scryfall: the cheapest paper price of every card in those lists (`prices`, keyed by the name as the
//     list writes it), so the app can work out what finishing a deck would cost.
// Runs in the deploy workflow (on push and weekly). Requests are spaced out; if a source fails, the
// previously published data for that format is kept (PREVIOUS_URL), so a bad fetch never empties the screen.
//
// Usage: node scripts/fetch-decks.mjs   (env: PREVIOUS_URL, DECKS_PER_FORMAT, COMMANDERS,
//   REUSE_PREVIOUS=1 to just republish the last lists, as the daily price-only runs do)
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const OUT = 'public/decks/popular.json';
const PREVIOUS_URL = process.env.PREVIOUS_URL || '';
const PER_FORMAT = Number(process.env.DECKS_PER_FORMAT || 80);
const COMMANDERS = Number(process.env.COMMANDERS || 150);
const DELAY_MS = 1200;
const UA = 'Mozilla/5.0 (compatible; BagkeeperDecks/1.0; weekly personal collection check)';

const GOLDFISH_FORMATS = [
  ['standard', 'Standard'],
  ['pioneer', 'Pioneer'],
  ['modern', 'Modern'],
  ['legacy', 'Legacy'],
  ['vintage', 'Vintage'],
  ['pauper', 'Pauper'],
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

/** "Deck Date: Dec 1, 2026" on an archetype page → "2026-12-01". */
function parseDeckDate(html) {
  const m = html.match(/Deck Date:\s*([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),\s*(\d{4})/);
  const month = m && MONTHS[m[1].toLowerCase()];
  return month ? `${m[3]}-${String(month).padStart(2, '0')}-${m[2].padStart(2, '0')}` : undefined;
}

async function get(url, as = 'text') {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: as === 'json' ? 'application/json' : 'text/html' } });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return as === 'json' ? await res.json() : await res.text();
    } catch (err) {
      if (attempt === 3) throw new Error(`${url}: ${err.message}`);
      await sleep(DELAY_MS * attempt * 2);
    } finally {
      await sleep(DELAY_MS);
    }
  }
  return null;
}

function decodeHtml(s) {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

/** "4 Ocelot Pride" lines → merged [qty, name] pairs, split at the "sideboard" line. */
function parseGoldfishList(text) {
  const main = new Map();
  const side = new Map();
  let target = main;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (/^sideboard$/i.test(line)) {
      target = side;
      continue;
    }
    const m = line.match(/^(\d+)\s+(.+)$/);
    if (!m) continue;
    const name = m[2].trim();
    target.set(name, (target.get(name) ?? 0) + Number(m[1]));
  }
  const pairs = (map) => [...map].map(([name, qty]) => [qty, name]);
  return { main: pairs(main), side: pairs(side) };
}

/** Archetype tiles on a /metagame/{format}/full page, in page order (highest share first). */
function parseGoldfishMetagame(html) {
  const tiles = html.split("<div class='archetype-tile' id=").slice(1);
  const out = [];
  for (const tile of tiles) {
    const href = tile.match(/href=["']\/archetype\/([^"'#]+)/);
    const name = tile.match(/<a href=["']\/archetype\/[^"'#]+#paper["']>([^<]+)<\/a>/) ?? tile.match(/<a href=["']\/archetype\/[^"']+["']>([^<]+)<\/a>/);
    if (!href || !name) continue;
    const share = tile.match(/metagame-percentage[\s\S]*?archetype-tile-statistic-value'>\s*([\d.]+)%/);
    const count = tile.match(/archetype-tile-statistic-value-extra-data'>\s*\((\d+)\)/);
    const price = tile.match(/Tabletop[\s\S]*?\$\s*([\d,]+)/);
    out.push({
      slug: href[1],
      name: decodeHtml(name[1].trim()),
      share: share ? Number(share[1]) : undefined,
      count: count ? Number(count[1]) : undefined,
      price: price ? Number(price[1].replace(/,/g, '')) : undefined,
    });
  }
  return out;
}

async function goldfishFormat(format, label) {
  const html = await get(`https://www.mtggoldfish.com/metagame/${format}/full`);
  if (!html) throw new Error(`No metagame page for ${format}`);
  const tiles = parseGoldfishMetagame(html).slice(0, PER_FORMAT);
  const decks = [];
  for (const t of tiles) {
    try {
      const page = await get(`https://www.mtggoldfish.com/archetype/${t.slug}`);
      const list = page?.match(/id="deck_input_deck" value="([\s\S]*?)"/);
      if (!list) continue;
      const { main, side } = parseGoldfishList(decodeHtml(list[1]));
      if (!main.length) continue;
      decks.push({ id: t.slug, name: t.name, url: `https://www.mtggoldfish.com/archetype/${t.slug}`, share: t.share, count: t.count, price: t.price, date: parseDeckDate(page), main, side });
    } catch (err) {
      console.warn(`  skipped ${t.slug}: ${err.message}`);
    }
  }
  console.log(`${label}: ${decks.length} decks`);
  return { id: format, name: label, source: 'MTGGoldfish', sourceUrl: `https://www.mtggoldfish.com/metagame/${format}/full`, fetchedAt: Date.now(), decks };
}

/** EDHREC average deck JSON → [qty, name] pairs plus the commander(s). */
function parseEdhrecAverage(json) {
  const deck = json?.deck;
  if (!deck?.cards) return null;
  const commander = (deck.commander ?? []).filter(Boolean);
  const main = [];
  for (const list of Object.values(deck.cards)) for (const [name, qty] of list) main.push([qty, name]);
  return { commander, main };
}

async function edhrec() {
  const top = await get('https://json.edhrec.com/pages/commanders/year.json', 'json');
  const views = top?.container?.json_dict?.cardlists?.[0]?.cardviews ?? [];
  const decks = [];
  for (const v of views.slice(0, COMMANDERS)) {
    try {
      const json = await get(`https://json.edhrec.com/pages/average-decks/${v.sanitized}.json`, 'json');
      const parsed = parseEdhrecAverage(json);
      if (!parsed?.main.length) continue;
      decks.push({ id: v.sanitized, name: v.name, url: `https://edhrec.com/average-decks/${v.sanitized}`, count: v.num_decks, commander: parsed.commander, main: parsed.main, side: [] });
    } catch (err) {
      console.warn(`  skipped ${v.sanitized}: ${err.message}`);
    }
  }
  console.log(`Commander: ${decks.length} decks`);
  return { id: 'commander', name: 'Commander', source: 'EDHREC', sourceUrl: 'https://edhrec.com/commanders', fetchedAt: Date.now(), decks };
}

// Scryfall asks for 50-100 ms between requests, and limits searches more tightly.
const SCRYFALL_DELAY_MS = 150;
const SEARCH_DELAY_MS = 700;

async function scryfall(path, body) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    await sleep(path.startsWith('/cards/search') ? SEARCH_DELAY_MS : SCRYFALL_DELAY_MS);
    const res = await fetch(`https://api.scryfall.com${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'User-Agent': 'BagkeeperDecks/1.0', Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 404) return null;
    if (res.ok) return res.json();
    if (attempt === 4) throw new Error(`Scryfall ${path.slice(0, 60)}: HTTP ${res.status}`);
    await sleep(Math.max(Number(res.headers.get('retry-after')) * 1000 || 0, 3000 * attempt));
  }
  return null;
}

const usd = (c) => {
  const p = Number(c?.prices?.usd ?? c?.prices?.usd_foil ?? c?.prices?.usd_etched);
  return Number.isFinite(p) && p > 0 ? p : undefined;
};
const low = (s) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

/** Cheapest paper price (USD) of every card name in the lists, keyed by the name as written. */
async function cardPrices(formats) {
  const names = new Set();
  for (const f of formats) for (const d of f.decks) for (const n of [...(d.commander ?? []), ...d.main.map((c) => c[1]), ...d.side.map((c) => c[1])]) names.add(n);
  const list = [...names];
  // 1. Name → oracle id (and the default printing's price as a fallback).
  const oracleOf = new Map();
  const fallback = new Map();
  for (let i = 0; i < list.length; i += 75) {
    const batch = list.slice(i, i + 75);
    const res = await scryfall('/cards/collection', { identifiers: batch.map((name) => ({ name: name.split(' // ')[0] })) });
    const byName = new Map();
    for (const c of res?.data ?? []) {
      byName.set(low(c.name), c);
      for (const face of c.card_faces ?? []) byName.set(low(face.name), c);
    }
    for (const name of batch) {
      const c = byName.get(low(name)) ?? byName.get(low(name.split(' // ')[0]));
      if (!c?.oracle_id) continue;
      oracleOf.set(name, c.oracle_id);
      if (usd(c) !== undefined) fallback.set(c.oracle_id, usd(c));
    }
  }
  // 2. Each card's cheapest paper printing.
  const cheapest = new Map();
  const ids = [...new Set(oracleOf.values())];
  for (let i = 0; i < ids.length; i += 20) {
    const q = `(${ids.slice(i, i + 20).map((id) => `oracleid:${id}`).join(' or ')}) prefer:usd-low game:paper`;
    let url = `/cards/search?q=${encodeURIComponent(q)}`;
    try {
      while (url) {
        const page = await scryfall(url);
        for (const c of page?.data ?? []) if (usd(c) !== undefined) cheapest.set(c.oracle_id, usd(c));
        url = page?.has_more && page.next_page ? page.next_page.replace('https://api.scryfall.com', '') : '';
      }
    } catch (err) {
      console.warn(`  cheapest printings: ${err.message}`); // those cards keep the default printing's price
    }
  }
  const prices = {};
  for (const [name, id] of oracleOf) {
    const p = cheapest.get(id) ?? fallback.get(id);
    if (p !== undefined) prices[name] = Math.round(p * 100) / 100;
  }
  console.log(`Prices: ${Object.keys(prices).length} of ${list.length} cards`);
  return prices;
}

async function previous() {
  try {
    if (PREVIOUS_URL) {
      const res = await fetch(PREVIOUS_URL, { headers: { 'User-Agent': UA } });
      if (res.ok) return await res.json();
    }
  } catch {
    /* none published yet */
  }
  try {
    return JSON.parse(await readFile(OUT, 'utf8'));
  } catch {
    return { formats: [] };
  }
}

async function main() {
  const prev = await previous();
  if (process.env.REUSE_PREVIOUS && prev.formats?.length) {
    await mkdir(dirname(OUT), { recursive: true });
    await writeFile(OUT, JSON.stringify(prev));
    console.log(`Republished the previous deck lists (${prev.formats.length} formats)`);
    return;
  }
  const prevById = new Map((prev.formats ?? []).map((f) => [f.id, f]));
  const jobs = [...GOLDFISH_FORMATS.map(([id, label]) => [id, () => goldfishFormat(id, label)]), ['commander', edhrec]];
  const formats = [];
  for (const [id, job] of jobs) {
    let result = null;
    try {
      result = await job();
    } catch (err) {
      console.warn(`${id} failed: ${err.message}`);
    }
    if (result?.decks.length) formats.push(result);
    else if (prevById.get(id)) {
      console.warn(`${id}: keeping the previous data`);
      formats.push(prevById.get(id));
    }
  }
  let prices = prev.prices ?? {};
  try {
    prices = { ...prices, ...(await cardPrices(formats)) };
  } catch (err) {
    console.warn(`prices failed, keeping the previous ones: ${err.message}`);
  }
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify({ fetchedAt: Date.now(), formats, prices }));
  console.log(`Wrote ${OUT}: ${formats.map((f) => `${f.name} ${f.decks.length}`).join(', ')}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(0); // never fail the deploy over deck data
});
