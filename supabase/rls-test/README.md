# CADELYT — Isolated RLS Test Harness

A **disposable, local-only** PostgreSQL environment for validating the security
model of `public.wallet_activity` and `public.tracked_wallets`.

> ✅ **The suite has been executed against the isolated database.** All stages
> exited `0` with `ON_ERROR_STOP=1`. See **Runtime result (verified)** below for
> exact counts, the known-finding outcomes, and the stated limits of this result.
> This is an isolated-image result, **not** a security certification and **not**
> proof of Supabase Cloud equivalence.

---

## ⚠️ Read this first — two things that will silently invalidate results

### 1. `psql` is REQUIRED

The files use psql meta-commands (`\echo`). They will **not** run through a
generic SQL client. Always invoke them with `psql`.

### 2. `set_config` scope — the bug this harness now avoids

`set_config(name, value, is_local => TRUE)` applies **only for the current
transaction**. psql sends each statement as its own implicit transaction, so a
transaction-local role/claim setting **reverts immediately** and the next
statement would run as the connected superuser — which **bypasses RLS entirely**,
making every assertion meaningless.

This harness therefore uses **`is_local => FALSE` (session scope)** and calls
`test.reset_context()` between cases. It deliberately does **not** wrap the suite
in a single transaction, because fixtures and the intentional cascade/delete
tests must persist.

`test.assert_role_authenticated()` / `test.assert_role_anon()` are called before
every RLS assertion and **raise** if the effective role is wrong. A wrong role is
a hard failure, not a warning.

---

## Files

| File | Purpose |
|---|---|
| `00_prereq_check.sql` | Inspects the image: roles, `auth` schema, `auth.uid()`, `gen_random_uuid()` |
| `01_auth_shim.sql` | **Conditional** `auth.uid()` fallback; records itself as a shim |
| `02_test_helpers.sql` | Auth contexts, role guards, assertion primitives, fixture seeding, summary |
| `04_helper_grants.sql` | Reviews/tightens helper-schema privileges; prints the grant evidence |
| `03_fixtures.sql` | Seeds and verifies fixtures; independently runnable |
| `10_test_isolation.sql` | T1–T14: cross-user isolation, forged ids, no-claims, JWT edge cases |
| `20_test_constraints.sql` | T20–T26: duplicates, `attempts`, limits, cascade |
| `30_test_known_findings.sql` | KF1/KF2 with truthful outcome reporting, then the summary |
| `40_test_hardening.sql` | H1–H8: regression tests for migrations `0003` + `0004` (KF1/KF2 + trust boundary) |
| `41_test_service_role_boundary_client.sql` | Real **non-superuser** forgery probe (run only via the script below) |
| `run_client_boundary.sh` | Opens a separate `authenticator` TCP session, runs 41, records PASS/FAIL/UNVERIFIED |

### Required run order for a fully verified result

`40_test_hardening.sql` re-seeds fixtures at start and its cascade test deletes
wallet `bbbb…`, so run the client probe **after seeding and before/after 40**:

```
03_fixtures  →  run_client_boundary.sh  →  40_test_hardening.sql  →  run_client_boundary.sh
```

`H8d` records the client verdict. If the runner has not been executed, `H8d`
records `unverified` and is marked **FAILED** — an unrun client test can never
look green. The runner distinguishes three non-PASS states:

| Runner output | Meaning |
|---|---|
| `PASS` | non-superuser session, forgery reached `service_role`, write rejected with `P0003` **owner check**, no leak, owner control succeeded |
| `BROKEN DEPLOY` | the legitimate owner control FAILED — a blocked write here proves nothing (this is the F1 signature) |
| `UNVERIFIED: fixtures missing` | `P0002 WALLET_NOT_FOUND`; re-seed, no verdict |
| `UNVERIFIED: … SUPERUSER` | the probe could not establish a genuine non-superuser session |

