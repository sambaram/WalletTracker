# Backend Integrity Audit — 2026-11-16

Branch: `agent/backend-integrity`
Starting HEAD: `874644bb192ef415cecf73158dad947ed2b81e7e`
Scope: authentication/authorization, wallet quota, billing integrity, database and cron lease behavior.

This audit was performed read-only against production code. No database migration,
production write, deployment, push, or remote database access was performed.
Docker was unavailable, so no database-backed RLS suite was executed.

## Findings

| ID | Severity | Status | Finding | Evidence |
|---|---|---|---|---|
| BI-01 | **P0** | Open — needs a migration / scheduler-role decision | PostgREST `service_role` writes to `public.wallet_activity` are rejected by the `wallet_activity_set_owner` trigger. This breaks cron ingestion and the admin-backed live-activity insert path. | See BI-01 below. |
| BI-02 | **P1** | Open in this branch (candidate 0015 addresses it) | Cron single-flight on this branch uses session-level `pg_try_advisory_lock`/`pg_advisory_unlock` across separate PostgREST calls. Connection pooling can break the pairing. | `drizzle/migrations/0014_cron_sync_advisory_lock.sql`; `src/lib/cron-endpoint.server.ts:81-127`. |
| BI-03 | **P2** | Open in candidate 0015 | The 120-second table lease is never renewed by the cron endpoint. A run longer than the TTL can be reclaimed while still executing. | `candidate/mvp-remediation-r1:src/lib/cron-endpoint.server.ts` (`CRON_SYNC_LEASE_TTL_SECONDS = 120`; no `renew_cron_lease` call). |
| BI-04 | **P2** | Open in candidate 0015 | If `acquire_cron_lease` throws after committing server-side (e.g. response timeout), the endpoint falls back to the 0014 advisory lock and releases only that lock, leaving the table lease orphaned until TTL. | `candidate/mvp-remediation-r1:src/lib/cron-endpoint.server.ts` (`catch` around the primary RPC falls through to the fallback). |
| BI-05 | **P2** | Open — needs a migration | Concurrent wallet inserts can exceed the plan limit. `enforce_wallet_limit()` counts rows and then inserts without locking the user/limit. | `drizzle/migrations/0003_harden_wallet_limit_and_owner_guard.sql:128-141`. |
| BI-06 | **P2** | Open — needs a migration | An expired Pro subscription still receives the Pro quota at the database layer. `service_user_wallet_limit()` checks `status in ('active','trialing')` but not `current_period_end > now()`. | `drizzle/migrations/0003_harden_wallet_limit_and_owner_guard.sql:37-52`. |
| BI-07 | **P2** | Open (latent) | `createScopedWalletClient(_userId)` ignores `_userId` and returns the service-role client. `runSync` then loads the wallet by id without a `user_id` predicate, so tenant isolation in the cron path depends entirely on the trusted wallet list. | `src/lib/cron-worker.server.ts:94-97`; `src/lib/activity.functions.ts:308-314`. |
| BI-08 | **P2** | **Fixed** | Retrying a successfully settled invoice with its own signature was rejected as `invoice_not_payable`, not reported as an idempotent `already_settled`. `getInvoice` did not load `payment_signature` / `settlement_status`. | `src/lib/billing-settlement.server.ts`; `src/lib/billing.functions.ts` (`getInvoice`). |
| BI-09 | **P2** | **Fixed** | An active Pro row with a null or malformed `current_period_end` was granted permanent Pro entitlement. | `src/lib/billing.functions.ts` (`evaluateUserEntitlement`). |
| BI-10 | **P3** | **Fixed** | A database error while resolving signature ownership after `P0003`/`already_used` was treated as a definitive replay (`false`) instead of `inconclusive`. | `src/lib/billing.functions.ts` (`invoiceAlreadySettled`); `src/lib/billing-settlement.server.ts`. |
| BI-11 | **P3** | Open in candidate 0015 | `acquire_cron_lease` / `release_cron_lease` / `renew_cron_lease` use `search_path = public, pg_catalog`. Migration 0005 deliberately moved security-definer functions to `pg_catalog`-first for shadowing resistance. | `candidate/mvp-remediation-r1:drizzle/migrations/0015_cron_lease.sql`. |

No confirmed cross-user read/write/delete of wallets, invoices, or account data was
found in the application server functions reviewed. Each authenticated function
derives the user from `context.userId` and scopes reads/writes by that id or relies
on a reviewed RLS policy.

## BI-01 — P0 evidence

The trigger trusts only two session shapes:

