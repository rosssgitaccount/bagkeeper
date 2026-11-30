// Builds public/prices/trends.json: the last few weeks of daily TCGplayer prices for every printing worth
// watching, keyed by Scryfall id, so the app can show which of your cards are trending without waiting
// for its own price history to build up.
//
// Source: MTGJSON (https://mtgjson.com), which publishes TCGplayer retail prices with ~90 days of daily
// history in AllPrices.json, and the MTGJSON → Scryfall id mapping in cardIdentifiers.csv. Both are
// xz-compressed; the system `xz` decompresses them as a stream (AllPrices is >1 GB unpacked, too big to
// hold as one string), and each card's record is parsed on its own.
//
// Runs in the deploy workflow (daily). If anything fails, the previously published file is kept
// (PREVIOUS_URL), so a bad run never empties the trends.
//
// Usage: node scripts/fetch-price-trends.mjs
//   env: PREVIOUS_URL, TREND_DAYS (default 31: today and 30 days back), TREND_MIN_USD (default 1),
//        ALLPRICES_FILE / IDENTIFIERS_FILE (local .xz files instead of downloading, for testing)
import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';

const OUT = 'public/prices/trends.json';
const BASE = 'https://mtgjson.com/api/v5';
const PREVIOUS_URL = process.env.PREVIOUS_URL || '';
const DAYS = Number(process.env.TREND_DAYS || 31);
const MIN_USD = Number(process.env.TREND_MIN_USD || 1);
const UA = 'BagkeeperPriceTrends/1.0 (daily personal collection check)';

/** A decompressed text stream of an .xz file (local path or URL). */
async function xzText(localPath, url) {
  const xz = spawn('xz', ['-dc'], { stdio: ['pipe', 'pipe', 'inherit'] });
  let source;
  if (localPath) source = createReadStream(localPath);
  else {
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (!res.ok || !res.body) throw new Error(`${url}: HTTP ${res.status}`);
    source = Readable.fromWeb(res.body);
  }
  source.pipe(xz.stdin);
  source.on('error', (e) => xz.stdin.destroy(e));
  xz.stdout.setEncoding('utf8');
  const done = new Promise((resolve, reject) => xz.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`xz exited with ${code} for ${localPath || url}`)))));
  return { stream: xz.stdout, done };
}

/** MTGJSON uuid → Scryfall id. */
async function loadIdentifiers() {
  const { stream, done } = await xzText(process.env.IDENTIFIERS_FILE, `${BASE}/csv/cardIdentifiers.csv.xz`);
  const map = new Map();
  let header = null;
  for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
    const cols = line.split(',', 2);
    if (!header) {
      header = cols;
      if (cols[0] !== 'uuid' || cols[1] !== 'scryfallId') throw new Error(`Unexpected cardIdentifiers columns: ${line.slice(0, 80)}`);
      continue;
    }
    if (cols[0] && cols[1]) map.set(cols[0], cols[1].replace(/"/g, ''));
  }
  await done;
  return map;
}

/**
 * Streams AllPrices.json and calls onCard(uuid, record) for each entry of "data", parsing one record at
 * a time. Also returns meta.date.
 */
async function streamPrices(onCard) {
  const { stream, done } = await xzText(process.env.ALLPRICES_FILE, `${BASE}/AllPrices.json.xz`);
  let depth = 0;
  let inString = false;
  let escaped = false;
  let keyStart = -1; // start of a string at depth ≤ 2 (a key we may need) in the current chunk
  let keyCarry = ''; // its beginning, when it started in an earlier chunk
  let lastKey = '';
  let topKey = '';
  let parts = null; // the record being captured (an object inside "data")
  let recordKey = '';
  let metaDate = '';
  let head = '';
  for await (const chunk of stream) {
    if (!metaDate && head.length < 4096) {
      head += chunk.slice(0, 4096);
      metaDate = /"meta"s*:s*{[^}]*"date"s*:s*"(d{4}-dd-dd)"/.exec(head)?.[1] ?? '';
    }
    let captureFrom = parts ? 0 : -1;
    if (inString && keyStart >= 0) keyStart = 0;
    for (let i = 0; i < chunk.length; i++) {
      const ch = chunk.charCodeAt(i);
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === 92 /*  */) escaped = true;
        else if (ch === 34 /* " */) {
          inString = false;
          if (keyStart >= 0) lastKey = keyCarry + chunk.slice(keyStart, i);
          keyStart = -1;
          keyCarry = '';
        }
        continue;
      }
      if (ch === 34) {
        inString = true;
        keyStart = depth <= 2 ? i + 1 : -1;
      } else if (ch === 123 /* { */) {
        depth++;
        if (depth === 2) topKey = lastKey;
        if (depth === 3 && topKey === 'data') {
          parts = [];
          captureFrom = i;
          recordKey = lastKey;
        }
      } else if (ch === 125 /* } */) {
        if (depth === 3 && parts) {
          parts.push(chunk.slice(captureFrom, i + 1));
          onCard(recordKey, JSON.parse(parts.join('')));
          parts = null;
          captureFrom = -1;
        }
        depth--;
      }
    }
    if (parts && captureFrom >= 0) parts.push(chunk.slice(captureFrom));
    if (inString && keyStart >= 0) keyCarry += chunk.slice(keyStart);
  }
  await done;
  return metaDate;
}

