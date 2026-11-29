# CADELYT

**Solana Wallet Intelligence, Zero-Noise Telemetry & 1-Hop AML Compliance Terminal.**

Live Production: [https://cadelyt.com](https://cadelyt.com)

---

## Core Capabilities

- **Zero-Noise Whale Tracking:** Separates real wallet execution (`SIGNER_FEE_PAYER`, `SIGNER_NON_PAYER`, `WRITABLE_TARGET`) from passive MEV/aggregator mentions (`OBSERVED_ONLY` with `0 SOL` fee) and unsolicited micro-SOL dusting.
- **Verified-Build Checker (`solana-verify`):** the public `/program-verification` page asks the Solana Verified Builds service (`verify.osec.io`) whether a deployed program is verified, then compares its on-chain executable hash with the reproducible build hash. A hash mismatch is never reported as "verified" — even when an older `last_verified_at` exists — and "could not check" is kept distinct from "not verified". Remote build jobs (UUID) and the verified-program index are queryable too; see [`docs/program-verification.md`](docs/program-verification.md).
- **Scammer & Address Poisoning Detection:** Pure deterministic detection of lookalike address-poisoning transfers, spam token airdrops, and suspicious failed drain patterns (`src/lib/scam-detector.ts`).
- **2-Layer AML & 1-Hop Source-of-Funds Screening:**
  - **Layer 1 (0ms):** Built-in US Treasury OFAC SDN Solana list + live `sdn.csv` sync + custom/Supabase blocklists.
  - **Layer 2 (API):** Optional Scorechain Sanctions API integration with bounded caching.
  - **1-Hop Upstream Forensics:** Traces recent inbound SOL funders, co-signers, privacy pools (Elusiv, Light Protocol), and cross-chain bridges (Wormhole, deBridge, Mayan, Allbridge).
- **Real-Time Solana Telemetry:** Dedicated QuickNode Pro RPC/WSS streaming (`logsSubscribe`), single-flight transaction deduplication, exact `BigInt` SPL token & SOL balance delta calculation, and Jito/Helius MEV tip verification (`COMMITTED` vs `ATTEMPTED_REVERTED`).
- **Observation Mesh (RPC cost reduction):** Tenant-neutral chain facts stored once and reused across every watcher, attention-weighted polling for dormant wallets, and a durable credit ledger. Marginal RPC cost per added user trends toward zero. See [`docs/rpc/observation-mesh.md`](docs/rpc/observation-mesh.md) and the live `GET /api/rpc-economy` metrics.
- **Right-of-Way Read Plane (RPC latency under load):** Deadline-first scheduling with inherited human deadlines, weighted lanes so a dashboard never queues behind a backfill, admission control that refuses doomed reads before they occupy a slot, and AIMD capacity that adapts to provider 429s. Bulk work cannot be starved, and speculative work dies first. See [`docs/rpc/right-of-way.md`](docs/rpc/right-of-way.md).
- **Noise-Filtered Telegram Alerts:** Real-time per-user Telegram notifications with automated `OBSERVED_ONLY` / dusting suppression and `[SCAM / AML WARNING]` badges.
- **Wallet Intelligence on the alert line:** Every alert can carry the alerting wallet's _realized_ 7-day PnL and win rate (`📊 7D · PnL +85.2 SOL · WR 72% (13/18)`) plus a chain-verified freshness/funding flag (`🆕 Fresh wallet · funded 2m ago via Binance`). Pure average-cost accounting (`src/lib/wallet-alert-intel.ts`); a sell with no observed cost basis is excluded from the win rate instead of being guessed, and the freshness flag additionally requires short on-chain history so a newly-tracked old whale is never mislabelled.
- **Evidence-based Smart Money Leaderboard:** the public `/smart-money` catalog and authenticated dashboard rank closed round trips from stored Solana activity. Migrations `0027`-`0029` add the compact, per-wallet rolling 7-day feed below PostgREST's 1,000-row ceiling, while incomplete sells are excluded instead of being booked as profit. Seed or repair the curated catalog with `npm run backfill:curated`, then verify the deployed backend with `npm run verify:smart-money`.
- **Multi-Wallet Confluence Alerts:** `🔥 4 tracked wallets bought in 45s` — one service-role SQL function (`public.tracked_wallet_burst`, migration `0023`) counts distinct tracked/curated buyers of a mint inside a short window, so a cluster of independent wallets rotating into the same token is a single, unmissable banner instead of four unrelated prints.
- **Private List Confluence:** `⚡ LIST CONFLUENCE · 3/200 of your wallets bought in 90s` — migration `0024` adds a `p_user` scope plus `list_size`, so a paid user is told how many of **their own** watchlist wallets acted, never a global crowd count.
- **Conviction & Anomaly Filter:** every BUY can be compared with the same wallet's own 30-day average (`🔥 10x avg buy size · 5 SOL vs 0.5 SOL`) and flagged when it is the first buy of that mint in the window (`🆕 first buy in 30D`). Users can turn the tag into a delivery gate (`min_conviction_multiple`, migration `0026`) that holds back low-conviction buys while keeping first buys visible.
- **Burner-Wallet Rotation:** a tracked wallet moving ≥1 SOL to a never-seen address produces `🔗 Burner rotation · 15 SOL → …` with a one-tap `/watch` command. Freshness is proven by `getSignaturesForAddress` returning zero history; known CEX/bridge/sanctioned venues are never called burners.
- **Weekly Watchlist Health:** the Overview tab scores the user's own list from realized 7-day PnL and stored activity, surfaces the top three profit makers, and names dormant (30d) or sub-20% win-rate wallets with a reversible one-tap Pause.
- **Compact alert bodies:** Telegram link previews are disabled on every alert path (`disable_web_page_preview`), so a Solscan URL no longer expands into a screen-filling card and traders can scan many alerts per screen.

---

## Plans & alert entitlements

One catalogue (`src/lib/plans.ts`, mirrored by migration `0025_plan_tiers.sql`) decides every limit and every paid line. The alert outbox reads the recipient's tier and fails **closed** to Free if the lookup cannot prove an unexpired paid period.

| Tier        | Price    | Wallets | Wallet Intel (`📊 7D PnL/WR`, `🆕 Fresh`) | Confluence (`🔥`) | Conviction (`first buy in 30D`) |
| ----------- | -------- | ------- | ----------------------------------------- | ----------------- | ------------------------------- |
| Free        | $0       | 5       | —                                         | —                 | —                               |
| 7-day Trial | $5 once  | 100     | ✅                                        | ✅                | ✅                              |
| Starter     | $19 / mo | 25      | ✅                                        | —                 | —                               |
| Pro         | $49 / mo | 100     | ✅                                        | ✅                | ✅                              |

- The trial is its own invoice plan (`trial`, 7 days) that grants the Pro feature set until `current_period_end`; it is limited to one paid trial per account, never auto-renews, and drops to Free by itself.
- Wallet limits are enforced in PostgreSQL (`enforce_wallet_limit()` + `service_user_wallet_limit()`), so the UI cannot promise a quota the database will not honour.
- On-chain amounts come from `BILLING_SOL_USD` (USD list price converted to lamports) or per-plan overrides — see `.env.example`.

---

## Product analytics (PostHog, consent-gated)

`posthog-js` is wired into the app shell, but it is **opt-in twice**: the banner must receive "Accept analytics", and `VITE_POSTHOG_KEY` (public `phc_…` project key) must be configured. Until both are true no SDK is downloaded and every helper in `src/lib/analytics.ts` is a no-op. Pageviews are emitted from TanStack Router navigation, session replay is off unless `VITE_POSTHOG_SESSION_REPLAY="true"`, and a personal `phx_…` key is rejected at runtime so it can never reach a browser bundle.

```ts
import { captureAnalyticsEvent } from "@/lib/analytics";

captureAnalyticsEvent("billing_invoice_created", { plan: "pro" });
```

- **Framework:** TanStack Start + React + Vite + TypeScript (`exactOptionalPropertyTypes: true`)
- **Database & Auth:** Supabase PostgreSQL (RLS + Sign-In With Solana / SIWS)
- **Blockchain RPC:** QuickNode Solana Mainnet (HTTP + WebSocket)
- **Deployment:** Vercel (Nitro / Fluid Compute)

---

## Local Development

```bash
npm install
npm run dev
```

Run TypeScript check & tests:

```bash
npx tsc --noEmit
npx vitest run
```
