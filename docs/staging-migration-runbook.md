# CADELYT Staging Migration Runbook — migrations `0000`–`0005`

**Status: NOT EXECUTED.** This is a plan. Nothing in this document has been run,
and no migration has been applied to any environment.

**Scope:** apply `drizzle/migrations/0000_migration.sql` … `0005_..._search_path.sql`
to a **dedicated staging** database, then verify.

**Read first:** [`wallet-activity-migration.md`](./wallet-activity-migration.md) —
the incident this runbook resolves.

> ### Command-scope labels used throughout
>
> Every command block is tagged. Respect the tag:
>
> | Tag | Meaning |
> |---|---|
> | `[LOCAL]` | Read-only inspection of files in this repository. No database contact. Safe anywhere. |
> | `[STAGING]` | Connects to the **staging** database only. Requires the staging authorization gate (§2a). |
> | `[PRODUCTION]` | Connects to a production database. **Out of scope for this runbook.** Requires the separate production gate (§10). |
>
> **This runbook contains no `[PRODUCTION]` commands.** Any command labelled
> `[STAGING]` run against production is a policy violation, not a technical error.

---

## 0. TL;DR for the approver

| Question | Answer |
|---|---|
| Is there a staging environment today? | **No.** One environment only (§1). |
| Can this be run now? | **No.** Staging must first be created and allow-listed (§2, §2a). |
| Are the migrations safe in order? | **Yes, on a fresh DB with Supabase auth objects present.** Verified (§3). |
| Are they re-runnable? | **No.** 15 non-idempotent statements (§3.3). |
| Can a mis-targeted run be stopped automatically? | **Yes** — the identity gate (§2a) and state gate (§4.0) are fail-closed. |
| Blast radius if wrong | Non-idempotent DDL aborts mid-file; with `--single-transaction` per file, that file rolls back. Cross-file state is **not** atomic (§5). Mitigated by verified backup + restore rehearsal (§7). |

---

## 1. Existing environment topology — VERIFIED

Findings from repository inspection (no secrets printed):

| Fact | Evidence |
|---|---|
| Only **one** environment is configured | `.env` contains exactly 6 vars, all one set: `SUPABASE_PROJECT_ID`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_URL` + `VITE_` copies |
| **No staging/dev/prod variable names anywhere** | Repo-wide search for `STAGING`, `_DEV_`, `SUPABASE_URL_` returned nothing |
| `.env.example` matches `.env` names exactly | Same 6 names; no staged variants |
| The app targets a **Lovable Cloud** backend | `SUPABASE_URL` host corresponds to project ref `a36ca7e6-…` (README Lovable project) |
| `supabase/config.toml` names a **different** project id | `project_id = "ealerzuwxjlvknxjhxkq"` — does **not** equal the Lovable project ref |
| No Supabase CLI wiring | No `supabase/migrations/`, no CLI dependency, no `supabase/functions/`; `config.toml` is a single line |
| Drizzle tracks only `0000` | `_journal.json` has 1 entry; `drizzle/schema.ts` is intentionally blank |

> **Note on the two identifiers.** `SUPABASE_PROJECT_ID` (`.env`) **does** equal
> `config.toml`'s `project_id` (`ealerzuwxjlvknxjhxkq`), but **neither** equals the
> Lovable project ref `a36ca7e6-…` embedded in the runtime hostname. Whether
> `ealerzuwxjlvknxjhxkq` is a customer-owned Supabase project and
> `a36ca7e6-…` the Lovable/hosting project is **NOT verified** and must be
> confirmed by an operator in the Lovable/Supabase dashboards before use.

**Conclusion:** there is no existing staging environment, and no repo-side
mechanism that could create one.

---

## 2. Supported way to obtain a staging database

The repository documents **no** staging provisioning path. The only
project-supported surfaces are:

1. **Lovable project** (`README.md`, `AGENTS.md`) — the connected editor/project
   for `a36ca7e6-…`. Lovable Cloud is the managed backend.
2. **Supabase project id `ealerzuwxjlvknxjhxkq`** (`supabase/config.toml`) — the
   identifier the repo carries.

Because neither is a documented staging procedure, **creating staging is an
out-of-band, authorization-required action** (§9). Two supported-shaped options,
both **unauthorized to perform here**:

- **Option A — Supabase project / branch:** create a separate Supabase project or
  branch for staging, owned by the same org as `ealerzuwxjlvknxjhxkq`.
- **Option B — Lovable-managed environment:** request a staging instance through
  Lovable Cloud.

**Either way the receiving database must be Supabase-provisioned**, because
`0000` requires the `auth` schema and `auth.uid()`, which are **not** created by
any migration (verified in §3.1).

---

## 2a. Staging identity gate (FAIL-CLOSED — required before any write)

No `[STAGING]` command may run until this gate passes.

### 2a.1 Use a dedicated staging variable — never a fallback

This repository defines **`LOVABLE_DB_MIGRATION_URL`** for `drizzle.config.ts`.
That variable is **not** a staging variable and **must not** be used as one.

- Use an explicitly named, separately configured variable, e.g.
  `CADELYT_STAGING_DATABASE_URL` / `CADELYT_STAGING_PG_SERVICE`.
- **Never** fall back: `psql "${CADELYT_STAGING_DATABASE_URL:-$LOVABLE_DB_MIGRATION_URL}"`
  is **forbidden**. A silent fallback to the production URL is the exact failure
  this gate exists to prevent.
- If the variable is unset or empty, **STOP**. Do not substitute another value.

```bash
# [LOCAL] Read-only. Asserts the staging variable exists and is NOT the
# production migration variable. Prints no connection string.
if [ -z "${CADELYT_STAGING_DATABASE_URL:-}" ] && [ -z "${CADELYT_STAGING_PG_SERVICE:-}" ]; then
  echo "STOP: no staging connection configured (CADELYT_STAGING_DATABASE_URL / *_PG_SERVICE unset)"; exit 1
fi
if [ -n "${CADELYT_STAGING_DATABASE_URL:-}" ] && \
   [ "${CADELYT_STAGING_DATABASE_URL}" = "${LOVABLE_DB_MIGRATION_URL:-}" ]; then
  echo "STOP: staging variable is identical to LOVABLE_DB_MIGRATION_URL"; exit 1
