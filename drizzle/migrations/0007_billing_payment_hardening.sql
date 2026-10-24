-- Migration 0007: Billing payment hardening (replay, settlement, Telegram link)
--
-- STATUS: PREPARED, NOT APPLIED. Do not run against production, staging, or any
-- remote database without review. See docs/billing-migration-integration.md.
--
-- Depends on: 0000_migration.sql (plans, subscriptions, touch_updated_at),
--             0006_billing_invoices_and_payments.sql (invoices).
--
-- Why this migration exists (findings from the payment-verifier review):
--
--   P1  0006 sets `payment_signature text unique`. That stops a duplicate value,
--       but replay prevention in the application lived only in memory through
--       `isSignatureReused` (default `() => false`), and nothing tied "invoice
--       marked paid" to the signature actually verified.
--       => Add a `billing_payment_signatures` ledger whose PRIMARY KEY is the
--          signature. One signature can be allocated to exactly one invoice,
--          enforced by the database for every caller, including concurrent ones.
--
--   P2  Nothing guaranteed that "invoice marked paid" and "entitlement granted"
--       happen together. A crash between the two left an invoice paid with no
--       subscription extension (user loses money), or an extension with the
--       invoice still pending (repeatable grant).
--       => Add `settlement_status` + `billing_apply_invoice_payment(...)`, which
--          performs allocation + invoice update + entitlement extension in ONE
--          transaction. Callers MUST use it instead of separate UPDATEs.
--
--   P3  `invoices` had no constraint tying status to signature/paid_at, so an
--       inconsistent row (paid without signature) was representable.
--       => Add CHECK constraints.
--
--   P4  Telegram linking tokens are held in process memory only.
--       => Add `telegram_link_tokens` (durable, hashed, single-use) and
--          `telegram_links` (the verified chat association). The application
--          does NOT use these yet; this is the schema prerequisite described in
--          docs/telegram-linking.md.
--
-- Rollback:
--   drop function if exists public.billing_apply_invoice_payment(uuid, uuid, text, bigint, timestamptz, integer);
--   drop table if exists public.billing_payment_signatures;
--   drop table if exists public.telegram_link_tokens;
--   drop table if exists public.telegram_links;
--   alter table public.invoices
--     drop constraint if exists invoices_paid_requires_signature,
--     drop constraint if exists invoices_settlement_status_check,
--     drop column if exists settlement_status;
--
-- Re-runnability: every statement is idempotent (`if not exists`,
-- `create or replace`, guarded `alter table` inside DO blocks).

-- ===========================================================================
-- 1. Signature ledger — the authoritative replay guard
-- ===========================================================================
create table if not exists public.billing_payment_signatures (
  -- The transaction signature is the primary key: one signature, one invoice.
  signature text primary key check (signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$'),
  invoice_id uuid not null unique references public.invoices(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete cascade,
  -- Values proven by the server-side verifier, recorded for audit.
  recipient_address text not null,
  amount_lamports bigint not null check (amount_lamports >= 0),
  slot bigint,
  block_time timestamptz,
  source_address text,
  created_at timestamptz not null default now()
);

create index if not exists billing_payment_signatures_user_idx
  on public.billing_payment_signatures(user_id);

comment on table public.billing_payment_signatures is
  'One row per accepted on-chain payment signature. PRIMARY KEY(signature) makes '
  'signature reuse across invoices impossible, including under concurrency. '
  'Written only by public.billing_apply_invoice_payment (service_role).';

-- No client access at all: this is an internal ledger.
revoke all on public.billing_payment_signatures from anon, authenticated;
grant all on public.billing_payment_signatures to service_role;
alter table public.billing_payment_signatures enable row level security;
-- Deliberately no policies: service_role bypasses RLS, everyone else is denied.

-- ===========================================================================
-- 2. Recoverable settlement state on invoices
-- ===========================================================================
-- 'not_applicable'  invoice is still pending
-- 'applied'         payment allocated AND entitlement extended (terminal, good)
-- 'needs_attention' paid on-chain but entitlement not confirmed; re-running the
--                   same call is safe and repairs it.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'invoices'
       and column_name = 'settlement_status'
  ) then
    alter table public.invoices
      add column settlement_status text not null default 'not_applicable';
  end if;
end $$;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'invoices_settlement_status_check') then
    alter table public.invoices
      add constraint invoices_settlement_status_check
      check (settlement_status in ('not_applicable', 'applied', 'needs_attention'));
  end if;
