-- Migration 0006: Invoices and Solana Billing Tables
--
-- Depends on: 0000_migration.sql — public.plans (FK target below) and
--             public.touch_updated_at().
--
-- TRIGGER DEPENDENCY: the `invoices_touch` trigger at the end of this file
--   executes public.touch_updated_at(), which is created by 0000_migration.sql
--   (0000:81-82). This migration MUST run after 0000. Applying it to a database
--   where public.touch_updated_at() does not exist fails at CREATE TRIGGER.
--
-- Pure DDL + RLS for native SOL subscription billing on Solana Mainnet.
-- Safe, offline migration script.
--
-- Security principles:
-- 1. All functions are SECURITY DEFINER with fixed search_path = pg_catalog.
-- 2. Row Level Security enabled on all tables.
-- 3. Invoices are SELECT-only for authenticated owners; INSERT/UPDATE only by service_role.
-- 4. Unique constraints on payment_signature prevent transaction replay attacks.
-- 5. Foreign keys guarantee integrity with auth.users and public.plans.

create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan_id text not null references public.plans(id),
  amount_lamports bigint not null check (amount_lamports > 0),
  recipient_address text not null check (recipient_address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  network text not null default 'mainnet-beta',
  status text not null default 'pending' check (status in ('pending', 'paid', 'expired', 'failed')),
  payment_signature text unique check (payment_signature is null or payment_signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$'),
  expires_at timestamptz not null default (now() + interval '1 hour'),
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists invoices_user_id_idx on public.invoices(user_id);
create index if not exists invoices_status_idx on public.invoices(status);
create index if not exists invoices_signature_idx on public.invoices(payment_signature);

grant select on public.invoices to authenticated;
grant all on public.invoices to service_role;

alter table public.invoices enable row level security;

create policy "own invoices select" on public.invoices
  for select to authenticated
  using (auth.uid() = user_id);

-- Explicitly disallow client inserts/updates/deletes on invoices (managed strictly via server functions)
create policy "no client insert invoices" on public.invoices
  for insert to authenticated
  with check (false);

create policy "no client update invoices" on public.invoices
  for update to authenticated
  using (false);

create policy "no client delete invoices" on public.invoices
  for delete to authenticated
  using (false);

create trigger invoices_touch before update on public.invoices
  for each row execute function public.touch_updated_at();