Each of `03`, `10`, `20`, `30` calls `test.begin_file()`, which resets results
**and re-seeds fixtures**, so **every file is independently runnable and
repeatable** without accumulating duplicates.

---

## Isolation guarantees

- Binds **`127.0.0.1:55432` only**. Port 5432 is deliberately avoided — a host
  PostgreSQL already listens there.
- Throwaway password (`cadelyt_local_disposable_pw`). Not a secret.
- Fresh named volume, destroyed by `down -v`.
- Migrations mounted **read-only** at `/migrations`.
- No `.env`, no `SUPABASE_*`, no `SOLANA_RPC_URL`, no production credentials.

---

## Image tag — uncertainty recorded

| Tag | Status |
|---|---|
| `supabase/postgres:15.8.1.085` | ❌ **Could not be verified as published** |
| `supabase/postgres:15.19.0.004` | ✅ Verified present (pinned in `compose.yml`) |
| `supabase/postgres:17.11.0.004` | ✅ Verified present |

Confirm any other tag before use:
```bash
docker manifest inspect supabase/postgres:15.8.1.085
```

---

## `auth.uid()` — verification, not assumption

Every policy here calls `auth.uid()` (`0000:33,58-61`; `0001:84,102,109,112`).

Verified from the official Supabase init script: it **creates** the roles
`anon`, `authenticated`, `service_role` (`service_role` has `bypassrls`) but
**does not create** the `auth` schema or `auth.uid()`.

`00_prereq_check.sql` therefore **reports** the state and prints a verdict:
- `auth.uid() PRESENT` → skip `01_auth_shim.sql`.
- `auth.uid() ABSENT` → run `01_auth_shim.sql` before the migrations.

If the shim is used, `01_auth_shim.sql` marks `auth_uid_source = 'shim'` and
`test.summary()` prints:

> results were produced against a request.jwt.claims **SHIM**, not real Supabase auth.

Report such results as **shim-validated** only. **A shim that differs subtly from
the real function validates the shim, not the platform.**

---

## Setup

```bash
# 0. Validate the compose file WITHOUT starting anything
docker compose -f supabase/rls-test/compose.yml config --quiet

# 1. Start the disposable database (loopback only)
docker compose -f supabase/rls-test/compose.yml up -d
docker compose -f supabase/rls-test/compose.yml ps   # wait for healthy
```

### Apply in this exact order

`ON_ERROR_STOP=1` ensures a failed step is never silently skipped.

> **Connect as `supabase_admin`.** The pinned image declares its own bootstrap
> role; `-U postgres` is unreliable before/while the entrypoint creates that
> superuser. Verified working: `psql -U supabase_admin -d postgres`.

```bash
# Check prerequisites BEFORE changing anything
docker exec -i cadelyt-rls-test psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 \
  < supabase/rls-test/00_prereq_check.sql

# CONDITIONAL: only if the verdict said auth.uid() is ABSENT
docker exec -i cadelyt-rls-test psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 \
  < supabase/rls-test/01_auth_shim.sql

# Migrations — order is mandatory
docker exec -i cadelyt-rls-test psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 \
  -f /migrations/0000_migration.sql
docker exec -i cadelyt-rls-test psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 \
  -f /migrations/0001_wallet_activity.sql
docker exec -i cadelyt-rls-test psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 \
  -f /migrations/0002_wallet_activity_repair_attempts.sql
```

> Note the exact filenames. `0000_wallet_activity.sql` **does not exist** —
> `0000` is `0000_migration.sql`.

---

## Running the suite

Every file is independently runnable. Recommended order:

```bash
# Run 04_helper_grants after 02 to tighten helper-schema privileges.
for f in 02_test_helpers 04_helper_grants 03_fixtures 10_test_isolation \
         20_test_constraints 30_test_known_findings; do
  echo "--- $f ---"
  docker exec -i cadelyt-rls-test psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 \
    < "supabase/rls-test/$f.sql" || exit 1
done
```

Expected summary shape (values from the verified run):

