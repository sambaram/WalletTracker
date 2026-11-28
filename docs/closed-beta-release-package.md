# CADELYT — Closed Beta Release Package

**Document Status:** Complete & Ready for External Beta Onboarding  
**Sprint Date:** November 6, 2026  
**Target Audience:** Founder, Internal Team, and Invited Closed Beta Testers  
**Release Target:** Vercel Preview (Branch: `migration/vercel-preview-20261029`)  
**Backend Target:** Supabase Staging (`zafbemoqtnhtbccubfgu`, Singapore `ap-southeast-1`)  
**Production Isolation Status:** 100% Isolated (Zero risk of mutating Production `jlocpfuhffavjrnqirnb`)

---

## 1. Beta Product Description & Scope

CADELYT is a **B2C Solana crypto-intelligence SaaS** for individual traders. Its core value is helping users monitor public Solana wallets, inspect on-chain transaction flows, and receive notifications when tracked wallets make moves.

### What is LIVE and Verifiable in this Closed Beta:

- **Watchlist Management:** Add, label, tag, pause, resume, and remove any valid public Solana wallet (Base58 address validation).
- **On-Chain Activity Ingestion:** Inspect confirmed Solana transactions for watched wallets, with parsed transaction fees, status, event classification (`swap`, `transfer`, `other`), and token balance deltas (mint, amount, decimals).
- **Manual Activity Refresh:** On-demand sync via JSON-RPC client directly from the dashboard.
- **Telegram Notification Channel:** Single-use 15-minute token linking workflow and outbox dispatch architecture (requires bot token setup).
- **On-Chain Solana Crypto Billing:** Server-issued 1-hour invoices for the Pro Pilot plan (0.05 SOL / 30 days) with atomic on-chain transaction verification and subscription entitlement management.

### What is EXCLUDED / In Active Development (post-beta roadmap):

- **Automated Smart Money Clustering:** The 7-Day Smart Money Leaderboard is LIVE in the dashboard and in the curated public catalog on `/smart-money`; graph-based trader clustering and automated discovery of new wallets remain in development.
- **1-Click Web3 Wallet Adapter:** Phantom / Solflare wallet extension connection is not yet integrated. Payments are made via manual transfer and signature submission.
- **Fiat Subscriptions:** Stripe and credit card recurring billing are not supported in this beta.

---

## 2. Accurate Closed Beta Pricing & Entitlements

The marketing and application pricing is aligned strictly with the database capabilities:

| Plan Tier         | Price               | Duration | Tracked Wallets      | Included Features                                                                                                                           | Status              |
| ----------------- | ------------------- | -------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| **Free Tier**     | **$0**              | Ongoing  | **Up to 3 wallets**  | Manual on-chain activity refresh, basic transaction history, token flow inspection                                                          | **LIVE in Beta**    |
| **Pro Pilot**     | **0.05 SOL** (~$10) | 30 days  | **Up to 25 wallets** | On-demand & scheduled batch activity sync, Telegram alert delivery (setup required in beta), token balance deltas, priority founder support | **LIVE in Beta**    |
| **Advanced Tier** | —                   | —        | Up to 250 wallets    | Multi-condition alerts, automated whale tracking, developer API access                                                                      | **Q1 2027 Roadmap** |
| **Enterprise**    | Custom              | Custom   | Custom limits        | Dedicated RPC nodes, custom SLA, team seats                                                                                                 | **Roadmap**         |

---

## 3. Verified Preview Environment & Access Procedure

### Preview Environment Details:

- **Deployment URL:** `https://entire-page-pixel-catcher-jybwmcqod-sambaram-s-projects.vercel.app`
- **Deployment ID:** `dpl_6xqbGn7hG36YNMuWJYQByBnek1E5` (Commit `6dcec06`)
- **Backend Supabase Target:** Staging (`zafbemoqtnhtbccubfgu`)
- **Backend Database State:** 13 migrations applied, 10 application tables active with Row Level Security.
- **Production Isolation:** Production database (`jlocpfuhffavjrnqirnb`) has 0 application tables and is completely untouched.

### Access Control Notice (Vercel Deployment Protection):

> [!IMPORTANT]
> **Vercel SSO Protection is ACTIVE on Preview.**  
> When an external user navigates directly to the Preview URL, Vercel redirects them to `https://vercel.com/sso-api` (HTTP 302).  
> **How to grant tester access:**
>
> 1. **Option A (Recommended for External Testers):** The founder generates a **Vercel Shareable Link** or **Password Protection Bypass** in the Vercel Dashboard (_Project $\to$ Settings $\to$ Deployment Protection $\to$ Preview_).
> 2. **Option B (Dedicated Beta Domain):** Map a custom subdomain (e.g. `beta.cadelyt.com`) in Vercel to branch `migration/vercel-preview-20261029` with deployment protection disabled for that domain.
> 3. **Option C (Internal Team):** Invite tester to the Vercel Team with Viewer permissions.

---

## 4. Closed Beta Onboarding Walkthrough

Follow these steps to test CADELYT end-to-end:

### Step 1: Create a Beta Account

1. Open the Preview URL in your browser.
2. Click **Start Tracking** or navigate to `/auth?mode=signup`.
3. Enter your email and a password ($\ge 8$ characters).
4. Because this is the Staging environment, check your inbox (or verify email in Supabase Staging Auth).
5. Log in at `/auth?mode=signin`. You will be directed to `/_authenticated/dashboard`.

### Step 2: Add a Public Solana Wallet

1. On the **Watchlist** dashboard, paste any public Solana Base58 address (e.g., a known active wallet or DEX pool).
2. Enter a Display Name (e.g., `"Jupiter Whale"`) and optional tags (e.g., `"dex, swap"`).
3. Click **Add wallet**.
4. Confirm the wallet appears in the table with status _"Awaiting first sync"_.
5. Try adding 4 wallets on the Free tier to verify the **3-wallet limit guard** raises `WALLET_LIMIT_REACHED`.

