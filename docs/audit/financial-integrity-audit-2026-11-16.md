# Financial Integrity Program — Pre-Staging Audit (2026-11-16)

| | |
|---|---|
| **Repository** | `C:\Users\Adm\Desktop\cadelyt-worktrees\cline-billing-identity` |
| **Branch** | `agent/cline-billing-identity` |
| **Starting HEAD** | `a79c0175bfd01535e9b8da26b1269346cebac3aa` |
| **Integration candidate** | `99a281f63956e5a12300a0753c60a909595967d6` (read-only, untouched) |

No real SOL payment was performed. No remote migration was applied. No push,
merge, or deploy occurred.

## 1. What was verified, and at which tier

| Tier | Used | What it actually proves |
|---|---|---|
| Source inspection | ✅ | Intent and control flow |
| Unit tests (mocked RPC) | ✅ | Verifier/settlement logic against a fake transport |
| **Local PostgreSQL 17.11** | ✅ | **Real RLS, real triggers, real settlement RPC, real locking** |
| Real Solana mainnet RPC | ❌ | **Not attempted — no authorized staging key** |
| Supabase Cloud | ❌ | **Not attempted** |

`auth.uid()` is a documented shim. Payments were **never** verified against a live
cluster, so "real payment verification" is explicitly **UNVERIFIED**.

## 2. Vulnerability found and fixed

### FIN-01 — Payment evidence was not tied to the cluster (P1, RESOLVED)

**Defect.** `verifySolanaPayment()` validated `invoice.network === "mainnet-beta"`.
That column is written by our own server in `executeCreateInvoice()` (hardcoded
`network: "mainnet-beta"`), so the check only confirmed our **intent**. The
evidence actually used to settle a payment came from whatever `SOLANA_RPC_URL`
pointed at. A devnet or testnet endpoint can serve a transaction that:

- transfers the correct lamport amount,
- to the exact treasury address `A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fprKUw`,
- successfully and finalized,

and **every other check in the verifier would pass**. A misconfigured
`SOLANA_RPC_URL` would then settle real invoices with worthless devnet SOL.

`MAINNET_BETA_GENESIS_HASH` already existed, but was used **only** by the
readiness probe (`checkRpcReadiness`), never on the settlement path.

**Fix.** New `assertMainnetRpc()` in `solana-rpc.server.ts`, called by
`verifySolanaPayment()` **before** any transaction data is trusted:

- issues `getGenesisHash` and compares against the pinned mainnet-beta hash;
- wrong hash → `unsupported_network`, **non-retryable** (configuration defect);
- transport failure / unusable payload → `inconclusive`, **retryable** and never
  an acceptance;
- a confirmed verdict is memoised per URL so the cost is paid once, not per
  payment; failures are **not** cached, so a transient outage self-heals.

**Regression proof.** Three new verifier tests plus seven `assertMainnetRpc`
tests. Mutation check: replacing the call with `{ ok: true }` makes **3 tests
fail**, including the devnet case.

## 3. Payment state machine findings

Invoice lifecycle as enforced by the database, not just documented:

| Transition | Enforced by | Verified |
|---|---|---|
| `pending → paid` | `billing_apply_invoice_payment` (row `FOR UPDATE`) | ✅ F1a/F1b |
| `paid → paid` (retry) | idempotency short-circuit → `already_applied` | ✅ F2a/F2b |
| `pending → pending` on underpay | `_amount_lamports < amount` → `P0002` | ✅ F4a |
| `pending → paid` on overpay | allowed (documented rule) | ✅ F4b |
| expired `pending` | `expires_at + 5 min < now()` → `P0004` | ✅ F5b |
| foreign user | ownership re-check → `P0001` | ✅ F5a |
| replay to another invoice | `billing_payment_signatures` PK → `P0003` | ✅ F3 |

Key invariants confirmed on real PostgreSQL:

- **An ambiguous RPC result can never produce `paid`.** The RPC layer returns
  `inconclusive`; settlement is only reached for `verified`.
- **An unreadable replay ledger is never "unused".** `isSignatureReused` throws,
  and the verifier maps that to `inconclusive` (previous commit `f765f20`), now
  covered by a test that asserts **zero `getTransaction` calls**.

## 5. Verified safe (no change required)

- **Commitment**: `REQUIRED_COMMITMENT = "finalized"` is passed explicitly to
  `getTransaction`, and a test asserts the request body carries it.
- **Treasury**: recipient comes from validated server env; unset or malformed
  fails closed before any RPC call.
- **Amount**: integer lamports end-to-end (`bigint`); no floating point. The
  verifier rejects underpayment; the RPC re-checks inside the transaction.
- **Instruction parsing**: only a parsed `system::transfer` to the exact
  recipient counts. SPL-token transfers, multiple/ambiguous transfers, lookup-table
  accounts, compiled instructions, missing/mismatched balance arrays, non-integer
  amounts, and unsupported transaction versions all fail closed.
- **Metadata**: `err` must be present and `null`; a missing `err` (success cannot
  be proven) is rejected. Missing `meta`, `null` `blockTime`, and non-integer
  `slot` all fail closed.
- **Period bounds**: `_period_days` outside 1..366 is refused (`P0002`), so a
  caller cannot self-grant a decade of Pro.