```
=========================================================
 CADELYT RLS TEST SUMMARY
 assertions: total=1  passed=1  failed=0
 known findings: total=3  REPRODUCED=2  other=1
 auth.uid() source: present
=========================================================

KNOWN FINDINGS (these are NOT security passes):
  [REPRODUCED - VULNERABLE] KF1: user_wallet_limit() discloses ...
  [REPRODUCED - VULNERABLE] KF2: Trigger ownership guard is skipped ...
  [no longer reproduced]    KF2b: Service-role insert blocked by ...

All 1 assertions passed.
2 known finding(s) remain REPRODUCED and require a decision.
```

(`30_test_known_findings.sql` re-seeds via `test.begin_file()`, so its summary
shows only its own single assertion — the 30 and 14 counts are reported by
`10` and `20` respectively.)

**A run is a PASS only if `test.summary()` raises no exception** (it raises when
`failed > 0`, so `psql` exits non-zero). **A reproduced known finding is NOT a
pass** — it is reported separately and requires a decision.

---

## Runtime result (verified)

Environment: container `cadelyt-rls-test`, volume `cadelyt_rls_test_data`,
image `supabase/postgres:15.19.0.004` (PostgreSQL 15.19). Migrations `0000`,
`0001`, `0002` applied. `auth.uid()` came from the **image** (not the shim), so
`auth_uid_source = present`. Every stage ran with `--set ON_ERROR_STOP=1` and
only after the preceding stage exited `0`.

| Stage | Assertions | Failed | Exit |
|---|---|---|---|
| `10_test_isolation.sql` | 30 | 0 | 0 |
| `20_test_constraints.sql` | 14 | 0 | 0 |
| `30_test_known_findings.sql` | 1 (+ 3 known findings) | 0 | 0 |

Role guards: `test.assert_role_authenticated()` ran 16× and
`test.assert_role_anon()` 1× in `10`; **0** guard failures, **0** wrong-SQLSTATE
failures, **0** `ERROR:` lines in the whole run.

Constraints/cascade (T20–T26, 14/14): duplicate `(wallet_id, signature)`,
signature-scope, `attempts` default/CHECK, status CHECK, signature length, missing
wallet `P0002`, free-plan limit `P0001`, and FK `ON DELETE CASCADE` all pass.

Known findings (reported separately from ordinary passes):

| ID | Outcome | Note |
|---|---|---|
| KF1 | **reproduced** | `user_wallet_limit(B)` returns `3` to user A (LOW sensitivity) |
| KF2 | **reproduced** | 0001:84 uses `auth.uid() is not null`; safety rests on the 0001:108 with-check |
| KF2b | **not_reproduced** | the deployed trigger permits `service_role` inserts (null-uid path) |

**Image-specific default grants (important):** this image grants `arwdDxt` to
`anon`/`authenticated` on all `public` tables via default privileges. Statements
that execute successfully *as anon* (`SELECT`, filtered `UPDATE`/`DELETE`) are
therefore permitted and filtered by **RLS**, not blocked by GRANT. Any conclusion
drawn from `42501` would depend on the image's grants; the corrected tests
consequently avoid that dependence. On Supabase Cloud the same default privileges
apply, so the corrected reasoning holds there too — but this has **not** been
executed against Cloud.

**Known gaps vs Supabase Cloud (not tested here):** PostgREST/`authenticator`
role-switching, real JWT/JWKS verification, connection pooling, the server
functions in `src/lib/activity.functions.ts`, and any Auth-service behaviour. The
result is a trustworthy, repeatable **isolated runtime** result only.

---

## How expected denial is distinguished from a real failure

`test.expect_denied(case, desc, sql, expected_sqlstate)`:

| Situation | Recorded |
|---|---|
| Statement **succeeded** when it should have failed | ❌ **FAILED** |
| Failed with the **exact expected SQLSTATE** | ✅ **PASSED** |
| Failed with a **different** SQLSTATE | ❌ **FAILED** (with both codes) |

