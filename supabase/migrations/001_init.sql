-- Bagkeeper cloud sync schema.
-- One table per synced store. Each row holds the full local record in `data` (jsonb).
-- Run this once in the Supabase SQL editor (or with `supabase db push`).

create extension if not exists "pgcrypto";

-- Last-write-wins guard + server timestamp.
--  * An update that carries an older client timestamp (data->>'updatedAt') than the stored row is ignored,
--    so a device that was offline can't overwrite newer changes.
--  * updated_at is always set by the server clock so the pull cursor never misses rows because of
--    device clock skew.
create or replace function public.bagkeeper_sync_guard()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'UPDATE' then
    if coalesce((old.data->>'updatedAt')::bigint, 0) > coalesce((new.data->>'updatedAt')::bigint, 0) then
      return null; -- keep the newer stored row
    end if;
    new.user_id := old.user_id; -- rows can never change owner
  end if;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array['boxes', 'bags', 'entries', 'pull_lists', 'import_batches', 'settings', 'history']
  loop
    execute format($f$
      create table if not exists public.%1$I (
        id uuid primary key,
        user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
        data jsonb,
        updated_at timestamptz not null default now(),
        deleted boolean not null default false
      );
    $f$, t);

    execute format('create index if not exists %1$I on public.%2$I (user_id, updated_at);', t || '_user_updated_idx', t);

    execute format('alter table public.%I enable row level security;', t);

    -- Explicit API access for signed-in users only (newer Supabase projects don't grant it by default).
    -- Row Level Security below still limits each user to their own rows.
    execute format('revoke all on public.%I from anon;', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated;', t);

    execute format('drop policy if exists "own rows select" on public.%I;', t);
    execute format('drop policy if exists "own rows insert" on public.%I;', t);
    execute format('drop policy if exists "own rows update" on public.%I;', t);
    execute format('drop policy if exists "own rows delete" on public.%I;', t);
    execute format('create policy "own rows select" on public.%I for select to authenticated using (user_id = auth.uid());', t);
    execute format('create policy "own rows insert" on public.%I for insert to authenticated with check (user_id = auth.uid());', t);
    execute format('create policy "own rows update" on public.%I for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());', t);
    execute format('create policy "own rows delete" on public.%I for delete to authenticated using (user_id = auth.uid());', t);

    execute format('drop trigger if exists bagkeeper_sync_guard on public.%I;', t);
    execute format('create trigger bagkeeper_sync_guard before insert or update on public.%I for each row execute function public.bagkeeper_sync_guard();', t);

    -- Live updates between devices.
    begin
      execute format('alter publication supabase_realtime add table public.%I;', t);
    exception when duplicate_object then
      null;
    end;
  end loop;
end;
$$;

-- Optional: purge tombstones older than 30 days server-side (the app also does this on sync).
create or replace function public.bagkeeper_purge_tombstones()
returns void
language plpgsql
security invoker
as $$
declare
  t text;
begin
  foreach t in array array['boxes', 'bags', 'entries', 'pull_lists', 'import_batches', 'settings', 'history']
  loop
    execute format('delete from public.%I where deleted and updated_at < now() - interval ''30 days'' and user_id = auth.uid();', t);
  end loop;
end;
$$;

revoke all on function public.bagkeeper_purge_tombstones() from anon, public;
grant execute on function public.bagkeeper_purge_tombstones() to authenticated;
