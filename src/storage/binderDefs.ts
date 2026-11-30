// The list of physical binders, read from Settings (no database access, so any module can use it).
import { BINDER_ID, type BinderDef, type Settings } from '../db/types';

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
