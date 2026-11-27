-- 0022_token_buyer_consensus.sql
--
-- PURPOSE: answer "how many KOLs bought this token?" when a Telegram alert
-- fires. A single service-role-only SQL function counts DISTINCT buyer
-- addresses over a time window, so the answer is retroactive (no new ingestion
-- pipeline) and cannot be inflated by multiple users watching the same wallet.
--
-- KOL definition:
--   * every active address in public.curated_wallets, plus
--   * every distinct tracked wallet tagged smart-money, whale, or kol.
--
-- The function reads:
--   * wallet_activity.address / classification / status / block_time /
--     token_deltas  (both the modern {deltas:[...]} envelope and legacy arrays)
--   * curated_wallets.address / is_active
--   * tracked_wallets.address / tags
--
-- It writes nothing. The two indexes below are the access path for the
-- 24-hour window; without them the first alert on a busy token would scan the
-- whole activity table.
--
-- IDEMPOTENT: create ... if not exists, create or replace function.
--
-- LOCKING: CREATE INDEX is non-concurrent because the project runner wraps each
-- migration in a transaction. On a multi-million-row wallet_activity table,
-- build these indexes CONCURRENTLY from a non-transactional session first; the
-- migration's IF NOT EXISTS will then be a no-op.
--
-- ROLLBACK:
--   drop function if exists public.token_buyer_consensus(text, timestamptz);
--   drop index if exists public.wallet_activity_block_time_idx;
--   drop index if exists public.wallet_activity_token_deltas_gin;
--   drop index if exists public.tracked_wallets_tags_gin;

-- Global recent-activity access path. Existing indexes are wallet-scoped
-- (wallet_id, block_time) or address-scoped; this serves platform-wide windows.
create index if not exists wallet_activity_block_time_idx
  on public.wallet_activity (block_time desc nulls last);

-- JSONB containment for "does this row contain this mint?".
-- jsonb_path_ops is smaller and faster for @> and is the right operator class
-- here because we never query individual keys.
create index if not exists wallet_activity_token_deltas_gin
  on public.wallet_activity using gin (token_deltas jsonb_path_ops);

-- "which tracked wallets are tagged smart-money / whale / kol?"
create index if not exists tracked_wallets_tags_gin
  on public.tracked_wallets using gin (tags);

comment on index public.wallet_activity_token_deltas_gin is
  'Supports token_buyer_consensus mint containment over recent wallet_activity rows.';

create or replace function public.token_buyer_consensus(
  p_mint text,
  p_since timestamptz
)
returns table (kol_bought bigint, wallets_bought bigint)
language sql
stable
security definer
set search_path = public
as $$
  with buyers as (
    select distinct wa.address
      from public.wallet_activity wa
     where p_mint is not null
       and p_since is not null
       and wa.block_time >= p_since
       and wa.status <> 'failed'
       and wa.classification = 'swap'
       -- Shape guard first so the @> index predicates are well-typed.
       and jsonb_typeof(wa.token_deltas) in ('object', 'array')
       and (
         (
           jsonb_typeof(wa.token_deltas) = 'object'
           and jsonb_typeof(wa.token_deltas->'deltas') = 'array'
           and wa.token_deltas @> jsonb_build_object(
             'deltas', jsonb_build_array(jsonb_build_object('mint', p_mint))
           )
         )
         or (
           jsonb_typeof(wa.token_deltas) = 'array'
           and wa.token_deltas @> jsonb_build_array(
             jsonb_build_object('mint', p_mint)
           )
         )
       )
       -- Positive balance movement only: a sell of this mint must not count.
       and exists (
         select 1
           from jsonb_array_elements(
             case
               when jsonb_typeof(wa.token_deltas) = 'object'
                 then wa.token_deltas->'deltas'
               else wa.token_deltas
             end
           ) as d
          where d->>'mint' = p_mint
            and jsonb_typeof(d->'uiAmountDelta') = 'number'
            and (d->>'uiAmountDelta')::numeric > 0
       )
  ),
  kol_addresses as (
    select c.address
      from public.curated_wallets c
     where c.is_active
    union
    select distinct tw.address
      from public.tracked_wallets tw
     where tw.tags && array['smart-money', 'whale', 'kol']::text[]
  )
  select
    (
      select count(*)
        from buyers b
       where exists (select 1 from kol_addresses k where k.address = b.address)
    )::bigint as kol_bought,
    (select count(*) from buyers)::bigint as wallets_bought;
$$;

revoke all on function public.token_buyer_consensus(text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.token_buyer_consensus(text, timestamptz)
  to service_role;

comment on function public.token_buyer_consensus(text, timestamptz) is
  'Distinct KOL and tracked-wallet buyers of a token since a timestamp. Service-role only.';
