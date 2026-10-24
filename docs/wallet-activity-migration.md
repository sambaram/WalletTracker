# `wallet_activity` is missing from the deployed database (PGRST205)

## Symptom

- **Recent activity** shows **"Could not load activity."**
- Server logs repeat **`listWalletActivity PGRST205`**

PostgREST returns:

```json
404 {
  "code": "PGRST205",
  "message": "Could not find the table 'public.wallet_activity' in the schema cache"
}
```

## Root cause

**Not a stale schema cache.** The table genuinely does not exist in the database
the running app uses.

Migrations `0001`–`0005` exist as files in `drizzle/migrations/`, but they are
**not listed in `drizzle/migrations/meta/_journal.json`**, which contains only
`0000_migration`. `drizzle/schema.ts` also does not declare `wallet_activity`.
`drizzle-kit` applies only journaled migrations, so `0001` (which creates the
table) was never applied.

## Evidence (read-only, against the app's own endpoint)

| Check | Result |
|---|---|
| `GET /rest/v1/` (OpenAPI) | `plans`, `subscriptions`, `tracked_wallets`, `rpc` — **`wallet_activity` ABSENT** |
| `GET /rest/v1/wallet_activity?select=id&limit=1` | **404 `PGRST205`** |
| `GET /rest/v1/tracked_wallets?select=id&limit=1` | **200 OK** — same DB, same key |
| `drizzle/migrations/meta/_journal.json` | 1 entry: `0000_migration` |
| `drizzle/schema.ts` | no `wallet_activity` declaration |

`0000` is the only journaled migration **and** the only one reflected remotely
(`plans`, `subscriptions`, `tracked_wallets` all exist). That is the signature of
"migrations 0001+ were never applied", not of a cache problem.

Diagnosed causes ruled out:

| Hypothesis | Verdict |
|---|---|
| Stale PostgREST schema cache | **No** — the table is absent, not unknown. `NOTIFY pgrst, 'reload schema'` would not help. |
| Wrong environment | **No** — `SUPABASE_URL` and `VITE_SUPABASE_URL` are identical and reachable; other tables work. |
| Table/schema naming mismatch | **No** — code, types, and migration all say `public.wallet_activity`. |
| Application code bug | **No** — the client and query are correct; the relation is missing. |

## Read-only verification

> **Scope: `[PRODUCTION]`** when run against `$SUPABASE_URL` (the live backend).
> These commands are read-only, but they touch **production**. For staging use
> the runbook's §6.1 with a staging URL.

Run these before and after applying the migration. They only read.

```bash
# [PRODUCTION] 1. Which relations does PostgREST expose?
curl -s "$SUPABASE_URL/rest/v1/" -H "apikey: $SUPABASE_PUBLISHABLE_KEY" \
  | jq -r '.paths | keys[]' | sort

# [PRODUCTION] 2. Reproduce PGRST205 directly (expect 404 PGRST205 before the fix, 200 after)
curl -s -o /dev/null -w '%{http_code}\n' \
  "$SUPABASE_URL/rest/v1/wallet_activity?select=id&limit=1" \
  -H "apikey: $SUPABASE_PUBLISHABLE_KEY"

# [PRODUCTION] 3. Confirm the columns the app selects are all present
curl -s "$SUPABASE_URL/rest/v1/wallet_activity?select=id,signature,slot,block_time,status,fee_lamports,classification,token_deltas,created_at&limit=1" \
  -H "apikey: $SUPABASE_PUBLISHABLE_KEY"
```

The `apikey` here is the **publishable** key, which is public by design and safe
in a `curl` header. Note that an RLS-scoped read may return `200` with `[]` when
the caller owns no rows — `200` proves the relation exists, not that data exists.

Checks 1–2 above are the ones that actually confirm the fix. The `vitest` contract
test (`src/lib/activity-table-contract.test.ts`) covers only the repo-side half
offline — it cannot tell you whether the deployed database has the table.

## Applying the fix — READ THIS BEFORE RUNNING ANY COMMAND

> ⚠️ **`supabase db push` is NOT a supported method here.**
>
> This repository has **no `supabase/migrations/` directory** (verified: only
> `supabase/config.toml` and `supabase/rls-test/` exist). The Supabase CLI
> discovers migrations from `supabase/migrations/`, so `supabase db push` cannot
> see, and will not apply, `drizzle/migrations/*.sql`. Depending on CLI version
> and link state it may **no-op, error, or report success without applying
> anything** — the last of which gives false confidence. Do not use it, and do
> not add `supabase/migrations/` to make it work without a separate review.

