-- ===========================================================================
-- classify.sql — machine-readable migration-state classifier (READ-ONLY)
-- ===========================================================================
-- Emits EXACTLY ONE ROW with one column: `state`, one of S1 | S2 | S3 | S4.
--
-- This is the authoritative gate for scripts/staging/migrate.sh.
--
-- !!!  THIS FILE HAS NEVER BEEN EXECUTED AGAINST A REAL POSTGRESQL  !!!
-- Its runtime correctness is UNVERIFIED. migrate.sh therefore refuses to APPLY
-- anything unless the operator supplies independent evidence that THIS exact
-- revision (by SHA-256) was executed and produced the expected states. See the
-- "classifier verification gate" in ../README.md. A static structural
-- self-check lives in ../tests.sh; it does NOT prove SQL or catalog behaviour.
--
-- FAIL-CLOSED CONTRACT
--   S1 = clean target: prerequisites verified, ZERO expected objects present.
--   S2 = baseline 0000 verified complete/correct, ZERO 0001+ objects present.
--   S3 = every object for 0000-0005 present and correct.
--   S4 = ANYTHING else: partial, contradictory, unexpected, or unverifiable.
--        Includes any missing sub-object (constraint/index/trigger/policy),
--        any drift, any security property not matching, any duplicated row, and
--        ANY query error.
--
-- The caller MUST treat any output other than exactly S1/S2/S3 as S4/STOP.
-- Read-only: the only statements are SELECTs.
--
-- ---------------------------------------------------------------------------
-- WHAT THIS CLASSIFIER DOES **NOT** ESTABLISH (never read these as verified)
-- ---------------------------------------------------------------------------
--   * It has never run. Every query is a HYPOTHESIS about catalog behaviour.
--   * RLS *behaviour* (does a policy actually deny a row?) is not testable from
--     the catalog. Only policy definition text and the absence of UPDATE/DELETE
--     policies are asserted.
--   * The role MEMBERSHIP graph is not audited. Membership still affects the
--     result, because the *_privilege() calls below compute EFFECTIVE
--     privileges - so a role that inherits service_role is detected by the
--     deny-lists, but the reason is not reported.
--   * PostgREST exposure / schema cache are OUT OF SCOPE. migrate.sh only issues
--     `notify pgrst, 'reload schema'`; nothing here confirms the relation is
--     exposed.
--   * Column ORDER, grant OPTION (`WITH GRANT OPTION`), constraint/index storage
--     parameters, and trigger transition tables are not asserted.
--   * `auth.uid()` is only checked for existence, arity and schema. Its JWT
--     semantics are NOT verified - that is a Supabase-platform property.
--
-- COMPATIBILITY ASSUMPTIONS (PostgreSQL 13-16 / Supabase)
--   * `proconfig` stores `SET search_path = x` as the literal string
--     'search_path=x'. (Pre-existing assumption in this repository.)
--   * `format_type(atttypid, atttypmod)` renders 'text','uuid','integer',
--     'bigint','smallint','boolean','jsonb','timestamp with time zone','text[]'.
--   * `pg_get_expr(adbin, adrelid)` renders defaults as e.g. `0`, `false`,
--     `'usd'::text`, `'[]'::jsonb`, `'{}'::text[]`. Only a curated set of
--     defaults is asserted, to limit exposure to renderer changes.
--   * `pg_get_function_identity_arguments()` renders '' or 'uuid' here.
--   * `pg_get_functiondef()` returns the STORED source text. Whitespace is
--     collapsed before matching, so multi-token body markers tolerate
--     re-indentation but NOT the removal of a space after a comma. Markers are
--     taken from the committed migration text; editing a migration body
--     REQUIRES updating the matching marker.
--   * relkind codes 'r','p','v','m','S','f','i' are stable across these versions.
--   * Supabase installs INFRASTRUCTURE functions in `public` (notably the
--     PostgREST event-trigger helpers). Those are excluded from drift detection
--     by a CATALOG property - extension membership or being an event-trigger
--     function - never by a hardcoded name list.
--
-- S1-REACHABILITY RULE (load-bearing)
--   Every assertion that references an EXPECTED object is filtered so it cannot
--   error when that object is absent: SQL is evaluated over the filtered row set
--   (`LEFT JOIN` on to_regclass()/to_regprocedure(), or a `WHERE ... is not null`
--   guard before the privilege call). Without this, S1 could never be reached
--   and every run would report S4.
-- ===========================================================================

with
prereq as (
  select
    (select count(*) from pg_namespace where nspname = 'public') = 1  as has_public,
    (select count(*) from pg_namespace where nspname = 'auth')   = 1  as has_auth,
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'auth' and p.proname = 'uid')            = 1  as has_auth_uid,
    (select count(*) from pg_proc where proname = 'gen_random_uuid') >= 1 as has_gen_uuid,
    (select count(*) from pg_roles where rolname in
       ('anon','authenticated','service_role','authenticator'))  = 4  as has_roles
),

tbl as (
  select
    (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
        and c.relname = 'plans')           = 1 as plans,
    (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
        and c.relname = 'subscriptions')   = 1 as subscriptions,
    (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
        and c.relname = 'tracked_wallets') = 1 as tracked_wallets,
    (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
        and c.relname = 'wallet_activity') = 1 as wallet_activity,
    -- Any OTHER ordinary table in public is drift.
    (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
        and c.relname not in
          ('plans','subscriptions','tracked_wallets','wallet_activity'))   = 0 as no_extra_tables,
    -- The migrations create ONLY ordinary tables and their indexes. A sequence,
    -- view, matview, foreign table or partitioned table in public is drift.
    -- (relkind 'i' is excluded: PK/unique constraints legitimately create indexes.)
    (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('S','v','m','f','p'))   = 0 as no_extra_kinds
),

