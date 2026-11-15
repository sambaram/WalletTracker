# CADELYT — FRONTEND & PRODUCT MVP READINESS AUDIT

**Author:** Frontend Architecture and Product Experience Audit Lead  
**Audit Date:** 2026-11-15  
**Target Milestone:** CADELYT December 2026 MVP Launch  
**Workspace:** `C:\Users\Adm\Desktop\cadelyt-antigravity-agent` (`/mnt/c/Users/Adm/Desktop/cadelyt-antigravity-agent`)  
**Branch:** `work/antigravity-task`  
**Base Commit:** `c04fa16362a36fe34a3efd19dab89f4c2c245975`  
**Audit Status:** Complete — Strictly Read-Only (Zero Application Code Altered)  

---

## 1. Executive Summary

CADELYT is engineered as a focused, high-precision B2C Solana wallet monitoring terminal. The product visual system adheres strictly to a high-contrast dark aesthetic (pure black `#000000` base, subtle `#0a0a0a` card surfaces, `#262626` structural borders, and crisp white `#ffffff` typography) designed to evoke the gravitas and trust of an institutional financial terminal rather than a generic SaaS dashboard.

This audit establishes the ground truth of the committed frontend baseline (`c04fa16362a36fe34a3efd19dab89f4c2c245975`) across user journeys, component architectures, real-time data flows, visual polish, and automated test coverage.

### Key Audit Conclusions:
1. **Core Monitoring Engine is Production-Grade:** The core tracking workflow (Base58 address validation, multiplexed QuickNode WebSocket logs ingestion via SSE `/api/live-activity`, single-flight deduplication, and fee-payer attribution) is structurally robust and functional.
2. **Critical Financial Forensics Accuracy Gap (P0):** In the committed baseline, the transaction forensics drawer and activity panel fall through to a "Committed" MEV tip presentation when tip verification status is `UNKNOWN`. This must be replaced with the compile-time exhaustive `mapTipPresentation()` pattern (Gate A) to prevent misleading users regarding fee accounting.
3. **Missing Notification Settings UI (P1):** While the backend possesses complete infrastructure for Telegram linking (`telegram_links`, outbox queue, webhook processing, single-use token issuance), the frontend dashboard currently provides **zero** user interface to pair, configure, or monitor Telegram alert delivery.
4. **Product Scope & Marketing Misalignment (P1):** The marketing landing page (`/`), site header, and active routes (`/smart-money`) advertise advanced "Smart Money Discovery" and algorithmic PnL ranking as currently available or rolling out to Pro accounts, whereas no backend algorithms exist for this capability. For a December 2026 MVP, this must be explicitly designated as "Roadmap" to preserve user trust.
5. **Session & Tab State Persistence (P1):** The terminal dashboard manages navigation tabs and selected wallet IDs via transient React component state (`useState`), causing state resets upon browser refresh or navigation. Migrating to URL search parameters (`?tab=activity&wallet=<id>`) is required for professional multi-tab workflow and shareable links.

---

## 2. Workspace and Commit Verification

Audit execution was strictly confined to the isolated Antigravity agent worktree:
- **Working Directory:** `/mnt/c/Users/Adm/Desktop/cadelyt-antigravity-agent`
- **Active Git Branch:** `work/antigravity-task` (Verified via `git branch --show-current`)
- **Verified HEAD Commit:** `c04fa16362a36fe34a3efd19dab89f4c2c245975`
- **Commit Message:** `feat(release): tighten wallet activity integrity and checkpoint safety`
- **Working Tree State:** Completely clean (0 staged changes, 0 unstaged modifications prior to this report).
- **Baseline Distinction:** Confirmed that uncommitted changes from the primary worktree (such as the 7 tracked modified files and 145 scratch/audit files) were **not** present in this worktree. All assessments reflect the exact committed codebase.

---

## 3. Current Frontend Architecture

CADELYT is built on modern full-stack TypeScript technologies using **TanStack Start**, **TanStack Router**, **TanStack Query (v5)**, and **Tailwind CSS v4**:

