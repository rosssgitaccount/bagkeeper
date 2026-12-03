// Your physical binders. They live in Settings (synced); the main one keeps the id 'binder' so cards
// from older versions (and valuable cards from imports) stay in it.
import { db } from '../db/db';
import { clearTasksInto, getSettings, updateSettings } from '../db/repo';
import { write } from '../db/write';
import { BINDER_ID, SETTINGS_ID, WISHLIST_ID, type BinderDef, type Entry } from '../db/types';
import { bindersOf } from './binderDefs';

export { bindersOf, binderName } from './binderDefs';
import { uuid } from '../lib/ids';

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
  const wishes = await db.entries.where('[locationType+locationId]').equals(['wish', id]).toArray();
  await write(
    async (w) => {
      // Cards wanted for this binder stay on the wishlist; tasks to move cards into it are dropped.
      for (const e of wishes) await w.put<Entry>('entries', { ...e, locationId: WISHLIST_ID });
      await clearTasksInto(w, 'binder', [id]);
      await w.put('settings', { ...settings, binders: bindersOf(settings).filter((b) => b.id !== id), id: SETTINGS_ID });
    },
    { label: 'Delete binder', kind: 'delete' },
  );
}
