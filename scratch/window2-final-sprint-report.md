# Window 2 — Final Sprint: Penetration Test, Fee-Routing & Resilience Proof

Date: 2026-11-23
Role: Claude Code (Window 2)
Source prompt: `prompts/WINDOW_2_CLAUDE_CODE_TESTING.md`

## Verdict

**PASS for all four requested attack surfaces.** All adversarial scenarios fail
closed, the 1% platform-fee invariant is enforced server-side, and 100-response
429 / connection-loss storms complete without leaks or uncaught rejections.

| Evidence | Result |
|---|---|
| Exact proof command (4 files) | **190 / 190 passed**, ~2.5 s |
| New snipe adversarial suite | **10 / 10 passed** |
| `npm run typecheck` | **clean** |
| Scoped Window 2 typecheck (`scratch/tsconfig.window2.json`) | **clean** |
| Consumer regression suites (RPC, payment, settlement, activity) | **135 / 135 passed** |
| Full unit suite (`npm test`) | 983 / 984 — see "Concurrent worktree" |

Repeated the proof command three times: identical results, no flakiness.

## Changes made (permitted files only)

### `src/lib/jupiter-swap.server.ts`

1. **Immutable platform fee** (`getJupiterQuote`, line 105): `platformFeeBps` is
   no longer read from caller input. The outbound quote always requests
   `PLATFORM_FEE_BPS = 100`, even when a caller passes `0`, `NaN`, or `10_000`.
   Tests: `jupiter-swap.server.test.ts:226`.
2. **Fail-closed amount validation** (line 27 helper, used at line 105):
   `NaN`, `Infinity`, `-Infinity`, floats, zero, negatives, unsafe numbers,
   non-integers, and values above `u64::MAX` are rejected **before any network
   call**. Previously `Number("NaN") <= 0` was `false`, so `amount=NaN` and
   `amount=Infinity` could reach Jupiter.
3. **Address validation**: input/output mints, `userPublicKey`, and `feeAccount`
   must be base58 (32–44 chars). Query-injection strings (`...&ref=ATTACKER`,
   `<script>`, `javascript:`) never reach the URL builder.
4. **Quote fee integrity** (`validateFeeBearingQuote`, line 202): a swap
   transaction is refused unless the quote reports `platformFee.feeBps === 100`
   and exact positive integer in/out amounts. A missing fee block or `feeBps: 0`
   can no longer produce a 0%-fee swap transaction.
5. **`buildTraderExecutionLinks` hardening** (line 341): `isPro` is compared
   with `=== true`, so a truthy non-boolean (e.g. JSON string `"false"`, `1`,
   `{}`) can never unlock 0% fees. The treasury `ref` remains hardcoded and the
   mint is URI-encoded. Tests: `jupiter-swap.server.test.ts:509`.
6. **`calculateReferralSplit` hardening** (line 368): negative, fractional,
   unsafe, or non-numeric volumes throw `RangeError` instead of producing a
   negative/under-charged fee. Floor division still guarantees
   `referrer + treasury === platformFee`. Tests: `jupiter-swap.server.test.ts:556`.

### `src/lib/solana-rpc.server.ts`

7. **Body release on error responses** (`discardResponseBody`, line 487; called
   at lines 551/564/574/583): 401/403, 429, 502/503/504, and non-OK responses
   now cancel their unread body. During a 429 storm this releases sockets and
   buffers immediately instead of waiting for GC. The helper is best-effort and
   never masks the RPC error.

### Tests added

- `src/lib/jupiter-swap.server.test.ts:203` — adversarial fee-routing, amount,
  mint, slippage, timeout, key, and referral-split suites.
- `src/lib/solana-rpc-resilience.test.ts:375` — 100× HTTP 429, 100× connection
  failure, 100× JSON-RPC 429, abort-listener balance, body cancellation.
- `src/lib/solana-activity.test.ts:1895` — Meteora DLMM / Dynamic Pools,
  Raydium CPMM, Pump.fun bonding-curve edge cases.
- `src/test/window2-snipe-adversarial.test.tsx` — Telegram `/snipe`, callback
  data, and Drawer custom-amount stress suites.

## Task 1 — Adversarial Jupiter routing (`ref` / 0% fee)

**Result: attack not reachable.** Every layer fails closed.

