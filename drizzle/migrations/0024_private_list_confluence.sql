-- 0024_private_list_confluence.sql
--
-- PURPOSE: turn the global "several wallets bought" counter from 0023 into the
-- paid-tier Private List Confluence signal: when 2+ wallets from the alert
-- recipient's OWN watchlist buy the same mint inside a short window, the alert
-- can say "3/200 of your wallets", not just "3 tracked wallets somewhere".
--
-- SCOPE:
--   * p_user is NULL  -> global/operator scope (all active tracked_wallets plus
--                        the active curated catalog), matching 0023.
--   * p_user is a UUID -> strictly that user's active tracked_wallets. Curated
--                        system-owned rows are excluded so a user is never told
--                        that the public demo set is "their" list.
--
-- list_size is the denominator of the confluence line: the number of active
-- wallets in the same scope the count came from. It is computed from the same
-- CTE, so the numerator can never exceed the denominator.
--
-- BUYER DEFINITION (unchanged): successful swap rows in wallet_activity whose
-- token_deltas contain the mint with a strictly positive uiAmountDelta. A sell
-- of the same mint never counts.
--
-- IDEMPOTENT: drops the 0023 2-argument signature before creating the new
-- 3-argument function, then safely replaces it.
--
-- ROLLBACK:
--   drop function if exists public.tracked_wallet_burst(text, timestamptz, uuid);
--   -- Re-apply 0023's 2-argument function if the global-only behaviour is
--   -- required again.

drop function if exists public.tracked_wallet_burst(text, timestamptz);

create or replace function public.tracked_wallet_burst(
  p_mint text,
  p_since timestamptz,
  p_user uuid default null
)
returns table (
  wallet_count bigint,
  buy_count bigint,
  first_buy_at timestamptz,
  last_buy_at timestamptz,
  list_size bigint
)
language sql
stable
security definer
set search_path = public
as $$
  with scope as (
    -- Private list: only this user's active watchlist.
    select tw.address
      from public.tracked_wallets tw
     where p_user is not null
       and tw.user_id = p_user
       and not tw.is_paused
    union
    -- Global/operator scope: every active tracked wallet of every user.
    select tw.address
      from public.tracked_wallets tw
     where p_user is null
       and not tw.is_paused
    union
    -- The curated catalog is public infrastructure, never a private list.
    select c.address
      from public.curated_wallets c
     where p_user is null
       and c.is_active
  ),
  buys as (
    select wa.address, wa.block_time
      from public.wallet_activity wa
      join scope s on s.address = wa.address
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
    (select max(b.block_time) from buys b) as last_buy_at,
    (select count(*) from scope s)::bigint as list_size;
$$;

revoke all on function public.tracked_wallet_burst(text, timestamptz, uuid)
  from public, anon, authenticated;
grant execute on function public.tracked_wallet_burst(text, timestamptz, uuid)
  to service_role;

comment on function public.tracked_wallet_burst(text, timestamptz, uuid) is
  'Distinct active tracked/curated wallets buying one mint since a timestamp, the buy spread, and the active list size. p_user scopes the count to one private watchlist. Service-role only.';