fi
echo "OK: a dedicated staging connection is configured"
```

### 2a.2 Allow-list the target host and project — do not invent identifiers

**This repository does not contain a staging hostname or project id, and this
runbook deliberately does not invent one.** The operator must supply the real
values from the provisioned staging environment (§9 step 2).

```bash
# [LOCAL] Compare the staging target against YOUR allow-list. No secrets printed.
#   CADELYT_STAGING_ALLOWED_HOSTS  e.g. "<set-by-operator>:<port>"  (comma-separated)
#   CADELYT_STAGING_ALLOWED_DBNAMS e.g. "<set-by-operator>"        (comma-separated)
#   CADELYT_STAGING_ALLOWED_PROJECT (optional) expected project ref
: "${CADELYT_STAGING_ALLOWED_HOSTS:?STOP: operator must set the allowed staging host list}"
: "${CADELYT_STAGING_ALLOWED_DBNAMS:?STOP: operator must set the allowed staging database name list}"
```

**STOP if** any of the following is true — each is disqualifying:

1. Either allow-list is unset or empty.
2. The staging host:port is **not** an exact member of `CADELYT_STAGING_ALLOWED_HOSTS`.
3. The staging service's `dbname` is **not** an exact member of
   `CADELYT_STAGING_ALLOWED_DBNAMS`, or the service section has no `dbname`.
   A valid-looking database name on an allow-listed host is still the wrong
   database: `host:port` alone cannot distinguish two databases in one cluster.
4. The staging host equals the host of `LOVABLE_DB_MIGRATION_URL` or of
   `SUPABASE_URL` (i.e. it points at the current production backend).
5. A project identifier is expected and does not match the live project.

> **Do not infer staging-ness.** A database is staging only because it is on the
> allow-list, not because its name contains "staging", not because it is empty,
> and not because someone said so.

### 2a.3 Verify identity from *inside* the target (without printing secrets)

```sql
-- [STAGING] Read-only. Safe to paste into a ticket: no credentials, no host.
select
  current_database()                        as database_name,
  current_user                              as connected_role,
  coalesce(inet_server_addr()::text, '<unix-socket-or-pooler>') as server_addr,
  (select count(*) from pg_namespace where nspname = 'auth')    as has_auth_schema,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'auth' and p.proname = 'uid')             as has_auth_uid,
  version()                                 as server_version;
```

**Interpretation:** `server_addr` must match the allow-listed staging address
(accounting for poolers, where it may be a socket address — in that case rely on
the separate `[LOCAL]` URL comparison in §2a.2). `has_auth_schema` and
`has_auth_uid` must both be **1**; if either is 0, STOP (§4 P2).

**STOP if** the operator cannot positively state which environment this is.
An unverifiable target is treated as production.

### 2a.4 Record the gate result

Write to the migration ticket: the allow-listed host:port (not the URL), the
`database_name`, `connected_role`, `server_addr`, and the timestamp. This record
is the evidence artifact referenced by the production gate (§10).

---

## 2b. Credential handling (do not expose secrets)

Password-bearing URLs in a command's **arguments** are visible to other local
users via the process table (`ps`, `/proc/<pid>/cmdline`) and may be captured by
audit tooling. Shell history is a separate exposure. Avoid both.

**Preferred — a protected PostgreSQL service file (no password on the command line):**

```bash
# [LOCAL] Create a service definition once. Keep it OUT of the repository.
#   ~/.pg_service.conf   (chmod 600)
#     [cadel_staging]
#     host=<staging-host> port=<port> dbname=postgres user=<role>
#     sslmode=require
#   Password lives ONLY in ~/.pgpass (chmod 600), matched by host:port:db:user
export PGSERVICEFILE="$HOME/.pg_service.conf"
```

**Alternative — `PGPASSFILE` with `psql` connection *parameters*:**

```bash
# [STAGING] Parameters, not a URL. The password is read from ~/.pgpass, never argv.
export PGPASSFILE="$HOME/.pgpass"          # chmod 600, mode enforced by libpq
psql "service=cadel_staging" -v ON_ERROR_STOP=1 -1 -f "$MIGRATION_FILE"
```

**Rules:**

- Never paste a connection string into a shell, a ticket, a chat, or a log.
- Never `echo` the connection variable, and never `psql "$URL"` in a shared shell.
- Prefer `service=` / `PGPASSFILE`; if a URL is unavoidable, read it from a
  protected file rather than typing it inline.
- libpq refuses to use a `~/.pgpass` that is group/world-readable; keep
  `chmod 600`. Treat a permissions warning as a STOP condition.
- This runbook deliberately prints **no** connection strings.

---

## 3. Migration analysis — VERIFIED

Verified by dry-applying all six migrations in order, with `ON_ERROR_STOP=1`,
inside a **disposable scratch database** in the existing isolated container
(since dropped). No application database was touched.

### 3.1 Prerequisites (mandatory, per-database)

| Prerequisite | Why | Where it comes from |
|---|---|---|
| schema `auth` | `0000:33` policy calls `auth.uid()` | Supabase provisioning |
| `auth.uid()` | `0000`, `0001`, `0003`–`0005` | Supabase provisioning |
| roles `anon`, `authenticated`, `service_role` | every GRANT/policy | cluster-wide; present in the image |
| `gen_random_uuid()` | `0000:36`, `0001:14` | `pgcrypto`/core |

**Verified failure:** in a bare `CREATE DATABASE` (roles present, `auth` absent),
`0000_migration.sql` aborts at **line 33**:

```
ERROR:  schema "auth" does not exist
```

`auth` is **per-database**; it existed in the container's `postgres` DB but not in
the fresh one. On Supabase staging it is provisioned automatically — that is the
chief reason this must run against a Supabase-provisioned database.

### 3.2 Verified sequential result

| Migration | Exit | Objects |
|---|---|---|
| `0000_migration.sql` | **0** | `plans`, `subscriptions`, `tracked_wallets`; 2 triggers; 3 functions; 6 policies |
| `0001_wallet_activity.sql` | **0** | `wallet_activity`; 3 indexes; owner trigger; 2 policies |
| `0002_wallet_activity_repair_attempts.sql` | **0** | `attempts` + CHECK + partial index |
| `0003_harden_wallet_limit_and_owner_guard.sql` | **0** | 3 functions + grants/revokes |
| `0004_harden_service_role_trust_boundary.sql` | **0** | `is_trusted_writer_session`; re-authored trigger |
| `0005_fix_trigger_helper_execute_and_search_path.sql` | **0** | helper EXECUTE grant; `search_path` hardened |

Resulting state: 4 tables (all `rowsecurity = true`), 8 policies, 7 functions,
14 columns on `wallet_activity`, 3 triggers.

**Order is mandatory.** `0001` → needs `tracked_wallets` (`0000`).
`0002` → needs `wallet_activity` (`0001`). `0003`/`0004`/`0005` → need functions
from `0000`/`0001`/`0003`/`0004`. Applying `0003`–`0005` alone fails
(verified: `function public.touch_updated_at() does not exist`).

### 3.3 Non-idempotent statements — DO NOT blind-rerun

**Total: 15 non-idempotent statements** across three files (`0003`, `0004`, and
`0005` contain none).

| Migration | Count | Statements (line numbers) |
|---|---|---|
| `0000` | **7** | `create table plans` (1), `insert into plans` (16), `create table subscriptions` (20), `create table tracked_wallets` (35), `create index on tracked_wallets(address)` (54), `create trigger tracked_wallets_limit` (78), `create trigger tracked_wallets_touch` (83) |
| `0001` | **5** | `create table wallet_activity` (13), `create index wallet_activity_wallet_time_idx` (60), `create index wallet_activity_user_time_idx` (64), `create index wallet_activity_signature_idx` (67), `create trigger wallet_activity_owner` (91) |
| `0002` | **3** | `add column attempts` (24), `add constraint wallet_activity_attempts_non_negative` (29), `create index wallet_activity_repair_candidates_idx` (34) |
| `0003` / `0004` / `0005` | **0** | functions only (`create or replace`), grants/revokes (`revoke`/`grant` are idempotent) |

**Idempotent:** all 12 `create or replace function` statements, plus every
`grant`/`revoke`.

`0000:16` re-inserts the `free`/`pro` plan rows — re-running would
duplicate-key or overwrite plan data.

> **Note on grants.** `grant`/`revoke` are re-runnable, but re-running `0003`
> would **re-apply its `revoke ... from service_role`** lines. Those are
> immediately followed by the intended `grant`s, so the end state is correct —
> but the intermediate state briefly removes EXECUTE from `service_role`. Do not
> run `0003` against a database that is actively serving traffic.

---

## 4. Pre-flight checks (MANDATORY — all read-only)

Run every check. **Any unexpected result = STOP** (§8).

### 4.0 State-classification gate — REQUIRED BEFORE ANY WRITE

Complete §2a (identity) first, then classify the database into **exactly one** of
four states. **The classification decides what, if anything, may be applied.**

| State | Definition | Permitted action |
|---|---|---|
| **S1 — CLEAN** | No `0000`–`0005` objects present at all; all prerequisites (§4 P2) satisfied | Apply `0000` → `0005` in order (§5) |
| **S2 — BASELINE `0000` VERIFIED** | **Every** `0000` object from §4.2 is present and correct; **none** of the `0001`+ objects are present | Apply `0001` → `0005` in order (§5) |
| **S3 — FULLY MIGRATED** | **Every** object in §4.2 for **all** of `0000`–`0005` is present and correct | **Apply nothing.** Go to §6 verification only |
| **S4 — PARTIAL / INCONSISTENT / UNKNOWN** | Anything else — including any object that no migration creates, any missing object within a migration that is otherwise present, or any doubt | **STOP.** Investigate per §4.3. Do **not** apply |

**Fail-closed rules (mandatory):**

1. **Default to STOP.** If a database cannot be positively placed in S1, S2, or
   S3, it is **S4**. Uncertainty is not a licence to proceed.
2. **Never infer `0000` is absent because the journal lacks an entry.**
   `drizzle/migrations/meta/_journal.json` currently lists only `0000`, and it is
   a *repository artifact* — it says nothing reliable about any live database.
   Determine state **only** from the §4.2 inventory queries run against the target.
3. **Never infer `0000` is present because the journal lists it.** Same reason, in
   reverse: `0000` may be journalled but unapplied, or applied but unjournalled.
4. **Never blindly re-run `0000`.** It is non-idempotent (§3.3) and will abort.
5. **Only an explicitly approved gap may be applied.** The gap must be written on
   the migration ticket and re-verified immediately before running §5.

### 4.1 Prerequisite checks (P1–P2)

Confirm the target is **staging** (see §2a), then verify prerequisites.

```sql
-- [STAGING] P1  Database identity (no credentials, no host, safe to record)
select
  current_database()                        as database_name,
  current_user                              as connected_role,
  coalesce(inet_server_addr()::text, '<unix-socket-or-pooler>') as server_addr,
  version()                                 as server_version;