This matters: an earlier version passed on *any* recognized error, so a test
could "pass" for an unrelated reason (e.g. a typo raising `42703`).

**Expected SQLSTATEs used** (derived from the actual SQL, not guessed):

| SQLSTATE | Meaning | Used for |
|---|---|---|
| `42501` | insufficient_privilege | INSERT with no matching policy (T10c, T11c) |
| `23505` | unique_violation | `0001:50` duplicate signature (T20a) |
| `23514` | check_violation | `0001:53`, `0001:56`, `0002:29` (T21b, T22, T23) |
| `P0001` | WALLET_LIMIT_REACHED | `0000:74` plan limit (T25b) |
| `P0002` | WALLET_NOT_FOUND | `0001:77` missing wallet (T24) |
| `P0003` | WALLET_NOT_OWNED / sentinel | `0001:85` cross-user (T4, T9) |

### ⚠️ Why RLS-filtered UPDATE/DELETE must NOT expect `42501`

An earlier revision asserted `42501` for T5, T11a, T11b, T12a and T12b. That was
wrong on this image and would be wrong on Supabase Cloud too, because the image
installs database **default privileges** granting `arwdDxt` (SELECT/INSERT/
UPDATE/DELETE/TRUNCATE/…) to `anon` and `authenticated` on every table created in
`public`. The migrations' narrower `grant select, insert` lines do **not** remove
those broader grants.

Consequently an `UPDATE`/`DELETE`/`SELECT` that RLS filters is **permitted by
GRANT** and simply affects **zero rows** — PostgreSQL does **not** raise. The
tests therefore assert the *security outcome*:

- **Cross-user UPDATE/DELETE (T5, T6, T7):** run as the *other* user and assert
  `GET DIAGNOSTICS row_count = 0`, plus that the protected row is unchanged.
- **Owner UPDATE/DELETE (T12a/T12b):** assert zero rows affected and the row
  survives (append-only), rather than a privilege error.
- **Anonymous SELECT (T11a/T11b):** assert **zero visible rows**, not an error.

`GET DIAGNOSTICS … row_count` is used deliberately instead of `FOUND`: inside a
`DO` block `FOUND` reflects the last statement in that PL/pgSQL frame and is not
reset by the exception handler's rollback, which previously produced misleading
evidence. `row_count` is read directly from the statement.

**Every cross-user test must run as the NON-owner.** T6/T7 previously ran as the
wallet's owner (left over from T5b), so the `UPDATE` legitimately matched a row
and the assertion proved nothing. Both now explicitly `test.as_user(A)` first,
guarded by `test.assert_role_authenticated()`.

---

## Review fixes — migration `0005`

A review of `0004` found two issues. `0005` corrects them; `0004` was left
unmodified because it is already applied.

### F1 (functional defect) — the DEFINER trigger had no EXECUTE grant on its helper

`wallet_activity_set_owner()` is `SECURITY DEFINER` and calls
`is_trusted_writer_session()`, which is `SECURITY INVOKER`. For an INVOKER callee,
EXECUTE is checked against the **definer**, so the trigger function's **owner**
must hold EXECUTE on the helper. `0004` never granted it.

It only worked because **both functions are owned by the superuser
`supabase_admin`**, and a superuser bypasses ACL checks — verified:
`has_function_privilege()` still returned `true` for the owner *after* a `REVOKE`.

Reproduced with a **non-superuser** owner (scratch probe, removed afterwards):

```
ERROR:  42501: permission denied for function probe_helper
CONTEXT:  SQL function "probe_definer" statement 1
LOCATION:  aclcheck_error, aclchk.c:3655
```

**Why it matters:** if ownership ever diverges (a non-superuser applies the
migration, or a restore changes ownership), **every** insert fails with 42501. A
test that only checks "the cross-user write was rejected" would read that as a
passing security control. That is the specific false-positive the new tests and
runner guard were added to prevent.

