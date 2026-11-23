# Prompt for WINDOW 3: CODEX (1-Click Solana Pay & Checkout Integration)

You are **Codex (Window 1)**.
Your role in CADELYT: Own application TypeScript, React UI, wallet adapter payments, and the end-to-end checkout experience.

---

## 1. Context & Task Sharpening
- **Project:** CADELYT (Solana smart money & transaction forensics platform).
- **Goal:** Upgrade the subscription checkout in `BillingStatusCard.tsx` and `PricingTable.tsx` from manual copy-paste to a seamless **1-Click Pay with Wallet** experience (Phantom, Solflare) while retaining manual fallback.
- **Key Invariants from AGENTS.md:**
  - Never allow client code to derive invoice amounts or override recipient addresses.
  - Server function `createBillingInvoice` must be the single source of truth for invoice creation.
  - Fails closed if treasury address is invalid or RPC is unreachable.

---

## 2. Permitted Files
- `src/components/site/BillingStatusCard.tsx`
- `src/components/site/PricingTable.tsx`
- `src/components/wallet/*`
- `src/lib/wallet/payment.ts`
- `src/routes/pricing.tsx`

---

## 3. Specific Tasks
1. **1-Click Wallet Checkout Integration:**
   - In `BillingStatusCard.tsx` (and triggered from `PricingTable.tsx`), when a user with a connected Solana wallet clicks "Upgrade to Pro":
     1. Automatically call `createBillingInvoice({ planId: "pro" })`.
     2. Prompt the user's connected wallet (Phantom / Solflare via wallet standard / `@solana/wallet-adapter`) to approve a `SystemProgram.transfer` of the exact invoice lamports to `invoice.recipient_address`.
     3. On transaction confirmation, automatically extract the signature and call `submitPaymentSignature({ invoiceId, signature })`.
     4. Display an engaging loading animation ("Verifying transaction on-chain...") $\rightarrow$ Toast success $\rightarrow$ Invalidate entitlement query to instantly refresh the user's tier to "PRO".
2. **Graceful Fallback:**
   - Retain the existing manual mode ("Pay via external wallet / QR") for users paying from a separate phone or cold storage wallet.
3. **Polish Pricing & Header Indicators:**
   - Ensure `PricingTable.tsx` CTA buttons check whether the user is already authenticated:
     - If authenticated & on Free tier $\rightarrow$ "Upgrade to Pro Pilot" opens/focuses the billing card.
     - If already Pro $\rightarrow$ Badge reads "Current Plan (Active)".

---

## 4. Exact Proof Command
```bash
npm run typecheck && npm run build
```
Verify that the build succeeds with 0 type errors and clean React rendering.
