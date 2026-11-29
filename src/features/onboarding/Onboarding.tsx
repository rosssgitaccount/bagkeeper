import { useState } from 'react';
import { createBox } from '../../db/repo';
import { db, setMeta } from '../../db/db';
import { BagLabel } from '../../components/BagLabel';

const STEPS = [
  {
    title: 'Chaos sorting, indexed',
    body: (
      <>
        <p>Cards go into numbered team bags in whatever order you bag them. Bags sit in rows inside your boxes.</p>
        <p className="mt-2">Bagkeeper is the index: search any card and it tells you exactly which bag it's in.</p>
      </>
    ),
  },
  {
    title: 'Every bag has an ID',
    body: (
      <>
        <div className="my-3 flex justify-center">
          <BagLabel label="B1-R2-07" size="xl" />
        </div>
        <p>
          <strong>B1</strong> = box 1, <strong>R2</strong> = row 2, <strong>07</strong> = the 7th bag in that row.
        </p>
        <p className="mt-2">Print the label (with a QR code) and stick it on the bag. Scanning it opens that bag in the app.</p>
      </>
    ),
  },
  {
    title: 'Scan a stack, import it',
    body: (
      <>
        <p>Scan one stack in ManaBox, export a CSV, and import it here. "Auto-fill bags" splits the stack into bags in scan order and tells you where to cut it.</p>
        <p className="mt-2">We'll start you with Box 1 (Monster 3200, 4 rows).</p>
      </>
    ),
  },
];

export function Onboarding() {
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const finish = async () => {
    setBusy(true);
    try {
      if ((await db.boxes.count()) === 0) await createBox({ type: 'monster3200', rows: 4 });
    } finally {
      await setMeta('onboarded', true);
    }
  };
  const s = STEPS[step];
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center px-4 py-8">
      <div className="card w-full max-w-md p-6">
        <div className="mb-4 flex items-center gap-2">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="h-8 w-8" />
          <span className="font-bold">Bagkeeper</span>
          <span className="ml-auto text-xs text-muted">
            {step + 1} / {STEPS.length}
          </span>
        </div>
        <h1 className="mb-3 text-2xl font-bold">{s.title}</h1>
        <div className="text-sm leading-relaxed text-muted">{s.body}</div>
        <div className="mt-6 flex items-center gap-2">
          <button className="btn btn-ghost" onClick={finish} disabled={busy}>
            Skip
          </button>
          <div className="flex-1" />
          {step > 0 && (
            <button className="btn" onClick={() => setStep(step - 1)} disabled={busy}>
              Back
            </button>
          )}
          {step < STEPS.length - 1 ? (
            <button className="btn btn-primary" onClick={() => setStep(step + 1)}>
              Next
            </button>
          ) : (
            <button className="btn btn-primary" onClick={finish} disabled={busy}>
              Create Box 1
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