/**
 * One price series as text: comma-separated cents, the first known value in full and each later one as
 * the change from the day before (empty = no change, or still unknown before the first value). Trailing
 * "no change" days are left off. See decodeSeries in src/prices/trends.ts.
 */
function encodeSeries(cents) {
  const parts = [];
  let prev = null;
  for (const c of cents) {
    if (c == null) parts.push('');
    else if (prev == null) parts.push(String(c));
    else parts.push(c === prev ? '' : String(c - prev));
    if (c != null) prev = c;
  }
  return parts.join(',').replace(/,+$/, '');
}

function isoDay(d) {
  return d.toISOString().slice(0, 10);
}

async function keepPrevious(reason) {
  console.warn(`Price trends: ${reason}`);
  if (!PREVIOUS_URL) return;
  try {
    const res = await fetch(PREVIOUS_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    JSON.parse(text);
    await mkdir(dirname(OUT), { recursive: true });
    await writeFile(OUT, text);
    console.log('Kept the previously published trends.');
  } catch (e) {
    console.warn(`No previous trends to keep: ${e.message}`);
  }
}

async function main() {
  const started = Date.now();
  const ids = await loadIdentifiers();
  console.log(`Identifiers: ${ids.size} printings (${((Date.now() - started) / 1000).toFixed(0)} s)`);

  // Collected per card until the end date is known (meta.date comes first, but don't rely on it).
  const raw = new Map(); // scryfallId -> { n?: {date: price}, f?: …, e?: … }
  let latest = '';
  const metaDate = await streamPrices((uuid, rec) => {
    const retail = rec?.paper?.tcgplayer?.retail;
    if (!retail) return;
    const sid = ids.get(uuid);
    if (!sid) return;
    const entry = raw.get(sid) ?? {};
    for (const [finish, key] of [
      ['normal', 'n'],
      ['foil', 'f'],
      ['etched', 'e'],
    ]) {
      const series = retail[finish];
      if (!series) continue;
      const dates = Object.keys(series);
      if (!dates.length) continue;
      const last = dates.reduce((a, b) => (a > b ? a : b));
      if (last > latest) latest = last;
      entry[key] = { ...(entry[key] ?? {}), ...series };
    }
    if (Object.keys(entry).length) raw.set(sid, entry);
  });
  const end = metaDate && metaDate <= latest ? latest : latest || metaDate;
  if (!end) throw new Error('No TCGplayer prices found');
  const endDay = new Date(`${end}T00:00:00Z`);
  const dates = Array.from({ length: DAYS }, (_, k) => isoDay(new Date(endDay.getTime() - (DAYS - 1 - k) * 86400000)));
  console.log(`Prices: ${raw.size} printings, ${dates[0]} to ${end} (${((Date.now() - started) / 1000).toFixed(0)} s)`);

  const cards = {};
  let kept = 0;
  for (const [sid, entry] of raw) {
    const out = {};
    for (const key of ['n', 'f', 'e']) {
      const series = entry[key];
      if (!series) continue;
      // Last known price before the window, then forward-fill missing days.
      let prev = null;
      for (const d of Object.keys(series)) if (d < dates[0] && (prev === null || d > prev.d)) prev = { d, p: series[d] };
      let cur = prev ? prev.p : null;
      const values = dates.map((d) => {
        if (series[d] != null) cur = series[d];
        return cur == null ? null : Math.round(cur * 100);
      });
      const max = Math.max(0, ...values.filter((v) => v != null));
      if (max >= MIN_USD * 100 && values[values.length - 1] != null) out[key] = encodeSeries(values);
    }
    if (Object.keys(out).length) {
      cards[sid] = out;
      kept++;
    }
  }
  const data = { v: 1, source: 'TCGplayer (via MTGJSON)', end, days: DAYS, minUsd: MIN_USD, encoding: 'cents-delta', cards };
  await mkdir(dirname(OUT), { recursive: true });
  const text = JSON.stringify(data);
  await writeFile(OUT, text);
  console.log(`Wrote ${OUT}: ${kept} printings worth ${MIN_USD}+ USD, ${(text.length / 1e6).toFixed(1)} MB (${((Date.now() - started) / 1000).toFixed(0)} s)`);
}

main().catch(async (err) => {
  await keepPrevious(err.message);
});
