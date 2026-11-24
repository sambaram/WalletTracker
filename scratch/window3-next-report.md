# Window 3 — Season 1 Retention, Whale Radar & Viral Loop

## Delivered

- Added a shared **Live Whale Radar** module to the landing page and dashboard overview.
  - Three high-conviction cards: **Top Sniper $PNUT (+$420k)**, **$SOL Accumulator (14,000 SOL)**, and **Smart Money (85% win rate)**.
  - Each card opens its latest transaction dossier immediately; no address paste or wallet search is required.
  - The existing forensics drawer supplies the live transaction detail and one-click **Snipe** route into Jupiter.
  - Public Solana addresses are used for the curated dossiers, with preview guidance to verify chain state before trading.

- Activated **Season 1: Early Adopters Points** across retention surfaces.
  - Added a compact Season 1 announcement strip and points balance to the global header.
  - Added a full Season 1 banner to the dashboard with the earning ladder:
    - Connect wallet: `+100 Points`
    - Track a wallet: `+200 Points`
    - Each qualified 1 SOL swap: `+1,000 Points`
    - Verified friend invite: `+500 Points + 35% SOL`
  - Added a deduplicated local points ledger with wallet-connect, tracked-wallet, qualified-swap, and verified-referral event support.
  - Connecting a wallet and successfully tracking a wallet update the header/dashboard balances immediately without a refresh.

- Polished the viral PnL share receipt.
  - Preserved the `1600 × 900` high-resolution canvas and bold financial hierarchy.
  - Renamed the mark to **Whale Hunter**.
  - Rendered the actual referral URL using `https://cadelyt.com?start=ref_...`.
  - **Share on X** remains pre-filled with the PnL brag copy and referral link.

- Confirmed the wallet-first Pro Pilot checkout path.
  - Phantom/Solflare payment shows **Confirming Pro Pilot...** while the wallet transaction settles.
  - Successful settlement updates the shared entitlement cache and emits the entitlement event immediately.
  - The billing card exposes **VIP PRO** as soon as settlement completes; header and dashboard Pro indicators update without `F5`.

## Verification

```text
npx vitest run src/test/pricing-table-consistency.test.ts src/test/phase-l1-ui.test.tsx
2 files passed, 17 tests passed

npm run typecheck
Passed with 0 TypeScript errors

npm run build
Passed for client, SSR, and Nitro/Vercel production output
```

Additional wallet checkout regression run:

```text
src/components/site/BillingStatusCard.test.tsx
src/components/site/BillingStatusCard.wallet.test.tsx
10 tests passed
```

The build reports only the existing large-chunk and browser `node:crypto` externalization advisories; neither blocks production output.
