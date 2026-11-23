# Window 2 — QA / RPC Resilience / Ingestion Accuracy Report

Date: 2026-11-23
Role: Claude Code (Window 2)
Scope: Solana ingestion accuracy, RPC 429 resilience, adversarial billing settlement audit.

## Verdict

**Window 2 scope: PASS.** All in-scope suites are green, deterministic across repeated runs, and typecheck is clean.

- Exact proof command: **130/130 tests passed in 2 files**, three consecutive runs.
- Regression + security + RPC suites: **155/155 tests passed in 7 files**.
- One low-risk accuracy hardening applied to `src/lib/solana-activity.ts` (same-mint contradictory decimals).
- Full suite: **911 passed / 7 failed**; all 7 failures are in UI/theme files concurrently modified by other windows (`BillingStatusCard.tsx`, `PricingTable.tsx`, dashboard/telegram files in the shared worktree). Same 7 failed before any Window 2 edit; none are in Window 2 scope.

## 1. Proof command

```text
$ npx vitest run src/lib/solana-activity.test.ts src/lib/phase-l1-accuracy.test.ts

 Test Files  2 passed (2)
      Tests  130 passed (130)
   Duration  ~1.3–1.6s
```

Repeated 3× after the production fix: 130/130 every run (no flaky timeout or ordering failures).

Additional regression suite named by the prompt:

```text
$ npx vitest run src/test/activity-intelligence.regression.test.ts
 Test Files  1 passed (1)
      Tests  16 passed (16)
```

## 2. Pump.fun / Raydium parsing audit

`src/lib/solana-activity.ts`

- Token amounts are computed with exact BigInt arithmetic (`solana-format.ts`); raw u64 values never pass through IEEE-754. Negative/malformed amounts are rejected, not coerced.
- Deltas are grouped per mint and filtered to wallet-owned token accounts via `owner` metadata (`resolveTokenOwnership`); opposing pool deltas are excluded. Missing snapshots are `unavailable`, never treated as zero; contradictory metadata is `partial`.
- DEX detection checks both top-level and inner instructions by `programId` or `programIdIndex` (`hasDexInvocation`). Pump.fun program and Raydium AMM v4/CPMM/CLMM/Router IDs are in `DEX_PROGRAM_IDS`.
- MEV tips on failed transactions are reported `ATTEMPTED_REVERTED`, never `COMMITTED`.
- Malformed top-level/inner instruction shapes are guarded with object/array/type checks; no throw paths reach `normalizeActivity` for RPC-validated data.
- Verified mainnet fixture in `phase-l1-accuracy.test.ts` reproduces an exact Jupiter→Raydium CPMM route: +606,619,324 lamports fee-excluded movement and an exact `-81,658.57955` token delta.

**Hardening applied** (`src/lib/solana-activity.ts:455-465`): if the same mint is reported with contradictory decimals across token accounts, the conflicting account is excluded and `token_metadata_status` becomes `partial` instead of summing raw units at mixed scales. Regression test at `src/lib/solana-activity.test.ts:1745`.

**New adversarial tests** (`src/lib/solana-activity.test.ts:1539-1785`):
- malformed top-level + inner instructions do not throw, while a valid inner Raydium invocation still classifies `swap`;
- Pump.fun bonding-curve buy: exact `+100000000000` raw token delta, `-50000000` fee-excluded SOL delta, fee 5,000 reported separately;
- Raydium two-mint swap routed only through an inner instruction: exact `-5000000` / `+200000` deltas, SOL delta `0`;
- cross-account contradictory decimals → `partial`, mixed-scale value never emitted.

## 3. RPC rate-limit resilience audit

`src/lib/solana-rpc.server.ts`

- HTTP 429 and JSON-RPC 429/-32005 both map to `rate_limited`, parse `Retry-After` (delta-seconds and HTTP-date) and `x-ratelimit-reset`.
- `calculateBackoffDelay` implements capped exponential backoff with **full jitter**; `MAX_RPC_RETRIES = 3` (up to 4 calls).
- Retries are limited to 429, network, timeout, 502/503/504. 400/401/403/malformed are not retried.
- Backoff sleep is abort-aware, including the already-aborted race; caller abort never retries.
- Process-local semaphore caps concurrency (default 10, queue 100) and rejects queue overflow as `rate_limited`.
- Ingestion workers catch `rate_limited`, stop fetching, and never advance the checkpoint over a gap (`activity.functions.ts:544-578`), so a 429 storm cannot crash the worker or skip history.