```mermaid
flowchart TD
    Client[Browser Client] --> Router[TanStack Router / Routes]
    Router --> AuthGuard[Authenticated Layout Guard: /_authenticated]
    AuthGuard --> Dashboard[Terminal Dashboard: /dashboard]
    Dashboard --> Sidebar[DashboardSidebar]
    Dashboard --> Header[DashboardHeader]
    Dashboard --> MainView[Tab Views: Overview | Wallets | Activity | Intelligence | Billing | Settings]
    MainView --> ActivityPanel[WalletActivityPanel]
    ActivityPanel --> ForensicsDrawer[TransactionForensicsDrawer]
    ActivityPanel --> SSEHook[useLiveActivity Hook]
    SSEHook --> SSEEndpoint[SSE API: /api/live-activity]
    SSEEndpoint --> QuickNodeWSS[QuickNode Solana WSS]
    Dashboard --> ServerFns[TanStack Start Server Functions]
    ServerFns --> Supabase[Supabase DB / Auth / RLS]
```

### Architecture Strengths:
- **Clean Client/Server Separation:** Server functions (`@tanstack/react-start/createServerFn`) in `src/lib/*.functions.ts` strictly encapsulate database operations, Supabase service role keys, and cryptographic operations.
- **Robust Route Guarding:** `src/routes/_authenticated/route.tsx` enforces server-free authentication checks via `supabase.auth.getUser()`, throwing redirects to `/auth?mode=signin` before child routes render.
- **Fail-Safe Server Entry:** `src/server.ts` intercepts catastrophic SSR errors from Nitro/h3 and renders a standardized fallback error page (`src/lib/error-page.ts`) with correlation logging.
- **Real-Time Resiliency:** `useLiveActivity.ts` implements a multi-tier transport architecture:
  1. Multi-tab coordination via `BroadcastChannel("cadelyt-activity-sync")`.
  2. Server-Sent Events (SSE) stream connecting to `/api/live-activity`.
  3. Automatic exponential backoff with full jitter (up to 5 attempts).
  4. Automatic degradation to foreground polling (12s interval while document is visible).
  5. Gap recovery triggering on reconnect to ensure zero dropped transactions.

### Architecture Weaknesses & Technical Debt:
- **Transient State vs URL State:** Active dashboard tabs and selected wallet IDs are stored in local `useState` within `dashboard.tsx`, preventing browser back/forward navigation and deep-linking.
- **Static Intelligence Tab:** The "Activity Intelligence" view (`ActivityIntelligenceView.tsx`) is currently an educational presentation of the Forensics Drawer features rather than an active analysis view.
- **Unwired Server Endpoints:** Fully tested backend endpoints (e.g., `getTelegramLinkStatus`, `generateTelegramLinkToken`, `unlinkTelegram`) are completely disconnected from the presentation layer.

---

## 4. Product Journey Assessment

### 4.1 First-Time User Onboarding & Authentication
- **Entry Points:** Marketing landing page (`/`) features high-contrast CTAs ("Start Tracking", "Get Started") routing to `/auth?mode=signup`.
- **Authentication Flows (`/auth`):**
  - **Email & Password:** Validated client-side with 8-character minimum. Incorporates email-enumeration protection (CWE-204) by displaying an identical generic confirmation message regardless of whether an account exists.
  - **Google OAuth:** Configured with PKCE exchange via `getAuthCallbackUrl()`. Gracefully detects if OAuth is disabled in Supabase project settings.
  - **Password Recovery:** Fully routed via `/auth?mode=reset` with token verification before password input is displayed.
- **Onboarding Gap:** After signing up, a new user lands on `/dashboard` with 0 monitored wallets. The empty state shows a friendly prompt, but does not provide an immediate 1-click "Try with a demo wallet" (e.g., Foundation Treasury or Raydium Vault) to let the user immediately experience the live terminal before finding an address.

