# Expected-state matrix — `classify.sql` contract

Derived by reading the six migrations in `drizzle/migrations/` **without
executing them**. Every row is an assertion the classifier makes, so this doubles
as the checklist for the first authorized verification run: if the classifier
reports `S4` on a target you believe is correct, this table says which assertion
failed and whether the migration or the classifier is wrong.

**Nothing in this file has been executed.** A row is a requirement, not an
observation.

Conventions: flags are `cte.flag`. `0000` assertions are consumed by `m0`;
`0001+` by `m1`; `0002` by `m2`; `0003`/`0004`/`0005` by `m3`/`m4`/`m5`. The
"Drift" assertions are evaluated in **every** state, including `S1`.

## S1 / S2 boundaries — presence probes

| Probe | True when |
|---|---|
| `any_0000.any_table` | any of `plans`, `subscriptions`, `tracked_wallets` exists |
| `any_0000.ul_fn` / `enf_fn` / `touch_fn` | `to_regprocedure()` resolves that 0000 function |
| `any_0000.any_trigger` | either 0000 trigger exists on `tracked_wallets` |
| `any_0001plus.wa_table` | `wallet_activity` exists |
| `any_0001plus.attempts_col` / `wa_index` / `owner_trigger` | the 0002 column, any 0001/0002 index, or the owner trigger exists |
| `any_0001plus.owner_fn` / `svc_fn` / `cur_fn` / `helper_fn` | the 0001/0003/0004 functions exist |

`S1` requires **no** 0000 artifact and **no** 0001+ artifact. `S2` requires
`m0.complete` and no 0001+ artifact. Any 0001+ artifact with an incomplete `m0`
is `S4`.

## Prerequisites (required in every state)

| Property | Flag |
|---|---|
| schema `public` exists, exactly one | `prereq.has_public` |
| schema `auth` exists, exactly one | `prereq.has_auth` |
| exactly one `auth.uid` function | `prereq.has_auth_uid` |
| `gen_random_uuid` resolvable somewhere | `prereq.has_gen_uuid` |
| roles `anon`, `authenticated`, `service_role`, `authenticator` all exist | `prereq.has_roles` |

A missing role would make the privilege assertions unsatisfiable, so the final
`CASE` checks `prereq_ok` **before** any state is chosen.

## 0000 — `plans`, `subscriptions`, `tracked_wallets`, limits

**Tables** (`relkind='r'`): `tbl.plans`, `tbl.subscriptions`,
`tbl.tracked_wallets`, each with RLS **enabled** (`relrowsecurity`, asserted in
`m0`).

**Columns** — `col.cols0000_ok` holds 27 *(name, type, nullability)* assertions:
`plans(id text NN, name text NN, price_cents integer NN, currency text NN,
wallet_limit integer NN, alert_history_days integer NN, features jsonb NN,
sort_order integer NN)`; `subscriptions(user_id uuid NN, plan_id text NN,
status text NN, provider text NULL, provider_subscription_id text NULL,
current_period_end timestamptz NULL, environment text NN, updated_at timestamptz
NN)`; `tracked_wallets(id uuid NN, user_id uuid NN, address text NN, label text
NULL, tags text[] NN, notes text NULL, is_paused boolean NN,
checkpoint_signature text NULL, checkpoint_at timestamptz NULL,
last_synced_at timestamptz NULL, sync_status text NN, created_at timestamptz NN,
updated_at timestamptz NN)`.

**Defaults** — `col.defs0000_ok`: `plans.price_cents='0'`,
`plans.currency='usd'::text`, `plans.features='[]'::jsonb`,
`plans.sort_order='0'`, `subscriptions.plan_id='free'::text`,
`subscriptions.status='active'::text`,
`subscriptions.environment='sandbox'::text`,
`tracked_wallets.tags='{}'::text[]`, `tracked_wallets.is_paused=false`,
`tracked_wallets.sync_status='pending'::text`.

**Constraints** — `con.cons0000_ok`: `plans_pkey`(p), `subscriptions_pkey`(p),
`subscriptions_plan_id_fkey`(f), `tracked_wallets_pkey`(p),
`tracked_wallets_user_id_address_key`(u), `address_format`(c), `label_len`(c),
`notes_len`(c). `con.fk0000_ok`: `subscriptions_plan_id_fkey → plans`.
`con.uq0000_ok`: `tracked_wallets_user_id_address_key` is a 2-key unique on
*(user_id, address)*.

**Indexes** — `idx.idx0000_ok` requires all five **by identity**:
`tracked_wallets_address_idx`, `plans_pkey`, `subscriptions_pkey`,
`tracked_wallets_pkey`, `tracked_wallets_user_id_address_key`.
`idx.tw_addr_shape_ok` additionally requires `tracked_wallets_address_idx` to be a
single-key, **non-unique** index on `address` — the name alone is not accepted,
because PostgreSQL auto-generates it.