### Step 3: Inspect On-Chain Activity

1. Click the **Activity** button next to your tracked wallet.
2. Click **Refresh** to trigger on-chain ingestion from the configured RPC.
3. Observe the parsed transactions:
   - Event classification badge (`Swap`, `Transfer`, `Other`).
   - Fee in SOL.
   - Expand the row to inspect **Token Balance Deltas** and the full transaction signature.
   - Click the explorer icon to verify the transaction on Solscan / Solana Explorer.

### Step 4: Link Telegram Alerts (When Bot Configured)

1. Scroll to the **Telegram Alert Notifications** card.
2. Click **Generate Telegram Link**.
3. Copy the 15-minute one-time link or click **Open in Telegram**.
4. Send `/start <token>` to the bot.
5. Refresh the dashboard; the card will display `Connected` with your masked Chat ID.

### Step 5: Upgrade to Pro Pilot (SOL Payment Verification)

1. On the **Subscription & Billing** card, click **Get Pro Pilot Invoice (0.05 SOL)**.
2. Note the issued 1-hour invoice with the treasury recipient address.
3. Send 0.05 SOL from your Solana wallet to the displayed treasury address.
4. Copy the transaction signature from your wallet or explorer.
5. Paste the signature into the input box and click **Verify & Settle**.
6. The server will verify the on-chain transfer and instantly activate your Pro entitlement (25 wallets) for 30 days.

---

## 5. Required External Credentials & Setup Checklist

To enable full end-to-end live operations on the Preview/Staging environment, configure the following environment variables in Vercel (_Project Settings $\to$ Environment Variables $\to$ Preview_):

| Variable Name             | Required Value                       | Purpose                                            | Current Beta Status                    |
| ------------------------- | ------------------------------------ | -------------------------------------------------- | -------------------------------------- |
| `SOLANA_RPC_URL`          | QuickNode or Helius Mainnet HTTP URL | Solana transaction fetching & payment verification | **Pending QuickNode Startup Approval** |
| `CADELYT_BILLING_ADDRESS` | Validated Solana public key (Base58) | Treasury recipient address for Pro Pilot invoices  | **Founder Configuration Required**     |
| `TELEGRAM_BOT_TOKEN`      | Bot API token from `@BotFather`      | Sending Telegram alerts                            | **Founder Configuration Required**     |
| `TELEGRAM_WEBHOOK_SECRET` | Secure random string (32+ chars)     | Authenticating incoming Telegram `/start` webhooks | **Founder Configuration Required**     |
| `CRON_SECRET`             | Secure random string                 | Authenticating `/api/cron/sync-wallets` runs       | **Configured in Staging Vault**        |
| `SUPABASE_SECRET_KEY`     | Staging service-role / secret key    | Elevated server operations on Staging DB           | **Configured on Staging**              |

---

## 6. Known Beta Limitations & Founder Notes

1. **Manual Payment Verification Friction:**
   - Beta users must manually transfer SOL from their wallet app and copy-paste the transaction signature.
   - _Roadmap Item:_ Integrate Solana Wallet Adapter (`@solana/wallet-adapter-react`) for 1-click Phantom/Solflare approval.
2. **Background Cron Polling Cadence:**
   - Vercel Hobby cron runs once per day (`0 0 * * *`). For near-real-time alerts in beta, the founder should trigger the `/api/cron/sync-wallets` endpoint periodically via an external cron service (or upgrade to Vercel Pro cron: `*/5 * * * *`).
3. **Smart Money is Live:**
   - The `/smart-money` page renders live curated 7-day realized win-rate / PnL metrics, and the dashboard leaderboard ranks tracked wallets. Graph-based trader clustering remains roadmap.
4. **QuickNode Approval Pending:**
   - While awaiting QuickNode Startup Program approval, the app can run against any standard Solana RPC endpoint.

---

## 7. Support & Issue Reporting

- **Technical Inquiries:** `support@cadelyt.com`
- **Repository Issues:** `https://github.com/sambaram/entire-page-pixel-catcher/issues`
- **Direct Founder Channel:** Private Telegram / Discord Beta Testing Group

---

## 8. Closed Beta Acceptance Checklist

- [x] **Database Isolation:** Preview connects to Staging (`zafbemoqtnhtbccubfgu`); Production (`jlocpfuhffavjrnqirnb`) is 100% untouched.
- [x] **Schema State:** 13 migrations active on Staging with 10 tables and RLS enabled.
- [x] **Authentication Hardening:** Email signup, signin, enumeration protection, and password reset session guards verified.
- [x] **Wallet Watchlist:** Adding, pausing, resuming, removing, and 3-wallet limit enforcement verified in code and tests.
- [x] **On-Chain Ingestion:** JSON-RPC parsing, fee calculation, event classification, and token delta extraction verified.
- [x] **Pricing & Entitlements Alignment:** Marketing pricing updated to match actual backend entitlements (0.05 SOL Pro Pilot, 25 wallets).
- [x] **Smart Money Live & Honestly Labelled:** 7-day realized-only leaderboard live in the dashboard and public curated catalog; no predicted PnL or invented win rates.
- [x] **Payment Verification Invariants:** Replay protection, native SOL transfer verification, and atomic database settlement verified in code.
- [ ] **External Credentials Configuration (Founder Action):** Set `CADELYT_BILLING_ADDRESS`, `SOLANA_RPC_URL` (QuickNode), and `TELEGRAM_BOT_TOKEN` in Vercel Preview environment variables.
- [ ] **Vercel Access Bypass (Founder Action):** Generate shareable link or bypass token for invited external beta testers.