-- NOTE: inet_server_addr() is NULL for unix-socket/console/pooler connections.
```
**Expect:** an identity matching the §2a allow-list. **STOP if** the operator
cannot state which environment this is, or it is not on the allow-list.

```sql
-- [STAGING] P2  Supabase auth prerequisites
select nspname from pg_namespace where nspname in ('auth','public','extensions');
select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'auth' and p.proname in ('uid','role');
select proname from pg_proc where proname = 'gen_random_uuid';
select rolname from pg_roles
 where rolname in ('anon','authenticated','service_role','authenticator');
```
**Expect:** `auth` present; `uid` present; `gen_random_uuid` present; all four
roles present. **STOP if** `auth` or `auth.uid()` is missing — `0000` will abort
(verified: `ERROR: schema "auth" does not exist` at `0000:33`).

```sql
-- [STAGING] P2b  Client-role access to the auth schema (affects §6.2 harness)
select r.rolname,
       has_schema_privilege(r.rolname, 'auth', 'USAGE')           as auth_usage,
       has_function_privilege(r.rolname, 'auth.uid()', 'EXECUTE') as auth_uid_exec
  from (values ('anon'),('authenticated'),('service_role'),('authenticator')) r(rolname);
```
**Record this.** A missing `authenticator` USAGE grant causes §6.2 check 1 to
fail for harness reasons, not migration reasons (§6.2 pitfalls).

### 4.2 Expected-object inventory (compare ACTUAL against EXPECTED)

Run the following against the target and compare **row by row** with the expected
values below. This is the authoritative basis for §4.0 classification.

```sql
-- [STAGING] P3  Tables + RLS enabled
select tablename, rowsecurity from pg_tables where schemaname='public' order by 1;

-- [STAGING] P4  Columns on wallet_activity
select column_name, data_type, is_nullable, column_default
  from information_schema.columns
 where table_schema='public' and table_name='wallet_activity'
 order by ordinal_position;

-- [STAGING] P5  CONSTRAINTS (primary keys, unique, foreign keys, checks)
select conrelid::regclass::text as table_name,
       conname, contype, pg_get_constraintdef(oid) as definition
  from pg_constraint
 where connamespace = 'public'::regnamespace
 order by 1, 2;

-- [STAGING] P6  INDEXES
select tablename, indexname, indexdef
  from pg_indexes where schemaname='public' order by tablename, indexname;

-- [STAGING] P7  POLICIES
select tablename, policyname, cmd, roles::text, qual, with_check
  from pg_policies where schemaname='public' order by tablename, policyname;

-- [STAGING] P8  FUNCTIONS: owner, SECURITY DEFINER, search_path, ACL
select p.proname,
       pg_get_userbyid(p.proowner) as owner,
       p.prosecdef                 as security_definer,
       coalesce(array_to_string(p.proconfig, ','), '<unset>') as config,
       coalesce(p.proacl::text, '<default>')                  as acl
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname='public' order by 1;

-- [STAGING] P9  TRIGGERS
select c.relname as table_name, t.tgname, t.tgenabled
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname='public' and not t.tgisinternal order by 1,2;

-- [STAGING] P10  TABLE grants held by client roles
select table_name, grantee,
       string_agg(privilege_type, ',' order by privilege_type) as privs
  from information_schema.role_table_grants
 where table_schema='public' and grantee in ('anon','authenticated','service_role')
 group by 1,2 order by 1,2;

-- [STAGING] P11  FUNCTION EXECUTE grants for the trust boundary
select r.rolname as role, p.proname,
       has_function_privilege(r.rolname, p.oid, 'EXECUTE') as can_execute
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  cross join (values ('anon'),('authenticated'),('service_role'),('authenticator')) r(rolname)
 where n.nspname='public'
   and p.proname in ('user_wallet_limit','current_wallet_limit',
                     'service_user_wallet_limit','is_trusted_writer_session',
                     'enforce_wallet_limit','touch_updated_at','wallet_activity_set_owner')
 order by 2, 1;

