import type { CardIdentifier, CollectionResponse, ScryfallCard, ScryfallList, ScryfallSet } from './types';

export const SCRYFALL_API = 'https://api.scryfall.com';
export const COLLECTION_BATCH = 75;

export class ScryfallError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ScryfallError';
  }
}

export interface ScryfallClientOptions {
  fetch?: typeof fetch;
  /** Minimum gap between requests (Scryfall asks for 50–100 ms). */
  minIntervalMs?: number;
  /** Minimum gap between searches, card lookups by name and batch fetches (Scryfall allows about 2 a second). */
  heavyIntervalMs?: number;
  maxRetries?: number;
  /** Base backoff in ms for retries (doubles each attempt). */
  backoffMs?: number;
  sleep?: (ms: number) => Promise<void>;
  baseUrl?: string;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Rate-limited Scryfall API client. Requests start at least `minIntervalMs` apart (one slow answer
 * doesn't hold up the ones after it), and 429/5xx/network errors are retried with exponential backoff.
 */
export class ScryfallClient {
  private readonly fetchImpl: typeof fetch;
  private readonly minInterval: number;
  private readonly heavyInterval: number;
  private lastHeavyStart = 0;
  private readonly maxRetries: number;
  private readonly backoff: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly base: string;
  private queue: Promise<unknown> = Promise.resolve();
  private lastStart = 0;
  /** After a 429, nothing starts before this time. */
  private pausedUntil = 0;
  private printsMemo = new Map<string, { at: number; list: Promise<ScryfallCard[]> }>();
  /** Number of requests sent (including retries); useful for tests and diagnostics. */
  requestCount = 0;

  constructor(opts: ScryfallClientOptions = {}) {
    this.fetchImpl = opts.fetch ?? ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args));
    this.minInterval = opts.minIntervalMs ?? 100;
    this.heavyInterval = opts.heavyIntervalMs ?? 550;
    this.maxRetries = opts.maxRetries ?? 4;
    this.backoff = opts.backoffMs ?? 500;
    this.sleep = opts.sleep ?? defaultSleep;
    this.base = opts.baseUrl ?? SCRYFALL_API;
  }

  /** Waits for this request's turn to start: starts are spaced by minInterval (heavyInterval for searches), in order. */
  private slot(heavy: boolean): Promise<void> {
    const turn = this.queue.then(() => this.throttle(heavy));
    this.queue = turn.catch(() => undefined);
    return turn;
  }

  private async throttle(heavy: boolean) {
    const wait = Math.max(this.lastStart + this.minInterval, heavy ? this.lastHeavyStart + this.heavyInterval : 0, this.pausedUntil) - Date.now();
    if (wait > 0) await this.sleep(wait);
    this.lastStart = Date.now();
    if (heavy) this.lastHeavyStart = this.lastStart;
  }

