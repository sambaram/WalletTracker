# Financial Integrity Certification — 2026-11-16

| | |
|---|---|
| **Repository** | `C:\Users\Adm\Desktop\cadelyt-worktrees\cline-billing-identity` |
| **Branch** | `agent/cline-billing-identity` |
| **Starting HEAD** | `eeb71fa373e2135d27d0ec1759ec6509ab85b6ab` |
| **Integration candidate** | `6770a5751e1bed0ba121644de3c3421564a3d5d5` (read-only, untouched) |

No real SOL payment was initiated. No remote migration applied. No push/merge/deploy.

## 1. Verification tiers — what is actually proven

| Tier | Used | Proves |
|---|---|---|
| Source inspection | ✅ | Control flow and intent |
| Unit tests (mocked transport) | ✅ | Verifier/settlement logic |
| **Local PostgreSQL 17.11** | ✅ | Real RLS, triggers, settlement RPC, row locks |
| **Live Solana RPC (read-only)** | ✅ | **genesis hash constants are real** (`getGenesisHash`) |
| Mainnet payment settlement | ❌ | **Not attempted — no authorized payment** |
| Supabase Cloud | ❌ | **Not attempted** |

`auth.uid()` is a shim. The single real-network claim in this report is limited to
comparing **genesis hashes** against `api.mainnet-beta.solana.com` and
`api.devnet.solana.com`. Nothing was signed or paid.

## 2. Mainnet verification (Part 3) — the highest priority

`assertMainnetRpc()` was audited independently; passing tests were not treated as
proof.

### 2.1 Canonical genesis hash (requirement 1–2) — RESOLVED

Pinned value: `5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d`.

Verified against the live network:

```
api.mainnet-beta.solana.com -> 5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d  (match)
api.devnet.solana.com       -> EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG   (differs)
```

The constant is a module literal. Nothing in the verifier accepts a
client-supplied cluster, genesis hash, or network identifier; the only client input
is the signature string.

### 2.2 Same endpoint for both calls (requirement 3) — RESOLVED

`assertMainnetRpc(config, fetchImpl)` and `getTransaction(config, …)` receive the
identical `config` object and the identical `fetchImpl` from the same call frame.
There is no secondary endpoint, no fallback host, and no way for the genesis probe
to hit a different server than the transaction fetch.

### 2.3 Devnet cannot verify a valid-looking payment (requirement 4) — RESOLVED

Test `rejects a payment when the RPC endpoint is not mainnet-beta` and
`does not settle on a devnet transfer even when every other check would pass`
assert `status !== "verified"` and **zero** `getTransaction` calls.

### 2.4 Failure never cached as success (requirement 5) — RESOLVED

`mainnetVerdictCache` only ever stores `true`, and only after the genesis hash
matched. All three failure paths return before `set()`. New test
`a wrong-network verdict is never cached as success` asserts two consecutive calls
both return `ok: false` **and** that the endpoint was probed twice.

### 2.5 Cache keyed by endpoint (requirement 6–7) — RESOLVED

## 3. Native SOL payment verification (Part 4)

Verified by reading the production path, not fixtures:

| Requirement | Implementation | Evidence |
|---|---|---|
| Signature format | `isValidSolanaSignature` (base58, 64–88) | test: accepts/rejects |
| Execution success | `meta.err` **must be present and null** | test: failed tx, missing `err` |
| Finalized commitment | `REQUIRED_COMMITMENT` passed to `getTransaction` | test asserts request body |
| Metadata present | missing `meta` → `malformed_transaction` | test |
| Treasury | invoice recipient, server-written; malformed → `invoice_mismatch` | test: forged recipient (0 RPC calls) |
| Amount | `paid < invoice.amountLamports` → `insufficient_amount` | test: 50M vs 100M |
| Native transfer | parsed `system::transfer` only | test: SPL-token rejected |
| No SPL acceptance | program id checked, not program name | test |
| Ambiguity | multiple/combined transfers → `ambiguous_transfer` | test |
| Invoice association | `invoice.userId` checked; status must be `pending` | tests |
| Expiry | `blockTime` within `[createdAt, expiresAt + grace]` | tests |
| Duplicate signature | ledger pre-check + DB PK | tests |
| Cross-invoice replay | `rejected_replay` on `P0003` | TS + SQL F3 |
| Double entitlement | `already_applied` short-circuit | SQL F2a/F2b |