Test evidence: `solana-rpc-resilience.test.ts` + `solana-rpc.test.ts` cover header parsing, jitter bounds, Retry-After honoring, 503 retry, retry exhaustion, permanent-error non-retry, queue limits, abort cancellation, and credential redaction.

Non-blocking observation: `Retry-After` values above 3,000 ms are capped by `MAX_BACKOFF_DELAY_MS` (asserted as intended by tests). A provider asking for a longer window will see bounded retries that may still be rate-limited; ingestion fails closed and resumes next run. Consider raising the cap if the production provider requires longer windows.

## 4. Adversarial settlement audit

Enforcement is layered between `solana-payment.server.ts`, `billing-settlement.server.ts`, and migration `0007`.

| Attack | Defense | Evidence |
|---|---|---|
| Devnet/testnet transaction submitted as mainnet | `assertMainnetRpc` pins the endpoint to the mainnet-beta genesis hash before any evidence is trusted; invoice `network` must be `mainnet-beta`; DB RPC rechecks network inside the settlement transaction | `solana-payment.server.test.ts:705,717`; `0007:206-209` |
| Paying a third party instead of treasury | A parsed `system::transfer` with destination exactly equal to the DB invoice recipient is required; balance deltas alone are never accepted. Invoice recipient is server-derived from validated `CADELYT_BILLING_ADDRESS`; no client field can set it | `solana-payment.server.ts:208-313,574-589`; `billing.functions.ts:105-122,406-409`; tests `:279-352` |
| Partial lamport payment | Amounts parsed as exact non-negative bigints; zero/malformed amounts rejected; `paid < invoice.amountLamports` → `insufficient_amount`; DB function independently raises P0002 on underpayment | `solana-payment.server.ts:157-168,634-642`; `0007:217-220`; test `:457` |
| Replay / cross-invoice reuse | DB primary key on signature; verifier ledger pre-check; P0003 path distinguishes own-invoice retry (`already_settled`) from cross-invoice replay (`rejected_replay`) | `0007:53-65,224-229`; `billing-settlement.server.ts:185-203,237-257`; settlement tests `:160-220` |
| Ambiguous attribution | Multiple transfers to the recipient → `ambiguous`; lookup-table-loaded accounts → `unsupported_transaction`; non-JSONParsed instruction → `malformed_transaction`; recipient balance delta below parsed transfer → `inconclusive` | `solana-payment.server.ts:229-245,304-310,591-632` |

Result: none of the three requested attacks can reach settlement; all fail closed before `applyInvoicePayment`. The settlement RPC is service-role only, and ownership/status/expiry/amount are rechecked under `FOR UPDATE` in one transaction.

Non-blocking robustness note (out of Window 2 permitted edit scope): `isUsableBalanceArray` accepts finite non-integers, after which `BigInt(pre/post)` could throw `RangeError` on a non-integer balance from a faulty RPC. This is not reachable by transaction-data injection (the endpoint is server-configured and pinned), but requiring `Number.isSafeInteger` in `solana-payment.server.ts` would make malformed-provider responses fail closed instead of throwing.

## 5. Full-suite / regression status

```text
$ npm test
 Test Files  3 failed | 67 passed (70)
      Tests  7 failed | 911 passed (918)
```

Failures (unrelated to Window 2; files concurrently modified by other windows in the shared worktree):
- `src/test/theme-contract.test.ts` (1)
- `src/components/site/BillingStatusCard.test.tsx` (5)
- `src/components/site/BillingStatusCard.wallet.test.tsx` (1)

`git status` at report time shows uncommitted changes by other sessions in `BillingStatusCard.tsx`, `PricingTable.tsx`, `DashboardSettingsView.*`, and Telegram files. The same 7 failures occurred before any Window 2 edit. Window 2 touched only `src/lib/solana-activity.ts` and `src/lib/solana-activity.test.ts`.

`npm run typecheck`: clean. `eslint` on the new test block: no errors (the file carries pre-existing Prettier-only formatting errors on untouched lines).

## 6. Reproduction

```bash
npx vitest run src/lib/solana-activity.test.ts src/lib/phase-l1-accuracy.test.ts
npx vitest run src/test/activity-intelligence.regression.test.ts \
  src/lib/solana-payment.server.test.ts src/lib/billing-settlement.server.test.ts \
  src/lib/solana-rpc.test.ts src/lib/solana-rpc-resilience.test.ts \
  src/lib/solana-reliability.regression.test.ts src/lib/rpc-readiness.test.ts
npm run typecheck
```