### 4.2 Dashboard Information Hierarchy
- **Desktop Layout:** 256px persistent left sidebar (`DashboardSidebar`), sticky top command bar (`DashboardHeader`), and a max-width 1280px central terminal canvas.
- **Visual Focus:** High-contrast bento layout on the Overview tab highlights:
  1. Primary Mainnet Telemetry & Watchlist Quota (7 columns).
  2. Live Stream Pulse & QuickNode status (5 columns).
  3. Active Watchlist table with immediate "Stream" action buttons (8 columns).
  4. Real-time Engine Architecture diagram (4 columns).
- **Navigation:** Segmented tabs for Overview, Tracked Wallets, Live Activity, Activity Intelligence, Billing & Quota, and Settings. Clear visual indicators (green pinging orb for live stream, tabular quota count `X/Y`).

### 4.3 Wallet Management Workflow
- **Form Validation (`WalletTrackerForm`):** Solana public addresses are validated in real-time using Base58 decoding (32-44 characters). Invalid characters (e.g., '0', 'O', 'I', 'l') trigger immediate inline warning feedback before form submission.
- **Metadata Tagging:** Supports custom labels and comma-separated tags.
- **Quota Enforcers:** When `walletCount >= walletLimit`, the submission button is disabled and an informative capacity banner directs the user to upgrade to Pro Pilot.
- **Watchlist Actions (`TrackedWalletsList`):** Users can copy addresses, open Solana Explorer / Solscan in a new tab, pause/resume live monitoring, and remove wallets (with native confirmation dialog).

### 4.4 Transaction Activity & Forensic Drawer
- **Activity Feed (`WalletActivityPanel`):**
  - Displays signature, relative timestamp, execution status (Success / Failed), classification (Swap / Transfer / Other), and wallet fee.
  - Real-time highlight: Newly incoming WebSocket transactions trigger an amber/emerald pulse and toast notification.
  - Filter Bar: Real-time search by signature or token mint, type filters (All, Swaps, Transfers), and status filters (Successful, Failed Only).
- **Forensic Drawer (`TransactionForensicsDrawer`):**
  - Slides in smoothly from the right (sheet component).
  - 10-section forensic audit: Slot, Execution Status, Involvement Verdict (Signer / Fee Payer / Observed Only), Tracked Wallet Fee, Network Fee, Failure Diagnostics (Program ID & Error), MEV Tip Accounting, Token Balance Deltas, SOL Balance Delta, and Raw Envelope JSON.

### 4.5 Subscription & Billing Experience
- **Crypto-Native Settlement (`BillingStatusCard`):**
  - Generates a real-time Solana billing invoice (`createBillingInvoice`) specifying the exact treasury address and lamport fee (0.05 SOL / 30 days).
  - Includes a live 60-minute countdown timer.
  - Accepts user transaction signature, verifies on-chain transfer to treasury, and automatically upgrades user entitlement and quota (from 3 to 25 wallets).
  - Clear separation between Dev / Testnet and Mainnet Live billing.

---

## 5. Visual and Responsive Assessment

| Viewport | Component / Surface | Visual / UX Evaluation | Status |
| :--- | :--- | :--- | :--- |
| **Desktop (≥1024px)** | Sidebar & Navigation | Flawless dark aesthetic, crisp icons, sharp borders (`#262626`), clean hover transitions. | **Pass** |
| **Desktop (≥1024px)** | Overview Bento Grid | Excellent visual balance; lighting effects (subtle ambient gradients) create depth without clutter. | **Pass** |
| **Desktop (≥1024px)** | Forensic Drawer | High density, excellent monospace typography, collapsible JSON viewer, copy buttons with toast feedback. | **Pass** |
| **Tablet (768px - 1023px)** | Sidebar to Sheet Drawer | Sidebar automatically hides; hamburger menu in header triggers smooth mobile Sheet navigation. | **Pass** |
| **Mobile (375px - 640px)** | Header Command Bar | Responsive breadcrumb shortens; network pill and quick switcher gracefully hide or condense. | **Pass** |
| **Mobile (375px - 640px)** | Watchlist Table | Switches from multi-column table to stacked responsive card rows (`block md:table-row`). | **Pass** |
| **Mobile (375px - 640px)** | Activity Table | Long signatures and addresses are truncated with `shortAddress(sig, 8)` to prevent viewport blowouts. | **Pass** |
| **Mobile (375px - 640px)** | Forensics Drawer | Full-width sheet; token delta tables need horizontal scrolling wrapper on very small screens. | **Minor Polish** |

