// Share links stored in Supabase (table `shares`, see supabase/migrations/002_shares.sql).
import { getSession, getSupabase, syncConfigured, SUPABASE_URL } from '../sync/supabase';
import { cleanShareData, newShareToken, type ShareData } from './snapshot';

export interface ShareRow {
  id: string;
  token: string;
  kind: 'binder' | 'collection';
  title: string;
  /** What it was made from (a binder id or 'collection') and how, so Update rebuilds it the same way. */
  source?: string;
  note?: string;
  opts?: ShareData['opts'];
  cards: number;
  updated_at: string;
}

export class ShareSetupNeeded extends Error {
  constructor() {
    super('Sharing needs a one-time database update in Supabase.');
  }
}

/** Missing table or function: the SQL in 002_shares.sql hasn't been run yet. */
function isSetupError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  return ['42P01', 'PGRST202', 'PGRST205', '42883'].includes(err.code ?? '') || /does not exist|could not find the (function|table)/i.test(err.message ?? '');
}

/** Link to this project's SQL editor in the Supabase dashboard. */
export function supabaseSqlEditorUrl(): string {
  const ref = /^https?:\/\/([a-z0-9]+)\.supabase\.co/i.exec(SUPABASE_URL)?.[1];
  return ref ? `https://supabase.com/dashboard/project/${ref}/sql/new` : 'https://supabase.com/dashboard';
}

async function signedInClient() {
  if (!syncConfigured) throw new Error('Cloud sync is not set up for this app.');
  const session = await getSession();
  if (!session) throw new Error('Sign in under Settings → Cloud sync to share.');
  return { client: await getSupabase(), userId: session.user.id };
}

export async function listShares(): Promise<ShareRow[]> {
  const { client } = await signedInClient();
  const { data, error } = await client.from('shares').select('id,token,kind,title,data,updated_at').order('updated_at', { ascending: false });
  if (isSetupError(error)) throw new ShareSetupNeeded();
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    id: r.id as string,
    token: r.token as string,
    kind: r.kind as ShareRow['kind'],
    title: r.title as string,
    source: (r.data as ShareData | null)?.source,
    note: (r.data as ShareData | null)?.note,
    opts: (r.data as ShareData | null)?.opts,
    cards: ((r.data as ShareData | null)?.cards ?? []).reduce((s, c) => s + c.q, 0),
    updated_at: r.updated_at as string,
  }));
}

/** Creates a share, or replaces the copy behind an existing one (same link). */
export async function saveShare(data: ShareData & { source?: string }, existingId?: string): Promise<{ id: string; token: string }> {
  const { client, userId } = await signedInClient();
  if (existingId) {
    const { data: row, error } = await client.from('shares').update({ title: data.title, data, updated_at: new Date().toISOString() }).eq('id', existingId).select('id,token').single();
    if (isSetupError(error)) throw new ShareSetupNeeded();
    if (error) throw new Error(error.message);
    return row as { id: string; token: string };
  }
  const token = newShareToken();
  const { data: row, error } = await client.from('shares').insert({ token, user_id: userId, kind: data.kind, title: data.title, data }).select('id,token').single();
  if (isSetupError(error)) throw new ShareSetupNeeded();
  if (error) throw new Error(error.message);
  return row as { id: string; token: string };
}

export async function deleteShare(id: string): Promise<void> {
  const { client } = await signedInClient();
  const { error } = await client.from('shares').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

/** Reads a share by its token. Works signed out (on a friend's device). Null when the link is unknown. */
export async function fetchShare(token: string): Promise<{ data: ShareData; updatedAt: string } | null> {
  if (!syncConfigured) throw new Error('This app has no cloud set up, so it cannot open share links.');
  const client = await getSupabase();
  const { data, error } = await client.rpc('bagkeeper_get_share', { share_token: token });
  if (isSetupError(error)) throw new ShareSetupNeeded();
  if (error) throw new Error(error.message);
  const row = (data as { data: unknown; updated_at: string }[] | null)?.[0];
  const clean = row ? cleanShareData(row.data) : null;
  return clean ? { data: clean, updatedAt: row!.updated_at } : null;
}