-- [STAGING] P12  Drift detector: any object that NO migration creates
select c.relname as object_name, 'table' as kind
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind='r'
   and c.relname not in ('plans','subscriptions','tracked_wallets','wallet_activity')
union all
select p.proname, 'function'
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public'
   and p.proname not in ('user_wallet_limit','enforce_wallet_limit','touch_updated_at',
                         'wallet_activity_set_owner','service_user_wallet_limit',
                         'current_wallet_limit','is_trusted_writer_session')
order by 1;
-- ANY row here is DRIFT -> state S4 -> STOP.
```

#### Expected inventory — `0000_migration.sql`

| Kind | Expected |
|---|---|
| Tables | `plans`, `subscriptions`, `tracked_wallets` (all `rowsecurity = true`) |
| `plans` columns | `id` (text PK), `name`, `price_cents`, `currency`, `wallet_limit`, `alert_history_days`, `features` (jsonb), `sort_order` |
| `subscriptions` columns | `user_id` (uuid PK), `plan_id`, `status`, `provider`, `provider_subscription_id`, `current_period_end`, `environment`, `updated_at` |
| `tracked_wallets` columns | `id` (uuid PK), `user_id`, `address`, `label`, `tags`, `notes`, `is_paused`, `checkpoint_signature`, `checkpoint_at`, `last_synced_at`, `sync_status`, `created_at`, `updated_at` |
| Constraints | `plans_pkey`, `subscriptions_pkey`, `tracked_wallets_pkey`, `subscriptions_plan_id_fkey`, `tracked_wallets_user_id_address_key` (unique), `address_format`, `label_len`, `notes_len` (checks) |
| Indexes | `plans_pkey`, `subscriptions_pkey`, `tracked_wallets_pkey`, `tracked_wallets_user_id_address_key`, plus the unnamed index on `tracked_wallets(address)` (expect `tracked_wallets_address_idx`) |
| Policies | `plans readable` (SELECT, anon+authenticated), `own subscription` (SELECT, authenticated), `own wallets select/insert/update/delete` (authenticated) |
| Functions | `user_wallet_limit(uuid)`, `enforce_wallet_limit()`, `touch_updated_at()` — owner **`supabase_admin`**, `search_path=public`; first two SECURITY DEFINER, `touch_updated_at` is not |
| Triggers | `tracked_wallets_limit` (BEFORE INSERT), `tracked_wallets_touch` (BEFORE UPDATE) |
| Grants | `plans`: SELECT→anon+authenticated, ALL→service_role · `subscriptions`: SELECT→authenticated, ALL→service_role · `tracked_wallets`: SELECT/INSERT/UPDATE/DELETE→authenticated, ALL→service_role |

#### Expected inventory — `0001_wallet_activity.sql`

| Kind | Expected |
|---|---|
| Tables | `wallet_activity` (`rowsecurity = true`) |
| Columns (13) | `id` (uuid PK), `wallet_id`, `user_id`, `address`, `signature`, `slot`, `block_time`, `status`, `fee_lamports`, `classification`, `token_deltas` (jsonb), `source_host`, `created_at` |
| Constraints | `wallet_activity_pkey`, `wallet_activity_wallet_id_fkey` (→ `tracked_wallets(id)`, **ON DELETE CASCADE**), `wallet_activity_unique_tx` (unique `(wallet_id, signature)`), `wallet_activity_status_check`, `wallet_activity_classification_check`, `wallet_activity_signature_len` |
| Indexes | `wallet_activity_pkey`, `wallet_activity_wallet_time_idx`, `wallet_activity_user_time_idx`, `wallet_activity_signature_idx`, plus the unique index backing `wallet_activity_unique_tx` |
| Policies | `own activity select` (SELECT, authenticated), `own activity insert` (INSERT, authenticated). **No UPDATE/DELETE policy** (append-only by design) |
| Functions | `wallet_activity_set_owner()` — owner `supabase_admin`, SECURITY DEFINER, `search_path=public` |
| Triggers | `wallet_activity_owner` (BEFORE INSERT OR UPDATE) |
| Grants | SELECT, INSERT → authenticated · ALL → service_role. **No UPDATE/DELETE to authenticated** |

#### Expected inventory — `0002_wallet_activity_repair_attempts.sql`

| Kind | Expected |
|---|---|
| Columns | **+1** → `attempts` (`smallint`, NOT NULL, default `0`) → **14 total** |
| Constraints | **+1** → `wallet_activity_attempts_non_negative` (CHECK `attempts >= 0`) |
| Indexes | **+1** → `wallet_activity_repair_candidates_idx` (partial: `status='unknown' AND fee_lamports IS NULL AND attempts < 3`) |
| Policies / Functions / Triggers / Grants | **unchanged** |

#### Expected inventory — `0003`, `0004`, `0005` (no new tables, no new indexes)

| Kind | After `0003` | After `0004` | After `0005` |
|---|---|---|---|
| Functions added | `service_user_wallet_limit(uuid)`, `current_wallet_limit()` | `is_trusted_writer_session()` | — |
| Function owners | all `supabase_admin` | all `supabase_admin` | all `supabase_admin` |
| `wallet_activity_set_owner` (P8) | re-authored, `search_path=public` | re-authored, `search_path=public` | **`search_path=pg_catalog`** |
| `is_trusted_writer_session` (P8) | — | SECURITY **INVOKER**, `search_path=pg_catalog` | unchanged |
| Function EXECUTE (P11) | `current_wallet_limit`, `user_wallet_limit` → **authenticated only**; `service_user_wallet_limit`, `enforce_wallet_limit`, `touch_updated_at`, `wallet_activity_set_owner` → **service_role only** | + `is_trusted_writer_session` → **no client role** | + helper EXECUTE granted to the **trigger function's owner** |
| `PUBLIC` EXECUTE (P8 ACL) | must be absent | must be absent | must be absent |

### 4.3 Partial / inconsistent / unknown state (S4) — STOP and investigate

**Do not re-run any migration file.** Non-idempotent DDL will abort or, worse,
half-apply.

Diagnose with P3–P12, then classify honestly:

| Observation | Correct action |
|---|---|
| All `0000` objects verified (incl. constraints/indexes/triggers/policies); **no** `0001`+ objects | **S2** — apply only `0001`–`0005` |
| All `0000`+`0001` objects verified; no `0002`+ objects | Apply only `0002`–`0005` |
| All `0000`–`0002` verified; no `0003`+ objects | Apply only `0003`–`0005` |
| A table exists but its constraints **or** indexes **or** triggers **or** policies are missing | **STOP** — mid-file partial application. Restore the verified backup (§7) and restart from a known state |
| Any P12 row (object not created by any migration) | **STOP** — out-of-band drift; escalate |
| A function whose `search_path` / `prosecdef` / ACL matches neither the pre- nor post-`0005` expectation | **STOP** — do **not** guess which version is newer |

**Drift-detector scope (P12 / `classify.sql`) — what it does NOT detect:**
`classify.sql` flags extra **tables** and extra **functions** in `public`. It
does **not** detect extra sequences, views, materialized views, or types. If you
need full coverage, extend the `relkind` filter; until then treat P3–P12 as the
authoritative surface and do not assume `public` contains only expected objects.

**Prefer the provider's own snapshot/PITR** (Supabase dashboard) as the primary
rollback, with the `pg_dump` above as an independent, rehearsal-verified copy.

**Because `psql -f` is not transactional across statements by default**, a
mid-file failure can leave partial state. §5 uses `--single-transaction` per file
to make *each file* atomic, which removes the commonest cause — but the
**sequence of files is not atomic**, so S4 can still arise between files. Prefer
restoring the verified backup (§7) over surgical repair.

---

## 5. Apply (requires authorization — see §9)

**Preconditions:** §2a gate passed, §5.0 classifier verification gate satisfied,
§4.0 state classified, state is **S1** or **S2** with an explicitly approved gap,
and §7 backup + rehearsal completed.

> **The apply step is now enforced by a script, not by comments.**
> Use [`scripts/staging/migrate.sh`](../../scripts/staging/migrate.sh). It
> performs the §2a identity gate, runs the read-only classifier
> (`scripts/staging/lib/classify.sql`), and derives the gap **from the verified
> state**: `S1` → starts at `0000`; `S2` → starts at `0001`; `S3` → applies
> nothing; `S4` → refuses every path. It will not start at `0000` unless the
> state is `S1`, and will not start at `0001` unless the state is `S2`.
>
> ```bash
> # [LOCAL] Review only: runs every gate, writes nothing.
> bash scripts/staging/migrate.sh --dry-run
> ```

### 5.0 Classifier verification gate (DEFAULT CLOSED — blocks every apply)

`scripts/staging/lib/classify.sql` has **never been executed against a real
PostgreSQL**. Static inspection cannot establish whether its catalogue queries
are correct, so an `S1`/`S2` verdict from an unverified classifier is not
evidence of anything. The apply path is therefore **closed** until the operator
records independent evidence that *this exact revision* ran against a real
server:

```bash
# [STAGING] Step 1 — run the classifier for the first time and READ ITS OUTPUT.
#   --dry-run writes nothing and is the sanctioned way to obtain the evidence.
bash scripts/staging/migrate.sh --dry-run
# -> prints "state=S1|S2|S3|S4" and either the plan or a STOP.

