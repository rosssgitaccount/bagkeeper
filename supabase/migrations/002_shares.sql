-- Bagkeeper share links: read-only copies of a binder or a collection that anyone with the link can
-- view without signing in. Run this once in the Supabase SQL editor (after 001_init.sql).
--
-- Privacy: nobody can list or search shares. A share can only be read by its exact token (a long random
-- string in the link), through the function below. Only the owner can create, change or delete it.

create extension if not exists "pgcrypto";

create table if not exists public.shares (
  id uuid primary key default gen_random_uuid(),
  token text not null unique check (length(token) >= 20),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('binder', 'collection')),
  title text not null,
  data jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists shares_user_idx on public.shares (user_id);

alter table public.shares enable row level security;
revoke all on public.shares from anon;
grant select, insert, update, delete on public.shares to authenticated;

drop policy if exists "own shares select" on public.shares;
drop policy if exists "own shares insert" on public.shares;
drop policy if exists "own shares update" on public.shares;
drop policy if exists "own shares delete" on public.shares;
create policy "own shares select" on public.shares for select to authenticated using (user_id = auth.uid());
create policy "own shares insert" on public.shares for insert to authenticated with check (user_id = auth.uid());
create policy "own shares update" on public.shares for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own shares delete" on public.shares for delete to authenticated using (user_id = auth.uid());

-- Read one share by its token (works signed out). Returns nothing for an unknown token.
create or replace function public.bagkeeper_get_share(share_token text)
returns table (kind text, title text, data jsonb, updated_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select s.kind, s.title, s.data, s.updated_at
  from public.shares s
  where s.token = share_token and length(share_token) >= 20;
$$;

revoke all on function public.bagkeeper_get_share(text) from public;
grant execute on function public.bagkeeper_get_share(text) to anon, authenticated;
