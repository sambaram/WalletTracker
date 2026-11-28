-- 0029_smart_money_per_wallet_feed.sql
--
-- Supabase's PostgREST row ceiling is 1,000. A single global compact response
-- can therefore truncate a five-wallet leaderboard to the first wallet only.
-- This overload scopes the compact feed to one curated address at a time so
-- each wallet gets its own bounded response.

create or replace function public.list_curated_smart_money_activity(
  p_address text,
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
    select least(greatest(coalesce(p_limit, 1000), 1), 1000)::integer as n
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
   and c.address = p_address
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
  order by a.block_time desc nulls last
  limit (select n from params);
$$;

comment on function public.list_curated_smart_money_activity(text, integer) is
  'Compact 7-day metrics inputs for one active curated wallet. Safe for anon; '
  'returns no tenant identifiers and is clamped to 1..1000 rows.';

revoke all on function public.list_curated_smart_money_activity(text, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.list_curated_smart_money_activity(text, integer)
  to anon, authenticated, service_role;