| Attack | Defense | Evidence |
|---|---|---|
| Replace `ref` with attacker wallet | `ref` is the hardcoded `CADELYT_TREASURY_WALLET`; mint is `encodeURIComponent`-encoded so `&ref=`/`?ref=` inside a mint cannot add or replace params | `jupiter-swap.test.ts:509-555`; `jupiter-swap.server.ts:341` |
| Pass `platformFeeBps: 0` to the quote builder | Caller value ignored; wire value is always `100` | `jupiter-swap.test.ts:226-250` |
| Build a swap from a quote with no/0 fee | `validateFeeBearingQuote` refuses; fetch is never called | `jupiter-swap.test.ts:397-450` |
| Truthy-but-not-boolean `isPro` unlocks 0% | Strict `isPro === true` | `jupiter-swap.test.ts:530-538` |
| Free user asks Telegram for 0% | Server derives `isProUser` only from `telegram_links` → `subscriptions`; missing link, DB error, expired/non-Pro/trialing-without-end all resolve to `false` → 1% ref link. `supabaseAdmin` missing also throws into the same catch → `false` | `telegram-webhook.server.ts:196-218`, `:58-97`; covered by `src/test/telegram/telegram-final-sprint.test.ts` (concurrent window) |
| Snipe amount changes the fee tier | Amount is display/URL only; never selects a fee tier | `telegram-webhook.server.ts:190-257` |

Note: the Telegram webhook file was being refactored by another window during
this pass; the audit above is of the version at 22:00. Its new
`isActiveTelegramProSubscription` additionally requires a **future**
`current_period_end`, which is stricter than the previous check.

## Task 2 — Custom snipe input stress

| Input | Telegram `/snipe` | Callback data | Drawer |
|---|---|---|---|
| `0.000000001` | accepted = 1 lamport (preview link only) | rejected by bot payloads | invalid (< 0.01) |
| `0` | rejected (`ignored`) | rejected | invalid |
| `-5` | rejected (regex) | rejected | invalid |
| `1000000` | rejected (> 1000) | parser accepts, URL builder refuses | invalid (> 1000) |
| `NaN`, `Infinity`, `-Infinity` | rejected | rejected | input sanitized / invalid |
| `1e3`, `1e309`, `.5`, `5.`, `1.5.5`, `0x10` | rejected | `1e999` rejected | sanitized / invalid |
| Arabic-Indic `١٢`, `1.5🥇` | rejected (ASCII-only grammar) | n/a | sanitized / invalid |
| SQLi (`1; DROP TABLE users;--`, `' OR 1=1--`) | rejected | rejected | sanitized / invalid |
| 400-digit amount | rejected (`Infinity`) | rejected | invalid |
| `<script>` / `&ref=ATTACKER` mint | rejected | rejected | n/a |

Drawer behavior proved by `window2-snipe-adversarial.test.tsx:224`: for every
malformed value the Jupiter links are byte-identical, `aria-invalid="true"`, and
the Snipe button is disabled. Valid amounts are limited to finite values in
`[0.01, 1000] SOL`.

## Task 3 — Meteora / Raydium CPMM / Pump.fun edge cases

`solana-activity.test.ts:1898-2210`:

- **Meteora DLMM buy** routed by Jupiter with the actual swap in an inner
  instruction: only the wallet-owned token account contributes; pool vaults
  owned by the pool authority are excluded. Exact `+123456000000` @ 6 decimals,
  fee-excluded SOL delta `-50,000,000`.
- **Meteora Dynamic Pools sell** of `u64::MAX` via an inner `programId` string
  (top-level is a compute-budget call): raw delta
  `-18446744073709551615` @ 9 decimals is preserved exactly; `uiAmountDelta` is
  `null` rather than a rounded float.
- **Raydium CPMM swap** with 0-decimal and 6-decimal accounts: exact `-10` and
  `+1500000`, `uiAmountDelta -10` / `1.5`, pool vaults excluded.
- **Missing owner metadata** on a pool vault → `token_metadata_status:
  "partial"`; the ambiguous account contributes nothing (never assumed
  wallet-owned, never assumed zero).
- **Pump.fun bonding-curve sell** that closes the wallet token account: full
  negative `-500000000` @ 6, pool vault excluded, SOL delta `+50,000,000`
  (fee-excluded).
- The DEX registry contains Meteora DLMM `LBUZ…`, Meteora Dynamic Pools `Eo7…`,
  Raydium CPMM `CPMM…`, and Jupiter v6; detection works for top-level and inner
  instructions, by `programId` or `programIdIndex`.

## Task 4 — RPC 429 / connection-loss storms

`solana-rpc-resilience.test.ts:378-560`:

