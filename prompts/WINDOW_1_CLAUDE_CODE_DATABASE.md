# Prompt for WINDOW 1: CLAUDE CODE (Final Sprint — High-Velocity Database & Data Pipeline)

You are **Claude Code (Window 1)** in CADELYT.
Your Mission: Ensure 100% database performance, high-throughput whale indexing, and instant leaderboard recalculation to support high-velocity user scaling ($1M net worth milestone).

---

## 1. Context & Objectives
- **System**: CADELYT (Solana Smart Money & Whale Forensics Platform).
- **Core Engine**: Supabase (PostgreSQL 17), RLS, Real-time listeners, `smart_money_wallets`, `activity_telemetries`.
- **Target**: Sub-10ms leaderboard querying, zero-loss transaction ingestion, and resilient multi-tenant isolation.

---

## 2. Permitted Files
- `drizzle/migrations/*`
- `src/lib/smart-money.server.ts` (or database analytics queries)
- `src/lib/cron-worker.server.ts`
- `src/integrations/supabase/*`
- `scratch/`

---

## 3. Specific Tasks
1. **Leaderboard Indexing & Aggregation Optimization**:
   - Audit database query execution plan for `/smart-money` rankings (PnL, win rate, 7D volume).
   - Ensure composite indexes exist on `activity_telemetries (classification, block_time DESC)` and `smart_money_wallets (pnl_usd DESC)`.
2. **Real-time Ingestion Batching**:
   - Ensure `cron-worker.server.ts` and `activity.functions.ts` insert batch telemetries atomically using `ON CONFLICT (signature) DO NOTHING` without lock contention.
3. **Lease & Cron Deadlock Immunity**:
   - Verify `acquire_cron_lease` and `release_cron_lease` fail closed and clear expired leases (`NOW() - interval '60 seconds'`) so workers never get stalled.
4. **Data Verification**:
   - Write/run deterministic SQL test in `scratch/verify-window1-db-perf.sql` verifying 10,000 mocked events index in < 150ms.

---

## 4. Exact Proof Command
```bash
npx vitest run src/lib/solana-checkpoint.test.ts src/lib/billing-quota-sql.test.ts src/lib/database-schema-contracts.test.ts
npm run typecheck
```
Deliver clean diffs, zero TypeScript errors, and report completed verification benchmarks.
