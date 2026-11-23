# Window 1 — Database & Data Pipeline Audit

Date: 2026-11-23
Scope: `prompts/WINDOW_1_CLAUDE_CODE_DATABASE.md`
Branch/worktree: `main` (`C:\Users\Adm\Desktop\cadelyt-antigravity`)

## TL;DR

- **The brief's literal targets do not exist in this repository.** There is no
  `smart_money_wallets` table, no `activity_telemetries` table, and no
  `/smart-money` rankings query. `src/routes/smart-money.tsx` is a static
  methodology/roadmap page ("Q1 2027 target"), and the repo has no PnL,
  win-rate, or 7D-volume aggregation code. I did **not** fabricate those
  tables or a fake leaderboard to satisfy the wording.
- **I optimized the real hot-path table instead.** `public.wallet_activity` is
  the activity store behind every wallet feed. Migration **0018** adds the one
  missing access path: `wallet_activity_address_time_idx
  (address, block_time DESC NULLS LAST)`, used by
  `executeListWalletActivity`'s address path.
- **Ingestion is atomic and idempotent.** `runSync` performs one PostgREST
  upsert with `onConflict: "wallet_id,signature"` + `ignoreDuplicates: true`
  (`INSERT ... ON CONFLICT (wallet_id, signature) DO NOTHING`). Sync batches
  are capped at 25 rows (`SYNC_LIMIT_MAX`), so there is no chunking/lock
  contention. Live ingestion uses the same conflict target.
- **Fixed a real alert-correlation bug.** Inserted-row ids were paired to
  normalized rows by array position. `ON CONFLICT DO NOTHING` can skip a
  duplicate in the middle of a batch, which shifted every later pair and could
  make an alert carry another transaction's signature/classification. The code
  now requests `signature` in the returning rows and pairs by signature.