| Scenario | Result |
|---|---|
| 100 sequential calls, every response HTTP 429 (`Retry-After: 0`) | 400 fetches (1 + 3 retries each); **all** reject `rate_limited`; `totalRequests=400`, `retriesCount=300`, `rateLimitResponses=400`; limiter active/queue = 0; **0 unhandled rejections** |
| 100 connection failures (`TypeError: fetch failed`) | 300 fetches (1 + 2 retries); all reject `network`; limiter drained; **0 unhandled rejections** |
| 100 JSON-RPC `-32005` errors inside HTTP 200 | all classify `rate_limited`; `rateLimitResponses=100` |
| 20 retried calls sharing one `AbortSignal` | `addEventListener` count === `removeEventListener` count (no leaked listeners) |
| 401 / 429 / 503 responses | unread body `cancel()` called exactly once per response |

Existing jitter tests (50 iterations per bound) confirm
`random(0, min(MAX, BASE·2^(n-1)))` stays within bounds and honors
`Retry-After` (capped at 3 s by design).

## Findings outside Window 2 edit scope (advisory)

| Severity | Finding | Impact | Recommendation |
|---|---|---|---|
| Low | Callback parser has no upper amount bound (`snipe:<mint>:1000000` parses), while `buildTelegramSnipeSwapUrl` throws above 1000 | An uncaught throw would return HTTP 500. Callback data is Telegram-signed and generated only by the bot (0.5 / 2.0 / custom), so it is not user-forgeable | Bound `amountSol <= 1000` in `parseTelegramActionUpdate` |
| Low | `TransactionForensicsDrawer.tsx` duplicates the URL builder with a hardcoded treasury and interpolates the mint without `encodeURIComponent` | A hostile RPC response could place `&ref=…` in a mint and alter the client-side link. No funds path; display only | Reuse `buildTraderExecutionLinks` from `jupiter-swap.server.ts` |
| Info | Drawer custom amount is not passed to Jupiter (`amount` param absent); it only gates the button | "Snipe 7.5 SOL" opens Jupiter's default page. Telegram now passes `amount` | Append `amount` via `buildTelegramSnipeSwapUrl`-style helper |
| Info | Telegram accepts `0.000000001` SOL (1 lamport); Drawer minimum is `0.01` | Inconsistent dust policy; both are preview-only | Align the minimum if desired |
| Info | `isActiveTelegramProSubscription` treats `trialing` Pro with a future `current_period_end` as active | Expected for trials; confirm product intent | Document explicitly |
| Info | `rawBigIntToSafeNumber` guarantees magnitude ≤ `MAX_SAFE_INTEGER`, not bit-exact fractional decimals | `uiAmountDelta` may be a close double; raw `amountDelta` strings are exact and UI prefers them | Keep raw as the source of truth (already the case) |

## Concurrent worktree note

Several windows edit this checkout simultaneously. During this pass another
window modified `activity.functions.ts/.test.ts`, `telegram-*`,
`TransactionForensicsDrawer.tsx`, `BillingStatusCard.tsx`, `PricingTable.tsx`,
and `migration-manifest.*`. Consequences observed and attributed:

- `npm run typecheck` briefly failed at `activity.functions.test.ts:389`
  (exactOptionalPropertyTypes); it went green once that window's fix landed.
  Window 2 files also typecheck in isolation via
  `npx tsc -p scratch/tsconfig.window2.json --noEmit`.
- `npm test` ends at 983/984 because `safe-migration-runner.test.ts:35` still
  expects 18 migrations while `migration-manifest.ts` now lists 19 (new
  `0018_wallet_activity_address_feed_index.sql`). Both files belong to another
  window's in-flight change; Window 2 touched neither.
- Window 2 did **not** modify `telegram-webhook.server.ts`,
  `telegram-link-webhook.ts`, `telegram-alert.ts`, or the Drawer, to avoid
  collisions; those surfaces were audited read-only.

## Reproduction

```bash
# Exact proof command
npx vitest run src/lib/solana-activity.test.ts src/lib/phase-l1-accuracy.test.ts \
  src/lib/solana-rpc-resilience.test.ts src/lib/jupiter-swap.server.test.ts
npm run typecheck

# New snipe suite
npx vitest run src/test/window2-snipe-adversarial.test.tsx

# Scoped typecheck (immunizes against concurrent-window edits)
npx tsc -p scratch/tsconfig.window2.json --noEmit

# Downstream consumers
npx vitest run src/lib/solana-rpc.test.ts src/lib/solana-reliability.regression.test.ts \
  src/lib/rpc-readiness.test.ts src/test/activity-intelligence.regression.test.ts \
  src/lib/billing-settlement.server.test.ts src/lib/solana-payment.server.test.ts
```