**Policies** — `pol.pol0000_ok` (name, table, `polcmd`, role list):
`plans readable` (SELECT, anon+authenticated), `own subscription` (SELECT,
authenticated), `own wallets select/insert/update/delete`
(SELECT/INSERT/UPDATE/DELETE, authenticated).
`pol.no_true_qual` requires `plans readable` to be the **only** policy whose qual
is literally `true`. `pol.pol_qual_ident_ok` requires every other policy's qual to
reference `auth.uid()`. `pol.pol_tw_insert_check_ok` requires `own wallets
insert` to have a WITH CHECK naming `auth.uid()` **and** `user_id`.
`pol.pol_update_has_both_ok` requires `own wallets update` to carry both USING and
WITH CHECK.

**Functions** — `fn.f0000_ok` (signature, language, `prosecdef`, return type,
identity arguments) for `user_wallet_limit(uuid)`, `enforce_wallet_limit()`,
`touch_updated_at()`; `fn_path_bad` pins `search_path=public` for all three.
Bodies via `fx`:

| Function | Markers | Anti-markers |
|---|---|---|
| `user_wallet_limit` | `auth.uid()`, `_user <> me`, `return null`, `service_user_wallet_limit(me)` | — |
| `enforce_wallet_limit` | `service_user_wallet_limit`, `wallet_limit_reached`, `p0001` | ` user_wallet_limit(new.user_id)` |
| `touch_updated_at` | `new.updated_at`, `now()` | — |

**Triggers** — `trg.t0000_ok`: `tracked_wallets_limit` (BEFORE INSERT ROW →
`enforce_wallet_limit()`), `tracked_wallets_touch` (BEFORE UPDATE ROW →
`touch_updated_at()`), both ENABLED (`tgenabled in ('O','A')`) with exact
`tgtype` 7 and 19.

**Privileges** (asserted in `m3`, i.e. once the hardening is expected): required —
`anon`/`authenticated` SELECT on `plans`, `authenticated` SELECT on
`subscriptions`, `authenticated` SELECT/INSERT/UPDATE/DELETE on
`tracked_wallets`, `service_role` SELECT on all three
(`sec.tbl_priv_required_ok`). Forbidden for `anon` — any privilege on
`subscriptions`/`tracked_wallets`, and INSERT/UPDATE/DELETE on `plans`
(`sec.no_extra_tbl_priv`).

## 0001 — `wallet_activity` + owner trigger

**Table** `tbl.wallet_activity`, RLS enabled. **Columns** (`col.cols0001_ok`),
13 assertions: `id uuid NN, wallet_id uuid NN, user_id uuid NN, address text NN,
signature text NN, slot bigint NULL, block_time timestamptz NULL, status text
NN, fee_lamports bigint NULL, classification text NN, token_deltas jsonb NN,
source_host text NULL, created_at timestamptz NN`. **Defaults**
(`col.defs0001_ok`): `status='unknown'::text`,
`classification='unknown'::text`, `token_deltas='[]'::jsonb`.

**Constraints** (`con.cons0001_ok`): `wallet_activity_pkey`(p),
`wallet_activity_wallet_id_fkey`(f), `wallet_activity_unique_tx`(u),
`wallet_activity_status_check`(c), `wallet_activity_classification_check`(c),
`wallet_activity_signature_len`(c). `con.fk0001_ok`: `wallet_id ->
tracked_wallets` **with `ON DELETE CASCADE`** (`confdeltype='c'`).
`con.uq0001_ok`: `wallet_activity_unique_tx` is a 2-key unique on
*(wallet_id, signature)*.

**Indexes** (`idx.idx0001_ok`): `wallet_activity_pkey`,
`wallet_activity_wallet_time_idx`, `wallet_activity_user_time_idx`,
`wallet_activity_signature_idx`.

**Policies** (`pol.pol0001_ok`): `own activity select` (SELECT, authenticated),
`own activity insert` (INSERT, authenticated). `pol.append_only`: **no**
UPDATE/DELETE/ALL policy on `wallet_activity`. `pol.pol_insert_check_ok`: the
insert WITH CHECK must name `auth.uid()` and `wallet_id`.

**Function** `fn.f0001_ok` + `fx.owner_body_ok`: markers `auth.uid()`,
`is_trusted_writer_session()`, `wallet_not_owned`, `wallet_not_found`,
`new.user_id := owner`; **anti-marker** `current_setting('role'` (the
caller-settable GUC must be gone).

**Trigger** `trg.t0001_ok`: `wallet_activity_owner` BEFORE INSERT OR UPDATE ROW
(`tgtype` 23) -> `wallet_activity_set_owner()`, enabled.

**Privileges:** `authenticated` SELECT+INSERT on `wallet_activity`;
`sec.no_client_write_extra` requires **no** UPDATE/DELETE for `authenticated`;
`sec.anon_no_table` requires `anon` to hold **nothing**.

## 0002 — `attempts` + repair index

`col.cols0002_ok`: `attempts smallint NOT NULL`; `col.defs0002_ok`: default `0`.
`con.cons0002_ok`: `wallet_activity_attempts_non_negative`(c).
`idx.idx0002_ok`: `wallet_activity_repair_candidates_idx`.