---

## 6. Testing Assessment

### Existing Frontend Test Coverage:
- `src/components/site/BillingStatusCard.test.tsx`: Tests rendering of free vs pro entitlement, invoice generation state, countdown timer calculation, and payment signature submission.
- `src/components/site/WalletActivityPanel.test.tsx`: Tests activity table rendering, search query filtering, classification filtering, and status badge variants.
- `src/test/phase-l1-ui.test.tsx`: Deep regression suite for `TransactionForensicsDrawer`, signed SOL delta calculations, fee exclusion labels, and token delta formatting.
- `src/test/user-journey.test.ts`: End-to-end contract testing address validation, transaction normalization, checkpoint slicing, and billing failure semantics.
- `src/test/app-routing.test.tsx` & `authenticated-route.test.tsx`: Tests route tree navigation, redirect gates on unauthenticated requests.
- `src/test/theme-contract.test.ts`: Validates dark theme CSS custom property invariants.

### Coverage Gaps Identified:
1. **Wallet Tracker Form:** No isolated component test verifying Base58 input validation errors and capacity disabled state.
2. **Dashboard Overview:** No test verifying metric card calculations (active vs paused counts, quota percentage).
3. **Telegram Link Flow:** Zero tests (due to missing UI component).

---

## 7. Top 5 Prioritized Implementation Tasks for MVP Readiness

```
+---------------------------------------------------------------------------------+
|                               TASK PRIORITIZATION MATRIX                        |
|                                                                                 |
|  High Impact |  [Task 1: MEV Forensics Guard]      [Task 2: Telegram Alerts UI] |
|              |  (P0 - Financial Accuracy)          (P1 - Core MVP Channel)      |
|              |                                                                  |
|              |  [Task 3: Scope Alignment]          [Task 4: URL State Sync]     |
|              |  (P1 - Truth in Advertising)        (P1 - Terminal UX)           |
|              |                                                                  |
|  Low Impact  |                                     [Task 5: Onboarding Polish]  |
|              |                                     (P1 - User Retention)        |
|              +------------------------------------------------------------------+
|                 Critical / Low Complexity            High / Medium Complexity   |
+---------------------------------------------------------------------------------+
```

---

### Task 1 (P0): MEV Tip & Transaction Forensics Accuracy Guard (Gate A / B Enforcement)

- **Priority & Severity:** **P0 — Critical Financial Accuracy & Forensics Integrity**
- **Affected Files:**
  - `src/components/dashboard/TransactionForensicsDrawer.tsx`
  - `src/components/site/WalletActivityPanel.tsx`
- **Current Implementation & Evidence:**
  In the baseline commit `c04fa16362a36fe34a3efd19dab89f4c2c245975`, `TransactionForensicsDrawer.tsx` (lines 409-417) renders:
  ```tsx
  {row.status === "failed" || row.mev_tip.status === "ATTEMPTED_REVERTED" ? (
    <p className="text-amber-300 font-mono">Attempted MEV tip: ... (reverted with transaction)</p>
  ) : (
    <p className="text-emerald-300 font-mono">Committed MEV tip: ...</p>
  )}
  ```
  If `mev_tip.status` is `UNKNOWN`, it falls through to "Committed MEV tip" in emerald text. This falsely claims that an unverified tip was executed and debited.
- **Specific Problem:** Users investigating transactions are misled into believing tips were finalized when on-chain evidence is inconclusive. Furthermore, incomplete token metadata statuses (`partial`, `unavailable`) are not surfaced with prominent warning banners.
- **Recommended Solution:**
  1. Implement the strict `mapTipPresentation()` function in both `TransactionForensicsDrawer.tsx` and `WalletActivityPanel.tsx` with a TypeScript `never` exhaustiveness check for `MevTipStatus`:
     - `COMMITTED` -> "Committed MEV tip" (`text-emerald-300`)
     - `ATTEMPTED_REVERTED` -> "Attempted MEV tip (reverted with transaction)" (`text-amber-300`)
     - `UNKNOWN` -> "Unverified MEV tip (UNVERIFIED) — not confirmed as paid" (`text-amber-200`)
  2. Implement an amber warning banner in the drawer when `tokenMetadataStatus !== "complete"` explaining why token accounts could not be fully attributed.
