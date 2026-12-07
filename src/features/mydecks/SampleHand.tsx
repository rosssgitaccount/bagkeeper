import { useMemo, useState } from 'react';
import { Dialog } from '../../components/Dialog';
import { CardImage } from '../../components/CardImage';
import { Icon } from '../../components/Icon';
import type { SearchItem } from '../../search/matcher';
import { isLand, library, shuffle } from '../../decks/visual';
import { plural } from '../../lib/format';

interface Copy {
  key: string;
  item: SearchItem;
}

/** Draws opening hands from the deck (planned cards included, the commander left in the command zone), like the deck sites' playtesters. */
export function SampleHandDialog({ items, commanders, onClose }: { items: SearchItem[]; commanders: string[]; onClose: () => void }) {
  const cards = useMemo<Copy[]>(
    () =>
      library(
        items.map((item) => ({ item, card: item.card, name: item.name, quantity: item.entry.quantity })),
        commanders,
      ).map((c, n) => ({ key: `${c.item.entry.id}:${n}`, item: c.item })),
    [items, commanders],
  );
  const deal = () => shuffle(cards);
  const [deck, setDeck] = useState(deal);
  const [drawn, setDrawn] = useState(7);
  const [mulligans, setMulligans] = useState(0);
  const hand = deck.slice(0, drawn);
  const lands = hand.filter((c) => isLand(c.item.card)).length;

  const newHand = (mull: number) => {
    setDeck(deal());
    setDrawn(7);
    setMulligans(mull);
  };

  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title="Sample hand"
      footer={
        <>
          <button className="btn" onClick={() => newHand(mulligans + 1)} disabled={cards.length < 7}>
            Mulligan
          </button>
          <button className="btn" onClick={() => setDrawn(drawn + 1)} disabled={drawn >= deck.length}>
            <Icon name="plus" size={16} /> Draw
          </button>
          <button className="btn btn-primary flex-1" onClick={() => newHand(0)}>
            <Icon name="layers" size={18} /> New hand
          </button>
        </>
      }
    >
      <p className="mb-2 text-sm text-muted">
        {plural(hand.length, 'card')} in hand: <b>{plural(lands, 'land')}</b>, {plural(hand.length - lands, 'spell')}.
        {drawn > 7 && <> Drew {plural(drawn - 7, 'card')} after the opening 7.</>}
        {mulligans > 0 && (
          <>
            {' '}
            Mulligan {mulligans}: put {plural(mulligans, 'card')} on the bottom.
          </>
        )}{' '}
        {plural(deck.length - drawn, 'card')} left in the library.
      </p>
      {cards.length < 7 && <p className="mb-2 text-sm text-warn">The deck has fewer than 7 cards.</p>}
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {hand.map((c) => (
          <div key={c.key} title={c.item.name}>
            <CardImage card={c.item.card} name={c.item.name} size="normal" lang={c.item.entry.language} />
          </div>
        ))}
      </div>
    </Dialog>
  );
}