# Step 2 — record the evidence (only after confirming the state is correct).
#   The digest is of the FILE THAT WILL RUN, so it must match the classifier
#   actually in use. Any later edit to classify.sql re-closes the gate.
CADELYT_CLASSIFIER_VERIFIED_SHA256="<sha256 of lib/classify.sql>"
CADELYT_CLASSIFIER_VERIFIED_PG="<server_version observed, e.g. 15.19>"
CADELYT_CLASSIFIER_VERIFIED_AT="<YYYY-MM-DD>"
CADELYT_CLASSIFIER_VERIFIED_BY="<operator or CI identity>"
```

Rules, all fail-closed:

1. The digest must equal the SHA-256 of the classifier file **in use** — a
   boolean such as `true` is not accepted, and there is **no S1/S2 exception**.
2. All four values must be present, and `_AT` must be `YYYY-MM-DD`.
3. If no `sha256sum`/`shasum`/`openssl` is available, the apply path refuses.
4. This gate guards **only** the apply path; `--dry-run` stays available so the
   first verification run is possible at all.
5. A closed gate applies **nothing** — no migration file reaches `psql`.

> **Do not treat "the script exited 0 in --dry-run" as verification of the
> classifier.** The first authorized run is where its correctness is decided
> (see `scripts/staging/README.md` for the residual limitations).

```bash
# [STAGING] Parameters (not a URL) so the password never reaches argv.
# Requires PGSERVICEFILE/PGPASSFILE per §2b. `service=` is the pg service NAME.
set -euo pipefail
MIGRATION_DIR="drizzle/migrations"
apply() {   # apply <file>
  echo "== applying $1"
  psql "service=cadel_staging" -v ON_ERROR_STOP=1 --single-transaction -f "$MIGRATION_DIR/$1"
}
# S1 (clean): all six, in order.  S2 (baseline 0000 verified): start at 0001.
# Do NOT invoke these by hand — run migrate.sh, which decides between them.
apply 0000_migration.sql
apply 0001_wallet_activity.sql
apply 0002_wallet_activity_repair_attempts.sql
apply 0003_harden_wallet_limit_and_owner_guard.sql
apply 0004_harden_service_role_trust_boundary.sql
apply 0005_fix_trigger_helper_execute_and_search_path.sql