- **Entitlement expiry**: `evaluateUserEntitlement` and
  `service_user_wallet_limit` both fail closed to Free on NULL, malformed, or
  elapsed periods — the two layers now agree.
- **Renewal**: extends from `greatest(now(), current_period_end)`, so paid time is
  never lost and never doubled (F6a/F6b).

## 6. Files changed

- `src/lib/solana-rpc.server.ts` — new `assertMainnetRpc`, `resetMainnetRpcCache`
- `src/lib/solana-payment.server.ts` — cluster pin before trusting RPC data
- `src/lib/solana-payment.server.test.ts` — method-aware mocks + 3 new cases
- `src/lib/billing-settlement.server.test.ts` — method-aware mocks, cache reset
- `src/lib/billing.functions.test.ts` — method-aware mock
- `src/lib/rpc-readiness.test.ts` — 7 `assertMainnetRpc` cases
- `supabase/rls-test/60_test_financial_integrity.sql` — new, 14 assertions
- `docs/audit/financial-integrity-audit-2026-11-16.md` — this report

Not touched: `integration-candidate`, migrations `0000`–`0016`, the migration
manifest, cron endpoint/worker, activity ingestion, live stream, Solana sync.

## 7. Classification

| ID | Sev | Status | Subject |
|---|---|---|---|
| FIN-01 | **P1** | **RESOLVED** | Payment evidence not tied to cluster (devnet could settle) |
| FIN-02 | — | **RESOLVED** | Double settlement / duplicate entitlement: impossible (F2a/F2b + concurrent test) |
| FIN-03 | — | **RESOLVED** | Cross-invoice replay refused (`P0003`, F3) |
| FIN-04 | — | **RESOLVED** | Forged ownership / expired / period-range abuse refused (F5a–c) |
| FIN-05 | — | **RESOLVED** | Wallet quota incl. concurrency and expiry (8/8 + race) |
| FIN-06 | P2 | **UNVERIFIED** | No real mainnet RPC or staging payment; mocked RPC only |
| FIN-07 | P2 | **UNVERIFIED** | `assertMainnetRpc` cost: one extra RPC per process per URL; not load-tested |
| FIN-08 | P3 | **UNVERIFIED** | Migration `0017` sequencing is Antigravity-owned; no billing migration was needed |

## 8. Remaining risks

- **P0/P1:** none open.
- **P2 FIN-06:** the verifier is proven against a mocked transport and a real
  PostgreSQL, but **no transaction has been verified against Solana mainnet**.
  A staging smoke test with a real 0.05 SOL payment remains the only way to close
  this, and requires an authorized environment.
- **P2 FIN-07:** the cluster check adds one `getGenesisHash` per process per
  endpoint. Memoised on success, re-probed on failure. Not measured under load.
- **P3 FIN-08:** no new migration was required. If future billing work needs one,
  it must be sequenced by Antigravity; `0017` must not be claimed here.

## 9. Dependencies for Antigravity

1. **Migration sequencing:** nothing new is required from this work. If the
   cluster pin is later cached at the database level (e.g. a config table), that
   migration is Antigravity's to number.
2. **Operational:** confirm `SOLANA_RPC_URL` in every deployed environment is
   mainnet-beta. The new check makes a wrong cluster fail closed rather than
   settle, but a misconfigured preview will now refuse payments outright — that
   is intended.
3. **Ingestion:** untouched. The `wallet_activity` trigger and cron paths were not
   modified by this assignment.

## 10. Honest limits

This assignment makes CADELYT unable to *falsely* grant paid access: every
acceptance path now requires a proven mainnet endpoint, a finalized successful
transaction, an exact-recipient native SOL transfer, an unexpired payable invoice,
an unused signature, and an atomic ledger write. What it does **not** prove is
that a real mainnet payment settles correctly end-to-end, because no such payment
was authorized or performed.

- **A repeated successful settlement cannot issue a second entitlement.** F2b
  asserts `current_period_end` is byte-identical after a retry.
- **Concurrent settlement is safe.** Two parallel sessions on one invoice:
  session A `applied`, session B `already_applied`; ledger 1 row, paid invoices 1,
  subscription rows 1.

## 4. Wallet quota evidence (Mission D)

Real PostgreSQL 17.11, migrations `0000`–`0016` applied.

| Case | Expected | Observed | Result |
|---|---|---|---|
| Free user, 3 wallets | exactly 3 | 3 | PASS |
| Free user, 4th wallet | `P0001` | `P0001 WALLET_LIMIT_REACHED` | PASS |
| Delete then re-add | succeeds | succeeds | PASS |
| Duplicate address | rejected | rejected | PASS |
| Active Pro quota | 25 | 25 | PASS |
| **Expired Pro quota** (0016) | 3 | 3 | PASS |
| **NULL period end** (0016) | 3 | 3 | PASS |
| Cross-user isolation | A unaffected by B | unaffected | PASS |
| **Two concurrent inserts at limit 3** | ≤ 3 | **3**, loser gets `P0001` | PASS |

The concurrency case is a true two-session race (session A holds its transaction
open while B inserts), confirming the `pg_advisory_xact_lock` introduced in 0016.