**Fix:** grant EXECUTE to whoever *currently owns* the trigger function (derived at
run time, so it survives ownership changes). No grant to `PUBLIC`, `anon`,
`authenticated`, `service_role` or `authenticator`.

### F2 (hardening) — `search_path = public` with an unqualified `auth.uid()`

The trigger used `search_path = public` and called `auth.uid()` unqualified, which
resolved only through the implicit `pg_catalog` search. Not exploitable here
(`authenticated` has no `CREATE` on `public`; a `pg_temp` shadow did not take
effect), but needlessly fragile inside a `SECURITY DEFINER` function.

**Fix:** `search_path = pg_catalog` with **every** object schema-qualified
(`auth.uid()`, `public.is_trusted_writer_session()`, `public.tracked_wallets`).
`0005` also preflights that the owner holds `USAGE` on `public`, `auth` and
`pg_catalog`, and aborts the migration otherwise.

### Unchanged by design

The `session_user`-based trust predicate, the owner check for ordinary
`authenticated` callers, and all role memberships.

### Post-`0005` function state

| Function | Owner | Mode | `search_path` | `authenticated` EXECUTE |
|---|---|---|---|---|
| `is_trusted_writer_session()` | `supabase_admin` | INVOKER | `pg_catalog` | no |
| `wallet_activity_set_owner()` | `supabase_admin` | DEFINER | `pg_catalog` | no (trigger only) |

---

## Service-role trust boundary — migration `0004`

### What was wrong in 0003

0003 decided trust with:

```sql
role_guc = 'service_role' AND service_role.rolbypassrls
```

The second conjunct is a **constant** (service_role always has `bypassrls`), so the
predicate reduced to *"is the `role` GUC the string `service_role`"* — a value any
session can set with `set_config('role', 'service_role', false)`.

### Why that was exploitable here (reproduced, not theoretical)

`pg_auth_members` lists `authenticator → service_role` (`admin_option = f`). On
PG15 that membership permits `SET ROLE`. `authenticator` is the PostgREST login
role, so it fronts ordinary clients.

Measured in a **real non-superuser session** (`psql -h 127.0.0.1 -U authenticator`,
`rolsuper = f`), inside `SET LOCAL ROLE authenticated`:

```
set_config('role','service_role') -> current_user = service_role
INSERT into another user's wallet -> SUCCEEDED   (leaked = 1 row)
```

Additional measured facts that constrained the fix:

| Observation | Consequence |
|---|---|
| A forged `SET ROLE` grants that role's **real** table privileges (client read a table granted only to `service_role`) | Grant gating alone is **not** a boundary |
| Inside `SECURITY DEFINER`, `current_user` is always the owner | Cannot read the caller from a definer function |
| A `SECURITY INVOKER` helper also reports the definer when called from a definer function | Helper indirection does **not** recover the caller |
| `session_user` stayed `authenticator` under forgery | `session_user` is the only stable discriminator |

### The fix

Trust is now bound to the **connection principal** (`session_user`), which
`SET ROLE` / `set_config('role', …)` cannot rewrite:

| Trusted when | Why it is safe |
|---|---|
| `session_user = 'service_role'` | the connection itself is the privileged role |
| `session_user` is a **superuser** and `role = 'service_role'` | cron / migrations / server jobs |
| `session_user` is a **superuser** and no `SET ROLE` | direct DBA / fixture seeding |

Everything else — including a `service_role` **forged** from `authenticator`,
`authenticated`, or `anon` — must present a non-NULL `auth.uid()` equal to the
wallet owner, else `P0003`.

### Evidence

`run_client_boundary.sh` opens a **separate non-superuser TCP connection** as
`authenticator` and runs `41_test_service_role_boundary_client.sql`. A/B tested:

| Deployed predicate | Real-client result |
|---|---|
| 0003 (GUC-based) | `blocked=f leaked=1` → **FAIL** (vulnerable) |
| 0004 (`session_user`) | `blocked=t leaked=0 state=P0003` → **PASS** |

