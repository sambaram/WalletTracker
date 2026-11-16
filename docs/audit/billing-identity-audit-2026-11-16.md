# Billing, Identity & Quota Audit — 2026-11-16

Branch: `agent/cline-billing-identity`
Repository: `C:\Users\Adm\Desktop\cadelyt-worktrees\cline-billing-identity`
Starting HEAD: `671519824d6d88c586c38d13ef253d22d5a4bec1` (baseline `6715198`)

Scope: billing settlement, payment verification, invoice lifecycle, subscription
entitlements, wallet quota, authentication and account-level authorization.

No deployment, push, or remote migration was performed. All database evidence below
comes from a **disposable local PostgreSQL 17.11 cluster** created for this audit and
destroyed afterwards; no production or staging database was contacted.

## Branch setup note (read first)

The assigned worktree path did not exist and no `agent/cline-billing-identity` branch
existed. It was created from `6715198`, the recorded baseline.

Commit `4f94bd9` (`fix(billing): fail closed and make settled-invoice retries
idempotent`) was located on `agent/backend-integrity`. It is **not** an ancestor of
`6715198`: its parent `874644b` is content-identical (same `git patch-id`, `13f55e2`)
to baseline commit `3b69d7e`, so only `4f94bd9`'s own delta was missing. That delta was
preserved by cherry-pick as `b532783` before any new work, and is not re-done here.

## Findings

| ID | Severity | Status | Finding |
|---|---|---|---|
| BILLING-12 | **P1** | **Fixed** | `isSignatureReused()` returned `false` on a ledger read error, converting "replay ledger unreadable" into "signature is provably unused". Its sibling `invoiceAlreadySettled()` had already been hardened to fail closed, so this was the remaining fail-open path in the same adapter. |
| BILLING-06 | **P2** | **Fixed** (0016) | `service_user_wallet_limit()` checked only `status in ('active','trialing')` and never `current_period_end`, so an expired Pro subscription kept the 25-wallet quota at the database — the layer that actually enforces quota — while `evaluateUserEntitlement()` had already downgraded the user to Free (3). |
| BILLING-05 | **P2** | **Fixed** (0016) | `enforce_wallet_limit()` counted rows and then let the INSERT proceed. Two concurrent inserts each saw `count = limit - 1`; a Free user (limit 3) reached **4** rows. `count(*) ... for update` cannot fix this (FOR UPDATE is rejected with aggregates). |
| BILLING-13 | **P3** | **Fixed** | `safe-migration-runner.integration.test.ts` hardcoded `13` migrations while the manifest already held 16, so scenarios failed on the untouched baseline. Counts now derive from `MIGRATION_MANIFEST.length`. | 6 failures on the pristine baseline; the assertions themselves now pass. |
| BILLING-14 | **P3** | **Open — environment** | The ephemeral PostgreSQL 17 cluster used by `safe-migration-runner.integration.test.ts` cannot survive in this sandbox: its postmaster dies with `0xC000013A` (STATUS_CONTROL_C_EXIT) and every DB-backed scenario then reports `ECONNRESET`. Reproduced identically on the **unmodified baseline**, so it is a harness/environment limitation, not a code defect. | See "Integration suite" below. |
| BILLING-01 | **P0** | **Open — other owner** | `wallet_activity_set_owner()` rejects `service_role` PostgREST writes, breaking cron ingestion and the admin-backed live-activity insert. |
| BILLING-07 | **P2** | **Open — other owner** | `createScopedWalletClient(_userId)` ignores its argument and returns the service-role client; `runSync` loads a wallet by id without a `user_id` predicate. Cron-path only. |

BILLING-01 and BILLING-07 pre-date this branch (BI-01/BI-07 in
`docs/audit/backend-integrity-audit-2026-11-16.md`) and live in Antigravity-owned cron
and ingestion files, so they are reported rather than edited.


## Verified correct (no change required)

- **Treasury recipient**: the invoice recipient comes from validated server env
  (`CADELYT_BILLING_ADDRESS`), never from the client; unset or malformed fails closed.
- **Amount**: `PILOT_PRO_LAMPORTS` is a positive-integer `bigint`; the verifier rejects
  underpayment and `billing_apply_invoice_payment` re-checks it inside the transaction.
- **On-chain confirmation**: the verifier requires `meta.err` to be *present and null*,
  the `finalized` commitment, a numeric `blockTime` within `[createdAt, expiresAt + grace]`,
  a single parsed `system::transfer` to the exact recipient, and consistent pre/post
  balances. A signature alone is never treated as payment evidence.
- **Duplicate / replayed signatures**: `billing_payment_signatures.signature` is the
  PRIMARY KEY, so one signature maps to one invoice for every caller including
  concurrent ones. A retry of the same invoice is `already_settled`; a signature owned
  by another invoice is `rejected_replay`.
- **Atomicity**: signature allocation, invoice update and entitlement extension happen in
  one transaction with `select ... for update` on the invoice row.
