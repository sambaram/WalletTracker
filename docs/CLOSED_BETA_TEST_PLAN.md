# CADELYT — Closed-Beta End-to-End Test Plan

This test plan defines the scripted manual and automated verification scenarios to be executed with invited beta testers.

---

## Scenario Matrix

| ID | Feature Under Test | Input / Action | Expected Result | Pass Criteria |
| :--- | :--- | :--- | :--- | :--- |
| **TC-01** | **User Registration & Auth** | Enter valid email & password $\ge 8$ chars on `/auth?mode=signup` | User receives confirmation / session; redirects to `/dashboard` | User record created in `auth.users`, authenticated cookie set |
| **TC-02** | **Session Persistence** | Refresh dashboard or close/reopen browser tab | User remains authenticated without re-login prompt | Protected route permits navigation |
| **TC-03** | **Watchlist Addition (Valid)** | Add Solana address `6ZACBvgjh7F...` with label `"Jupiter Whale"` | Wallet added to table; status displays `"Awaiting first sync"` | Row created in `tracked_wallets` with `auth.uid() = user_id` |
| **TC-04** | **Watchlist Base58 Validation** | Enter invalid address `not-a-solana-key` | Form rejects submission immediately with toast error | Zero network request or database write |
| **TC-05** | **Free Tier Quota Guard** | Attempt to add a 4th wallet on Free Tier | Client toast: `"Wallet limit reached (3/3)"`; Server trigger throws `WALLET_LIMIT_REACHED` | Database row count remains strictly 3 |
| **TC-06** | **Wallet Modification** | Change label or tags on an existing tracked wallet | Wallet card updates immediately | `updateWallet` server function updates row; other tenants unaffected |
| **TC-07** | **Wallet Removal** | Click remove wallet and confirm prompt | Wallet disappears from watchlist | Row removed from `tracked_wallets`; historical activity preserved |
| **TC-08** | **Activity Sync & Truthfulness** | Trigger manual refresh on tracked wallet with transactions | Transactions appear with truthful status (Confirmed, Reverted · External, Failed, Unknown) | Missing metadata never shows false success |
| **TC-09** | **Pro Pilot Upgrade Flow** | Navigate to `/dashboard` $\to$ Billing $\to$ "Upgrade to Pro Pilot" | System issues 1-hour invoice with exact SOL amount and treasury address | Invoice created in `billing_invoices` with status `pending` |
| **TC-10** | **Payment Replay Protection** | Submit an already-used transaction signature on a new invoice | System rejects settlement with `"Signature already used on another invoice"` | Replay blocked; subscription remains unchanged |
| **TC-11** | **Logout Flow** | Click "Sign out" from sidebar / mobile drawer | Session cleared; redirected to landing page `/` | Authenticated cookie cleared; accessing `/dashboard` redirects to `/auth` |