> The migration deliberately adds **no** UPDATE policy and no `GRANT UPDATE`, so
> `m2` asserts nothing about write access. That matches the migration's own
> "BLOCKER NOTE" rather than inventing a requirement.

## 0003 — privileged lookup, self-only lookup, grants

`fn.f0003_ok` for `service_user_wallet_limit(uuid)` and
`current_wallet_limit()`; `fn_path_bad` pins `search_path=public`.
Bodies: `fx.svc_lookup_body_ok` (markers `coalesce`, `from subscriptions`,
`join plans`, `trialing`, `wallet_limit`, `'free'`), `fx.current_limit_body_ok`
(`auth.uid()`, `return null`, `service_user_wallet_limit`),
`fx.user_limit_body_ok` (`auth.uid()`, `_user <> me`, `return null`,
`service_user_wallet_limit(me)`).

Privileges: `sec.fn_exec_required_ok` — `service_role` may execute
`service_user_wallet_limit`; `authenticated` may execute `current_wallet_limit`
and `user_wallet_limit`; `service_role` may execute `enforce_wallet_limit`,
`touch_updated_at`, `wallet_activity_set_owner`.
`sec.svc_lookup_locked` — **`anon` and `authenticated` must NOT** execute
`service_user_wallet_limit`.
`sec.no_public_exec` — none of the seven functions may carry a PUBLIC `X` entry,
and `proacl IS NULL` counts as a PUBLIC grant, because a new function's default
privileges include PUBLIC.
`sec.no_public_table_priv` — no PUBLIC entry on any application table.



## 0004 — session-bound trust helper

`fn.f0004_ok` for `is_trusted_writer_session()`; `fn_path_bad` pins
`search_path=pg_catalog`. Body `fx.trusted_body_ok`: markers `session_user`,
`service_role`, `rolsuper`; **anti-marker** `current_user`.
`sec.helper_locked` — **`anon`, `authenticated`, `authenticator` and
`service_role` must NOT** execute the helper.

Deliberately **not** asserted: privileges `authenticator` inherits through role
membership. `0004` itself states that grant-based gating is not the boundary, so
denying inherited privileges would flag a legitimate baseline while proving
nothing about the trigger path.

## 0005 — helper EXECUTE grant + hardened trigger path

`fn.f0005_trigger_path` pins `search_path=pg_catalog` on
`wallet_activity_set_owner`; `fn.f0005_helper_invoker` pins
`search_path=pg_catalog` on the helper.
`sec.owner_can_call_helper` — the trigger function's **owner** must hold EXECUTE
on the helper **by ACL** (owner identity, an explicit `X` entry, or a PUBLIC `X`
entry). This is read from `proacl` directly because `has_function_privilege()`
returns TRUE for a superuser owner regardless of the ACL — the exact case `0005`
says masks the defect.
`sec.authenticator_direct_ok` — no ACL entry naming `authenticator` on the four
tables.

## Drift — asserted in every state

| Flag | Assertion |
|---|---|
| `tbl.no_extra_tables` | no ordinary table in `public` outside the four |
| `tbl.no_extra_kinds` | no sequence / view / matview / foreign / partitioned relation |
| `col.no_extra_cols` | no column on the four tables outside the 43 expected |
| `con.no_extra_con` | no constraint on the four tables outside the 15 expected |
| `idx.no_extra_idx` | no index on the four tables outside the 11 expected |
| `pol.no_extra_pol` | no policy on the four tables outside the 8 expected |
| `trg.no_extra_trg` | no non-internal trigger on the four tables outside the 3 expected |
| `fn.no_extra_fn` | no other function in `public`, excluding extension members and event-trigger functions |
| `fn.no_overloads` | no two `public` functions share a name |

These are **absences only**, so a genuinely clean target satisfies them and `S1`
stays reachable. They are intentionally strict: an unexpected object forces `S4`
rather than being ignored. If a real environment legitimately contains such an
object, the remedy is an explicitly reviewed exclusion — never a weaker
count-based check.

## Expected failure modes on the FIRST real run

Stated before the fact, so a first-run `S4` is not mistaken for a broken target:

1. `fn.no_extra_fn` — Supabase infrastructure functions in `public` that are
   neither extension members nor event-trigger functions. Remedy: enumerate them
   and add a reviewed exclusion.
2. `fn.f0005_trigger_path` / `fn.f0005_helper_invoker` — `proconfig` rendering
   (`search_path=pg_catalog`) is an assumption.
3. `col.defs0000_ok` / `col.defs0001_ok` — `pg_get_expr` default rendering
   (`'usd'::text`, `'[]'::jsonb`, `'{}'::text[]`).
4. `pol.*` predicate matching — `pg_get_expr` rendering of `auth.uid()`.
5. `sec.owner_can_call_helper` — `aclitem` text form (`grantee=X/grantor`).
6. `trg.t0000_ok` / `trg.t0001_ok` — the `tgtype` bitmask constants (7/19/23).

Each of these fails **closed** (S4, never S3), so a first-run surprise costs an
investigation, not a bad migration. Correct the assertion or the exclusion, bump
the classifier, and re-verify — which re-closes the apply gate automatically.
