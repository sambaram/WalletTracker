-- 0030_lifetime_seats_and_usdc.sql
--
-- PURPOSE: launch the paid Founding Lifetime deal and allow invoices to settle
-- in native SOL or SPL USDC only.
--
--   1. `lifetime` plan row: one-time $49, Pro feature set, 100 wallets.
--   2. `invoices.asset` ('sol' | 'usdc') + `treasury_address` (the wallet that
--      owns the USDC token account used as the invoice recipient).
--   3. `lifetime_seats`: at most 20 rows, slot 1..20, one row per user. A seat
--      is RESERVED atomically when the invoice is created and marked SOLD when
--      the payment settles. Expired unpaid reservations are released lazily
--      under the same advisory lock, so the 21st buyer can never create a
--      payable invoice.
--   4. `billing_apply_invoice_payment` extended to record the asset and to
--      grant lifetime access instead of a 30-day extension for plan_id
--      'lifetime'. Signature and arguments are unchanged, so existing callers
--      keep working.
--
-- The free 30-day "Founding Trader Pro" claims (provider = 'founding_20') are
-- intentionally left untouched: anyone who already claimed keeps their
-- remaining free days and does NOT occupy one of the 20 paid lifetime seats.
--
-- ROLLBACK:
--   drop function if exists public.billing_create_lifetime_invoice(uuid, bigint, text, text, text, timestamptz);
--   drop function if exists public.billing_lifetime_status(uuid);
--   drop table if exists public.lifetime_seats;
--   -- recreate the 0007 version of billing_apply_invoice_payment, then:
--   alter table public.invoices drop column if exists treasury_address;
--   alter table public.invoices drop column if exists asset;
--   alter table public.billing_payment_signatures drop column if exists asset;
--   delete from public.plans where id = 'lifetime';
--
-- Re-runnability: all statements are idempotent (if not exists, guarded
-- constraints, create or replace).

-- ===========================================================================
-- 1. Lifetime plan row (FK target for invoices and subscriptions)
-- ===========================================================================
insert into public.plans (id, name, price_cents, wallet_limit, alert_history_days, features, sort_order)
values (
  'lifetime',
  'Founding Lifetime',
  4900,
  100,
  3650,
  '["One-time $49 payment","Lifetime Pro access","Up to 100 tracked wallets","Wallet Intel: 7D PnL & win rate","Multi-wallet confluence alerts","First buy in 30D conviction","No renewal, no expiry"]'::jsonb,
  4
)
on conflict (id) do update
  set name = excluded.name,
      price_cents = excluded.price_cents,
      wallet_limit = excluded.wallet_limit,
      alert_history_days = excluded.alert_history_days,
      features = excluded.features,
      sort_order = excluded.sort_order;

-- ===========================================================================
-- 2. Invoice asset + treasury owner proof
-- ===========================================================================
do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'invoices' and column_name = 'asset'
  ) then
    alter table public.invoices add column asset text not null default 'sol';
  end if;
end $$;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'invoices_asset_check') then
    alter table public.invoices
      add constraint invoices_asset_check check (asset in ('sol', 'usdc'));
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'invoices' and column_name = 'treasury_address'
  ) then
    alter table public.invoices add column treasury_address text;
  end if;
end $$;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'invoices_usdc_requires_treasury') then
    alter table public.invoices
      add constraint invoices_usdc_requires_treasury
      check (asset <> 'usdc' or treasury_address is not null);
  end if;
end $$;

comment on column public.invoices.amount_lamports is
  'Amount in the invoice asset base units: lamports for asset=sol, micro-USDC (6 decimals) for asset=usdc.';
comment on column public.invoices.treasury_address is
  'Treasury wallet that must own the USDC token account used as the recipient (asset=usdc).';

do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'billing_payment_signatures' and column_name = 'asset'
  ) then
    alter table public.billing_payment_signatures add column asset text not null default 'sol';
  end if;
end $$;

-- ===========================================================================
-- 3. Lifetime seat ledger
-- ===========================================================================
create table if not exists public.lifetime_seats (
  slot smallint primary key,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  invoice_id uuid unique references public.invoices(id) on delete set null,
  status text not null default 'reserved' check (status in ('reserved', 'sold')),
  created_at timestamptz not null default now(),
  sold_at timestamptz,
  constraint lifetime_seats_slot_range check (slot between 1 and 20),
  constraint lifetime_seats_sold_requires_time check (status <> 'sold' or sold_at is not null)
);

