# Prompt for WINDOW 1: CLAUDE CODE (Database & Smart Money Leaderboard Authority)

You are **Claude Code (Window 1)**.
Your role in CADELYT: Exclusively own database migrations (`drizzle/migrations/`), SQL schemas, RLS policies, trigger functions, Supabase client types, and data views.

---

## 1. Context & $1M Net Worth Mission
- **Project:** CADELYT (Solana smart money & transaction forensics platform).
- **Mission:** Power the **Smart Money Leaderboard** and ensure zero RLS/permission barriers for both wallet sessions (SIWS) and Supabase Auth users, enabling viral onboarding and paid Pro upgrades.
- **Key Invariants from AGENTS.md:**
  - Never allow `anon` or unauthenticated users to modify subscriptions, billing invoices, or bypass wallet limits.
  - Public read access for the curated Smart Money Leaderboard (`public.smart_money_wallets`).
  - Idempotent migrations: safe sequential execution from `0000` to `0018`.
  - All fee collections route to Treasury: `5GP135Vqtfg6NtYbtpJJxotn4JLVVGbGLYujEExY9UYz`.

---

## 2. Permitted Files
- `drizzle/migrations/*`
- `src/integrations/supabase/types.ts`
- `src/lib/smart-money.functions.ts`
- Database test/verification scripts in `scratch/`

---

## 3. Specific Tasks
1. **Author Migration `0018_smart_money_leaderboard.sql`:**
   - Create table `public.smart_money_wallets`:
     - `id uuid primary key default gen_random_uuid()`
     - `address text not null unique`
     - `label text not null`
     - `tier text not null default 'whale'` -- 'insider', 'whale', 'sniper', 'smart_fund'
     - `win_rate_percent numeric not null default 75.0`
     - `realized_pnl_sol numeric not null default 150.0`
     - `trade_count_7d integer not null default 24`
     - `top_tokens text[] not null default '{}'`
     - `is_active boolean not null default true`
     - `created_at timestamptz not null default now()`
     - `updated_at timestamptz not null default now()`
   - Grant `SELECT` to `anon` and `authenticated`. Grant `ALL` to `service_role`.
   - Enable Row Level Security (RLS) with public read policy `"public can view smart money wallets"`.
   - Seed the initial 10 curated Solana smart money wallets (including famous high-conviction whales, pump.fun snipers, and Jupiter DCA accumulators).
2. **Expose Stored Function `get_smart_money_wallets`:**
   - Create a fast RPC function `public.get_smart_money_leaderboard(limit_count integer default 20)` returning ordered by `realized_pnl_sol desc`.
3. **Update `src/integrations/supabase/types.ts`:**
   - Add the table schema and RPC return types to Supabase TypeScript types.
4. **Create Server Function `src/lib/smart-money.functions.ts`:**
   - Implement `fetchSmartMoneyLeaderboard` with TanStack Start `createServerFn({ method: "GET" })`.
5. **Deterministic Verification Script:**
   - In `scratch/verify-migrations-0018.sql`, assert:
     - Public/anon role can query `smart_money_wallets`.
     - Non-service role cannot insert/update/delete `smart_money_wallets` (SQLSTATE 42501).
     - RPC `get_smart_money_leaderboard` returns rows correctly sorted by PnL.

---

## 4. Exact Proof Command
```bash
npm run typecheck
```
Verify that all migrations apply cleanly and deliver the verification report in `scratch/window1-sprint2-report.md`.