The suite's `H8d` reads that verdict from `test.env_facts`. If the runner has not
been executed, `H8d` reports **`unverified`** and the suite never claims proof.
`H8c` is explicitly documented as **not** evidence: the suite runs as a superuser,
so a GUC forgery there is trusted by `session_user`, not by the GUC.

### Remaining limitations

- **Supabase Cloud is unverified.** This image's `authenticator → service_role`
  membership was measured here; Cloud's actual `pg_auth_members` contents were not
  observed. The 0004 design does not *depend* on that membership being absent, but
  the Cloud behaviour is untested.
- Cloud's `pg_hba.conf` (which role may log in, and with what method) was not
  inspected. The real-client test here relies on this image's
  `host all all 127.0.0.1/32 trust`.
- Not tested: PostgREST itself, real JWT/JWKS, connection pooling, or the server
  functions in `src/lib/activity.functions.ts`.

---

## Security hardening — migration `0003` (KF1 + KF2 fixed)

`drizzle/migrations/0003_harden_wallet_limit_and_owner_guard.sql` addresses both
reproduced findings. Historical migrations `0000`–`0002` are **not** edited.

### KF1 — cross-user plan-limit disclosure

**Root cause:** `user_wallet_limit(_user uuid)` is `SECURITY DEFINER`, trusted the
caller-supplied `_user` without comparing it to `auth.uid()`, and `EXECUTE` was
granted to `PUBLIC` by default. Any caller — including `anon` — could read any
user's limit.

**Fix (signature preserved, so no application change is required):**

| Function | Access | Behaviour |
|---|---|---|
| `current_wallet_limit()` | `authenticated` | Reads `auth.uid()`; no arguments to spoof |
| `user_wallet_limit(_user)` | `authenticated` | Back-compat; returns `NULL` unless `_user` is the caller (or `NULL`) |
| `service_user_wallet_limit(_user)` | `service_role` only | The privileged lookup; trigger enforcement uses this |

`EXECUTE` is revoked from `PUBLIC`, `anon` and `authenticated` on the privileged
function. Because this image's **default privileges** re-grant `EXECUTE` to
`anon`/`authenticated` at `CREATE FUNCTION` time, the migration revokes those
roles **explicitly** — revoking from `PUBLIC` alone is not sufficient.

### KF2 — inert trigger ownership guard

**Root cause:** `if auth.uid() is not null and owner <> auth.uid()` — the
`IS NOT NULL` short-circuit skipped the ownership comparison whenever no JWT identity
was present, so the trigger itself enforced nothing (only the RLS policy blocked it).

**Fix:** the trigger now authorizes the real actor and fails closed:

- **trusted:** `service_role` (the documented ingestion path, detected from the
  `role` SET ROLE target *and* corroborated by its `BYPASSRLS` attribute), or a
  direct superuser connection with no `SET ROLE` in effect (migrations/DBA/fixtures).
- **everyone else** (`authenticated`, `anon`, any other role): must present a
  non-NULL `auth.uid()` equal to the wallet owner, else `P0003`.
- `new.user_id` remains force-derived from the parent wallet.

**KF2b is not a bug.** `service_role` / cron / migrations legitimately write with
no JWT; that path is preserved and covered by H5 and by isolation case D.

### Files changed

- **Added** `drizzle/migrations/0003_harden_wallet_limit_and_owner_guard.sql`
- **Added** `supabase/rls-test/40_test_hardening.sql` (56 assertions)
- **Updated** `supabase/rls-test/10_test_isolation.sql` — T10c/T11c now expect
  `P0003` from the trigger instead of `42501` from the policy, because the trigger
  is now actually enforcing and runs first. Strictly stronger, not a weakened test.
- **Updated** `supabase/rls-test/30_test_known_findings.sql` — KF1/KF2 recorded as
  fixed with root cause and evidence pointers
- **Fixed** `supabase/rls-test/02_test_helpers.sql` — `test.summary()`'s failure-list
  query referenced `passed` unqualified and raised "column reference is ambiguous",
  which hid the real failure list