- **Dependencies:** None (types exist in `src/lib/solana-activity.ts`).
- **Backend Coordination:** None; backend already outputs `mev_tip.status` and `token_metadata_status`.
- **Regression Risks:** Zero risk to backend; purely enforces presentation truthfulness.
- **Test Plan:**
  - Unit test in `phase-l1-ui.test.tsx` verifying that a row with `mev_tip: { status: "UNKNOWN" }` renders "UNVERIFIED" and does NOT render "Committed".
  - Unit test verifying warning banner renders for `partial` and `unavailable` metadata.
- **Acceptance Criteria:**
  - [ ] No `UNKNOWN` MEV tip renders with the word "Committed" or emerald styling.
  - [ ] Reverted transactions always indicate "Attempted" / "reverted".
  - [ ] TypeScript build fails if a new `MevTipStatus` enum member is added without explicit presentation mapping.
- **Estimated Complexity:** **S (Small — 1-2 hours)**

---

### Task 2 (P1): Telegram Alerts Integration & Channel Management UI

- **Priority & Severity:** **P1 — Core Product Capability Required for Launch**
- **Affected Files:**
  - `src/components/dashboard/DashboardSettingsView.tsx`
  - `src/components/dashboard/DashboardSidebar.tsx`
  - `src/lib/telegram-settings.functions.ts`
- **Current Implementation & Evidence:**
  The backend has complete server functions (`getTelegramLinkStatus`, `generateTelegramLinkToken`, `revokeTelegramLinkTokens`, `unlinkTelegram`), database tables (`telegram_links`, `telegram_link_tokens`, `telegram_alert_deliveries`), and outbox processors. However, `DashboardSettingsView.tsx` contains only User ID and RPC node telemetry. There is no user interface for Telegram.
- **Specific Problem:** CADELYT is an alert and wallet monitoring service, but users currently have no way to connect their Telegram to receive alerts.
- **Recommended Solution:**
  1. Add a "Telegram Notification Channels" card to `DashboardSettingsView.tsx`.
  2. Query `getTelegramLinkStatus` via TanStack Query (`["telegram-link-status"]`).
  3. If unlinked:
     - Render "Connect Telegram" button calling `generateTelegramLinkToken`.
     - Display deep-link button (`https://t.me/<bot>?start=<token>`) and copyable pairing token with a live 10-minute countdown.
     - Poll status or await user confirmation.
  4. If linked:
     - Display green "Active" badge, masked chat ID (`chatIdMasked`), and latest alert delivery status (`delivered`, `failed`, or `pending`).
     - Provide an "Unlink Telegram" button calling `unlinkTelegram`.
- **Dependencies:** `telegram-settings.functions.ts` (already implemented and tested).
- **Backend Coordination:** Verify environment variable `TELEGRAM_BOT_USERNAME` is populated on deployment.
- **Regression Risks:** Low; completely isolated to Settings view.
- **Test Plan:**
  - Component test for `DashboardSettingsView` mocking unlinked state, token generation, countdown, and linked state with masked ID.
- **Acceptance Criteria:**
  - [ ] User can click "Connect Telegram" and receive a valid deep link.
  - [ ] Pairing token expires visually after 10 minutes.
  - [ ] Linked state displays masked chat ID and last delivery health.
  - [ ] User can unlink Telegram with immediate UI reflection.
- **Estimated Complexity:** **M (Medium — 3-4 hours)**

---

### Task 3 (P1): Product Scope Realignment & Roadmap De-emphasis

