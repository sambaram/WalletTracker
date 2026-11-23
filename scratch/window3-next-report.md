# Window 3 — Pro Conversion & Viral Loop Polish

## Summary

- Polished the connected-wallet checkout in `BillingStatusCard.tsx`.
  - The active invoice CTA reads **Pay with Connected Wallet**.
  - Wallet confirmation uses the explicit **Confirming Pro Pilot...** loading state.
  - Successful settlement shows a celebratory Pro activation toast.
  - Activation updates the shared `user-entitlement` query cache immediately, then invalidates entitlement and quota queries.
  - A `cadelyt:entitlement-updated` event is emitted for same-tab consumers.
- Synchronized Pro tier indicators without a page reload.
  - `SiteHeader.tsx` now consumes the shared entitlement query and displays **VIP PRO** on desktop and mobile.
  - `PricingTable.tsx` subscribes to entitlement updates and storage changes, showing **Current Plan (Active)** immediately.
- Added the dashboard viral PnL share experience in `ViralShareModal.tsx`.
  - High-contrast 1600×900 card with bold financial typography.
  - **Whale Tracker** badge and highlighted **+340%** return.
  - X/Twitter intent button labeled **Share on X**.
  - Referral attribution uses `https://cadelyt.com?start=ref_...`.
  - Copy, native/share-ready PNG generation, and download actions expose the 35% recurring SOL commission loop.
- Refined the forensics drawer snipe interface.
  - Custom SOL values are validated from `0.01` through `1,000`.
  - Pressing Enter opens the Jupiter V6 swap route.
  - Pro routing is labeled **PRO VIP // 0% FEE**.
  - Free routing is labeled **1% FEE (PRO: 0%)**.
  - Invalid values show responsive, accessible feedback without navigating away.

## Verification

```text
npx vitest run src/test/pricing-table-consistency.test.ts src/test/phase-l1-ui.test.tsx
2 test files passed, 17 tests passed

npm run typecheck
Passed with 0 TypeScript errors

npm run build
Passed for client, SSR, and Nitro/Vercel production output
```

The build only reports the existing Vite large-chunk advisory and the existing browser externalization advisory for `node:crypto`; neither blocks production output.