> ⚠️ **The commands below are `[PRODUCTION]` and require the separate production
> authorization gate.** For a controlled staging migration, use
> [`staging-migration-runbook.md`](./staging-migration-runbook.md) — it adds the
> fail-closed identity gate, state classification, expected-object inventory,
> verified backup + restore rehearsal, and stop conditions. **Do not run the
> commands below against staging or production until that runbook's gates pass.**

> ⚠️ **Baseline assumption — do not assume `0000` is applied.**
> The command list below **starts at `0001`**, which is only correct on a
> database where `0000` is **already present and verified** (the PGRST205
> incident's production DB is such a case, since `plans`, `subscriptions` and
> `tracked_wallets` already exist there).
>
> On a database where `0000` is **absent** (e.g. fresh staging), starting at
> `0001` fails immediately:
> `ERROR: relation "public.tracked_wallets" does not exist` (`0001:57`).
>
> **Never infer `0000`'s presence from `drizzle/migrations/meta/_journal.json`.**
> The journal is a repository artifact; it lists `0000` but says nothing about
> any live database. Establish state by running the inventory queries in the
> runbook (§4.2) against the target. **Never blindly re-run `0000`** — it is
> non-idempotent and will abort (see the runbook §3.3).

```bash
# [PRODUCTION] ONLY if §4.0 state is S2 (baseline 0000 verified) or later,
# and ONLY after the production authorization gate. Password via
# PGSERVICEFILE/PGPASSFILE — never a password-bearing URL in argv (see below).
set -euo pipefail
psql "service=<prod-service>" -v ON_ERROR_STOP=1 --single-transaction -f drizzle/migrations/0001_wallet_activity.sql
psql "service=<prod-service>" -v ON_ERROR_STOP=1 --single-transaction -f drizzle/migrations/0002_wallet_activity_repair_attempts.sql
psql "service=<prod-service>" -v ON_ERROR_STOP=1 --single-transaction -f drizzle/migrations/0003_harden_wallet_limit_and_owner_guard.sql
psql "service=<prod-service>" -v ON_ERROR_STOP=1 --single-transaction -f drizzle/migrations/0004_harden_service_role_trust_boundary.sql
psql "service=<prod-service>" -v ON_ERROR_STOP=1 --single-transaction -f drizzle/migrations/0005_fix_trigger_helper_execute_and_search_path.sql

# [PRODUCTION] Then make PostgREST pick up the new relation (it usually reloads
# automatically on DDL, but this forces it):
psql "service=<prod-service>" -c "notify pgrst, 'reload schema';"
```

**Do not pass a connection string as an argument.** A password-bearing URL is
visible to other local users via the process table and may be captured by audit
tooling. Use `PGSERVICEFILE`/`PGPASSFILE` (mode `600`); never `echo` the variable.

Order matters: `0003`–`0005` depend on `0001`/`0002` and must not be applied
alone. Do **not** edit `0001`–`0005`; they are already applied in the isolated
test database. `--single-transaction` makes each **file** atomic, but the
**sequence is not** — a failure in `0004` leaves `0003` committed.

## Repo-side improvements made here

- `src/lib/activity-table-contract.test.ts` — pins the table name and selected
  columns to the migration SQL and the generated Supabase types, and records the
  journal gap so it cannot regress silently.
- `ACTIVITY_TABLE`, `ACTIVITY_LIST_COLUMNS`, `ACTIVITY_LIST_SELECT` exported from
  `activity.functions.ts` so the contract is testable.

### Still open — migration bookkeeping is UNRESOLVED

`drizzle/migrations/meta/_journal.json` still lists only `0000`, and
`drizzle/schema.ts` does not declare `wallet_activity`.

**This is knowingly left unresolved.** Applying migrations manually leaves the
journal inaccurate, and that inaccuracy is recorded rather than papered over.

**Do NOT try to fix it with any of the following** without a separately reviewed,
verified plan (see the runbook §11):

- `drizzle-kit generate` — it can rewrite `_journal.json`/snapshot metadata and
  emit new migration files, potentially **marking unapplied SQL as applied** and
  colliding with the hand-written `0001`–`0005`.
- `drizzle-kit push` — applies schema state directly, bypassing these files.
- Hand-editing `_journal.json` — that would **falsely record `0001`–`0005` as
  applied** on databases that never ran them.

**Never infer database state from `_journal.json`.** It is a repository artifact.
Use the runbook's §4.2 inventory queries against the actual target.

## Security

The RLS hardening in `0003`–`0005` is unchanged. The client still queries through
the **RLS-scoped publishable key** (`auth-middleware.ts`), never the service-role
client, so `public.wallet_activity`'s policies remain the access boundary.
