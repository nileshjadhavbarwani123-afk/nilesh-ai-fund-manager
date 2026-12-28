-- NILESH AI Fund Manager: per-user paper journal storage.
-- Apply only to the intended Supabase project after reviewing its backups.
-- RLS is the ownership boundary; clients must never receive a service-role key.

begin;

create table if not exists public.paper_journals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  journal_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint paper_journals_data_is_object check (jsonb_typeof(journal_data) = 'object'),
  constraint paper_journals_data_size_limit check (pg_column_size(journal_data) <= 1048576)
);

create index if not exists paper_journals_user_id_idx
  on public.paper_journals (user_id);

alter table public.paper_journals enable row level security;
alter table public.paper_journals force row level security;

revoke all on table public.paper_journals from anon;
revoke all on table public.paper_journals from authenticated;
grant select, insert, update, delete on table public.paper_journals to authenticated;

drop policy if exists "paper_journals_select_own" on public.paper_journals;
create policy "paper_journals_select_own"
  on public.paper_journals for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "paper_journals_insert_own" on public.paper_journals;
create policy "paper_journals_insert_own"
  on public.paper_journals for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "paper_journals_update_own" on public.paper_journals;
create policy "paper_journals_update_own"
  on public.paper_journals for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "paper_journals_delete_own" on public.paper_journals;
create policy "paper_journals_delete_own"
  on public.paper_journals for delete to authenticated
  using ((select auth.uid()) = user_id);

commit;