- No application code was changed (the dashboard RPC call is still valid).

### Verified result after 0003 (isolated runtime)

| Stage | Assertions | Failed | Exit |
|---|---|---|---|
| `10_test_isolation.sql` | 30 | 0 | 0 |
| `20_test_constraints.sql` | 14 | 0 | 0 |
| `30_test_known_findings.sql` | 1 | 0 | 0 |
| `40_test_hardening.sql` | 56 | 0 | 0 |

KF1 `not_reproduced`, KF2 `not_reproduced`, KF2b `not_reproduced` (preserved).

---

## Known findings (pinned, not ignored)

**KF1 — `user_wallet_limit()` cross-user disclosure.** `0000:63-68` is
`SECURITY DEFINER` and takes the user id as a **parameter**. Any authenticated
user can learn another user's plan limit. Sensitivity **LOW** (KF1b asserts wallet
*contents* do not leak). Fix **not applied**: read `auth.uid()` internally.

**KF2 — trigger guard inert when `auth.uid()` is NULL.** `0001:84` reads
`if auth.uid() is not null and owner <> auth.uid()`. Under any NULL-uid context
the guard is skipped. Intended for `service_role`; the risk is a misconfigured
*authenticated* connection. **T10a/T10b/T10c are the compensating evidence** —
do not remove the `with check` at `0001:108`. Verified outcome: **reproduced**
(the guard text still matches).

**KF2b — service-role insert in the HIGH-SEVERITY variant.** A variant of the
same trigger omitted the `auth.uid() is not null` condition entirely
(`if owner <> auth.uid()`), which makes `auth.uid() IS NULL` compare unequal to
`owner`, raising `P0003` **even for `service_role`** and breaking ingestion. It is
probed behaviourally as `service_role` and recorded `not_reproduced` against the
deployed version, because the deployed implementation permits the insert. The
probe keys off the malformed marker `new.user_id = owner` so it stays honest if
the implementation changes.

Recorded with outcome `reproduced` / `not_reproduced` / `errored` — never as an
ordinary pass.

---

## Cleanup

```bash
docker compose -f supabase/rls-test/compose.yml down -v
```

> 🔴 **`down -v` permanently deletes the disposable test database and volume.**
> All fixtures and results are unrecoverable. That is intentional.
> `-v` is required to remove the volume.

```bash
docker rmi supabase/postgres:15.19.0.004   # remove the image too
```

---

## Verified migration dependencies

```
0000_migration.sql       → plans, subscriptions, tracked_wallets
                           roles required: anon, authenticated, service_role
0001_wallet_activity.sql → depends on tracked_wallets(id)  [0001:17]
                           requires auth.uid()             [0001:84,102,109,112]
0002_..._repair_attempts → depends on wallet_activity      [0002:23,34]
```

Constraints fixtures must satisfy: `0000:49` base58 32–44 chars ·
`0000:52` unique(user_id,address) · `0001:50` unique(wallet_id,signature) ·
`0001:56` signature 32–128 · `0001:53` status enum · `0002:29` attempts >= 0.

`test.addr()` was validated to emit 44-char base58 strings satisfying `0000:49`,
and `test.assert_addr_valid()` re-checks at seed time.

---

## Scope limits — stated honestly

- Tests **database-level** security only, not the server functions in
  `src/lib/activity.functions.ts`.
- The SQL **has now been parsed and executed by PostgreSQL 15.19** in the isolated
  container (see *Runtime result (verified)*). That result does **not** certify
  security and does **not** prove equivalence with Supabase Cloud.
- **Design B is not implemented.** No repair function and no UPDATE *policy*
  exist. T12a/T12b assert the current append-only behaviour that Design B
  preserves — note that this image still grants UPDATE by default, so the
  enforcement is **RLS-only** (zero rows affected), not grant-based.
- No production system, `.env` value, or RPC endpoint is used or contacted.