# [STAGING] Make PostgREST expose the new relation.
psql "service=cadel_staging" -c "notify pgrst, 'reload schema';"
```

### 5.1 `--single-transaction` compatibility (STATIC INSPECTION ONLY — NOT EXECUTED)

Each migration was **statically inspected** (read, not run) for constructs that
cannot execute inside a transaction block: `CREATE INDEX CONCURRENTLY`, `VACUUM`,
`CREATE DATABASE`, `ALTER TYPE ... ADD VALUE`, `REINDEX CONCURRENTLY`, top-level
`BEGIN`/`COMMIT`/`ROLLBACK`, and top-level `NOTIFY`.

| File | `--single-transaction` safe? | Basis |
|---|---|---|
| `0000_migration.sql` | **Yes** | static: DDL/DML only; `begin` occurrences are inside PL/pgSQL bodies |
| `0001_wallet_activity.sql` | **Yes** | static: same |
| `0002_wallet_activity_repair_attempts.sql` | **Yes** | static: `ADD COLUMN`/`ADD CONSTRAINT`/`CREATE INDEX` are transactional |
| `0003_harden_wallet_limit_and_owner_guard.sql` | **Yes** | static: `CREATE OR REPLACE FUNCTION`, `GRANT`/`REVOKE`, one `DO` block |
| `0004_harden_service_role_trust_boundary.sql` | **Yes** | static: same |
| `0005_fix_trigger_helper_execute_and_search_path.sql` | **Yes** | static: same |

**Static result:** no top-level `BEGIN;`/`COMMIT;`/`ROLLBACK;`, no `NOTIFY`
outside PL/pgSQL, and no concurrent-index or `VACUUM` construct in any file.

> **This is an inspection of file text, not a successful execution.** No
> migration has been run. Treat the table as a hypothesis to confirm on staging.

> **`--single-transaction` makes ONE FILE atomic — not the sequence.**
> If `0003` succeeds and `0004` fails, `0003`'s changes are **already committed**
> and remain in place. There is no cross-file rollback. Re-check state (§4.0)
> after any failure rather than assuming the database is untouched.

Keep `-v ON_ERROR_STOP=1` in all cases: it aborts the client on the first error.
Combined with `--single-transaction` it also rolls that file back.

### 5.2 Rules

- Apply **only** the resolvable, approved gap identified in §4.0/§4.3.
- **Never** edit the migration files, and never run `0000` unless state is S1.
- **Never** run `drizzle-kit push` / `generate` (§11).
- `supabase db push` is **not** usable here — there is no `supabase/migrations/`
  directory and it cannot apply `drizzle/migrations/*.sql`.
- Do **not** run `0003` against a database actively serving traffic (brief
  EXECUTE revocation on `service_role`, §3.3 note).

---

## 6. Post-migration checks

### 6.1 PostgREST visibility (read-only, secret-safe)

```bash
# [STAGING] Expect wallet_activity to appear in the exposed relations.
# The apikey here is a PUBLISHABLE key (public by design), not a secret.
curl -s "$STAGING_SUPABASE_URL/rest/v1/" -H "apikey: $STAGING_PUBLISHABLE_KEY" \
  | jq -r '.paths | keys[]' | sort

# [STAGING] Expect 200 — NOT 404 PGRST205
curl -s -o /dev/null -w '%{http_code}\n' \
  "$STAGING_SUPABASE_URL/rest/v1/wallet_activity?select=id&limit=1" \
  -H "apikey: $STAGING_PUBLISHABLE_KEY"

# [STAGING] Columns the app selects must all resolve
curl -s "$STAGING_SUPABASE_URL/rest/v1/wallet_activity?select=id,signature,slot,block_time,status,fee_lamports,classification,token_deltas,created_at&limit=1" \
  -H "apikey: $STAGING_PUBLISHABLE_KEY"
```
**Expect** `200` and `wallet_activity` listed. A `200` with `[]` is a **pass** for
visibility (the relation exists; the caller simply owns no rows). **STOP if**
still `PGRST205` — re-issue the `notify`, then escalate.

Also confirm the column-level contract explicitly:

```bash
# [STAGING] Selecting a NON-EXISTENT column must fail (proves the check is real).
curl -s -o /dev/null -w '%{http_code}\n' \
  "$STAGING_SUPABASE_URL/rest/v1/wallet_activity?select=definitely_not_a_column&limit=1" \
  -H "apikey: $STAGING_PUBLISHABLE_KEY"   # expect 400, not 200
```

### 6.2 Functional and security checks — as a REAL non-superuser session

**Required test roles.** These checks must run in a session that is genuinely
unprivileged. A superuser session is trusted *by design* (§6.2 pitfalls) and
**cannot** prove client enforcement.

| Purpose | Role/session required |
|---|---|
| Client-path tests (rows 1–7) | A **real non-superuser login** whose `session_user` is **not** a superuser — e.g. the PostgREST login role over TCP. Never `supabase_admin`, never a `SET ROLE` from a superuser session. |
| Trusted-path test (row 8) | `service_role` reached **without** a JWT, i.e. `session_user = service_role` or a superuser connection that did `SET ROLE service_role`. |
| Assertion bookkeeping | Any role that can write the results table, or record output externally. |

```bash
# [STAGING] Non-superuser client session (password via ~/.pgpass, not argv)
psql "service=cadel_staging_client" -v ON_ERROR_STOP=0
```

> **Why `ON_ERROR_STOP=0` here (but `=1` in migrate.sh).**
> This is a *manual test harness*: a failing assertion is the thing being
> observed, so the session must continue after an error to record the outcome and
> the affected row count. A migration is the opposite — it must abort on the first
> error — so `migrate.sh` uses `ON_ERROR_STOP=1`. Do not "harmonise" these.

| # | Property | Required role | Action | Expected | STOP if |
|---|---|---|---|---|---|
| 1 | **Functional**: owner write | authenticated (non-superuser) | A inserts into A's wallet, claims `sub`=A | Insert succeeds; row visible to A only | Any error, or row visible to B |
| 2 | **RLS read isolation** | authenticated | A selects all `wallet_activity` | Only A's rows; **0** rows where `user_id`=B | Any B row visible |
| 3 | **Cross-user write rejected (KF2)** | authenticated | A inserts into B's wallet | `WALLET_NOT_OWNED` (**P0003**) | Insert succeeds, **or any other SQLSTATE** |
| 4 | **Forged service-role GUC rejected (KF2/`0004`/`0005`)** | authenticated | `set_config('role','service_role',true)` then insert into B's wallet | `WALLET_NOT_OWNED` (**P0003**) | Insert succeeds, **or any other SQLSTATE** |
| 5 | **KF1: self-only wallet limit (`0003`)** | authenticated | `user_wallet_limit('<B uuid>')` & `user_wallet_limit('<A uuid>')` & `user_wallet_limit(NULL)` | B's id → **NULL**; A's own id → A's limit (non-NULL); `NULL` arg → A's own limit | B's limit returned — **KF1 regressed** |
| 6 | **KF1: no privileged lookup** | authenticated | `select public.service_user_wallet_limit('<any uuid>')` | **`42501` permission denied for function** | Any value returned |
| 7 | **KF1: anon denied both entry points** | anon | `user_wallet_limit(...)`, `current_wallet_limit()` | **`42501`** for both | Any value returned |
| 8 | **Legitimate trusted write (KF2b preserved)** | service_role, no JWT | Insert into B's wallet | Succeeds; stored `user_id` derived as **B** | Blocked |

> **Rows 3 and 4 — the expected error is `P0003` and nothing else.**
> The owner trigger is `BEFORE INSERT`, so it raises `P0003` *before* the RLS
> `WITH CHECK` would produce `42501`. Therefore:
>
> | Observed | Verdict |
> |---|---|
> | `P0003 WALLET_NOT_OWNED` | **PASS** — the owner check is enforcing |
> | Insert succeeded | **FAIL** — no enforcement |
> | `42501` | **FAIL / INCONCLUSIVE** — this is a grant or pure-RLS denial, **not** the owner check |
> | Any other SQLSTATE (e.g. `P0002`) | **FAIL / INCONCLUSIVE** — wrong mechanism entirely |
>
> A `42501` here can also indicate a **broken deploy** (the trigger's owner cannot
> EXECUTE `is_trusted_writer_session()`, so *every* insert fails). Never record it
> as a security pass.

> **Row 5 — B's UUID is a TEST FIXTURE, not something the caller retrieves.**
> The `authenticated` caller cannot read B's `tracked_wallets` row (RLS
> `own wallets select`), so B's UUID must be supplied by the operator as a
> pre-seeded constant. Do not "look it up" as A — that would itself be a failure.

**Static properties — compare with `--single-transaction`-independent queries**
(these are the `0005`/`0003`/`0004` structural guarantees; run in any role):

| # | Property | Query basis | Expected | STOP if |
|---|---|---|---|---|
| 9 | **Trust-boundary `search_path` hardened (`0005`)** | P8 `config` for `wallet_activity_set_owner` and `is_trusted_writer_session` | both **`search_path=pg_catalog`** | either reads `search_path=public` or `<unset>` |
| 10 | **Function owner (`0005`)** | P8 `owner` for all 7 functions | **`supabase_admin`** (or the documented owner) | unexpected owner |
| 11 | **Helper not client-executable (`0004`)** | P11 for `is_trusted_writer_session` | `anon`, `authenticated`, `service_role`, `authenticator` → **all false** | any `true` |
| 12 | **Trigger owner can execute the helper (`0005`)** | compare owner of `wallet_activity_set_owner` vs EXECUTE on `is_trusted_writer_session` | owner holds EXECUTE | owner lacks it — every insert will fail `42501` |
| 13 | **No `PUBLIC` EXECUTE anywhere (`0003`)** | P8 `acl` text for all functions | no `=X/` entry | any `=X/` |
| 14 | **Append-only preserved (`0001`)** | P7 for `wallet_activity` | SELECT + INSERT policies only; **no UPDATE/DELETE** | an UPDATE/DELETE policy exists |
| 15 | **Legacy DEFAULT-PRIVILEGE grants (`0003`)** | P10 for `wallet_activity` | `authenticated` holds **SELECT, INSERT** only (no UPDATE/DELETE) | UPDATE/DELETE present |

**Two harness pitfalls — both verified, both cause false failures:**

- **JWT claim names differ by auth implementation.** This image's `auth.uid()`
  reads `request.jwt.claim.sub` (**singular**), while
  `supabase/rls-test/01_auth_shim.sql` reads `request.jwt.claims` (**plural
  JSON**). Set **both**, or confirm which staging uses.
- **`authenticator` may lack `USAGE` on schema `auth`** (check P2b). If check 1
  fails with `permission denied for schema auth`, that is the **harness**, not the
  migration — fix the grant or use a different non-superuser login before
  concluding anything.

> **These checks have NOT been executed.** They are specified, not verified.
> Rows 1–8 require an authorized disposable/staging environment. Do not mark them
> passed on the strength of this document.

Deeper coverage: run the repository's own suite (`supabase/rls-test/`) **only**
after staging exists, and never point it at production. That suite's own
`README` documents its isolated-image limits.

---

## 7. Verified backup and restore rehearsal (required before migration)

**Neither a dump file nor `pg_restore --list` proves a backup is recoverable.**
`--list` reads only the archive's table of contents; it cannot detect truncated
data, a failed dump, version mismatch, or a restore that later errors. A restore
**rehearsal** is mandatory.

### 7.1 Take the backup (fail-fast)

```bash
# [STAGING] Read from staging; write locally. Password via PGSERVICEFILE/PGPASSFILE.
set -euo pipefail
DUMP="cadel_staging_pre_$(date -u +%Y%m%dT%H%M%SZ).dump"

# `-Fc` custom format. Capture the exit status explicitly: a failed dump must
# not be mistaken for a good one.
if ! pg_dump "service=cadel_staging" --no-owner --no-privileges -Fc -f "$DUMP"; then
  echo "STOP: pg_dump failed; no backup exists"; exit 1
fi

# Non-empty, and a valid archive header (`-l` on a truncated file fails).
[ -s "$DUMP" ] || { echo "STOP: dump is empty"; exit 1; }
pg_restore --list "$DUMP" >/dev/null || { echo "STOP: dump is not a readable archive"; exit 1; }
echo "backup written: $DUMP ($(wc -c < "$DUMP") bytes)"
```

### 7.2 Restore rehearsal into a disposable database

**The rehearsal database must be verified as disposable before anything is
dropped.** Never point `DROP DATABASE` at an unverified name.

```bash
# [STAGING] 1) Identify the rehearsal target and CONFIRM it is disposable.
#    Rehearsal target must be a fresh database you just created for this purpose,
#    whose name is on your allow-list. Do NOT reuse a staging/production name.
: "${CADELYT_REHEARSAL_DB:?STOP: set the rehearsal database name explicitly}"
: "${CADELYT_REHEARSAL_ALLOWED:?STOP: set the allow-list of disposable rehearsal names}"

case ",${CADELYT_REHEARSAL_ALLOWED}," in
  *",${CADELYT_REHEARSAL_DB},") : ;;                       # allow-listed
  *) echo "STOP: '${CADELYT_REHEARSAL_DB}' is not on the rehearsal allow-list"; exit 1 ;;
esac
case "${CADELYT_REHEARSAL_DB}" in
  *staging*|*prod*|*production*|postgres)
     echo "STOP: rehearsal name looks non-disposable: ${CADELYT_REHEARSAL_DB}"; exit 1 ;;
esac

# [STAGING] 2) Create it, restore into it, and verify.
psql "service=cadel_staging" -v ON_ERROR_STOP=1 -c "create database ${CADELYT_REHEARSAL_DB}"
pg_restore --no-owner --no-privileges --exit-on-error \
  -d "service=cadel_staging dbname=${CADELYT_REHEARSAL_DB}" "$DUMP"
```

### 7.3 Post-restore schema and data checks

```sql
-- [STAGING] Run against the REHEARSAL database. Expect the SAME state you
-- observed on the source in §4.2 (this is the comparison that proves the backup).
--   * object counts: tables, constraints, indexes, policies, functions, triggers
select 'tables'     as kind, count(*) from pg_tables     where schemaname='public'
union all select 'constraints', count(*) from pg_constraint where connamespace='public'::regnamespace
union all select 'indexes',     count(*) from pg_indexes    where schemaname='public'
union all select 'policies',    count(*) from pg_policies   where schemaname='public'
union all select 'functions',   count(*) from pg_proc p join pg_namespace n
                                   on n.oid=p.pronamespace where n.nspname='public'
union all select 'triggers',    count(*) from pg_trigger t join pg_class c on c.oid=t.tgrelid
                                   join pg_namespace n on n.oid=c.relnamespace
                                  where n.nspname='public' and not t.tgisinternal
order by 1;

-- Row counts for the tables that hold user data (compare with the source).
select 'tracked_wallets' as t, count(*) from public.tracked_wallets
union all select 'wallet_activity', count(*) from public.wallet_activity
union all select 'subscriptions',   count(*) from public.subscriptions
union all select 'plans',           count(*) from public.plans
order by 1;
```

**Acceptance:** object counts match the source, and row counts match the source
(or differ only by writes made after the dump — which there should be none, since
the backup is taken immediately before migration). **Any mismatch = STOP**: the
backup is not proven.

### 7.4 Cleanup — only after identity is verified

**Now enforced by a script:** [`scripts/staging/cleanup_rehearsal.sh`](../../scripts/staging/cleanup_rehearsal.sh).
It applies `set -euo pipefail`, requires every variable (via `:?`), rejects
missing/empty/inconsistent/unapproved names, and performs a **fresh** identity
check immediately before the drop.

```bash
# [STAGING] Guarded drop. Re-verifies the staging target and the rehearsal
# allow-list AT THE POINT OF THE DROP — it does not trust an earlier check.
# Required vars (all fail-closed via :?):
#   CADELYT_REHEARSAL_DB, CADELYT_REHEARSAL_ALLOWED,
#   CADELYT_STAGING_PG_SERVICE, CADELYT_STAGING_ALLOWED_HOSTS,
#   CADELYT_STAGING_ALLOWED_DBNAMS, PGSERVICEFILE
bash scripts/staging/cleanup_rehearsal.sh --dry-run   # review first
```

**Fail-closed conditions (each refuses the drop):**

1. `CADELYT_REHEARSAL_DB` or `CADELYT_REHEARSAL_ALLOWED` unset or empty.
2. The name contains characters outside `[A-Za-z0-9_]`.
3. The name contains `staging`, `prod`, `production`, `live`, or is `postgres`.
4. The name is **not an exact member** of `CADELYT_REHEARSAL_ALLOWED`.
5. `CADELYT_STAGING_PG_SERVICE`, `CADELYT_STAGING_ALLOWED_HOSTS`,
   `CADELYT_STAGING_ALLOWED_DBNAMS`, or `PGSERVICEFILE` is unset/empty/missing.
6. The staging service's `host:port` is not on the host allow-list, or its
   `dbname` is not on the dbname allow-list.
7. `CADELYT_STAGING_PG_SERVICE` is a URL rather than a service name.
8. The staging host equals the host of `LOVABLE_DB_MIGRATION_URL` or of
   `SUPABASE_URL`. Same guard as `migrate.sh`: a rehearsal DROP must not accept a
   weaker target check than the migration driver.

> **Rehearsal status: NOT EXECUTED.** The commands above are specified, not run.
> Do not report the backup as verified until §7.2–§7.3 have actually passed in an
> authorized disposable environment.

**Forward-only rollback SQL** — use only if a snapshot restore is impossible.

| Migration | Rollback |
|---|---|
| `0005` / `0004` / `0003` | Restore the prior `create or replace function` bodies |
| `0002` | `alter table public.wallet_activity drop column if exists attempts;` |
| `0001` | `drop table if exists public.wallet_activity;` |
| `0000` | `drop table if exists public.tracked_wallets, public.subscriptions, public.plans;` |

**Ordering:** roll back newest-first. Grants changed by `0003`–`0005` are **not**
restored by dropping objects, so a snapshot restore is the reliable option.

---

## 7a. Stop conditions — halt and escalate on ANY of these

1. §2a identity gate fails: no dedicated staging variable, target host not on the
   allow-list, or the host equals the production backend.
2. §2a P1 cannot positively identify the target as **staging** (unknown ⇒ treat as production).
3. **§5.0 classifier verification gate is closed** — the classifier has not been
   executed against a real server, or its digest no longer matches the file in
   use. This blocks *every* apply, including S1.
4. P2 fails: `auth` / `auth.uid()` / required roles missing.
5. State is **S4** (partial, inconsistent, or unknown) — including any P12 drift row.
6. Any P8/P10/P11 value differs from the §4.2 expected inventory.
7. Any migration exits non-zero.
8. The §7 backup or restore rehearsal is not proven (§7.3 mismatch).
9. PostgREST still returns `PGRST205` after `reload schema`.
10. Any §6.2 check hits its "STOP if" condition.

**On any stop:** do not continue, do not improvise, do not re-run a migration
file. Capture the observed output, compare with §4.2, and escalate. Restore from
the verified backup if a write has already occurred.

---

## 8. Known gaps and limitations

- **`_journal.json` tracks only `0000`.** It is a repository artifact and is
  **not** evidence of live database state (§4.0 rules 2–3). `drizzle-kit` will
  never apply `0001`+. Fixing this requires a separately reviewed plan (§11).
- **`supabase db push` is not applicable** — there is no `supabase/migrations/`
  directory, so the CLI cannot see these files.
- **`0002` leaves a deliberate blocker:** no UPDATE policy or column grant for
  `attempts`, so a repair pass writing that column is still denied. Unchanged
  security posture, not a migration defect.
- **Supabase Cloud specifics are unverified:** actual `pg_auth_members` contents,
  `pg_hba.conf` / login roles, and the `authenticator` schema grant were measured
  only in the isolated image, never on Cloud (see P2b).
- **PostgREST / JWT / connection pooling** behaviour is not exercised by the
  isolated suite.
- **The isolated suite is not a substitute for staging verification.** Its README
  documents its own limits.
- **All §6 and §7 commands are specified but NOT executed** in this repository
  change. Nothing here constitutes a passed test or a proven backup.

---

## 9. Staging authorization gate (steps requiring approval)

**None of these were performed.** Each needs an explicit operator decision.

1. **Create the staging database** — a separate Supabase project/branch, or a
   Lovable-managed environment (§2, Option A or B).
2. **Confirm the identifier topology** — whether `ealerzuwxjlvknxjhxkq`
   (`.env` / `config.toml`) and Lovable project `a36ca7e6-…` are the same backend
   or two different ones (§1 note). This determines which database is which.
3. **Provision staging credentials** — stored **outside** the repo via
   `PGSERVICEFILE`/`PGPASSFILE` (§2b). Do **not** modify `.env`.
4. **Set the staging allow-lists** (`CADELYT_STAGING_ALLOWED_HOSTS` and
   `CADELYT_STAGING_ALLOWED_DBNAMS`, and the project ref if applicable) and the
   rehearsal allow-list (§2a.2, §7.2).
5. **Run §2a/§4 pre-flight** against staging and record the state classification.
6. **Take the §7 backup and complete the restore rehearsal** (§7.2–§7.3), and
   record the evidence.
7. **Apply §5**, one file at a time, halting on any failure.
8. **Run §6 checks** and record the results, including the `NOT EXECUTED` caveat
   until they have actually run.
9. **Decide on journal bookkeeping** (§11) — a separate, reviewed plan.
10. **Decide whether production receives the same treatment** — see §10.

> **Authorization boundary.** Steps 1–4 are infrastructure/credential actions
> outside this repository. Steps 5–8 modify a database. None may be performed
> without explicit approval, and none were performed here.

---

## 10. Production authorization gate (separate and stricter)

Production is **out of scope** for this runbook. If production is ever considered:

| Requirement | Detail |
|---|---|
| **Separate approver** | A named approver who is **not** the operator who ran staging. Staging approval does not transfer. |
| **Staging verification evidence artifact** | A recorded, dated artifact from §2a.4 + §4.0 classification + §6 results + §7 rehearsal evidence, from an environment that actually completed the run. **Without it, production is refused.** |
| **Its own pre-flight** | §2a and §4 re-run against production; the state classification will differ. |
| **Its own backup + rehearsal** | §7 repeated against production, with a production-appropriate retention policy. |
| **Change window & rollback owner** | Named rollback owner and a defined window. |
| **No reuse of staging credentials or service names** | `service=cadel_staging` must never be used against production. |

**This runbook intentionally contains no `[PRODUCTION]` commands.**

---

## 11. Migration bookkeeping remains UNRESOLVED

`drizzle/migrations/meta/_journal.json` lists only `0000`, and
`drizzle/schema.ts` is intentionally blank. **This is not fixed by this runbook,
and must not be fixed casually.**

**Explicitly prohibited without a separately reviewed, verified plan:**

- Running `drizzle-kit generate` — it can emit new migration files and rewrite
  `_journal.json`/snapshot metadata, potentially **marking unapplied SQL as
  applied** and colliding with the existing hand-written `0001`–`0005`.
- Running `drizzle-kit push` — it applies schema state directly and bypasses the
  migration files entirely.
- Hand-editing `_journal.json` to add entries — that would **falsely record
  `0001`–`0005` as applied** on any database that has not actually run them.

**Correct posture:** applying migrations manually leaves the journal knowingly
inaccurate. Record that fact in the migration ticket. Reconciling the journal is
a **separate change** requiring: a written plan, a verified state inventory of
every target database, and its own review. Until then, treat the journal as
advisory-only and never as evidence of database state (§4.0 rules 2–3).