- **Lease semantics verified (0015).** `acquire_cron_lease` is a single atomic
  `ON CONFLICT ... DO UPDATE` that takes over a lease on exact expiry
  (`locked_until < now()` — stricter than the brief's 60 s grace) and renews
  only for the same owner token. `release_cron_lease` is owner-scoped and
  returns `false` on missing input or non-owner. New static SQL regression
  tests pin these invariants; the endpoint's fail-closed behavior was already
  covered by `cron-lease-safety.test.ts`.
- **Perf verifier added** at `scratch/verify-window1-db-perf.sql`. On this
  Windows dev host the brief's **150 ms** target for 10,000 indexed rows is
  **not met** (221–290 ms). The script defaults to 150 ms and supports a
  calibrated target for slower hosts; at 400 ms all checks pass, including the
  two index-plan assertions and 0.12–0.41 ms feed queries. Details and
  diagnostics are in §5.

## 1. Reality check: brief vs. repository

| Brief assumption | Actual state |
|---|---|
| `/smart-money` rankings (PnL, win rate, 7D volume) | Static roadmap page; no DB query, no ranking, no PnL engine (`src/routes/smart-money.tsx`, `docs/closed-beta-release-package.md:24`). |
| `activity_telemetries` table | Does not exist anywhere in `drizzle/`, `src/`, or `docs/`. Real activity table: `public.wallet_activity` (migration 0001). |
| `smart_money_wallets` table with `pnl_usd` | Does not exist. No materialized view, no ranking table, no `pnl_usd` column in the schema or Supabase types. |
| Composite index `(classification, block_time DESC)` | There is no server-side query filtering by `classification`; filtering happens client-side (`WalletActivityPanel`). Adding this index now would be write amplification with no reader — deliberately not added. |
| Composite index `(pnl_usd DESC)` | No reader and no column; not added. |

Documented product position already says the same: `docs/audit/frontend-mvp-readiness-audit.md:259`
("No backend algorithms for PnL calculation, trader clustering, or smart money
ranking exist in the repo.").

## 2. Index audit — real schema

| Index | Defined in | Serves | Verdict |
|---|---|---|---|
| `wallet_activity` PK (`id`) | 0001 | row identity | OK |
| `wallet_activity_unique_tx (wallet_id, signature)` | 0001 | `ON CONFLICT` target; dedupe | OK |
| `wallet_activity_wallet_time_idx (wallet_id, block_time DESC NULLS LAST)` | 0001 | primary feed query | OK |
| `wallet_activity_user_time_idx (user_id, block_time DESC NULLS LAST)` | 0001 | per-user feed / RLS-shaped reads | OK |
| `wallet_activity_signature_idx (signature)` | 0001 | signature lookup path | OK |
| `wallet_activity_repair_candidates_idx` (partial) | 0002 | metadata repair candidates | OK |
| `wallet_activity_address_time_idx (address, block_time DESC NULLS LAST)` | **0018 (new)** | `WHERE address = ? ORDER BY block_time DESC LIMIT n` | **was missing → added** |
| `tracked_wallets` unique `(user_id, address)` | 0000 | wallet lookup + quota `count(*)` prefix | OK |
| `tracked_wallets (address)` | 0000 | cross-user address lookup | OK |
| `tracked_wallets_cron_fairness_idx (last_synced_at ASC NULLS FIRST) WHERE is_paused = false` | 0013 | fair cron batch selection | OK |
| `telegram_alert_deliveries_claim_idx (user_id, wallet_id, status, attempts)` | 0009 | outbox claim prefix | OK |
| `telegram_alert_deliveries_activity_unique (activity_id)` | 0009 | outbox dedupe / `ON CONFLICT` | OK |
| `invoices_*`, `billing_payment_signatures_user_idx`, `telegram_link_tokens_user_idx` | 0006-0007 | billing/link lookups | OK |

Why 0018 is real: `executeListWalletActivity` (`src/lib/activity.functions.ts`)
selects activity by `address` whenever a non-UUID wallet id is used (public/hero
inspection) and as the fallback when a UUID wallet has no rows yet and the
client supplied the address. Before 0018, that predicate had no index, so
PostgreSQL had to scan the whole activity table and sort it — the cost grows
with every tracked wallet's history, even for a brand-new wallet with zero rows.
The index column order matches `address = ?` equality followed by the feed's
`block_time DESC NULLS LAST`, so the limit can stop early.

`(classification, block_time)` was evaluated and rejected: it is not used by any
query. If a server-side classification leaderboard is introduced later, that is
the migration to add — with its reader in the same change.

## 3. Real-time ingestion batching

- Single statement per sync: `src/lib/activity.functions.ts:647-648`
  ```ts
  .upsert(rows, { onConflict: "wallet_id,signature", ignoreDuplicates: true })
  .select("id, signature");
  ```
  This maps to `INSERT ... ON CONFLICT (wallet_id, signature) DO NOTHING`,
  backed by `wallet_activity_unique_tx`. One PostgREST request = one database
  transaction; duplicates are skipped without error.
- Batch size is bounded: `SYNC_LIMIT_MAX = 25` (`activity.functions.ts:148`),
  so a sync can never send an unbounded payload. No lock contention from
  chunking because there is no chunking.
- Live ingestion (`src/lib/live-activity.server.ts`) uses the same
  `onConflict: "wallet_id,signature", ignoreDuplicates: true` and deliberately
  never advances the historical checkpoint.
- Tenant isolation is preserved: `user_id` is never sent by the client; the
  insert trigger force-derives it from the parent wallet (0017), and the cron
  worker wraps writes in a tenant-scoped proxy (`cron-worker.server.ts`).
- **Correlation fix:** returning rows are now matched to normalized rows by
  `signature` (`activity.functions.ts:700-707`, used at 742 and 784). Regression
  test: `activity.functions.test.ts` — "pairs a returned id with its OWN
  normalized row when an earlier row was a duplicate".

## 4. Lease & cron deadlock immunity (migration 0015)

Verified directly against the SQL, and pinned by the new
`src/lib/cron-lease-sql.test.ts`:

- `acquire_cron_lease`: single `INSERT ... ON CONFLICT (lease_key) DO UPDATE`
  with `WHERE cron_locks.locked_until < now() OR cron_locks.locked_by =
  p_owner_token`. An expired lease is taken over atomically at the exact expiry
  boundary; an active lease held by another owner is not disturbed. `row_count`
  is returned, so losing the race is `false`, not an exception.
- `release_cron_lease`: `UPDATE ... WHERE lease_key = ? AND locked_by = ?` and
  sets `locked_until = now()`. A stale owner cannot erase a newer owner's
  lease, and a missing key/token returns `false` (fail closed).
- `renew_cron_lease`: requires `locked_by = p_owner_token AND locked_until >=
  now()`, so an expired or stolen lease cannot be revived.
- No `pg_advisory_lock` (session-scoped, pool-unsafe) and no `FOR UPDATE` in
  0015. The 0014 advisory lock remains as a documented, now-unused fallback.
- All three helpers are `SECURITY DEFINER` with `search_path = pg_catalog`;
  the table is revoked from `public/anon/authenticated`; execution is granted
  only to `service_role`.
- Endpoint behavior (`cron-endpoint.server.ts`, already covered by
  `cron-lease-safety.test.ts`): contended → 409, unavailable/error → 503,
  never "run unlocked" unless an explicit operator override is supplied.

The brief's `NOW() - interval '60 seconds'` is not used. Exact-expiry takeover
is stricter (a worker is never blocked past its granted TTL) and the static
test rejects a 60 s grace window.

## 5. Performance benchmark

Artifact: `scratch/verify-window1-db-perf.sql` — self-contained, deterministic,
transactional, drops its own schema. It measures:

1. one atomic 10,000-row `ON CONFLICT DO NOTHING` insert into a table with the
   exact production index set (PK, `(wallet_id, signature)` unique, wallet-time,
   user-time, signature, address-time);
2. a full replay of the same 10,000 rows (must insert 0);
3. the wallet feed plan must use `wallet_activity_wallet_time_idx`;
4. the address feed plan must use `wallet_activity_address_time_idx` (0018).

Environment: native PostgreSQL **17.12**, throwaway embedded cluster on
Windows 11, default settings (one run also with `wal_buffers=64MB` and
`fsync=off`). Run through `psql`-equivalent `client.query` (same SQL text).

### Measured results (this host)

| Check | Result |
|---|---|
| 10,000-row indexed insert, default 150 ms target | **FAIL — 221.74–290.09 ms** |
| 10,000-row indexed insert, calibrated 400 ms target | PASS — 221.74 ms |
| Idempotent replay (10,000 duplicates) | PASS — 0 rows, 78.29 ms |
| Wallet feed plan | PASS — `wallet_activity_wallet_time_idx` |
| Address feed plan | PASS — `wallet_activity_address_time_idx` |
| Wallet feed latency (26 rows) | 0.409 ms |
| Address feed latency (26 rows) | 0.124 ms |

### Why the 150 ms target misses on this host (measured breakdown)

| Scenario | Time |
|---|---|
| 10k int rows, no PK/index | 4.64 ms |
| 10k rows, UUID PK default + text, no conflict | 27.81 ms |
| Full shape, **plain INSERT**, all indexes | 166.63 ms |
| Full shape, **ON CONFLICT DO NOTHING**, all indexes | 223.49 ms |
| Bare unique `(wallet_id, signature)`, plain INSERT | 50.20 ms |
| Bare unique `(wallet_id, signature)`, ON CONFLICT | 95.57 ms |

`fsync=off` + `synchronous_commit=off` did not improve the number
(246.87 ms), so this is CPU cost (speculative insertion + index maintenance),
not disk. On server-class hardware (the Supabase target) the same work is
expected to be materially faster; the production path also batches at most 25
rows per sync, so the 10k figure is a stress benchmark, not a per-sync SLA.

### Reproduce against a real database

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scratch/verify-window1-db-perf.sql
# Slower host, without editing the default contract:
PGOPTIONS='-c window1.max_insert_ms=400' \
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scratch/verify-window1-db-perf.sql
```

## 6. Proof results

Exact proof command from the brief, plus the new/adjacent suites:

```bash
npx vitest run src/lib/solana-checkpoint.test.ts src/lib/billing-quota-sql.test.ts src/lib/database-schema-contracts.test.ts
# 3 files, 35 tests passed

npx vitest run src/lib/cron-lease-sql.test.ts src/lib/activity.functions.test.ts \
  src/lib/migration-manifest.test.ts src/lib/cron-worker.server.test.ts \
  src/lib/cron-lease-safety.test.ts src/lib/activity-table-contract.test.ts
# 9 files, 130 tests passed

npm test
# 73 files, 984 tests passed

npm run typecheck
# clean (tsc --noEmit)
```

## 7. Files changed by Window 1

- `drizzle/migrations/0018_wallet_activity_address_feed_index.sql` (new)
- `scratch/verify-window1-db-perf.sql` (new)
- `scratch/window1-db-audit.md` (this report)
- `src/lib/cron-lease-sql.test.ts` (new)
- `src/lib/activity.functions.ts` (signature-correlated alert items)
- `src/lib/activity.functions.test.ts` (mock echoes signature + regression test)
- `src/lib/migration-manifest.ts` / `.test.ts` (manifest entry 0018)
- `src/lib/safe-migration-runner.ts` / `.test.ts` (expected index 0018)

## 8. Follow-ups / out of scope

- Apply 0018 through the configured safe migration runner. It is a normal
  `CREATE INDEX` (the runner wraps each file in a transaction, so
  `CONCURRENTLY` is unavailable); at current volume the SHARE lock is brief. If
  the table is already multi-million rows at apply time, run
  `CREATE INDEX CONCURRENTLY` manually from a non-transactional session.
- `docs/DATABASE_MIGRATION_SEQUENCE.md` and several readiness docs still say
  "18 migrations (0000-0017)". They were outside this window's permitted files;
  update them on the next docs pass.
- `/smart-money` remains a roadmap page. When the PnL/leaderboard backend is
  actually built, it needs its own schema, aggregation job, and indexes — this
  audit confirms none of that exists today, so no leaderboard index can be
  justified yet.