- **Ownership**: `settleVerifiedPayment` checks `invoice.userId !== userId` and the RPC
  re-checks it, returning `P0001` for a foreign invoice.
- **Wallet CRUD**: every handler uses the user-scoped client *and* an explicit
  `.eq("user_id", context.userId)` predicate, so RLS is not the only guard.
- **Client-facing quota RPCs**: `current_wallet_limit()` derives identity from
  `auth.uid()`; `user_wallet_limit(_user)` returns `NULL` for any id that is not the
  caller; `service_user_wallet_limit` is granted to `service_role` only.
- **Entitlement expiry**: `evaluateUserEntitlement` fails closed to Free when the period
  end is missing, malformed, or elapsed.


## Evidence

### Settlement / entitlement (unit tests: mocked RPC and database)

```
npx vitest run src/lib/billing.functions.test.ts src/lib/billing-settlement.server.test.ts src/lib/solana-payment.server.test.ts
```

`90 passed (90)`. These use an injected fake settlement client and a mocked JSON-RPC
`fetch`; **no real Solana RPC and no real database** is contacted. The "fails closed when
the replay ledger lookup throws" case was mutation-checked: making the verifier fail-open
turns it red.

### Database quota (real PostgreSQL 17.11, disposable cluster)

```
initdb -D <tmp>/data -U postgres --auth=trust
pg_ctl -D <tmp>/data -o "-p 5499 -c listen_addresses=127.0.0.1" start
psql -f 00_schema.sql    # 0000 + 0003 baseline objects
psql -f drizzle/migrations/0016_billing_quota_entitlement_hardening.sql   # exit 0
psql -f drizzle/migrations/0016_billing_quota_entitlement_hardening.sql   # exit 0 (idempotent)
psql -f 03_verify_0016.sql
```

| Assertion | Before 0016 | After 0016 |
|---|---|---|
| Expired Pro (`active`, period ended 10 days ago) | **25** | **3** — PASS |
| `active` Pro with `NULL` period end | **25** | **3** — PASS |
| Control: unexpired `active` Pro | 25 | **25** — PASS (no over-downgrade) |
| Control: `canceled` Pro, future period end | 3 | **3** — PASS |
| Two concurrent inserts at limit 3, 2 rows present | **4 rows** | **3 rows**, loser gets `P0001 WALLET_LIMIT_REACHED` |
| 4th sequential insert | `P0001` | `P0001` (unchanged) |
| Duplicate `(user_id, address)` | rejected | rejected (unchanged) |

The concurrency A/B ran under an identical harness (same trigger, same two sessions; only
the function body differed): `enforce_wallet_limit_0003()` → 4 rows; the 0016 body → 3
rows.

### Integration suite (real PostgreSQL 17 cluster) — blocked by environment

```
npx vitest run src/lib/safe-migration-runner.integration.test.ts --maxWorkers=1
```

The suite spins up its own ephemeral PostgreSQL 17 cluster on port 5498 via
`entire-page-pixel-catcher-main/scripts/disposable/harness.mjs`. In this sandbox that
cluster is killed almost immediately: `server.log` records
`server process (PID …) was terminated by exception 0xC000013A`
(STATUS_CONTROL_C_EXIT), after which every DB-backed scenario fails with
`read ECONNRESET`.

**The same failure occurs on the unmodified baseline** (`git stash` of all changes, run,
restore), so it is not caused by anything in this branch. What could still be established
from this suite:

- Each scenario's own assertions are DB-independent up to the point the cluster dies.
- The hardcoded-`13` assertions (BILLING-13) were the actual cause of the baseline's
  scenario failures and now read from the manifest.

The definitive database evidence for this audit therefore comes from the **standalone
disposable cluster** in the section above, which was successfully provisioned, migrated,
and queried (migration 0016 applied twice with `exit 0`).

## Remaining unresolved / unverified

1. **Migration 0016 is prepared, not applied.** No migration was executed against any
   remote database, per the execution rules. Until it is applied, an expired Pro user
   still holds the Pro quota at the database layer, and concurrent inserts can still
   exceed the limit in a deployed environment.
2. **No real Solana RPC call was made.** Payment verification is proven by unit tests with
   a mocked RPC transport only. Confirmation against mainnet for a real treasury payment
   is outstanding.
3. **No Supabase/RLS suite was run in this audit.** Cross-user isolation is established by
   source review (explicit `user_id` predicates plus RLS) and by the pre-existing
   `supabase/rls-test` harness, not by a run here.
4. **Concurrent settlement** is enforced by the database (PK + row lock) and covered by
   unit tests with a fake client; it was not exercised as two real concurrent
   transactions against `billing_apply_invoice_payment`.
5. `getUserEntitlement` and `createBillingInvoice` use the service-role client but scope
   every query by `context.userId`; that is deliberate and reviewed, not a finding.
6. Pre-existing BILLING-01 and BILLING-07 remain open and belong to the cron/ingestion
   owner.