- **Priority & Severity:** **P1 — Product Integrity & Trustworthiness**
- **Affected Files:**
  - `src/routes/index.tsx`
  - `src/routes/smart-money.tsx`
  - `src/components/site/SiteHeader.tsx`
  - `src/components/dashboard/DashboardSidebar.tsx`
  - `src/components/dashboard/ActivityIntelligenceView.tsx`
- **Current Implementation & Evidence:**
  - `src/routes/index.tsx` capability 2 lists "Smart money analytics" and links to `/smart-money`.
  - `src/routes/smart-money.tsx` claims "CADELYT ranks wallets only on what can be verified on-chain... Smart money discovery is being rolled out to Pro accounts."
  - `src/components/site/SiteHeader.tsx` navbar links to "Smart Money Discovery".
  - No backend algorithms for PnL calculation, trader clustering, or smart money ranking exist in the repo.
- **Specific Problem:** False advertising of non-existent features damages credibility for a financial intelligence product.
- **Recommended Solution:**
  1. In `SiteHeader.tsx`: Remove "Smart Money Discovery" from primary navigation or append a "Roadmap" badge.
  2. In `index.tsx`: Rephrase capability 2 to focus on "Transaction Forensics & Behavior Classification" rather than "Smart money analytics".
  3. In `smart-money.tsx`: Update copy to clearly frame this as a published research roadmap and methodology whitepaper for 2027, rather than an active Pro feature.
  4. In `DashboardSidebar.tsx`: Rename the "Activity Intelligence" tab to "Forensics Architecture" or merge its educational reference into the Live Activity Stream modal to reduce redundant navigation.
- **Dependencies:** None.
- **Backend Coordination:** None.
- **Regression Risks:** None (marketing copy and navigation adjustment).
- **Test Plan:**
  - Verify routing tests pass and navigation links resolve cleanly.
- **Acceptance Criteria:**
  - [ ] No marketing surface claims Smart Money Discovery is an active or Pro feature for December 2026.
  - [ ] Site header navigation reflects only operational MVP features.
- **Estimated Complexity:** **S (Small — 1-2 hours)**

---

### Task 4 (P1): URL-Synchronized State & Route Navigation

- **Priority & Severity:** **P1 — Usability & Financial Terminal Workflow**
- **Affected Files:**
  - `src/routes/_authenticated/dashboard.tsx`
  - `src/components/dashboard/DashboardSidebar.tsx`
  - `src/components/dashboard/DashboardHeader.tsx`
- **Current Implementation & Evidence:**
  `dashboard.tsx` uses `useState<DashboardTab>("overview")` and `useState<string | null>(null)` for `selectedWalletId`.
- **Specific Problem:**
  - Reloading `/dashboard` while inspecting a wallet's live stream resets the view to the Overview tab and the first wallet.
  - Users cannot bookmark or share links to a specific wallet's live activity (e.g., `/dashboard?tab=activity&wallet=ASxBrsc...`).
  - Browser back and forward buttons do not navigate through previously viewed tabs.
- **Recommended Solution:**
  1. Add TanStack Router search parameter schema to `src/routes/_authenticated/dashboard.tsx`:
     ```tsx
     export const dashboardSearchSchema = z.object({
       tab: z.enum(["overview", "wallets", "activity", "intelligence", "billing", "settings"]).optional().default("overview"),
       wallet: z.string().optional(),
     });
     ```
  2. Replace local `activeTab` and `selectedWalletId` with `Route.useSearch()` and `navigate({ search: ... })`.
  3. Default `wallet` to the first active tracked wallet if unspecified when navigating to `tab=activity`.
- **Dependencies:** TanStack Router (already in use).
- **Backend Coordination:** None.
- **Regression Risks:** Low; ensure tab changes use `replace: false` for history tracking or `replace: true` for quiet filter updates.
- **Test Plan:**
  - Route navigation test verifying that loading `/dashboard?tab=billing` directly mounts the billing card.
  - Test verifying wallet selection updates URL search parameters.
- **Acceptance Criteria:**
  - [ ] Refreshing the browser on any tab preserves the tab and selected wallet.
  - [ ] Browser back button returns to the previous tab.