create index if not exists lifetime_seats_status_idx on public.lifetime_seats(status);

revoke all on public.lifetime_seats from anon, authenticated;
grant all on public.lifetime_seats to service_role;
alter table public.lifetime_seats enable row level security;
-- Deliberately no policies: service_role bypasses RLS, everyone else is denied.

comment on table public.lifetime_seats is
  'The 20 paid Founding Lifetime seats. Slot PK + range check make >20 rows '
  'unrepresentable; reservation and expiry release run under one advisory lock.';

-- ===========================================================================
-- 4. Atomic lifetime invoice creation (seat reservation)
-- ===========================================================================
create or replace function public.billing_create_lifetime_invoice(
  _user_id uuid,
  _amount bigint,
  _asset text,
  _recipient_address text,
  _treasury_address text,
  _expires_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_existing public.lifetime_seats%rowtype;
  v_invoice public.invoices%rowtype;
  v_slot smallint;
begin
  if _user_id is null then
    raise exception 'billing_create_lifetime_invoice: user is required' using errcode = 'P0001';
  end if;
  if _amount is null or _amount <= 0 then
    raise exception 'billing_create_lifetime_invoice: malformed amount' using errcode = 'P0002';
  end if;
  if _asset is null or _asset not in ('sol', 'usdc') then
    raise exception 'billing_create_lifetime_invoice: unsupported asset' using errcode = 'P0002';
  end if;
  if _recipient_address is null or _recipient_address !~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' then
    raise exception 'billing_create_lifetime_invoice: malformed recipient' using errcode = 'P0002';
  end if;
  if _asset = 'usdc' and (
    _treasury_address is null or _treasury_address !~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'
  ) then
    raise exception 'billing_create_lifetime_invoice: USDC requires the treasury owner' using errcode = 'P0002';
  end if;
  if _expires_at is null or _expires_at <= now() then
    raise exception 'billing_create_lifetime_invoice: invalid expiry' using errcode = 'P0002';
  end if;

  -- One seller: serialise reservation, expiry release and status counts.
  perform pg_advisory_xact_lock(hashtext('cadelty_lifetime_seats_v1'));

  -- Release seats whose pending invoice lapsed. Paid invoices never release.
  update public.invoices i
     set status = 'expired'
   where i.status = 'pending'
     and i.plan_id = 'lifetime'
     and i.expires_at + interval '5 minutes' < now();

  delete from public.lifetime_seats s
   using public.invoices i
   where s.invoice_id = i.id
     and s.status = 'reserved'
     and i.status in ('expired', 'failed');

  select * into v_existing
    from public.lifetime_seats
   where user_id = _user_id;

  if found then
    if v_existing.status = 'sold' then
      raise exception 'LIFETIME_ALREADY_OWNED' using errcode = 'P0002';
    end if;

    -- Reissue the pending reservation with a fresh invoice; the seat is kept.
    update public.invoices
       set status = 'expired'
     where id = v_existing.invoice_id
       and status = 'pending';

    insert into public.invoices (
      user_id, plan_id, amount_lamports, recipient_address, network, status,
      expires_at, asset, treasury_address
    ) values (
      _user_id, 'lifetime', _amount, _recipient_address, 'mainnet-beta', 'pending',
      _expires_at, _asset, _treasury_address
    )
    returning * into v_invoice;

    update public.lifetime_seats
       set invoice_id = v_invoice.id
     where slot = v_existing.slot;

    return to_jsonb(v_invoice);
  end if;

  -- First free slot wins. PK + range check make a 21st row impossible.
  select g.slot into v_slot
    from generate_series(1, 20) as g(slot)
   where not exists (select 1 from public.lifetime_seats s where s.slot = g.slot)
   order by g.slot
   limit 1;

  if v_slot is null then
    raise exception 'LIFETIME_SOLD_OUT' using errcode = 'P0002';
  end if;

  insert into public.invoices (
    user_id, plan_id, amount_lamports, recipient_address, network, status,
    expires_at, asset, treasury_address
  ) values (
    _user_id, 'lifetime', _amount, _recipient_address, 'mainnet-beta', 'pending',
    _expires_at, _asset, _treasury_address
  )
  returning * into v_invoice;

  insert into public.lifetime_seats (slot, user_id, invoice_id)
  values (v_slot, _user_id, v_invoice.id);

  return to_jsonb(v_invoice);
end;
$$;

revoke all on function public.billing_create_lifetime_invoice(uuid, bigint, text, text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.billing_create_lifetime_invoice(uuid, bigint, text, text, text, timestamptz)
  to service_role;

-- ===========================================================================
-- 5. Public status (seat counter) — service_role only
-- ===========================================================================
create or replace function public.billing_lifetime_status(_user_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_taken integer;
  v_remaining integer;
  v_slot smallint;
  v_status text;
  v_owns boolean := false;
begin
  perform pg_advisory_xact_lock(hashtext('cadelty_lifetime_seats_v1'));

  update public.invoices i
     set status = 'expired'
   where i.status = 'pending'
     and i.plan_id = 'lifetime'
     and i.expires_at + interval '5 minutes' < now();

  delete from public.lifetime_seats s
   using public.invoices i
   where s.invoice_id = i.id
     and s.status = 'reserved'
     and i.status in ('expired', 'failed');

  select count(*)::integer into v_taken from public.lifetime_seats;
  v_remaining := greatest(0, 20 - v_taken);

  if _user_id is not null then
    select s.slot, s.status into v_slot, v_status
      from public.lifetime_seats s
     where s.user_id = _user_id;

    select exists (
      select 1 from public.subscriptions s
       where s.user_id = _user_id
         and s.provider = 'lifetime_20'
         and s.status = 'active'
    ) into v_owns;
  end if;

  return jsonb_build_object(
    'totalSlots', 20,
    'takenSlots', v_taken,
    'remainingSlots', v_remaining,
    'userSlot', v_slot,
    'userStatus', v_status,
    'userOwnsLifetime', v_owns
  );
end;
$$;

revoke all on function public.billing_lifetime_status(uuid) from public, anon, authenticated;
grant execute on function public.billing_lifetime_status(uuid) to service_role;

-- ===========================================================================
-- 6. Settlement: record the asset, grant lifetime forever when sold
-- ===========================================================================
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

  if v_invoice.user_id <> _user_id then
    raise exception 'billing_apply_invoice_payment: invoice does not belong to user'
      using errcode = 'P0001';
  end if;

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

  if _amount_lamports < v_invoice.amount_lamports then
    raise exception 'billing_apply_invoice_payment: underpaid'
      using errcode = 'P0002';
  end if;

  insert into public.billing_payment_signatures (
    signature, invoice_id, user_id, recipient_address, amount_lamports, block_time, asset
  ) values (
    _signature, v_invoice.id, v_invoice.user_id, v_invoice.recipient_address,
    _amount_lamports, _block_time, v_invoice.asset
  );

  update public.invoices
     set status = 'paid',
         payment_signature = _signature,
         paid_at = coalesce(paid_at, now()),
         settlement_status = 'applied'
   where id = v_invoice.id;

  -- =========================================================================
  -- Lifetime: consume the reserved seat and grant access that never expires.
  -- The seat must already be reserved by billing_create_lifetime_invoice.
  -- =========================================================================
  if v_invoice.plan_id = 'lifetime' then
    update public.lifetime_seats
       set status = 'sold',
           sold_at = coalesce(sold_at, now())
     where invoice_id = v_invoice.id
       and status = 'reserved';

    if not found then
      raise exception 'billing_apply_invoice_payment: lifetime seat is not reserved'
        using errcode = 'P0002';
    end if;

    insert into public.subscriptions (
      user_id, plan_id, status, provider, provider_subscription_id,
      current_period_end, updated_at
    ) values (
      v_invoice.user_id, 'lifetime', 'active', 'lifetime_20',
      'lifetime_seat_' || v_invoice.id::text,
      '9999-12-31T23:59:59+00'::timestamptz, now()
    )
    on conflict (user_id) do update
       set plan_id = 'lifetime',
           status = 'active',
           provider = 'lifetime_20',
           provider_subscription_id = excluded.provider_subscription_id,
           current_period_end = excluded.current_period_end,
           updated_at = now();

    return 'applied';
  end if;

  -- Standard time-boxed plan: extend from the later of now and the current
  -- period end so a user never loses already-paid time.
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

revoke all on function public.billing_apply_invoice_payment(uuid, uuid, text, bigint, timestamptz, integer)
  from public, anon, authenticated;
grant execute on function public.billing_apply_invoice_payment(uuid, uuid, text, bigint, timestamptz, integer)
  to service_role;
