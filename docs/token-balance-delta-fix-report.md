# CADELYT — TOKEN BALANCE DELTA ACCURACY FIX REPORT

**Document Path:** `docs/token-balance-delta-fix-report.md`  
**Date:** November 7, 2026  
**Target Branch:** `migration/vercel-preview-20261029`  
**Commit SHA:** [`4fc48c8`](https://github.com/sambaram/entire-page-pixel-catcher/commit/4fc48c8)  
**Production Baseline:** `origin/main` at `21a2c0e` (Strictly Untouched)

---

## 1. Root Cause Analysis

### Investigation of Observed Anomaly
On live Mainnet transaction `3ixgoXurmqxrNEiiiAAU1g68x7s6zC1819d44a2sA64uA4tZt1Zp1R5cR4Bvh98k6Y54mS4Wk5sVqS4KiR5H`, the UI previously displayed two opposing deltas for the same token mint (`63LfDmNb3MQ8mw9MtZ2To9bEA2M71kZUUGq5EHJpump`):
* `-685027.1639900208`
* `+685027.16399`

### Verified Technical Root Cause
Inspection of the raw Solana JSON-RPC `getTransaction` payload revealed two distinct flaws in the original `computeTokenDeltas` implementation:

1. **Lack of Account Ownership Filtering:**
   * In Solana transactions (such as AMM swaps on Raydium/Pump.fun), `meta.preTokenBalances` and `meta.postTokenBalances` contain token accounts belonging to **all** participants (the trader, liquidity pools, bonding curves, and routing vaults).
   * Account index 16 was a pool/curve account owned by `9kYprBfp...` whose balance decreased by `685027163990` raw units.
   * Account index 8 was the tracked trader's associated token account owned by `5wJGoVtq...` whose balance increased by `685027163990` raw units.
   * The legacy parser had no concept of the tracked wallet address (`walletAddress` was not even accepted as a parameter). It keyed records by `${accountIndex}:${mint}` and iterated over all accounts in the transaction, reporting balance changes for pool accounts as if they occurred to the tracked user.

2. **Floating-Point IEEE-754 Precision Artifacts:**
   * The calculation evaluated `uiAmountDelta = afterUi - beforeUi` using native JavaScript 64-bit floats.
   * Floating-point subtraction on decimal numbers produced `0 - 685027.16399 = -685027.1639900208` instead of `-685027.16399`.

---

## 2. Files Changed

1. **`src/lib/solana-activity.ts`**:
   * Updated `computeTokenDeltas` to accept `(meta, walletAddress, accountKeys)`.
   * Added `isAccountOwnedByWallet` to verify token account ownership via `entry.owner === walletAddress` or resolving `accountIndex` against transaction `accountKeys`.
   * Switched delta calculation to exact `BigInt` raw amounts (`deltaRaw = afterRaw - beforeRaw`).
   * Grouped and summed deltas across multiple accounts for the same mint into a single net delta.
   * Filtered out net 0 deltas (`acc.netRaw === 0n`), properly handling intra-wallet transfers.
   * Implemented `rawToUiAmount` for exact string-based decimal conversion without IEEE-754 precision artifacts.
   * Updated `normalizeActivity` to accept `walletAddress` and pass `accountKeys` and `walletAddress` down to `computeTokenDeltas`.

2. **`src/lib/activity.functions.ts`**:
   * Passed `wallet.address` to `normalizeActivity(info, tx, wallet.address)` in `runSync`.

3. **`src/components/site/WalletActivityPanel.tsx`**:
   * Updated table column header from `Amount Delta` to `Net Amount Delta`.
   * Updated section header to `Token Balance Deltas (Net)`.
   * Enhanced sign formatting when `uiAmountDelta` is null to respect raw string signs.

4. **`src/lib/solana-activity.test.ts`**:
   * Added comprehensive regression test suite covering all 9 required scenarios plus a test replicating the exact live Pump.fun/Raydium Mainnet transaction.

---

## 3. Calculation Logic: Before vs. After

| Feature | Legacy Implementation | Fixed Implementation |
| :--- | :--- | :--- |
| **Account Scope** | All accounts in transaction | Only accounts owned by tracked wallet |
| **Keying / Grouping** | `${accountIndex}:${mint}` | Grouped by `mint` |
| **Multi-account Aggregation** | Separate row per account | Summed into single net delta per mint |
| **Intra-wallet Transfers** | Showed +X and -X on same wallet | Net delta is 0; omitted from display |
| **Arithmetic Engine** | Float subtraction (`afterUi - beforeUi`) | Exact `BigInt` subtraction (`afterRaw - beforeRaw`) |
| **UI Decimal Conversion** | Float-based | Exact decimal string formatting (`rawToUiAmount`) |
| **New / Closed Accounts** | Pre/post missing handled via 0 ui | Handled via `0n` BigInt raw amount |

---

## 4. Regression Coverage (All 9 Required Scenarios)

All 9 scenarios are implemented and validated in [`src/lib/solana-activity.test.ts`](file:///mnt/c/Users/Adm/Desktop/cadelyt-antigravity/src/lib/solana-activity.test.ts):

1. **A simple single-account token receipt:** Verified positive delta (+50.0).
2. **A simple single-account token spend:** Verified negative delta (-30.0).
3. **A transfer between two accounts owned by the same tracked wallet:** Net change is 0; omitted from deltas.
4. **A transfer where the wallet sends tokens from one account and receives fewer into another:** Net negative delta computed accurately.
5. **A transaction where the tracked wallet receives a token from another party:** Only the tracked wallet's positive delta is included; counterparty account ignored.
6. **A newly created token account:** Handled correctly (pre=0, post=100 -> +100).
7. **A closed token account:** Handled correctly (pre=100, post=0 -> -100).
8. **Multiple different token mints in a single transaction:** Tracked independently with correct decimals and net amounts.
9. **Tokens with different decimal places:** Tested across 0, 6, 9, and 18 decimals; exact formatting preserved without scientific notation or precision loss.

*Bonus Real-world Test:* Verified against exact Raydium/Pump.fun swap data matching signature `3ixgoXurmqxr...`. The tracked wallet shows only the single net delta `+685027.16399`, completely eliminating the pool's `-685027.1639900208`.

---

## 5. Verification Results

* **Typecheck (`tsc --noEmit`):** Clean (0 errors). Enforced `exactOptionalPropertyTypes: true`.
* **Unit & Contract Tests (`vitest run`):** 41 test files passed, 496/496 tests passed (100%).
* **Production Build (`vite build`):** Succeeded in 1.43s (client) and 1.47s (SSR).

---

## 6. Git Status & Safety

* **Branch:** `migration/vercel-preview-20261029`
* **Commit SHA:** `4fc48c8` (fix), `693cd15` (report)
* **Commit Message:** `fix(activity): aggregate net token balance deltas per tracked wallet and eliminate float precision artifacts`
* **Remote Status:** Pushed to `origin/migration/vercel-preview-20261029`
* **Production Safety:**
  * `main` branch: Untouched (`21a2c0e`).
  * Production database (`jlocpfuhffavjrnqirnb`): Untouched (0 application tables).
  * Staging database (`zafbemoqtnhtbccubfgu`): Clean and operational.

---

## 7. Live Preview Deployment & Browser Acceptance Verification

* **Deployment ID:** `dpl_5p4C5AxcLNxp4dFWoQs9b2eSTXrT` (commit `693cd15`) / `dpl_XRngDv8hQmfLKetqsHwzSDSd5Lq1` (commit `4fc48c8`)
* **State:** **`READY`**
* **Preview URL:** `https://entire-page-pixel-catcher-e7iqgy2pg-sambaram-s-projects.vercel.app`
* **Active Shareable Link (Bypass Token):**
  ```
  https://entire-page-pixel-catcher-e7iqgy2pg-sambaram-s-projects.vercel.app/?_vercel_share=inlC1a4XYqZPVItRprGMVbezrOZpNLFc
  ```

### Live End-to-End Verification Steps Completed
1. **Authenticated Session & Dashboard:** Logged in as test user `beta-tester-1793974335658@example.com` on the live Vercel Preview deployment.
2. **Tracked Wallet Ingestion:** Added Raydium Trader Bot (`5wJGoVtqi94wM19GZSGjZYsYz7FbJyLhM95Wz7e4v4eV`) and triggered a manual on-chain refresh against live Solana Mainnet.
3. **Confirmed Net Token Balance Deltas:**
   * Ingested 10 live transactions from Solana Mainnet.
   * Every single transaction with token activity displayed exactly **`(1 token delta)`** representing only the tracked wallet's change.
   * Opposing liquidity pool and bonding curve deltas were **100% eliminated**.
   * Exact integer values (`amountDelta`) and decimals were cleanly preserved without scientific notation or float inaccuracies.
4. **Captured Visual Artifacts:**
   * [step36-raydium-vault-active.png](file:///home/sambaram12/.gemini/antigravity/brain/32b0fd7f-ff9d-401a-9b76-ff104abf6726/step36-raydium-vault-active.png): Activity table showing authority wallet `5Q544fKr...` with 0 phantom pool token deltas.
   * [step38-trader-bot-synced.png](file:///home/sambaram12/.gemini/antigravity/brain/32b0fd7f-ff9d-401a-9b76-ff104abf6726/step38-trader-bot-synced.png): Dashboard with `Raydium Trader Bot` synced live on 11/7/2026.
   * [step39-trader-bot-deltas-expanded.png](file:///home/sambaram12/.gemini/antigravity/brain/32b0fd7f-ff9d-401a-9b76-ff104abf6726/step39-trader-bot-deltas-expanded.png): Expanded token delta table displaying `Token Balance Deltas (Net)` and `Net Amount Delta` with exact single net values.

