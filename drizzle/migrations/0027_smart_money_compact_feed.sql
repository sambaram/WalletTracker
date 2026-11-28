-- 0027_smart_money_compact_feed.sql
--
-- The original public feed returns at most 200 full wallet_activity rows in
-- total. Five active curated wallets can exceed that inside a single day, so a
-- 7-day ranking could silently be based on only the newest few minutes.
--
-- This RPC returns a compact, index-backed slice per curated wallet:
--   * one rolling 7-day window
--   * up to 1,500 rows per wallet (7,500 total for the current five-wallet set)
--   * only the fields needed to compute realized PnL and win rate
--   * no wallet_id, user_id, fee payer, owner, or private watchlist data
--
-- It is deliberately separate from the general-purpose activity feed so the
-- existing public API keeps its small payload and backwards compatibility.

create or replace function public.list_curated_smart_money_activity(
  p_limit integer default 1000
)
returns table (
  address text,
  signature text,
  block_time timestamptz,
  status text,
  classification text,
  sol_delta_lamports text,
  token_deltas jsonb,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  with params as (
    select least(greatest(coalesce(p_limit, 1000), 1), 1500)::integer as n
  )
  select
    c.address,
    a.signature,
    a.block_time,
    a.status,
    a.classification,
    coalesce(
      a.token_deltas -> 'intelligence' ->> 'sol_delta_lamports',
      a.token_deltas -> 'intelligence' -> 'wallet' ->> 'sol_delta_lamports',
      (
        select d ->> 'amountDelta'
        from jsonb_array_elements(
          case
            when jsonb_typeof(a.token_deltas) = 'array' then a.token_deltas
            when jsonb_typeof(a.token_deltas -> 'deltas') = 'array'
              then a.token_deltas -> 'deltas'
            else '[]'::jsonb
          end
        ) as d
        where d ->> 'mint' = 'So11111111111111111111111111111111111111112'
        limit 1
      )
    ) as sol_delta_lamports,
    case
      when jsonb_typeof(a.token_deltas) = 'array' then a.token_deltas
      when jsonb_typeof(a.token_deltas -> 'deltas') = 'array'
        then a.token_deltas -> 'deltas'
      else '[]'::jsonb
    end as token_deltas,
    a.created_at
  from params
  join public.curated_wallets c
    on c.is_active
  join public.tracked_wallets w
    on w.user_id = 'cade1700-0000-4000-8000-00000000cade'::uuid
   and w.address = c.address
  cross join lateral (
    select wa.*
    from public.wallet_activity wa
    where wa.wallet_id = w.id
      and wa.block_time >= now() - interval '7 days'
    order by wa.block_time desc nulls last
    limit (select n from params)
  ) a
  order by c.display_rank, a.block_time desc nulls last
  limit ((select n from params) * 20);
$$;

comment on function public.list_curated_smart_money_activity(integer) is
  'Public, compact 7-day activity for curated smart-money wallets. Returns only '
  'metrics inputs for public addresses, never user_id, wallet_id, or private '
  'watchlist rows. Per-wallet limit is clamped to 1..1500.';

revoke all on function public.list_curated_smart_money_activity(integer)
  from public, anon, authenticated, service_role;
grant execute on function public.list_curated_smart_money_activity(integer)
  to anon, authenticated, service_role;