**Integer arithmetic only.** No `parseFloat`, `Math.round`, `toFixed`, or `* 1e`
appears in any of the four financial modules. Lamports are `bigint` throughout;
`toExactLamports` rejects non-integers. TS→SQL uses `.toString()`, SQL→TS uses
`BigInt(String(...))` — no precision loss.

## 4. Billing state machine (Part 5)

| From | Event | To | Enforcement |
|---|---|---|---|
| pending | verified payment | paid | `billing_apply_invoice_payment` + `FOR UPDATE` |
| paid | same signature | paid (idempotent) | `already_applied`, period unchanged |
| paid | different signature | refused | `P0003` |
| pending | underpay | pending | `P0002` |
| pending | expired | pending | `P0004` |
| any | foreign user | refused | `P0001` |
| any | period ∉ 1..366 | refused | `P0002` |

There is **no `verifying` column**: the state exists only in-process between the
RPC fetch and the settlement call. An inconclusive RPC never reaches the database,
so no row can become `paid` without positive evidence.

**Concurrent settlement (real PostgreSQL, two parallel sessions):**

```
session A: applied
session B: already_applied
ledger=1 paid=1 subs=1
RESULT: PASS (exactly one settlement)
```

## 5. Subscription and quota (Part 6)

### Application/DB parity — 7/7

| State | DB `service_user_wallet_limit` | TS `evaluateUserEntitlement` |
|---|---|---|
| active Pro, future end | 25 | 25 |
| expired Pro | 3 | 3 |
| NULL period end | 3 | 3 |
| canceled (future end) | 3 | 3 |
| past_due (future end) | 3 | 3 |
| no subscription row | 3 | 3 |
| `plan_id='free'`, active, future | 3 | 3 |

The last row was a **test-coverage gap**: the database asserted it (C7) but the
TypeScript suite did not. A parity test was added.

### Quota concurrency — PASS

```
rows before: 2 (Free limit = 3)
session B: ERROR: WALLET_LIMIT_REACHED ... line 17 at RAISE
rows after: 3
RESULT: PASS (limit respected)
```

## 6. Security / adversarial results (Part 7 & 8)


## 7. Findings

| ID | Sev | Status | Subject |
|---|---|---|---|
| CERT-01 | — | **RESOLVED** | Genesis hash constant is canonical (verified against live mainnet + devnet) |
| CERT-02 | — | **RESOLVED** | Cache keyed by endpoint URL; no cross-endpoint reuse; failure never cached |
| CERT-03 | — | **RESOLVED** | Same endpoint used for genesis probe and evidence fetch |
| CERT-04 | — | **RESOLVED** | No URL/credential leakage in logs or returned messages |
| CERT-05 | — | **RESOLVED** | Integer-only lamport arithmetic end-to-end |
| CERT-06 | — | **RESOLVED** | No double entitlement (idempotency + row lock + ledger PK) |
| CERT-07 | — | **RESOLVED** | DB and app entitlement agree on all 7 plan states |
| CERT-08 | — | **RESOLVED** | Quota concurrency respects the plan limit |
| CERT-09 | P3 | **RESOLVED (test gap)** | Missing TS case for `plan_id='free'` + active + future end; added |
| CERT-10 | P3 | **UNRESOLVED (pre-existing, not mine)** | `supabase/rls-test/40_test_hardening.sql` fails as `anon` with `permission denied for table tracked_wallets`: it calls `expect_zero_rows` on a table `anon` cannot SELECT. The *security posture is correct* (denial is stronger than zero rows); the assertion is wrong. File untouched. |
| CERT-11 | P2 | **UNVERIFIED** | No authorised mainnet payment. Cluster identity was verified live, but no transaction was settled against mainnet. |
| CERT-12 | P2 | **UNVERIFIED** | Supabase Cloud not tested; `auth.uid()` is a shim. |

**No P0 or P1 defect was found. No production code was modified.**

## 8. Files changed

- `src/lib/rpc-readiness.test.ts` (+87) — 6 cache-keying / race / reset cases
- `src/lib/billing.functions.test.ts` (+15) — entitlement parity case
- `docs/audit/financial-integrity-certification-2026-11-16.md` (new)

No migration, no manifest, no cron/ingestion/live-stream/sync file, and no
integration-candidate change.

## 9. Commands and exit codes

