import { useState } from 'react';
import type { CachedCard, Entry, Finish } from '../../db/types';
import { CardImage } from '../../components/CardImage';
import { Dialog } from '../../components/Dialog';
import { Icon } from '../../components/Icon';
import { FINISH_LABEL } from '../../lib/format';
import { PrintingPicker } from '../import/CardSearch';

/** Got a card where any printing would do: say which printing (and finish) it is. */
export function GotWhichDialog({ e, card, onClose, onConfirm }: { e: Entry; card?: CachedCard; onClose: () => void; onConfirm: (scryfallId: string, finish: Finish) => void }) {
  const [chosen, setChosen] = useState<CachedCard | undefined>(card);
  const [finish, setFinish] = useState<Finish>(e.finish);
  const [picking, setPicking] = useState(false);
  return (
    <Dialog
      open
      onClose={onClose}
      wide
      title={`Which ${card?.name ?? 'printing'} did you get?`}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary flex-1" disabled={!chosen} onClick={() => chosen && onConfirm(chosen.id, finish)}>
            <Icon name="check" size={18} /> Got it
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm">
        {chosen && (
          <div className="card flex items-center gap-3 p-2">
            <div className="w-16">
              <CardImage card={chosen} lang={e.language} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="font-semibold">{chosen.name}</div>
              <div className="text-muted">
                {chosen.set_name} · <span className="uppercase">{chosen.set}</span> #{chosen.collector_number}
              </div>
            </div>
            <button className="btn btn-sm" onClick={() => setPicking((p) => !p)}>
              {picking ? 'Hide printings' : 'Another printing'}
            </button>
          </div>
        )}
        {picking && card && (
          <PrintingPicker
            name={card.name}
            selectedId={chosen?.id}
            onPick={(c) => {
              setChosen(c);
              setPicking(false);
            }}
          />
        )}
        <div className="flex gap-2" role="radiogroup" aria-label="Finish">
          {(['nonfoil', 'foil', 'etched'] as Finish[]).map((f) => (
            <button key={f} role="radio" aria-checked={finish === f} className={`btn btn-sm flex-1 ${finish === f ? 'btn-primary' : ''}`} onClick={() => setFinish(f)}>
              {FINISH_LABEL[f]}
            </button>
          ))}
        </div>
      </div>
    </Dialog>
  );
}