  async request<T>(path: string, init: RequestInit = {}, opts: { allow404?: boolean } = {}): Promise<T | null> {
    {
      let attempt = 0;
      // Scryfall's stricter limit: searches, lookups by name, random cards and batch fetches.
      const heavy = /\/cards\/(search|named|random|collection)/.test(path);
      for (;;) {
        await this.slot(heavy);
        this.requestCount++;
        let res: Response;
        try {
          res = await this.fetchImpl(path.startsWith('http') ? path : `${this.base}${path}`, {
            ...init,
            headers: { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers ?? {}) },
          });
        } catch (err) {
          if ((err as Error)?.name === 'AbortError') throw err;
          if (attempt >= this.maxRetries) throw new ScryfallError(navigator.onLine === false ? "You're offline" : 'Scryfall is busy right now. Try again in a minute.', 0);
          // When Scryfall says "slow down", the browser often only sees a failed request: pause everything, not just this one.
          const wait = this.backoff * 2 ** (attempt + 1);
          this.pausedUntil = Math.max(this.pausedUntil, Date.now() + wait);
          await this.sleep(wait);
          attempt++;
          continue;
        }
        if (res.status === 429 || res.status >= 500) {
          if (attempt >= this.maxRetries) throw new ScryfallError(`Scryfall error ${res.status}`, res.status);
          const retryAfter = Number(res.headers.get('Retry-After'));
          const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : this.backoff * 2 ** attempt;
          if (res.status === 429) this.pausedUntil = Math.max(this.pausedUntil, Date.now() + wait);
          await this.sleep(wait);
          attempt++;
          continue;
        }
        if (res.status === 404 && opts.allow404) return null;
        if (!res.ok) {
          let details = `Scryfall error ${res.status}`;
          try {
            const body = (await res.json()) as { details?: string };
            if (body?.details) details = body.details;
          } catch {
            /* ignore */
          }
          throw new ScryfallError(details, res.status);
        }
        return (await res.json()) as T;
      }
    }
  }

  /** POST /cards/collection in batches of 75 identifiers. */
  async collection(identifiers: CardIdentifier[], onBatch?: (done: number, total: number) => void): Promise<CollectionResponse> {
    const out: CollectionResponse = { object: 'list', data: [], not_found: [] };
    const batches = chunk(identifiers, COLLECTION_BATCH);
    let done = 0;
    for (const batch of batches) {
      const res = await this.request<CollectionResponse>('/cards/collection', { method: 'POST', body: JSON.stringify({ identifiers: batch }) });
      if (res) {
        out.data.push(...res.data);
        out.not_found.push(...(res.not_found ?? []));
      }
      done += batch.length;
      onBatch?.(done, identifiers.length);
    }
    return out;
  }

  async autocomplete(q: string, signal?: AbortSignal): Promise<string[]> {
    if (q.trim().length < 2) return [];
    const res = await this.request<{ data: string[] }>(`/cards/autocomplete?q=${encodeURIComponent(q.trim())}`, { signal });
    return res?.data ?? [];
  }

  async named(fuzzy: string, set?: string): Promise<ScryfallCard | null> {
    const params = new URLSearchParams({ fuzzy });
    if (set) params.set('set', set);
    return this.request<ScryfallCard>(`/cards/named?${params}`, {}, { allow404: true });
  }

  async cardById(id: string): Promise<ScryfallCard | null> {
    return this.request<ScryfallCard>(`/cards/${encodeURIComponent(id)}`, {}, { allow404: true });
  }

  /** prints(), remembered for half an hour (callers asking at the same time share one request). */
  printsCached(name: string): Promise<ScryfallCard[]> {
    const hit = this.printsMemo.get(name);
    if (hit && Date.now() - hit.at < 30 * 60_000) return hit.list;
    const list = this.prints(name);
    this.printsMemo.set(name, { at: Date.now(), list });
    list.catch(() => this.printsMemo.delete(name));
    return list;
  }

  /** All printings of a card (by exact name), newest first. */
  async prints(name: string, maxPages = 2): Promise<ScryfallCard[]> {
    const q = `!"${name.replace(/"/g, '')}"`;
    let url: string | undefined = `/cards/search?unique=prints&order=released&dir=desc&q=${encodeURIComponent(q)}`;
    const out: ScryfallCard[] = [];
    for (let page = 0; url && page < maxPages; page++) {
      const res: ScryfallList<ScryfallCard> | null = await this.request<ScryfallList<ScryfallCard>>(url, {}, { allow404: true });
      if (!res) break;
      out.push(...res.data);
      url = res.has_more ? res.next_page : undefined;
    }
    return out;
  }

  /** Every card a search finds (up to maxPages × 175), e.g. all printings in a set: `e:mh2`. */
  async searchAll(q: string, opts: { unique?: 'cards' | 'prints'; order?: string; maxPages?: number } = {}): Promise<ScryfallCard[]> {
    let url: string | undefined = `/cards/search?unique=${opts.unique ?? 'prints'}&order=${opts.order ?? 'set'}&q=${encodeURIComponent(q)}`;
    const out: ScryfallCard[] = [];
    for (let page = 0; url && page < (opts.maxPages ?? 12); page++) {
      const res: ScryfallList<ScryfallCard> | null = await this.request<ScryfallList<ScryfallCard>>(url, {}, { allow404: true });
      if (!res) break;
      out.push(...res.data);
      url = res.has_more ? res.next_page : undefined;
    }
    return out;
  }

  async sets(): Promise<ScryfallSet[]> {
    const res = await this.request<ScryfallList<ScryfallSet>>('/sets');
    return res?.data ?? [];
  }
}

export const scryfall = new ScryfallClient();