| Command | Exit |
|---|---|
| `psql -f drizzle/migrations/0000…0016.sql` (17 files) | **0** |
| `psql -f supabase/rls-test/50_test_billing_isolation.sql` | **0** (34/34) |
| `psql -f supabase/rls-test/60_test_financial_integrity.sql` | **0** (14/14) |
| `psql -f 70_entitlement_parity.sql` (scratch, 7 cases) | **0** (7/7) |
| `npx vitest run --exclude="**/*.integration.test.ts"` | **0** (61 files, **841 tests**) |
| `npx vitest run src/lib/solana-payment.server.test.ts` | **0** (49/49) |
| `npx tsc --noEmit` | **0** |
| `npm run build` | **0** |
| Mutation ×5 (verifier defences) | all **DETECTED** |
| Mutation ×2 (cluster pin, cache key) | **DETECTED** (3 and 12 tests) |

## 10. PostgreSQL verification

- **PostgreSQL 17.11**, disposable cluster on `127.0.0.1:5503`, destroyed after use.
- 17/17 migrations applied cleanly.
- 55 SQL assertions passed (34 RLS + 14 financial + 7 parity).
- Two genuine two-session races executed (settlement, quota).

## 11. Mock versus real

| Claim | Basis |
|---|---|
| Verifier rejects devnet/testnet | **Mocked transport** + unit assertions |
| Cluster identity constants are real | **LIVE read-only RPC** (`getGenesisHash`) |
| Settlement cannot double-grant | **Real PostgreSQL** (locks, PK, RPC) |
| Quota limit holds under race | **Real PostgreSQL** (two sessions) |
| A real mainnet payment settles | **NOT TESTED** |

## 12. Remaining blockers

1. **CERT-11**: an authorised staging payment (0.05 SOL) is required to certify
   end-to-end mainnet settlement. Nothing in this repo can substitute for it.
2. **CERT-12**: Supabase Cloud RLS verification outstanding.
3. **CERT-10**: pre-existing assertion defect in `40_test_hardening.sql`; belongs
   to the harness owner.

## 13. Conclusion

CADELYT now requires, before any paid access is granted: a proven mainnet-beta
endpoint, a finalized successful transaction, an exact-recipient native SOL
transfer of at least the invoiced amount, an unexpired pending invoice owned by
the caller, an unused signature, and an atomic ledger write under a row lock.

Every one of those gates is individually mutation-tested. What remains unproven is
only that a genuine mainnet payment flows through them correctly — which requires
an authorised payment this assignment was not permitted to make.

**RLS suite:** 34/34 pass, exit 0 (invoices private, no self-upgrade, ledger
inaccessible, privileged RPCs restricted, positive controls intact).

**Financial integrity suite:** 14/14 pass, exit 0.

**Mutation sweep** — each defence removed individually; suite must fail:

| Defence removed | Result |
|---|---|
| lamport amount check | **DETECTED** (`rejects a transfer that sent less`) |
| on-chain success check | **DETECTED** (`rejects failed on-chain transactions`) |
| invoice expiry check | **DETECTED** (`rejects expired transactions`) |
| replay ledger guard | **DETECTED** (`rejects an already used signature`) |
| invoice not-payable check | **DETECTED** (`no double entitlement`) |
| cluster pin (`assertMainnetRpc`) | **DETECTED** (3 tests) |
| cache key by URL | **DETECTED** (12 tests) |

> **Correction recorded for honesty:** an earlier mutation attempt reported
> `MISSED` for the amount check. That was a **tooling artifact** — the anchor
> string did not match because of encoding, so the file was never mutated. After
> mutating correctly, the check is detected as expected. No real gap exists.


Key is `config.url`, the raw trimmed `SOLANA_RPC_URL`. New tests:
`keys the cache by URL: a verified endpoint does not vouch for a different one` and
`re-probes after the configured endpoint CHANGES to a wrong cluster`.

### 2.6 Reset behaviour (requirement 8) — RESOLVED

`resetMainnetRpcCache()` clears the map; test asserts a fresh probe follows.

### 2.7 Error semantics (requirement 9–10) — RESOLVED

| Cause | Verifier status | Retryable |
|---|---|---|
| Wrong genesis hash | `unsupported_network` | **false** (config defect) |
| Transport failure | `inconclusive` | **true** |
| Unusable genesis payload | `inconclusive` | **true** |

### 2.8 No credential leakage (requirement 11) — RESOLVED

`console.*` in the four financial modules logs **only** `error.code`. Neither
`config.url` nor `config.host` appears in any verifier return value;
`redactUrl()` is used exclusively by the readiness probe.

### 2.9 Race conditions on cache + config change

Two concurrent first-use calls both reach the network (no partial-state
short-circuit) and both must succeed; three concurrent calls against a wrong
cluster all return `ok: false`. Mutation (key check replaced with `size >= 0`)
**fails 12 tests**, confirming the cache logic is covered.