- **Estimated Complexity:** **M (Medium — 2-3 hours)**

---

### Task 5 (P1): Watchlist Limit & Quota Upgrade Flow Polish

- **Priority & Severity:** **P1 — Monetization & Onboarding Conversion**
- **Affected Files:**
  - `src/components/dashboard/WalletTrackerForm.tsx`
  - `src/components/dashboard/TrackedWalletsList.tsx`
  - `src/components/dashboard/DashboardOverview.tsx`
  - `src/components/site/BillingStatusCard.tsx`
- **Current Implementation & Evidence:**
  Free tier limit is hardcoded to 3 wallets (`user_wallet_limit` RPC defaults to 3); Pro tier increases limit to 25.
  When capacity is reached, `WalletTrackerForm` shows an amber warning box with an "Upgrade to Pro (25 Wallets)" button.
- **Specific Problem:**
  - If a user reaches 3/3 wallets, clicking "Upgrade to Pro" switches tabs to Billing, but does not pre-select the Pro plan or automatically open the invoice dialog.
  - On mobile screens (375px), the capacity badge and form inputs experience tight padding.
  - In `TrackedWalletsList.tsx`, if the list is empty, there is no quick-fill demo action.
- **Recommended Solution:**
  1. Connect `onUpgradeClick` in `WalletTrackerForm` to trigger `navigate({ search: { tab: "billing", autoInvoice: "true" } })`.
  2. In `BillingStatusCard.tsx`, if `autoInvoice: true` is present, automatically trigger invoice generation if no active invoice exists.
  3. Add a "Sample Wallets" quick-paste dropdown in `WalletTrackerForm` when `walletCount === 0` (e.g. Solana Foundation, Raydium Fee Collector) to accelerate user trial.
  4. Ensure all mobile buttons have minimum 44px tap targets and proper touch margins.
- **Dependencies:** None.
- **Backend Coordination:** None.
- **Regression Risks:** Low.
- **Test Plan:**
  - Test that clicking upgrade smoothly transitions to billing and presents the payment invoice.
  - Verify mobile viewport layout at 375px.
- **Acceptance Criteria:**
  - [ ] Seamless 1-click transition from capacity limit alert to crypto invoice.
  - [ ] Clean mobile form rendering without text clipping or horizontal overflow.
- **Estimated Complexity:** **S-M (Small to Medium — 2 hours)**

---

## 8. Additional P2 & P3 Findings

### P2 — Important Product or UX Improvements
1. **Real-Time Token Expiration Resilience (`useLiveActivity.ts`):**
   If a user's Supabase access token expires during an extended monitoring session, the SSE stream receives a 401 response and permanently downgrades to offline mode. **Remediation:** Hook into `supabase.auth.onAuthStateChange` or intercept 401s to request a session refresh before retrying connection.
2. **Copy Feedback in Watchlist Rows (`TrackedWalletsList.tsx`):**
   When copying an address from the watchlist table, the copy check icon temporarily replaces the clipboard icon, but on mobile devices the toast alone can be obscured by browser address bars. Add an inline tooltip or subtle row flash.
3. **Forensic Drawer Mobile Horizontal Table Wrapper:**
   When inspecting transactions with 4+ token deltas on viewports under 400px, the inner table requires clear visual cues that horizontal scrolling is enabled (gradient edge mask).

### P3 — Post-Launch & Roadmap Considerations
1. **Multi-Wallet Aggregate Activity Stream:**
   Currently, the Live Activity feed focuses on one wallet at a time (`selectedWalletId`). A post-MVP feature is a combined unified firehose streaming transactions across all 25 watched wallets simultaneously.
2. **Trader Performance Attribution (True Smart Money):**
   Developing genuine on-chain FIFO cost basis models and token holding period analytics once adequate indexing infrastructure is provisioned.
3. **Custom Telegram Webhook Filters:**
   Allowing users to filter Telegram alerts by minimum SOL threshold (e.g. only alert on swaps > 5 SOL).

---

## 9. Explicit MVP Blockers

The following items are hard blockers for December 2026 launch readiness:

