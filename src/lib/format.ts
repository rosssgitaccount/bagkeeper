import type { CachedCard, Currency, Finish } from '../db/types';

export interface PriceContext {
  currency: Currency;
  cadMultiplier: number;
}

/** Unit price of one copy in the chosen currency, or null if unknown. */
export function unitPrice(card: CachedCard | undefined, finish: Finish, ctx: PriceContext): number | null {
  if (!card) return null;
  const p = card.prices ?? {};
  const pick = (...vals: (string | null | undefined)[]) => {
    for (const v of vals) {
      if (v != null && v !== '') {
        const n = Number(v);
        if (Number.isFinite(n)) return n;
      }
    }
    return null;
  };
  if (ctx.currency === 'EUR') {
    return finish === 'nonfoil' ? pick(p.eur, p.eur_foil) : pick(p.eur_foil, p.eur);
  }
  const usd =
    finish === 'foil' ? pick(p.usd_foil, p.usd) : finish === 'etched' ? pick(p.usd_etched, p.usd_foil, p.usd) : pick(p.usd, p.usd_foil, p.usd_etched);
  if (usd == null) return null;
  return ctx.currency === 'CAD' ? usd * ctx.cadMultiplier : usd;
}

/** USD price used for query filters (price>5 always means USD). */
export function usdPrice(card: CachedCard | undefined, finish: Finish): number | null {
  return unitPrice(card, finish, { currency: 'USD', cadMultiplier: 1 });
}

export function formatMoney(n: number | null | undefined, currency: Currency): string {
  if (n == null) return '—';
  const sym = currency === 'EUR' ? '€' : currency === 'CAD' ? 'CA$' : '$';
  const digits = n >= 1000 ? 0 : 2;
  return `${sym}${n.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function formatDate(ts: number | undefined): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function formatDateTime(ts: number | undefined): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function timeAgo(ts: number | undefined, now = Date.now()): string {
  if (!ts) return 'never';
  const s = Math.round((now - ts) / 1000);
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

export const FINISH_LABEL: Record<Finish, string> = { nonfoil: 'Normal', foil: 'Foil', etched: 'Etched' };

const PLURAL: Record<string, string> = { copy: 'copies' };

/** "1 card", "2 cards", "1,204 copies". */
export function plural(n: number, word: string, many?: string): string {
  return `${n.toLocaleString()} ${n === 1 ? word : (many ?? PLURAL[word] ?? `${word}s`)}`;
}