- `session_user = 'service_role'`, or
- a **superuser** session with `role = 'service_role'` or no `SET ROLE`
  (`drizzle/migrations/0004_harden_service_role_trust_boundary.sql:55-77`).

Every other caller must present `auth.uid() = wallet owner`, else `P0003`
(`drizzle/migrations/0005_fix_trigger_helper_execute_and_search_path.sql:154-162`).

A PostgREST request is `session_user = authenticator` with `SET ROLE` to the JWT
role — the repository's own test states this explicitly
(`supabase/rls-test/41_test_service_role_boundary_client.sql:10-14`). The test
harness's `test.as_service()` instead performs `set_config('role', ...)` from a
superuser session (`supabase/rls-test/02_test_helpers.sql:193-199`), which is the
second trusted shape, so H5/H8 do not cover a real PostgREST service-role request.

Server-side writes that use the service-role client:

- Cron: `createCronWorkerDb().createScopedWalletClient` returns `supabaseAdmin`
  (`src/lib/cron-worker.server.ts:94-97`); `runSync` upserts into
  `wallet_activity` (`src/lib/activity.functions.ts:558-561`).
- Live stream: `handleLiveActivityStreamRequest` builds an admin client and passes
  it to `processLiveNotification` (`src/lib/live-activity-stream.server.ts:120-128,
  224-231`), which upserts into `wallet_activity`
  (`src/lib/live-activity.server.ts:227-235`).

For a service-role request `auth.uid()` is null (the service-role JWT has no `sub`;
new `sb_secret_...` keys are opaque), so the trigger raises `P0003` and the insert
fails. The cron endpoint will report every wallet as failed and the live stream will
silently deliver no activity.

This is an availability/integrity outage, not a cross-tenant data exposure. A fix
requires a reviewed migration or the dedicated scheduler role/RPC described in
`docs/scheduled-ingestion-rpc-contract.md`; it was not applied here because
database migrations require explicit authorization.

## Applied fixes

1. `settleVerifiedPayment` now recognises a `paid` invoice retried with its own
   stored signature and returns `already_settled` after confirming the ledger
   state, without an RPC call or a second settlement write.
2. `invoiceAlreadySettled` distinguishes "no matching row" (`false`, a replay)
   from a database/transport error (`throw`, mapped to `inconclusive`).
3. `evaluateUserEntitlement` fails closed to Free when a Pro period end is null or
   unparseable.
4. `getInvoice` loads `payment_signature` and `settlement_status`, which are
   required for the idempotent-retry decision.

Regression tests were added to `billing-settlement.server.test.ts` and
`billing.functions.test.ts`.

## Commands executed

```
npm --prefix <worktree> run test -- src/lib/billing.functions.test.ts \
  src/lib/billing-settlement.server.test.ts src/lib/solana-payment.server.test.ts
npm --prefix <worktree> run test
npm --prefix <worktree> run typecheck
npx eslint <changed files>   # from the worktree root
git show candidate/mvp-remediation-r1:drizzle/migrations/0015_cron_lease.sql | sha256sum
```

## Results

- Targeted billing tests: 84/84 passed.
- Full unit suite: 59 files, 780/780 tests passed.
- TypeScript: `tsc --noEmit` exited 0.
- ESLint: the changed billing files are lint-clean; the repository-wide lint run
  fails on pre-existing Prettier/`no-explicit-any` findings in unrelated files
  (including `scripts/run-safe-migrations.ts` and frontend components).
- Candidate 0015 checksum: computed SHA-256 matches the candidate manifest entry
  (`a37c9fee156caa1cb4ba4f79d4d2a5f86c4554fa589fb488ce1c428b6ab8f678`).

## Not executed / remaining risks

- No database-backed RLS, quota-concurrency, or billing-SQL test was run: Docker
  is unavailable in this environment. BI-05, BI-06, and BI-01 are static-review
  findings with exact source evidence, not runtime reproductions.
- Migration 0015 is not present on `agent/backend-integrity`; it was audited from
  `candidate/mvp-remediation-r1`. BI-03/BI-04/BI-11 therefore belong to the
  candidate/cron owner.
- `listWalletActivity` and the cron sync path rely on RLS or on a trusted wallet
  list rather than an explicit `user_id` predicate. No exploit was confirmed, but
  adding `user_id` to those reads is defence in depth.
- Invoice creation is not gated by `isProductionRuntime`; if
  `CADELYT_BILLING_ADDRESS` is configured in a preview/staging deployment, real
  mainnet invoices can be issued there. This is a deployment configuration risk,
  not a confirmed code defect.
