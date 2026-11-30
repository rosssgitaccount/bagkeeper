// Your physical binders. They live in Settings (synced); the main one keeps the id 'binder' so cards
// from older versions (and valuable cards from imports) stay in it.
import { db } from '../db/db';
import { getSettings, updateSettings } from '../db/repo';
import { BINDER_ID, type BinderDef, type Settings } from '../db/types';
import { uuid } from '../lib/ids';

export function bindersOf(settings: Settings): BinderDef[] {
  const saved = settings.binders ?? [];
  const main: BinderDef = saved.find((b) => b.id === BINDER_ID) ?? {
    id: BINDER_ID,
    name: 'Binder',
    cols: settings.binderCols,
    rows: settings.binderRows,
    sheets: settings.binderSheets,
    sort: settings.binderSort,
    stackCopies: settings.binderStackCopies,
    sectionPages: settings.binderSectionPages,
    createdAt: 0,
  };
  return [main, ...saved.filter((b) => b.id !== BINDER_ID)];
}

export function binderName(settings: Settings, id: string): string {
  return bindersOf(settings).find((b) => b.id === id)?.name ?? 'Binder';
}

export function newBinder(): BinderDef {
  return { id: uuid(), name: '', cols: 3, rows: 3, sheets: 0, sort: 'color', stackCopies: false, sectionPages: true, createdAt: Date.now() };
}

export async function saveBinder(def: BinderDef): Promise<void> {
  const settings = await getSettings();
  const list = bindersOf(settings);
  const next = list.some((b) => b.id === def.id) ? list.map((b) => (b.id === def.id ? def : b)) : [...list, def];
  await updateSettings({ binders: next });
}

/** Deletes a binder; it must be empty (the main binder can't be deleted). */
export async function deleteBinder(id: string): Promise<void> {
  if (id === BINDER_ID) throw new Error("The main binder can't be deleted");
  const n = await db.entries.where('[locationType+locationId]').equals(['binder', id]).count();
  if (n) throw new Error('Move the cards out of this binder first');
  const settings = await getSettings();
  await updateSettings({ binders: bindersOf(settings).filter((b) => b.id !== id) });
}
