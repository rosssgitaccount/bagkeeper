import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { usePopularDecks } from '../../decks/popular';
import { decksWithCard } from '../../decks/owned';

/** "In popular decks": the snapshot decks that play this card. */
export function PopularWithCard({ name }: { name: string }) {
  const { data } = usePopularDecks();
  const found = useMemo(() => {
    if (!data) return [];
    const all = data.formats.flatMap((f) => f.decks.map((deck) => ({ format: f.id, formatName: f.name, deck })));
    return decksWithCard(name, all);
  }, [data, name]);
  if (!found.length) return null;
  const shown = found.slice(0, 8);
  return (
    <section className="mt-5">
      <h3 className="section-title mb-2">In popular decks · {found.length}</h3>
      <ul className="card divide-y divide-line">
        {shown.map((d) => (
          <li key={`${d.format}/${d.deck.id}`}>
            <Link to={`/decks/${d.format}/${encodeURIComponent(d.deck.id)}`} className="flex min-h-[44px] items-center gap-2 px-3 py-2 text-sm hover:bg-raised">
              <span className="min-w-0 flex-1 truncate font-medium">{d.deck.name}</span>
              <span className="shrink-0 text-xs text-muted">
                {d.formatName} · {d.quantity}×
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {found.length > shown.length && (
        <Link to={`/decks?q=${encodeURIComponent(name)}`} className="mt-1 inline-block text-xs text-muted underline">
          See all {found.length} in Deck ideas
        </Link>
      )}
    </section>
  );
}
