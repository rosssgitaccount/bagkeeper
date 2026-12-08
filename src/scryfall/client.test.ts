import { describe, expect, it, vi } from 'vitest';
import { ScryfallClient, ScryfallError } from './client';
import { resolveRows } from './resolver';
import { toCachedCard } from './cache';
import type { CardIdentifier, ScryfallCard } from './types';
import type { ImportRow } from '../import/types';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

function fakeCard(id: string, name: string, set = 'tst', cn = '1', extra: Partial<ScryfallCard> = {}): ScryfallCard {
  return { object: 'card', id, oracle_id: `o-${id}`, name, set, set_name: 'Test', collector_number: cn, rarity: 'common', layout: 'normal', cmc: 1, type_line: 'Instant', colors: ['R'], color_identity: ['R'], prices: { usd: '1.00' }, ...extra };
}

describe('ScryfallClient', () => {
  it('batches /cards/collection into groups of 75 with the right headers', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const body = JSON.parse(init.body as string) as { identifiers: { id: string }[] };
      return jsonResponse({ object: 'list', not_found: [], data: body.identifiers.map((i) => fakeCard(i.id, `Card ${i.id}`)) });
    });
    const sleep = vi.fn(async () => {});
    const client = new ScryfallClient({ fetch: fetchMock as unknown as typeof fetch, sleep });
    const ids: CardIdentifier[] = Array.from({ length: 160 }, (_, i) => ({ id: `id-${i}` }));
    const progress: number[] = [];
    const res = await client.collection(ids, (done) => progress.push(done));
    expect(calls).toHaveLength(3);
    expect(calls.map((c) => (JSON.parse(c.init.body as string).identifiers as unknown[]).length)).toEqual([75, 75, 10]);
    expect(calls[0].url).toBe('https://api.scryfall.com/cards/collection');
    expect(calls[0].init.method).toBe('POST');
    expect((calls[0].init.headers as Record<string, string>).Accept).toBe('application/json');
    expect(res.data).toHaveLength(160);
    expect(progress).toEqual([75, 150, 160]);
  });

  it('retries on 429 honoring Retry-After, and on 5xx with backoff', async () => {
    let n = 0;
    const fetchMock = vi.fn(async () => {
      n++;
      if (n === 1) return jsonResponse({ object: 'error', status: 429, details: 'slow down' }, 429, { 'Retry-After': '2' });
      if (n === 2) return jsonResponse({ object: 'error', status: 503 }, 503);
      return jsonResponse({ data: ['Lightning Bolt'] });
    });
    const sleeps: number[] = [];
    const client = new ScryfallClient({ fetch: fetchMock as unknown as typeof fetch, sleep: async (ms) => void sleeps.push(ms), backoffMs: 100 });
    const res = await client.autocomplete('light');
    expect(res).toEqual(['Lightning Bolt']);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleeps).toContain(2000);
    expect(sleeps).toContain(200);
  });

  it('gives up after maxRetries', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({}, 429));
    const client = new ScryfallClient({ fetch: fetchMock as unknown as typeof fetch, sleep: async () => {}, maxRetries: 2 });
    await expect(client.autocomplete('bolt')).rejects.toBeInstanceOf(ScryfallError);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('spaces requests by at least the minimum interval', async () => {
    const starts: number[] = [];
    const fetchMock = vi.fn(async () => {
      starts.push(Date.now());
      return jsonResponse({ data: [] });
    });
    const client = new ScryfallClient({ fetch: fetchMock as unknown as typeof fetch, minIntervalMs: 100 });
    await Promise.all([client.autocomplete('aa'), client.autocomplete('bb'), client.autocomplete('cc')]);
    expect(starts).toHaveLength(3);
    for (let i = 1; i < starts.length; i++) expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(95);
  });

  it("doesn't hold later requests behind a slow answer, and remembers printings", async () => {
    let release: () => void = () => {};
    const done: string[] = [];
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('slow')) await new Promise<void>((r) => (release = r));
      done.push(url);
      return jsonResponse(url.includes('/cards/search') ? { object: 'list', has_more: false, data: [fakeCard('p1', 'Opt')] } : { data: [] });
    });
    const client = new ScryfallClient({ fetch: fetchMock as unknown as typeof fetch, sleep: async () => {}, minIntervalMs: 0 });
    const slow = client.autocomplete('slow');
    await client.autocomplete('fast');
    expect(done.some((u) => u.includes('fast'))).toBe(true);
    release();
    await slow;
    const [a, b] = await Promise.all([client.printsCached('Opt'), client.printsCached('Opt')]);
    expect(a[0].id).toBe('p1');
    expect(b).toBe(a);
    expect(fetchMock.mock.calls.filter(([u]) => String(u).includes('/cards/search'))).toHaveLength(1);
  });

  it('returns null for 404 on fuzzy named lookups', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ object: 'error', status: 404, details: 'No card' }, 404));
    const client = new ScryfallClient({ fetch: fetchMock as unknown as typeof fetch, sleep: async () => {} });
    expect(await client.named('xyzzy')).toBeNull();
  });
});

