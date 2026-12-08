// Updates the prices of every card you own and reports what changed for the binder.
import { db, setMeta } from '../db/db';
import { getSettings } from '../db/repo';
import type { CachedCard } from '../db/types';
import { updatePrices } from '../scryfall/cache';
import { binderAlerts } from './changes';

export const PRICES_UPDATED_KEY = 'pricesUpdatedAt';
/** Set once every owned card has been fetched with the details the promo / reprint filters need. */
export const CARD_DETAILS_KEY = 'cardDetailsV';

export interface PriceUpdateResult {
  updated: number;
  /** Copies that became worth more than the binder amount while sitting in a bag or the Inbox. */
  newToBinder: number;
  /** Binder copies that dropped to the binder amount or below. */
  newOutOfBinder: number;
  /** Cards (printing + finish) that went up by at least $1 and 20%. */
  bigRisers: number;
}

async function snapshot() {
  const entries = await db.entries.toArray();
  const ids = [...new Set(entries.map((e) => e.scryfallId))];
  const list = await db.cardCache.bulkGet(ids);
  const cards = new Map<string, CachedCard>();
  list.forEach((c) => c && cards.set(c.id, c));
  return { entries, ids, cards };
}

let running: Promise<PriceUpdateResult> | null = null;

/** Refreshes owned cards' prices (older than maxAge) once at a time; concurrent calls share the run. */
export function runPriceUpdate(onProgress?: (done: number, total: number) => void, maxAgeMs?: number): Promise<PriceUpdateResult> {
  running ??= (async () => {
    try {
      const settings = await getSettings();
      const before = await snapshot();
      const alertsBefore = binderAlerts(before.entries, before.cards, settings.binderThreshold);
      const updated = await updatePrices(before.ids, onProgress, undefined, maxAgeMs);
      await setMeta(PRICES_UPDATED_KEY, Date.now());
      if (!updated) return { updated, newToBinder: 0, newOutOfBinder: 0, bigRisers: 0 };
      const after = await snapshot();
      const alertsAfter = binderAlerts(after.entries, after.cards, settings.binderThreshold);
      const qty = new Map(after.entries.map((e) => [e.id, e.quantity]));
      const count = (now: Set<string>, was: Set<string>) => [...now].filter((id) => !was.has(id)).reduce((s, id) => s + (qty.get(id) ?? 0), 0);
      let bigRisers = 0;
      const seen = new Set<string>();
      for (const e of after.entries) {
        const key = `${e.scryfallId}|${e.finish}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const was = before.cards.get(e.scryfallId);
        const now = after.cards.get(e.scryfallId);
        if (!was || !now || was.fetchedAt === now.fetchedAt) continue;
        const field = e.finish === 'foil' ? 'usd_foil' : e.finish === 'etched' ? 'usd_etched' : 'usd';
        const a = Number(was.prices[field] ?? NaN);
        const b = Number(now.prices[field] ?? NaN);
        if (Number.isFinite(a) && Number.isFinite(b) && b - a >= 1 && b >= a * 1.2) bigRisers++;
      }
      return { updated, newToBinder: count(alertsAfter.toBinder, alertsBefore.toBinder), newOutOfBinder: count(alertsAfter.outOfBinder, alertsBefore.outOfBinder), bigRisers };
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Plain-language toasts for an update result (most important first). */
export function describeUpdate(r: PriceUpdateResult, threshold: number): { message: string; to: string; label: string; tone: 'warn' | 'info' }[] {
  const out: { message: string; to: string; label: string; tone: 'warn' | 'info' }[] = [];
  const amount = `$${threshold.toFixed(2)}`;
  if (r.newToBinder)
    out.push({ message: `${r.newToBinder} card${r.newToBinder === 1 ? ' is' : 's are'} now worth over ${amount}. Put ${r.newToBinder === 1 ? 'it' : 'them'} in the Binder.`, to: '/binder?tab=pull', label: 'Show', tone: 'warn' });
  if (r.newOutOfBinder)
    out.push({
      message: `${r.newOutOfBinder} Binder card${r.newOutOfBinder === 1 ? ' has' : 's have'} dropped to ${amount} or less. You can take ${r.newOutOfBinder === 1 ? 'it' : 'them'} out.`,
      to: '/binder?tab=binder',
      label: 'Show',
      tone: 'info',
    });
  if (r.bigRisers) out.push({ message: `Prices updated: ${r.bigRisers} of your cards went up by $1 or more.`, to: '/prices', label: 'See', tone: 'info' });
  return out;
}