-- Expected columns: name, type and NULLability. A count of columns is NOT used
-- as proof of correctness (a renamed column would keep the count identical).
col_want(t,c,typ,nn) as (
  values
    ('plans','id','text',true),
    ('plans','name','text',true),
    ('plans','price_cents','integer',true),
    ('plans','currency','text',true),
    ('plans','wallet_limit','integer',true),
    ('plans','alert_history_days','integer',true),
    ('plans','features','jsonb',true),
    ('plans','sort_order','integer',true),
    ('subscriptions','user_id','uuid',true),
    ('subscriptions','plan_id','text',true),
    ('subscriptions','status','text',true),
    ('subscriptions','provider','text',false),
    ('subscriptions','provider_subscription_id','text',false),
    ('subscriptions','current_period_end','timestamp with time zone',false),
    ('subscriptions','environment','text',true),
    ('subscriptions','updated_at','timestamp with time zone',true),
    ('tracked_wallets','id','uuid',true),
    ('tracked_wallets','user_id','uuid',true),
    ('tracked_wallets','address','text',true),
    ('tracked_wallets','label','text',false),
    ('tracked_wallets','tags','text[]',true),
    ('tracked_wallets','notes','text',false),
    ('tracked_wallets','is_paused','boolean',true),
    ('tracked_wallets','checkpoint_signature','text',false),
    ('tracked_wallets','checkpoint_at','timestamp with time zone',false),
    ('tracked_wallets','last_synced_at','timestamp with time zone',false),
    ('tracked_wallets','sync_status','text',true),
    ('tracked_wallets','created_at','timestamp with time zone',true),
    ('tracked_wallets','updated_at','timestamp with time zone',true),
    ('wallet_activity','id','uuid',true),
    ('wallet_activity','wallet_id','uuid',true),
    ('wallet_activity','user_id','uuid',true),
    ('wallet_activity','address','text',true),
    ('wallet_activity','signature','text',true),
    ('wallet_activity','slot','bigint',false),
    ('wallet_activity','block_time','timestamp with time zone',false),
    ('wallet_activity','status','text',true),
    ('wallet_activity','fee_lamports','bigint',false),
    ('wallet_activity','classification','text',true),
    ('wallet_activity','token_deltas','jsonb',true),
    ('wallet_activity','source_host','text',false),
    ('wallet_activity','created_at','timestamp with time zone',true),
    ('wallet_activity','attempts','smallint',true)
),
-- Evaluated over the LEFT-JOINed row set, so an absent table yields one bad row
-- rather than an error. Consumed only by m0/m1/m2 - never by the S1 gate.
col_bad as (
  select w.t, w.c
    from col_want w
    left join pg_attribute a
      on a.attrelid = to_regclass('public.' || w.t)
     and a.attname  = w.c
     and a.attnum   > 0
     and not a.attisdropped
   where a.attrelid is null
      or format_type(a.atttypid, a.atttypmod) <> w.typ
      or a.attnotnull <> w.nn
),
-- Curated defaults. Wrong defaults change behaviour silently, so the
-- security-relevant ones are asserted. Rendering assumption documented above.
col_def_bad as (
  select w.t, w.c
    from (values
      ('plans','price_cents','0'),
      ('plans','currency','''usd''::text'),
      ('plans','features','''[]''::jsonb'),
      ('plans','sort_order','0'),
      ('subscriptions','plan_id','''free''::text'),
      ('subscriptions','status','''active''::text'),
      ('subscriptions','environment','''sandbox''::text'),
      ('tracked_wallets','tags','''{}''::text[]'),
      ('tracked_wallets','is_paused','false'),
      ('tracked_wallets','sync_status','''pending''::text'),
      ('wallet_activity','status','''unknown''::text'),
      ('wallet_activity','classification','''unknown''::text'),
      ('wallet_activity','token_deltas','''[]''::jsonb'),
      ('wallet_activity','attempts','0')
    ) w(t,c,expr)
   where not exists (
     select 1
       from pg_attrdef d
       join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
      where d.adrelid = to_regclass('public.' || w.t)
        and a.attname = w.c
        and pg_get_expr(d.adbin, d.adrelid) = w.expr
   )
),

-- Any column on the four tables that is NOT expected is drift (an added column
-- changes the API surface and the PostgREST contract).
extra_col_bad as (
  select c.relname, a.attname
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r'
     and c.relname in ('plans','subscriptions','tracked_wallets','wallet_activity')
     and a.attnum > 0
     and not a.attisdropped
     and not exists (select 1 from col_want w
                      where w.t = c.relname and w.c = a.attname)
),

col as (
  select
    (select count(*) from col_bad b
      where b.t in ('plans','subscriptions','tracked_wallets'))                = 0 as cols0000_ok,
    (select count(*) from col_bad b
      where b.t = 'wallet_activity' and b.c <> 'attempts')                     = 0 as cols0001_ok,
    (select count(*) from col_bad b
      where b.t = 'wallet_activity' and b.c = 'attempts')                      = 0 as cols0002_ok,
    (select count(*) from col_def_bad b
      where b.t in ('plans','subscriptions','tracked_wallets'))                = 0 as defs0000_ok,
    (select count(*) from col_def_bad b
      where b.t = 'wallet_activity' and b.c <> 'attempts')                     = 0 as defs0001_ok,
    (select count(*) from col_def_bad b
      where b.t = 'wallet_activity' and b.c = 'attempts')                      = 0 as defs0002_ok,
    (select count(*) from extra_col_bad)                                       = 0 as no_extra_cols
),

-- Every expected constraint, with its table and type. A name-only count is not
-- proof: `address_format` declared on the WRONG table would keep the count.
con_want(t,c,ctyp) as (
  values
    ('plans','plans_pkey','p'),
    ('subscriptions','subscriptions_pkey','p'),
    ('subscriptions','subscriptions_plan_id_fkey','f'),
    ('tracked_wallets','tracked_wallets_pkey','p'),
    ('tracked_wallets','tracked_wallets_user_id_address_key','u'),
    ('tracked_wallets','address_format','c'),
    ('tracked_wallets','label_len','c'),
    ('tracked_wallets','notes_len','c'),
    ('wallet_activity','wallet_activity_pkey','p'),
    ('wallet_activity','wallet_activity_wallet_id_fkey','f'),
    ('wallet_activity','wallet_activity_unique_tx','u'),
    ('wallet_activity','wallet_activity_status_check','c'),
    ('wallet_activity','wallet_activity_classification_check','c'),
    ('wallet_activity','wallet_activity_signature_len','c'),
    ('wallet_activity','wallet_activity_attempts_non_negative','c')
),
-- LEFT JOIN so an absent table yields a bad row instead of an error.
con_bad as (
  select w.t, w.c
    from con_want w
    left join pg_constraint k
      on k.conrelid = to_regclass('public.' || w.t)
     and k.conname  = w.c
   where k.oid is null
      or k.contype <> w.ctyp
),
-- FK targets. `wallet_id` MUST cascade and MUST point at tracked_wallets; a FK
-- to the wrong table would silently break the cascade/ownership model.
fk_want(t,c,ref_t,del) as (
  values
    ('subscriptions','subscriptions_plan_id_fkey','plans',null::text),
    ('wallet_activity','wallet_activity_wallet_id_fkey','tracked_wallets','c')
),
fk_bad as (
  select w.t, w.c
    from fk_want w
    left join pg_constraint k
      on k.conrelid = to_regclass('public.' || w.t)
     and k.conname  = w.c
     and k.contype  = 'f'
   where k.oid is null
      or k.confrelid <> to_regclass('public.' || w.ref_t)
      or (w.del is not null and k.confdeltype <> w.del)
),
-- Uniqueness is the dedup contract for ingestion; assert the KEY COLUMNS.
-- indkey::int2[] avoids relying on int2vector behaving as an array.
uq_want(t,idx,c1,c2) as (
  values
    ('tracked_wallets','tracked_wallets_user_id_address_key','user_id','address'),
    ('wallet_activity','wallet_activity_unique_tx','wallet_id','signature')
),
uq_bad as (
  select w.t, w.idx
    from uq_want w
   where not exists (
     select 1
       from pg_index i
       join pg_class ic on ic.oid = i.indexrelid
      where i.indrelid = to_regclass('public.' || w.t)
        and ic.relname = w.idx
        and ic.relnamespace = 'public'::regnamespace
        and i.indisunique
        and i.indnatts = 2
        and i.indnkeyatts = 2
        and (select count(*) from pg_attribute a
              where a.attrelid = i.indrelid
                and a.attname in (w.c1, w.c2)
                and a.attnum = any(i.indkey::int2[])) = 2
   )
),

con as (
  select
    (select count(*) from con_bad b
      where b.t in ('plans','subscriptions','tracked_wallets'))                   = 0 as cons0000_ok,
    (select count(*) from con_bad b
      where b.t = 'wallet_activity'
        and b.c <> 'wallet_activity_attempts_non_negative')                       = 0 as cons0001_ok,
    (select count(*) from con_bad b
      where b.t = 'wallet_activity'
        and b.c = 'wallet_activity_attempts_non_negative')                        = 0 as cons0002_ok,
    (select count(*) from fk_bad b
      where b.t in ('plans','subscriptions'))                                     = 0 as fk0000_ok,
    (select count(*) from fk_bad b where b.t = 'wallet_activity')                 = 0 as fk0001_ok,
    (select count(*) from uq_bad b
      where b.t = 'tracked_wallets')                                              = 0 as uq0000_ok,
    (select count(*) from uq_bad b where b.t = 'wallet_activity')                 = 0 as uq0001_ok,
    -- EXACT set: any constraint on the four tables outside the expected names is
    -- drift (an extra CHECK/FK/unique/EXCLUDE would otherwise go unnoticed).
    (select count(*) from pg_constraint k
      where k.conrelid in (to_regclass('public.plans'), to_regclass('public.subscriptions'),
                           to_regclass('public.tracked_wallets'),
                           to_regclass('public.wallet_activity'))
        and k.conname not in (select c from con_want))                            = 0 as no_extra_con
),

-- EXACT index inventory. The previous form used `>= 4` over five names, so a
-- MISSING index could be masked by any other match; each name is now required
-- by identity, and any index outside the expected set is drift.
idx_want(name,t) as (
  values
    ('tracked_wallets_address_idx','tracked_wallets'),
    ('plans_pkey','plans'),
    ('subscriptions_pkey','subscriptions'),
    ('tracked_wallets_pkey','tracked_wallets'),
    ('tracked_wallets_user_id_address_key','tracked_wallets'),
    ('wallet_activity_pkey','wallet_activity'),
    ('wallet_activity_unique_tx','wallet_activity'),
    ('wallet_activity_wallet_time_idx','wallet_activity'),
    ('wallet_activity_user_time_idx','wallet_activity'),
    ('wallet_activity_signature_idx','wallet_activity'),
    ('wallet_activity_repair_candidates_idx','wallet_activity')
),
idx_bad as (
  select w.name
    from idx_want w
   where not exists (
     select 1
       from pg_index i
       join pg_class ic on ic.oid = i.indexrelid
      where ic.relname = w.name
        and ic.relnamespace = 'public'::regnamespace
        and i.indrelid = to_regclass('public.' || w.t)
   )
),

idx as (
  select
    (select count(*) from idx_bad b
      where b.name in ('tracked_wallets_address_idx','plans_pkey','subscriptions_pkey',
                       'tracked_wallets_pkey','tracked_wallets_user_id_address_key'))    = 0 as idx0000_ok,
    (select count(*) from idx_bad b
      where b.name in ('wallet_activity_pkey','wallet_activity_wallet_time_idx',
                       'wallet_activity_user_time_idx','wallet_activity_signature_idx')) = 0 as idx0001_ok,
    (select count(*) from idx_bad b
      where b.name = 'wallet_activity_repair_candidates_idx')                            = 0 as idx0002_ok,
    (select count(*) from pg_index i
       join pg_class ic on ic.oid = i.indexrelid
       join pg_class tc on tc.oid = i.indrelid
       join pg_namespace n on n.oid = tc.relnamespace
      where n.nspname = 'public'
        and tc.relname in ('plans','subscriptions','tracked_wallets','wallet_activity')
        and ic.relname not in (select name from idx_want))                               = 0 as no_extra_idx,
    -- 0000: `create index on public.tracked_wallets(address)` is auto-named, so
    -- assert its SHAPE (single key column, non-unique, on address) rather than
    -- trusting the generated name alone.
    (select count(*) from pg_index i
       join pg_class ic on ic.oid = i.indexrelid
      where ic.relname = 'tracked_wallets_address_idx'
        and ic.relnamespace = 'public'::regnamespace
        and i.indrelid = to_regclass('public.tracked_wallets')
        and not i.indisunique
        and i.indnatts = 1
        and i.indnkeyatts = 1
        and (select a.attname from pg_attribute a
              where a.attrelid = i.indrelid
                and a.attnum = any(i.indkey::int2[])) = 'address')                       = 1 as tw_addr_shape_ok
),

-- Policies, read from pg_policy (not the pg_policies view) so that BOTH the
-- predicate text and the role list are available. `using (true)` on an
-- ownership policy would be a total RLS bypass, so the qual text IS asserted.
pol_want(t,p,cmd,roles) as (
  values
    ('plans','plans readable','r','anon,authenticated'),
    ('subscriptions','own subscription','r','authenticated'),
    ('tracked_wallets','own wallets select','r','authenticated'),
    ('tracked_wallets','own wallets insert','a','authenticated'),
    ('tracked_wallets','own wallets update','w','authenticated'),
    ('tracked_wallets','own wallets delete','d','authenticated'),
    ('wallet_activity','own activity select','r','authenticated'),
    ('wallet_activity','own activity insert','a','authenticated')
),
pol_actual as (
  select
    tc.relname as t,
    q.polname  as p,
    q.polcmd   as cmd,
    (select string_agg(r.rolname, ',' order by r.rolname)
       from pg_roles r where r.oid = any(q.polroles)) as roles,
    regexp_replace(lower(coalesce(pg_get_expr(q.polqual, q.polrelid), '')),
                   '[[:space:]]+', ' ', 'g') as qual_n,
    regexp_replace(lower(coalesce(pg_get_expr(q.polwithcheck, q.polrelid), '')),
                   '[[:space:]]+', ' ', 'g') as check_n
    from pg_policy q
    join pg_class tc on tc.oid = q.polrelid
    join pg_namespace n on n.oid = tc.relnamespace
   where n.nspname = 'public'
     and tc.relname in ('plans','subscriptions','tracked_wallets','wallet_activity')
),
pol_bad as (
  select w.t, w.p
    from pol_want w
    left join pol_actual a on a.t = w.t and a.p = w.p
   where a.p is null
      or a.cmd   <> w.cmd
      or a.roles <> w.roles
),

pol as (
  select
    (select count(*) from pol_bad b
      where b.t in ('plans','subscriptions','tracked_wallets'))                  = 0 as pol0000_ok,
    (select count(*) from pol_bad b where b.t = 'wallet_activity')               = 0 as pol0001_ok,
    -- append-only for users: NO UPDATE/DELETE/ALL policy on wallet_activity
    (select count(*) from pol_actual a
      where a.t = 'wallet_activity' and a.cmd in ('w','d','*'))                  = 0 as append_only,
    -- EXACT set: a policy on these tables outside the expected names is drift
    (select count(*) from pol_actual a
      where not exists (select 1 from pol_want w
                         where w.t = a.t and w.p = a.p))                        = 0 as no_extra_pol,
    -- the ONLY policy allowed to be unconditionally permissive is 'plans readable'
    (select count(*) from pol_actual a
      where a.qual_n = 'true'
        and not (a.t = 'plans' and a.p = 'plans readable'))                     = 0 as no_true_qual,
    -- every ownership policy must actually reference the caller identity
    (select count(*) from pol_actual a
      where not (a.t = 'plans' and a.p = 'plans readable')
        and a.qual_n <> ''
        and a.qual_n not like '%auth.uid()%')                                   = 0 as pol_qual_ident_ok,
    -- insert policies must carry a WITH CHECK naming the identity AND the target
    (select count(*) from pol_actual a
      where a.t = 'wallet_activity' and a.p = 'own activity insert'
        and (a.check_n = '' or a.check_n not like '%auth.uid()%'
             or a.check_n not like '%wallet_id%'))                             = 0 as pol_insert_check_ok,
    (select count(*) from pol_actual a
      where a.t = 'tracked_wallets' and a.p = 'own wallets insert'
        and (a.check_n = '' or a.check_n not like '%auth.uid()%'
             or a.check_n not like '%user_id%'))                               = 0 as pol_tw_insert_check_ok,
    -- update policies need BOTH USING and WITH CHECK
    (select count(*) from pol_actual a
      where a.t = 'tracked_wallets' and a.p = 'own wallets update'
        and (a.qual_n = '' or a.check_n = ''))                                 = 0 as pol_update_has_both_ok
),

-- Expected function SIGNATURES, language, security attribute, return type and
-- identity arguments. NAME ALONE IS NOT PROOF: a different implementation, a
-- changed argument list or SECURITY INVOKER instead of DEFINER all change
-- behaviour while keeping the name identical.
fn_attr_want(sig,lang,secdef,ret,args) as (
  values
    ('public.user_wallet_limit(uuid)','plpgsql',true,'integer','uuid'),
    ('public.enforce_wallet_limit()','plpgsql',true,'trigger',''),
    ('public.touch_updated_at()','plpgsql',false,'trigger',''),
    ('public.wallet_activity_set_owner()','plpgsql',true,'trigger',''),
    ('public.service_user_wallet_limit(uuid)','sql',true,'integer','uuid'),
    ('public.current_wallet_limit()','plpgsql',true,'integer',''),
    ('public.is_trusted_writer_session()','sql',false,'boolean','')
),
fn_bad as (
  select w.sig
    from fn_attr_want w
    left join pg_proc p on p.oid = to_regprocedure(w.sig)
   where p.oid is null
      or p.prokind <> 'f'
      or (select l.lanname from pg_language l where l.oid = p.prolang) <> w.lang
      or p.prosecdef <> w.secdef
      or p.prorettype::regtype::text <> w.ret
      or pg_get_function_identity_arguments(p.oid) <> w.args
),
-- search_path is pinned per function; an unpinned SECURITY DEFINER function is
-- a privilege-escalation surface.
fn_path_want(sig,path) as (
  values
    ('public.user_wallet_limit(uuid)','search_path=public'),
    ('public.enforce_wallet_limit()','search_path=public'),
    ('public.touch_updated_at()','search_path=public'),
    ('public.wallet_activity_set_owner()','search_path=pg_catalog'),
    ('public.service_user_wallet_limit(uuid)','search_path=public'),
    ('public.current_wallet_limit()','search_path=public'),
    ('public.is_trusted_writer_session()','search_path=pg_catalog')
),
fn_path_bad as (
  select w.sig
    from fn_path_want w
    left join pg_proc p on p.oid = to_regprocedure(w.sig)
   where p.oid is null
      or not (w.path = any(coalesce(p.proconfig, array[]::text[])))
),

fn as (
  select
    (select count(*) from fn_bad b where b.sig in
      ('public.user_wallet_limit(uuid)','public.enforce_wallet_limit()',
       'public.touch_updated_at()'))                                     = 0 as f0000_ok,
    (select count(*) from fn_bad b
      where b.sig = 'public.wallet_activity_set_owner()')                = 0 as f0001_ok,
    (select count(*) from fn_bad b where b.sig in
      ('public.service_user_wallet_limit(uuid)','public.current_wallet_limit()')) = 0 as f0003_ok,
    (select count(*) from fn_bad b
      where b.sig = 'public.is_trusted_writer_session()')                = 0 as f0004_ok,
    (select count(*) from fn_path_bad b
      where b.sig = 'public.wallet_activity_set_owner()')                = 0 as f0005_trigger_path,
    (select count(*) from fn_path_bad b
      where b.sig = 'public.is_trusted_writer_session()')                = 0 as f0005_helper_invoker,
    -- EXACT set: any OTHER function in public is drift, EXCEPT infrastructure.
    -- Infrastructure is identified by catalogue PROPERTY (extension membership
    -- or being an event-trigger function), never by a hardcoded name list.
    -- `not exists` is used rather than NOT IN: to_regprocedure() returns NULL
    -- for an absent signature, and NULL inside NOT IN would silently exclude
    -- every row (a fail-OPEN bug).
    (select count(*) from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and not exists (select 1 from fn_attr_want w
                         where to_regprocedure(w.sig) = p.oid)
        and not exists (select 1 from pg_depend d
                         where d.objid = p.oid and d.deptype = 'e')
        and not exists (select 1 from pg_event_trigger e where e.evtfoid = p.oid))  = 0 as no_extra_fn,
    -- two functions sharing a name (an added overload) escape the signature set
    (select count(*) from (
       select p.proname
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public'
          and not exists (select 1 from pg_depend d
                           where d.objid = p.oid and d.deptype = 'e')
        group by p.proname having count(*) > 1) d)                        = 0 as no_overloads
),

-- Triggers: exist on the RIGHT table, call the RIGHT function, are ENABLED, and
-- fire for the RIGHT events. tgtype is the documented firing-condition bitmask
-- (1=ROW, 2=BEFORE, 4=INSERT, 8=DELETE, 16=UPDATE, 32=TRUNCATE, 64=INSTEAD).
-- A wrong constant would make the check FAIL on a correct database, i.e. it
-- fails CLOSED.
trg_want(t,name,fn,mask) as (
  values
    ('tracked_wallets','tracked_wallets_limit','public.enforce_wallet_limit()',7),
    ('tracked_wallets','tracked_wallets_touch','public.touch_updated_at()',19),
    ('wallet_activity','wallet_activity_owner','public.wallet_activity_set_owner()',23)
),
trg_bad as (
  select w.name
    from trg_want w
    left join pg_trigger t
      on t.tgrelid = to_regclass('public.' || w.t)
     and t.tgname  = w.name
     and not t.tgisinternal
   where t.oid is null
      or t.tgfoid <> to_regprocedure(w.fn)
      or t.tgtype <> w.mask
      -- 'O' = enabled on origin (normal), 'A' = always. 'D'/'R' are NOT enabled.
      or t.tgenabled not in ('O','A')
),

trg as (
  select
    (select count(*) from trg_bad b
      where b.name in ('tracked_wallets_limit','tracked_wallets_touch'))      = 0 as t0000_ok,
    (select count(*) from trg_bad b where b.name = 'wallet_activity_owner')   = 0 as t0001_ok,
    -- EXACT set: any other non-internal trigger on the four tables is drift
    -- (an extra trigger is a code path nobody reviewed).
    (select count(*) from pg_trigger t
       join pg_class c on c.oid = t.tgrelid
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and not t.tgisinternal
        and c.relname in ('plans','subscriptions','tracked_wallets','wallet_activity')
        and t.tgname not in (select name from trg_want))                      = 0 as no_extra_trg
),

-- ---------------------------------------------------------------------------
-- Privileges. `information_schema.role_table_grants` is NOT used: it is
-- VISIBILITY-FILTERED by the current role, so a `count(...) = 0` assertion can
-- be satisfied merely because the grant rows were invisible - a fail-OPEN bug.
-- The checks below use has_table_privilege()/has_function_privilege(), which
-- compute EFFECTIVE privilege (including role membership), plus raw relacl/
-- proacl inspection for DIRECT grants and PUBLIC entries.
-- ---------------------------------------------------------------------------
tbl_priv_want(t,r,p,must) as (
  values
    ('plans','anon','SELECT','y'),
    ('plans','authenticated','SELECT','y'),
    ('plans','service_role','SELECT','y'),
    ('plans','service_role','INSERT','y'),
    ('subscriptions','authenticated','SELECT','y'),
    ('subscriptions','service_role','SELECT','y'),
    ('tracked_wallets','authenticated','SELECT','y'),
    ('tracked_wallets','authenticated','INSERT','y'),
    ('tracked_wallets','authenticated','UPDATE','y'),
    ('tracked_wallets','authenticated','DELETE','y'),
    ('tracked_wallets','service_role','SELECT','y'),
    ('wallet_activity','authenticated','SELECT','y'),
    ('wallet_activity','authenticated','INSERT','y'),
    ('wallet_activity','service_role','SELECT','y'),
    ('plans','anon','INSERT','n'),
    ('plans','anon','UPDATE','n'),
    ('plans','anon','DELETE','n'),
    ('plans','authenticated','INSERT','n'),
    ('plans','authenticated','UPDATE','n'),
    ('plans','authenticated','DELETE','n'),
    ('subscriptions','anon','SELECT','n'),
    ('subscriptions','anon','INSERT','n'),
    ('subscriptions','anon','UPDATE','n'),
    ('subscriptions','anon','DELETE','n'),
    ('subscriptions','authenticated','INSERT','n'),
    ('subscriptions','authenticated','UPDATE','n'),
    ('subscriptions','authenticated','DELETE','n'),
    ('tracked_wallets','anon','SELECT','n'),
    ('tracked_wallets','anon','INSERT','n'),
    ('tracked_wallets','anon','UPDATE','n'),
    ('tracked_wallets','anon','DELETE','n'),
    ('wallet_activity','anon','SELECT','n'),
    ('wallet_activity','anon','INSERT','n'),
    ('wallet_activity','anon','UPDATE','n'),
    ('wallet_activity','anon','DELETE','n'),
    ('wallet_activity','authenticated','UPDATE','n'),
    ('wallet_activity','authenticated','DELETE','n')
),
-- Evaluated only where BOTH the table and the role exist, so an absent object
-- cannot raise. A missing ROLE is caught independently by prereq.has_roles,
-- which the final CASE evaluates before any state is chosen.
tbl_priv_bad as (
  select w.t, w.r, w.p, w.must
    from tbl_priv_want w
   where to_regclass('public.' || w.t) is not null
     and (select r.oid from pg_roles r where r.rolname = w.r) is not null
     and (   (w.must = 'y' and not has_table_privilege(
                (select r.oid from pg_roles r where r.rolname = w.r),
                to_regclass('public.' || w.t), w.p))
          or (w.must = 'n' and     has_table_privilege(
                (select r.oid from pg_roles r where r.rolname = w.r),
                to_regclass('public.' || w.t), w.p)) )
),

fn_exec_want(sig,r,must) as (
  values
    ('public.service_user_wallet_limit(uuid)','service_role','y'),
    ('public.current_wallet_limit()','authenticated','y'),
    ('public.user_wallet_limit(uuid)','authenticated','y'),
    ('public.enforce_wallet_limit()','service_role','y'),
    ('public.touch_updated_at()','service_role','y'),
    ('public.wallet_activity_set_owner()','service_role','y'),
    ('public.service_user_wallet_limit(uuid)','anon','n'),
    ('public.service_user_wallet_limit(uuid)','authenticated','n'),
    ('public.is_trusted_writer_session()','anon','n'),
    ('public.is_trusted_writer_session()','authenticated','n'),
    ('public.is_trusted_writer_session()','authenticator','n'),
    ('public.is_trusted_writer_session()','service_role','n')
),
fn_exec_bad as (
  select w.sig, w.r, w.must
    from fn_exec_want w
   where to_regprocedure(w.sig) is not null
     and (select r.oid from pg_roles r where r.rolname = w.r) is not null
     and (   (w.must = 'y' and not has_function_privilege(
                (select r.oid from pg_roles r where r.rolname = w.r),
                to_regprocedure(w.sig), 'EXECUTE'))
          or (w.must = 'n' and     has_function_privilege(
                (select r.oid from pg_roles r where r.rolname = w.r),
                to_regprocedure(w.sig), 'EXECUTE')) )
),

-- No PUBLIC execute on any of the seven project functions. `proacl IS NULL`
-- means DEFAULT privileges, and a new function's default INCLUDES PUBLIC - so a
-- NULL acl is treated as a PUBLIC grant, not as "no grant".
fn_public_bad as (
  select w.sig
    from fn_attr_want w
    left join pg_proc p on p.oid = to_regprocedure(w.sig)
   where p.oid is null
      or p.proacl is null
      or exists (select 1 from unnest(p.proacl) a
                  where split_part(a::text,'=',1) = ''
                    and split_part(a::text,'/',1) like '%X%')
),
-- A PUBLIC (empty-grantee) entry on an application table is drift.
tbl_public_bad as (
  select c.relname
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r'
     and c.relacl is not null
     and exists (select 1 from unnest(c.relacl) a
                  where split_part(a::text,'=',1) = '')
),
-- `authenticator` must hold no DIRECT privilege on the application tables.
-- DELIBERATELY NOT ASSERTED: privileges authenticator inherits through role
-- MEMBERSHIP. Migration 0004 states that "grant-based gating alone is therefore
-- NOT a sufficient boundary" and binds trust to session_user instead, so denying
-- inherited privileges would flag a legitimate Supabase baseline while proving
-- nothing about the trigger boundary. Recorded as a residual (UNVERIFIED).
authenticator_direct_bad as (
  select c.relname
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r'
     and c.relacl is not null
     and exists (select 1 from unnest(c.relacl) a
                  where split_part(a::text,'=',1) = 'authenticator')
),
-- 0005 (finding F1): the trigger function's OWNER must hold EXECUTE on the
-- SECURITY INVOKER helper. has_function_privilege() is NOT usable here: it
-- returns TRUE for a SUPERUSER owner regardless of the ACL - precisely the case
-- that masks the defect - so the ACL itself is inspected instead. Satisfied by
-- (a) owner identity, or (b) an explicit 'X' entry for the owner, or (c) a
-- PUBLIC 'X' entry.
fn_owner_acl as (
  select
    (select pg_get_userbyid(p.proowner) from pg_proc p
      where p.oid = to_regprocedure('public.wallet_activity_set_owner()'))   as trigger_owner,
    (select pg_get_userbyid(p.proowner) from pg_proc p
      where p.oid = to_regprocedure('public.is_trusted_writer_session()'))    as helper_owner,
    (select p.proacl from pg_proc p
      where p.oid = to_regprocedure('public.is_trusted_writer_session()'))    as helper_acl
),

sec as (
  select
    (select count(*) from tbl_priv_bad b
      where b.t = 'wallet_activity' and b.r = 'authenticated'
        and b.must = 'n' and b.p in ('UPDATE','DELETE'))            = 0 as no_client_write_extra,
    (select count(*) from tbl_priv_bad b
      where b.t = 'wallet_activity' and b.r = 'anon' and b.must = 'n')  = 0 as anon_no_table,
    (select count(*) from tbl_priv_bad b where b.must = 'y')         = 0 as tbl_priv_required_ok,
    (select count(*) from tbl_priv_bad b where b.must = 'n')         = 0 as no_extra_tbl_priv,
    (select count(*) from fn_exec_bad b
      where b.sig = 'public.service_user_wallet_limit(uuid)'
        and b.must = 'n')                                            = 0 as svc_lookup_locked,
    (select count(*) from fn_exec_bad b
      where b.sig = 'public.is_trusted_writer_session()'
        and b.must = 'n')                                            = 0 as helper_locked,
    (select count(*) from fn_exec_bad b where b.must = 'y')          = 0 as fn_exec_required_ok,
    (select count(*) from fn_public_bad)                             = 0 as no_public_exec,
    (select count(*) from tbl_public_bad)                            = 0 as no_public_table_priv,
    (select count(*) from authenticator_direct_bad)                  = 0 as authenticator_direct_ok,
    -- 0005 F1, ACL-based (see fn_owner_acl). NOT satisfied by superuser bypass.
    coalesce((select
        case
          when (select trigger_owner from fn_owner_acl) is null then false
          when (select helper_owner  from fn_owner_acl) is null then false
          when (select trigger_owner from fn_owner_acl)
             = (select helper_owner  from fn_owner_acl) then true
          else exists (
            select 1
              from unnest(coalesce((select helper_acl from fn_owner_acl),
                                   array[]::aclitem[])) a
             where split_part(a::text,'/',1) like '%X%'
               and (   split_part(a::text,'=',1) = ''
                    or split_part(a::text,'=',1)
                       = (select trigger_owner from fn_owner_acl))
          )
        end), false)                                                 as owner_can_call_helper
),

-- ---------------------------------------------------------------------------
-- Function BODIES (finding 3). "A function with the right name" is NOT proof:
-- the body is what enforces the security model. Each body is normalised
-- (lower-cased, every whitespace run collapsed to one space) and then required
-- to CONTAIN every marker and to NOT contain every anti-marker. Markers are
-- taken from the committed migration text; changing a migration body requires
-- updating the marker, by design.
-- ---------------------------------------------------------------------------
fn_body as (
  select p.proname as n,
         regexp_replace(lower(coalesce(pg_get_functiondef(p.oid), '')),
                        '[[:space:]]+', ' ', 'g') as b
    from pg_proc p
   where p.oid in (select to_regprocedure(sig) from fn_attr_want)
),
fx as (
  select
    (select count(*) from fn_body d
      where d.n = 'service_user_wallet_limit'
        and d.b like '%coalesce%' and d.b like '%from subscriptions%'
        and d.b like '%join plans%' and d.b like '%trialing%'
        and d.b like '%wallet_limit%' and d.b like '%''free''%')                = 1 as svc_lookup_body_ok,
    (select count(*) from fn_body d
      where d.n = 'current_wallet_limit'
        and d.b like '%auth.uid()%' and d.b like '%return null%'
        and d.b like '%service_user_wallet_limit%')                            = 1 as current_limit_body_ok,
    (select count(*) from fn_body d
      where d.n = 'user_wallet_limit'
        and d.b like '%auth.uid()%' and d.b like '%_user <> me%'
        and d.b like '%return null%'
        and d.b like '%service_user_wallet_limit(me)%')                        = 1 as user_limit_body_ok,
    -- anti-marker: the 0000 body called the UNQUALIFIED, cross-user
    -- user_wallet_limit(new.user_id); the hardened body must call the
    -- service_user_wallet_limit variant instead.
    (select count(*) from fn_body d
      where d.n = 'enforce_wallet_limit'
        and d.b like '%service_user_wallet_limit%'
        and d.b like '%wallet_limit_reached%' and d.b like '%p0001%'
        and d.b not like '% user_wallet_limit(new.user_id)%')                   = 1 as enforce_limit_body_ok,
    -- anti-marker: a trust predicate based on current_user is wrong (inside a
    -- SECURITY DEFINER function current_user is always the definer).
    (select count(*) from fn_body d
      where d.n = 'is_trusted_writer_session'
        and d.b like '%session_user%' and d.b like '%service_role%'
        and d.b like '%rolsuper%' and d.b not like '%current_user%')           = 1 as trusted_body_ok,
    -- anti-marker: the 0003/0004 trigger decided trust from the caller-settable
    -- 'role' GUC (current_setting('role', ...)). 0005 must not.
    (select count(*) from fn_body d
      where d.n = 'wallet_activity_set_owner'
        and d.b like '%auth.uid()%'
        and d.b like '%is_trusted_writer_session()%'
        and d.b like '%wallet_not_owned%' and d.b like '%wallet_not_found%'
        and d.b like '%new.user_id := owner%'
        and d.b not like '%current_setting(''role''%')                         = 1 as owner_body_ok,
    (select count(*) from fn_body d
      where d.n = 'touch_updated_at'
        and d.b like '%new.updated_at%' and d.b like '%now()%')                 = 1 as touch_body_ok
),

m0 as (
  select (t.plans and t.subscriptions and t.tracked_wallets
          and c.cons0000_ok and c.fk0000_ok and c.uq0000_ok
          and i.idx0000_ok and i.tw_addr_shape_ok
          and p.pol0000_ok and f.f0000_ok and x.t0000_ok
          and col.cols0000_ok and col.defs0000_ok
          and fx.svc_lookup_body_ok and fx.enforce_limit_body_ok and fx.touch_body_ok
          and coalesce((select relrowsecurity from pg_class
                         where oid = to_regclass('public.plans')), false)
          and coalesce((select relrowsecurity from pg_class
                         where oid = to_regclass('public.subscriptions')), false)
          and coalesce((select relrowsecurity from pg_class
                         where oid = to_regclass('public.tracked_wallets')), false)
         ) as complete
    from tbl t, con c, idx i, pol p, fn f, trg x, col, fx
),
m1 as (
  select (t.wallet_activity and c.cons0001_ok and c.fk0001_ok and c.uq0001_ok
          and i.idx0001_ok and p.pol0001_ok and p.append_only
          and p.no_true_qual and p.pol_qual_ident_ok
          and p.pol_insert_check_ok and p.pol_tw_insert_check_ok
          and p.pol_update_has_both_ok
          and f.f0001_ok and x.t0001_ok
          and col.cols0001_ok and col.defs0001_ok
          and fx.owner_body_ok
          and coalesce((select relrowsecurity from pg_class
                         where oid = to_regclass('public.wallet_activity')), false)
         ) as complete
    from tbl t, con c, idx i, pol p, fn f, trg x, col, fx
),
m2 as (select (col.cols0002_ok and col.defs0002_ok
               and con.cons0002_ok and idx.idx0002_ok) as complete
         from col, con, idx),
m3 as (select (f.f0003_ok and s.svc_lookup_locked and s.fn_exec_required_ok
               and s.no_client_write_extra and s.anon_no_table
               and s.tbl_priv_required_ok and s.no_extra_tbl_priv
               and s.no_public_exec and s.no_public_table_priv
               and fx.svc_lookup_body_ok and fx.current_limit_body_ok
               and fx.user_limit_body_ok) as complete
         from fn f, sec s, fx),
m4 as (select (f.f0004_ok and s.helper_locked and fx.trusted_body_ok) as complete
         from fn f, sec s, fx),
m5 as (select (f.f0005_trigger_path and f.f0005_helper_invoker
               and s.owner_can_call_helper and s.authenticator_direct_ok) as complete
         from fn f, sec s),

-- Presence probes for the S1/S2 boundary. These are DELIBERATELY weaker than the
-- completeness flags: "is ANY 0000 artifact present" must be true even when 0000
-- is only half-applied (which is precisely the S4 case).
p0000_artifacts as (
  select
    (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
        and c.relname in ('plans','subscriptions','tracked_wallets')) > 0      as any_table,
    (select to_regprocedure('public.user_wallet_limit(uuid)')  is not null)    as ul_fn,
    (select to_regprocedure('public.enforce_wallet_limit()')   is not null)    as enf_fn,
    (select to_regprocedure('public.touch_updated_at()')       is not null)    as touch_fn,
    (select count(*) from pg_trigger t
      where t.tgrelid = to_regclass('public.tracked_wallets')
        and not t.tgisinternal
        and t.tgname in ('tracked_wallets_limit','tracked_wallets_touch')) > 0 as any_trigger
),
p0001_artifacts as (
  select
    (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
        and c.relname = 'wallet_activity') > 0                                 as wa_table,
    (select count(*) from pg_attribute a
      where a.attrelid = to_regclass('public.wallet_activity')
        and a.attname = 'attempts' and a.attnum > 0
        and not a.attisdropped) > 0                                            as attempts_col,
    (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'i'
        and c.relname in ('wallet_activity_pkey','wallet_activity_wallet_time_idx',
                          'wallet_activity_user_time_idx','wallet_activity_signature_idx',
                          'wallet_activity_repair_candidates_idx',
                          'wallet_activity_unique_tx')) > 0                    as wa_index,
    (select count(*) from pg_trigger t
      where t.tgrelid = to_regclass('public.wallet_activity')
        and not t.tgisinternal and t.tgname = 'wallet_activity_owner') > 0     as owner_trigger,
    (select to_regprocedure('public.wallet_activity_set_owner()')  is not null) as owner_fn,
    (select to_regprocedure('public.service_user_wallet_limit(uuid)') is not null) as svc_fn,
    (select to_regprocedure('public.current_wallet_limit()')       is not null) as cur_fn,
    (select to_regprocedure('public.is_trusted_writer_session()')  is not null) as helper_fn
),

any_0000 as (select (a.any_table or a.ul_fn or a.enf_fn or a.touch_fn
                     or a.any_trigger) as present from p0000_artifacts a),
any_0001plus as (select (a.wa_table or a.attempts_col or a.wa_index or a.owner_trigger
                     or a.owner_fn or a.svc_fn or a.cur_fn or a.helper_fn) as present
                   from p0001_artifacts a),
prereq_ok as (
  select (pr.has_public and pr.has_auth and pr.has_auth_uid
          and pr.has_gen_uuid and pr.has_roles) as ok
    from prereq pr
),
-- Drift is evaluated in EVERY state, including S1. These are ABSENCE assertions
-- only (no expected object is required to exist), so a genuinely clean target
-- satisfies them; S1 stays reachable.
drift_ok as (
  select (t.no_extra_tables and t.no_extra_kinds
          and fn.no_extra_fn and fn.no_overloads
          and con.no_extra_con and idx.no_extra_idx
          and pol.no_extra_pol and trg.no_extra_trg
          and col.no_extra_cols) as ok
    from tbl t, fn, con, idx, pol, trg, col
)

select
  case
    when not (select ok from prereq_ok) then 'S4'
    when not (select ok from drift_ok)  then 'S4'
    when not (select present from any_0000) then
      case when (select present from any_0001plus) then 'S4' else 'S1' end
    when (select complete from m0) and not (select present from any_0001plus) then 'S2'
    when (select complete from m0) and (select complete from m1)
         and (select complete from m2) and (select complete from m3)
         and (select complete from m4) and (select complete from m5) then 'S3'
    else 'S4'
  end as state;