describe('toCachedCard', () => {
  it('uses the front face image and merges face colors for double-faced cards', () => {
    const c = toCachedCard(
      fakeCard('dfc', 'Delver of Secrets // Insectile Aberration', 'inr', '60', {
        layout: 'transform',
        colors: undefined,
        image_uris: undefined,
        mana_cost: undefined,
        card_faces: [
          { name: 'Delver of Secrets', mana_cost: '{U}', type_line: 'Creature — Human Wizard', colors: ['U'], image_uris: { small: 's1', normal: 'n1' } },
          { name: 'Insectile Aberration', mana_cost: '', type_line: 'Creature — Human Insect', colors: ['U'], image_uris: { small: 's2', normal: 'n2' } },
        ],
      }),
    );
    expect(c.image_uris?.normal).toBe('n1');
    expect(c.colors).toEqual(['U']);
    expect(c.card_faces).toHaveLength(2);
    expect(c.mana_cost).toBe('{U}');
  });
});

describe('resolveRows', () => {
  const row = (r: Partial<ImportRow>): ImportRow => ({ line: 1, name: '', quantity: 1, finish: 'nonfoil', condition: 'NM', language: 'en', ...r });

  it('resolves by id, set+number, name (front face) and fuzzy fallback', async () => {
    const db = new Map<string, ScryfallCard>([
      ['a', fakeCard('a', 'Lightning Bolt', 'msc', '806')],
      ['b', fakeCard('b', 'Sol Ring', 'c21', '263')],
      ['c', fakeCard('c', 'Fable of the Mirror-Breaker // Reflection of Kiki-Jiki', 'neo', '141')],
    ]);
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/cards/collection')) {
        const idents = JSON.parse(init!.body as string).identifiers as CardIdentifier[];
        const data: ScryfallCard[] = [];
        const not_found: CardIdentifier[] = [];
        for (const i of idents) {
          const hit = [...db.values()].find((c) =>
            'id' in i ? c.id === i.id : 'collector_number' in i ? c.set === i.set && c.collector_number === i.collector_number : c.name.split(' // ')[0].toLowerCase() === i.name.toLowerCase(),
          );
          if (hit) data.push(hit);
          else not_found.push(i);
        }
        return jsonResponse({ object: 'list', data, not_found });
      }
      if (url.includes('/cards/named')) {
        return url.toLowerCase().includes('ligtning') ? jsonResponse(db.get('a')) : jsonResponse({ object: 'error', status: 404 }, 404);
      }
      return jsonResponse({}, 404);
    });
    const client = new ScryfallClient({ fetch: fetchMock as unknown as typeof fetch, sleep: async () => {}, minIntervalMs: 0 });
    const results = await resolveRows(
      [
        row({ name: 'Lightning Bolt', scryfallId: 'a' }),
        row({ name: 'Sol Ring', setCode: 'c21', collectorNumber: '263' }),
        row({ name: 'Fable of the Mirror-Breaker // Reflection of Kiki-Jiki' }),
        row({ name: 'Ligtning Bolt' }),
        row({ name: 'Totally Not A Card' }),
      ],
      { client, getCached: async (ids) => ids.map(() => undefined), store: async (cards) => cards.map((c) => toCachedCard(c)) },
    );
    expect(results.map((r) => [r.status, r.card?.id ?? null, Boolean(r.printingGuessed)])).toEqual([
      ['exact', 'a', false],
      ['exact', 'b', false],
      ['exact', 'c', true],
      ['fuzzy', 'a', true],
      ['unresolved', null, false],
    ]);
  });
});

describe('ensureCards', () => {
  const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

  it('saves each batch as it arrives, skips a card Scryfall refuses, and reports a network failure at the end', async () => {
    const { ensureCards } = await import('./cache');
    const { db } = await import('../db/db');
    await db.cardCache.clear();
    const bad = uuid(7);
    let call = 0;
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      call++;
      const ids = (JSON.parse(init.body as string) as { identifiers: { id: string }[] }).identifiers.map((i) => i.id);
      // One malformed-to-Scryfall card makes its whole request fail with 400.
      if (ids.includes(bad)) return jsonResponse({ object: 'error', status: 400, details: 'Invalid identifier' }, 400);
      // The third batch's network fails every time.
      if (ids.includes(uuid(160))) throw new TypeError('Load failed');
      return jsonResponse({ object: 'list', not_found: [], data: ids.map((id) => fakeCard(id, `Card ${id.slice(-3)}`)) });
    });
    const client = new ScryfallClient({ fetch: fetchMock as unknown as typeof fetch, sleep: async () => {}, maxRetries: 1 });
    const ids = [...Array.from({ length: 170 }, (_, i) => uuid(i)), 'not-a-scryfall-id'];
    await expect(ensureCards(ids, client)).rejects.toThrow(/Scryfall is busy/);
    // Batches 1 and 2 saved (minus the refused card); batch 3 failed on the network and is left for later.
    expect(await db.cardCache.count()).toBe(149);
    expect(await db.cardCache.get(bad)).toBeUndefined();
    expect(await db.cardCache.get(uuid(8))).toBeDefined();
    expect(call).toBeGreaterThan(3);
    // A later run only asks for what's still missing.
    fetchMock.mockClear();
    await expect(ensureCards([uuid(1), uuid(2)], client)).resolves.toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
