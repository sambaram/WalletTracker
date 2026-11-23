# Prompt for WINDOW 3: CODEX (Final Sprint — High-Converting Viral UI & 1-Click Wallet Checkout)

You are **Codex (Window 3)** in CADELYT.
Your Mission: Maximize conversion rates to Pro ($49/mo) and maximize user viral loop retention ($1M net worth milestone).

---

## 1. Context & Objectives
- **System**: CADELYT (Solana Smart Money & Whale Forensics Platform).
- **Core Conversion Engines**:
  - `BillingStatusCard.tsx` (Seamless 1-click Solana Pay / Wallet checkout with Phantom & Solflare).
  - `ViralShareModal.tsx` (1-click X/Twitter PnL bragging card & 35% referral link generation).
  - `PricingTable.tsx` ($49/mo Pro tier highlights, instant upgrade flow).

---

## 2. Permitted Files
- `src/components/site/BillingStatusCard.tsx`
- `src/components/site/PricingTable.tsx`
- `src/components/dashboard/ViralShareModal.tsx`
- `src/components/dashboard/TransactionForensicsDrawer.tsx`
- `src/lib/wallet/payment.ts`
- `src/routes/pricing.tsx`

---

## 3. Specific Tasks
1. **Polish 1-Click Wallet Checkout UX**:
   - In `BillingStatusCard.tsx`, ensure when user clicks "Pay with Connected Wallet", it requests signature smoothly with clear loading state, auto-submits confirmation, and triggers celebratory toast upon Pro tier activation.
2. **Viral PnL Share Card Polish (`ViralShareModal.tsx`)**:
   - Ensure the generated share card renders high-contrast typography, whale badge, PnL percentage (+340%), and embeddable X (Twitter) intent link:
     `https://twitter.com/intent/tweet?text=...&url=https://cadelyt.com?ref=...`
3. **Forensics Drawer Custom Snipe UI Polish**:
   - Check `TransactionForensicsDrawer.tsx`. Ensure the custom SOL input has responsive feedback, handles `Enter` key to open swap directly, and displays clean badges for Pro 0% vs Free 1%.
4. **Header & Pricing State Sync**:
   - Ensure navbar and pricing page accurately reflect user's real-time tier without requiring manual page reload.

---

## 4. Exact Proof Command
```bash
npx vitest run src/test/pricing-table-consistency.test.ts src/test/phase-l1-ui.test.tsx
npm run typecheck && npm run build
```
Verify that the build succeeds with 0 errors and production bundle builds cleanly.
