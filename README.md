# CADELYT

**Solana Wallet Intelligence, Zero-Noise Telemetry & 1-Hop AML Compliance Terminal.**

Live Production: [https://cadelyt.com](https://cadelyt.com)

---

## Core Capabilities

- **Zero-Noise Whale Tracking:** Separates real wallet execution (`SIGNER_FEE_PAYER`, `SIGNER_NON_PAYER`, `WRITABLE_TARGET`) from passive MEV/aggregator mentions (`OBSERVED_ONLY` with `0 SOL` fee) and unsolicited micro-SOL dusting.
- **Scammer & Address Poisoning Detection:** Pure deterministic detection of lookalike address-poisoning transfers, spam token airdrops, and suspicious failed drain patterns (`src/lib/scam-detector.ts`).
- **2-Layer AML & 1-Hop Source-of-Funds Screening:**
  - **Layer 1 (0ms):** Built-in US Treasury OFAC SDN Solana list + live `sdn.csv` sync + custom/Supabase blocklists.
  - **Layer 2 (API):** Optional Scorechain Sanctions API integration with bounded caching.
  - **1-Hop Upstream Forensics:** Traces recent inbound SOL funders, co-signers, privacy pools (Elusiv, Light Protocol), and cross-chain bridges (Wormhole, deBridge, Mayan, Allbridge).
- **Real-Time Solana Telemetry:** Dedicated QuickNode Pro RPC/WSS streaming (`logsSubscribe`), single-flight transaction deduplication, exact `BigInt` SPL token & SOL balance delta calculation, and Jito/Helius MEV tip verification (`COMMITTED` vs `ATTEMPTED_REVERTED`).
- **Observation Mesh (RPC cost reduction):** Tenant-neutral chain facts stored once and reused across every watcher, attention-weighted polling for dormant wallets, and a durable credit ledger. Marginal RPC cost per added user trends toward zero. See [`docs/rpc/observation-mesh.md`](docs/rpc/observation-mesh.md) and the live `GET /api/rpc-economy` metrics.
- **Right-of-Way Read Plane (RPC latency under load):** Deadline-first scheduling with inherited human deadlines, weighted lanes so a dashboard never queues behind a backfill, admission control that refuses doomed reads before they occupy a slot, and AIMD capacity that adapts to provider 429s. Bulk work cannot be starved, and speculative work dies first. See [`docs/rpc/right-of-way.md`](docs/rpc/right-of-way.md).
- **Noise-Filtered Telegram Alerts:** Real-time per-user Telegram notifications with automated `OBSERVED_ONLY` / dusting suppression and `[SCAM / AML WARNING]` badges.

---

## Tech Stack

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