end $$;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'invoices_paid_requires_signature') then
    alter table public.invoices
      add constraint invoices_paid_requires_signature
      check (status <> 'paid' or (payment_signature is not null and paid_at is not null));
  end if;
end $$;

-- ===========================================================================
-- 3. Atomic, idempotent settlement
-- ===========================================================================
-- Applies a *server-verified* payment to an invoice:
--   1. locks the invoice row (FOR UPDATE) so concurrent attempts serialise;
--   2. re-checks ownership, network, state and expiry inside the transaction;
--   3. allocates the signature (PK conflict = replay -> P0003);
--   4. marks the invoice paid;
--   5. extends the subscription (fixed 30-day period; see
--      docs/billing-renewal-adr.md) from GREATEST(now, current_period_end);
--   6. sets settlement_status = 'applied'.
--
-- All of the above is ONE transaction: a failure at any step rolls the whole
-- thing back, so an invoice is never left paid without its entitlement.
--
-- Idempotency: calling again for an invoice already 'applied' returns
-- 'already_applied' without extending again.
--
-- SECURITY: SECURITY DEFINER with pinned `search_path` and fully qualified
-- identifiers (pattern established by 0005). EXECUTE is restricted to
-- service_role; never expose to anon/authenticated.
--
-- Deliberate error codes so callers need not parse message text:
--   P0001  invoice not found / not owned by the caller
--   P0002  invoice not payable (wrong state, network, or amount)
--   P0003  signature already used (replay / malformed signature)
--   P0004  invoice expired at settlement time
create or replace function public.billing_apply_invoice_payment(
  _invoice_id uuid,
  _user_id uuid,
  _signature text,
  _amount_lamports bigint,
  _block_time timestamptz,
  _period_days integer default 30
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_invoice public.invoices%rowtype;
  v_period_days integer := coalesce(_period_days, 30);
  v_base timestamptz;
begin
  if _invoice_id is null or _user_id is null then
    raise exception 'billing_apply_invoice_payment: invoice and user are required'
      using errcode = 'P0001';
  end if;
  if _signature is null or _signature !~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$' then
    raise exception 'billing_apply_invoice_payment: malformed signature'
      using errcode = 'P0003';
  end if;
  if _amount_lamports is null or _amount_lamports < 0 then
    raise exception 'billing_apply_invoice_payment: malformed amount'
      using errcode = 'P0002';
  end if;
  if v_period_days < 1 or v_period_days > 366 then
    raise exception 'billing_apply_invoice_payment: period out of range'
      using errcode = 'P0002';
  end if;

  select * into v_invoice
    from public.invoices
   where id = _invoice_id
     for update;

  if not found then
    raise exception 'billing_apply_invoice_payment: invoice not found'
      using errcode = 'P0001';
  end if;

  -- Ownership is enforced here, not by the caller.
  if v_invoice.user_id <> _user_id then
    raise exception 'billing_apply_invoice_payment: invoice does not belong to user'
      using errcode = 'P0001';
  end if;

  -- Already settled: idempotent success, no second extension.
  if v_invoice.status = 'paid' and v_invoice.settlement_status = 'applied' then
    return 'already_applied';
  end if;

  if v_invoice.status <> 'pending' and v_invoice.status <> 'paid' then
    raise exception 'billing_apply_invoice_payment: invoice is not payable'
      using errcode = 'P0002';
  end if;

  if coalesce(v_invoice.network, 'mainnet-beta') <> 'mainnet-beta' then
    raise exception 'billing_apply_invoice_payment: unsupported network'
      using errcode = 'P0002';
  end if;

  if v_invoice.status = 'pending' and v_invoice.expires_at + interval '5 minutes' < now() then
    raise exception 'billing_apply_invoice_payment: invoice expired'
      using errcode = 'P0004';
  end if;

  -- Underpayment is refused: the verifier must already have proven the amount.
  if _amount_lamports < v_invoice.amount_lamports then
    raise exception 'billing_apply_invoice_payment: underpaid'
      using errcode = 'P0002';
  end if;

  -- Allocate the signature. A PK/unique violation here means this signature is
  -- already owned by an invoice (or a concurrent attempt claimed it first).
  insert into public.billing_payment_signatures (
    signature, invoice_id, user_id, recipient_address, amount_lamports, block_time
  ) values (
    _signature, v_invoice.id, v_invoice.user_id, v_invoice.recipient_address,
    _amount_lamports, _block_time
  );

  update public.invoices
     set status = 'paid',
         payment_signature = _signature,
         paid_at = coalesce(paid_at, now()),
         settlement_status = 'applied'
   where id = v_invoice.id;

  -- Entitlement: extend from the later of "now" and the current period end so a
  -- user never loses already-paid time, and never double-extends.
  v_base := null;
  select greatest(now(), coalesce(s.current_period_end, now()))
    into v_base
    from public.subscriptions s
   where s.user_id = v_invoice.user_id;

  if v_base is null then
    v_base := now();
  end if;

  insert into public.subscriptions (user_id, plan_id, status, provider, current_period_end, updated_at)
  values (
    v_invoice.user_id,
    v_invoice.plan_id,
    'active',
    'solana',
    v_base + make_interval(days => v_period_days),
    now()
  )
  on conflict (user_id) do update
     set plan_id = excluded.plan_id,
         status = 'active',
         provider = 'solana',
         current_period_end = excluded.current_period_end,
         updated_at = now();

  return 'applied';
exception
  when unique_violation then
    raise exception 'billing_apply_invoice_payment: signature already used'
      using errcode = 'P0003';
end;
$$;

comment on function public.billing_apply_invoice_payment(uuid, uuid, text, bigint, timestamptz, integer) is
  'Atomically allocates a verified payment signature, marks the invoice paid and '
  'extends the subscription. SECURITY DEFINER; EXECUTE restricted to service_role.';

revoke all on function public.billing_apply_invoice_payment(uuid, uuid, text, bigint, timestamptz, integer)
  from public, anon, authenticated;
grant execute on function public.billing_apply_invoice_payment(uuid, uuid, text, bigint, timestamptz, integer)
  to service_role;

-- ===========================================================================
-- 4. Durable Telegram linking (prerequisite only — app does not use it yet)
-- ===========================================================================
-- Tokens are stored as a SHA-256 hash, never in plaintext, so a database read
-- does not yield usable tokens.
create table if not exists public.telegram_link_tokens (
  token_hash text primary key check (token_hash ~ '^[a-f0-9]{64}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  constraint telegram_link_tokens_expiry_after_creation check (expires_at > created_at)
);

create index if not exists telegram_link_tokens_user_idx
  on public.telegram_link_tokens(user_id);

revoke all on public.telegram_link_tokens from anon, authenticated;
grant all on public.telegram_link_tokens to service_role;
alter table public.telegram_link_tokens enable row level security;

-- The verified association. One chat per user and one user per chat.
create table if not exists public.telegram_links (
  user_id uuid primary key references auth.users(id) on delete cascade,
  chat_id text not null check (chat_id ~ '^-?\d{1,20}$'),
  linked_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint telegram_links_chat_unique unique (chat_id)
);

revoke all on public.telegram_links from anon, authenticated;
grant all on public.telegram_links to service_role;
alter table public.telegram_links enable row level security;

-- Clients may read (but never write) their own association.
grant select on public.telegram_links to authenticated;
drop policy if exists "own telegram link select" on public.telegram_links;
create policy "own telegram link select" on public.telegram_links
  for select to authenticated
  using (auth.uid() = user_id);
drop policy if exists "no client write telegram links" on public.telegram_links;
create policy "no client write telegram links" on public.telegram_links
  for insert to authenticated
  with check (false);

-- Atomic, single-use token consumption. Returns the bound user id, or null when
-- the token is unknown, expired, or already consumed. The UPDATE ... WHERE
-- consumed_at is null is what makes the consume step race-free across instances.
create or replace function public.telegram_consume_link_token(_token_hash text)
returns uuid
language sql
security definer
set search_path = pg_catalog, pg_temp
as $$
  update public.telegram_link_tokens
     set consumed_at = now()
   where token_hash = _token_hash
     and consumed_at is null
     and expires_at > now()
  returning user_id;
$$;

revoke all on function public.telegram_consume_link_token(text) from public, anon, authenticated;
grant execute on function public.telegram_consume_link_token(text) to service_role;

