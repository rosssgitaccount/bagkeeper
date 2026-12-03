-- Bagkeeper: ready for other people's accounts. Run this once in the Supabase SQL editor, after
-- 001_init.sql and 002_shares.sql. It's safe to run again.
--
-- 1. Every synced table is keyed by (user_id, id) instead of id alone. Row ids are random, so two
--    accounts never meet in practice, but with id alone one account could, in principle, take an id
--    before another account uploads it and block that row from ever syncing. Now each account's ids
--    are its own. (The app sends `on_conflict=user_id,id` once this has run; before, it uses `id`.)
-- 2. The functions get a fixed search_path (Supabase's security advisor flags them otherwise).
-- 3. "Delete my account" in the app: removes the account and, through the foreign keys, every row it
--    owns (cards, settings, history, share links). Only ever the signed-in account itself.
-- 4. A limit of 100 share links per account, and of 25 MB per synced row or share, so no single
--    account can fill the database.

-- 1. Primary key (user_id, id) ------------------------------------------------------------------
do $$
declare
  t text;
  pk text;
begin
  foreach t in array array['boxes', 'bags', 'entries', 'pull_lists', 'import_batches', 'settings', 'history']
  loop
    -- 4. Size limit per row (a whole history step of a big import is far under this).
    execute format('alter table public.%I drop constraint if exists %I;', t, t || '_data_size');
    execute format('alter table public.%I add constraint %I check (pg_column_size(data) < 25000000);', t, t || '_data_size');

    select c.conname into pk
    from pg_constraint c
    where c.conrelid = format('public.%I', t)::regclass and c.contype = 'p';
    -- Already (user_id, id)? Then nothing to do for this table.
    if pk is not null and (
      select array_agg(a.attname::text order by k.ord)
      from pg_constraint c
      cross join lateral unnest(c.conkey) with ordinality as k(attnum, ord)
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
      where c.conrelid = format('public.%I', t)::regclass and c.contype = 'p'
    ) = array['user_id', 'id'] then
      continue;
    end if;
    if pk is not null then
      execute format('alter table public.%I drop constraint %I;', t, pk);
    end if;
    execute format('alter table public.%I add primary key (user_id, id);', t);
  end loop;
end;
$$;

-- 2. Fixed search_path on the functions ---------------------------------------------------------
alter function public.bagkeeper_sync_guard() set search_path = public;
alter function public.bagkeeper_purge_tombstones() set search_path = public;

-- 3. Delete my account ------------------------------------------------------------------------------
create or replace function public.bagkeeper_delete_account()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Not signed in';
  end if;
  -- Rows go with the account (on delete cascade); deleting them first keeps it quick and explicit.
  if to_regclass('public.shares') is not null then
    execute 'delete from public.shares where user_id = $1' using me;
  end if;
  delete from public.history where user_id = me;
  delete from public.entries where user_id = me;
  delete from public.bags where user_id = me;
  delete from public.boxes where user_id = me;
  delete from public.pull_lists where user_id = me;
  delete from public.import_batches where user_id = me;
  delete from public.settings where user_id = me;
  delete from auth.users where id = me;
end;
$$;

revoke all on function public.bagkeeper_delete_account() from public, anon;
grant execute on function public.bagkeeper_delete_account() to authenticated;

-- 4. Share links: at most 100 per account, and 25 MB each ----------------------------------------
-- (Skipped when share links were never set up: 002_shares.sql. Run this file again after it.)
create or replace function public.bagkeeper_share_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select count(*) from public.shares where user_id = new.user_id) >= 100 then
    raise exception 'You have 100 share links already. Delete some you no longer use first.';
  end if;
  return new;
end;
$$;

revoke all on function public.bagkeeper_share_limit() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.shares') is not null then
    drop trigger if exists bagkeeper_share_limit on public.shares;
    create trigger bagkeeper_share_limit before insert on public.shares for each row execute function public.bagkeeper_share_limit();
    alter table public.shares drop constraint if exists shares_data_size;
    alter table public.shares add constraint shares_data_size check (pg_column_size(data) < 25000000);
  end if;
end;
$$;