| Blocker ID | Description | Severity | Area |
| :--- | :--- | :--- | :--- |
| **BLK-01** | MEV Tip status `UNKNOWN` renders as "Committed" in Forensics Drawer and Activity Table. | **P0** | Data Integrity |
| **BLK-02** | Complete lack of Telegram connection / pairing UI in the terminal dashboard. | **P1** | Core Capability |
| **BLK-03** | Marketing pages advertise non-existent Smart Money ranking as live product functionality. | **P1** | Brand / Trust |
| **BLK-04** | Dashboard navigation resets to default on page refresh (no URL state synchronization). | **P1** | Usability |

---

## 10. Recommended Implementation Sequence

```mermaid
sequenceDiagram
    autonumber
    actor Dev as Frontend Engineer
    participant F as Forensics (Task 1)
    participant T as Telegram UI (Task 2)
    participant M as Marketing Scope (Task 3)
    participant U as URL State (Task 4)
    participant Q as Quota & Onboarding (Task 5)

    Note over Dev,F: Phase 1: Financial & Data Integrity (P0)
    Dev->>F: Implement mapTipPresentation & token warning banners
    F-->>Dev: Verified with phase-l1-ui.test.tsx

    Note over Dev,T: Phase 2: Core Alerting Feature (P1)
    Dev->>T: Implement Telegram Settings Card & Pairing Workflow
    T-->>Dev: Verified with live bot deep-link

    Note over Dev,M: Phase 3: Scope Alignment & Trust (P1)
    Dev->>M: Realign smart-money.tsx and index.tsx to Roadmap framing
    M-->>Dev: Verified navigation integrity

    Note over Dev,U: Phase 4: Usability & Terminal Polish (P1)
    Dev->>U: Refactor dashboard.tsx to TanStack Router search params
    U-->>Dev: Verified persistent refresh and back/forward

    Note over Dev,Q: Phase 5: Onboarding & Monetization (P1)
    Dev->>Q: Connect 1-click upgrade flow & sample wallet quick-fill
    Q-->>Dev: Full end-to-end user journey verified
```

---

## 11. Exact File Ownership Recommendations

To avoid conflicts with parallel agents (e.g., Cline Desktop operating on backend/solana reliability):

| Task | Primary Frontend Files Owned | Shared / Coordination Files |
| :--- | :--- | :--- |
| **Task 1: MEV Forensics** | `src/components/dashboard/TransactionForensicsDrawer.tsx`<br>`src/components/site/WalletActivityPanel.tsx` | `src/lib/solana-activity.ts` (Read-only contract reference) |
| **Task 2: Telegram UI** | `src/components/dashboard/DashboardSettingsView.tsx` | `src/lib/telegram-settings.functions.ts` (Existing server function) |
| **Task 3: Scope Alignment** | `src/routes/index.tsx`<br>`src/routes/smart-money.tsx`<br>`src/components/site/SiteHeader.tsx` | None |
| **Task 4: URL State Sync** | `src/routes/_authenticated/dashboard.tsx`<br>`src/components/dashboard/DashboardHeader.tsx`<br>`src/components/dashboard/DashboardSidebar.tsx` | None |
| **Task 5: Quota Polish** | `src/components/dashboard/WalletTrackerForm.tsx`<br>`src/components/dashboard/TrackedWalletsList.tsx`<br>`src/components/site/BillingStatusCard.tsx` | None |

---

## 12. Backend Coordination Requirements

1. **Telegram Bot Username:** Confirm that `TELEGRAM_BOT_USERNAME` (e.g. `CadelytBot`) is configured in production environment variables so deep-links construct valid URLs (`https://t.me/CadelytBot?start=...`).
2. **Mainnet Billing Treasury Address:** Confirm `CADELYT_BILLING_ADDRESS` is set to the designated multi-sig / cold storage Solana address for Pro Pilot subscription settlements.
3. **RPC Rate Limits:** Ensure QuickNode logsSubscribe WebSocket multiplexer has adequate connection limits for anticipated December 2026 concurrent user sessions.
