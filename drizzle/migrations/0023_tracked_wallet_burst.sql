-- 0023_tracked_wallet_burst.sql
--
-- PURPOSE: answer "are several tracked wallets buying this token right now?"
-- when a Telegram alert fires. The answer is the paid-tier hook: a single
-- wallet print is noise, four independent wallets inside 45 seconds is
-- conviction. One service-role-only SQL function counts DISTINCT buyer
-- addresses inside a short window, so the count cannot be inflated by the same
-- wallet appearing twice or by two users tracking the same address.
--
-- BUYER DEFINITION:
--   * every active address in public.curated_wallets, plus
--   * every distinct address in public.tracked_wallets (any user).
--
-- The function reads:
--   * wallet_activity.address / classification / status / block_time /
--     token_deltas  (both the modern {deltas:[...]} envelope and legacy arrays)
--   * curated_wallets.address / is_active
--   * tracked_wallets.address
--
-- It writes nothing. `wallet_activity_block_time_idx`, the
-- `wallet_activity_token_deltas_gin` index and
-- `wallet_activity_address_time_idx` (0022 / 0018) are the access path.
--
-- IDEMPOTENT: create ... if not exists, create or replace function.
--
-- ROLLBACK:
--   drop function if exists public.tracked_wallet_burst(text, timestamptz);

create or replace function public.tracked_wallet_burst(
  p_mint text,
  p_since timestamptz
)
returns table (
  wallet_count bigint,
  buy_count bigint,
  first_buy_at timestamptz,
  last_buy_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  with tracked as (
    select c.address
      from public.curated_wallets c
     where c.is_active
    union
    select distinct tw.address
      from public.tracked_wallets tw
  ),
  buys as (
    select wa.address, wa.block_time
      from public.wallet_activity wa
      join tracked t on t.address = wa.address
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
  )
  select
    (select count(distinct b.address) from buys b)::bigint as wallet_count,
    (select count(*) from buys b)::bigint as buy_count,
    (select min(b.block_time) from buys b) as first_buy_at,
    (select max(b.block_time) from buys b) as last_buy_at;
$$;

revoke all on function public.tracked_wallet_burst(text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.tracked_wallet_burst(text, timestamptz)
  to service_role;

comment on function public.tracked_wallet_burst(text, timestamptz) is
  'Distinct tracked/curated wallets buying one mint since a timestamp, plus the buy spread. Service-role only.';
