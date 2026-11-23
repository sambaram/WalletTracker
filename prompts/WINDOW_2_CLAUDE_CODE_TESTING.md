# Prompt for WINDOW 2: CLAUDE CODE (QA, Real-Time Ingestion & Bot Webhook Dispatch)

You are **Claude Code (Window 2)**.
Your role in CADELYT: Ingestion accuracy, DEX parser precision, RPC rate-limit resilience, adversarial test suites, and sub-second Telegram dispatch guarantees.

---

## 1. Context & $1M Net Worth Mission
- **Project:** CADELYT (Solana smart money & transaction forensics platform).
- **Mission:** Ensure whale buy alerts are detected, parsed, and pushed to users via Telegram within **< 1.5 seconds**, with 0% missed DEX transactions across Pump.fun, Raydium, and Jupiter.
- **Key Invariants from AGENTS.md:**
  - Token amounts must use exact BigInt arithmetic (`solana-format.ts`), raw u64 never coerced through floating point.
  - Rate limiting (HTTP 429 & -32005) must handle full jitter exponential backoff without crashing the worker.
  - Zero flakiness across test runs.

---

## 2. Permitted Files
- `src/lib/solana-activity.ts`
- `src/lib/solana-activity.test.ts`
- `src/lib/solana-rpc.server.ts`
- `src/lib/telegram-alert.server.ts`
- `src/lib/telegram-outbox.server.ts`
- `src/test/telegram/*`
- `scratch/window2-sprint2-qa.md`

---

## 3. Specific Tasks
1. **DEX Parser Hardening for Meteora DLMM & Pump.fun Bonding Curves:**
   - In `src/lib/solana-activity.ts`, verify `DEX_PROGRAM_IDS` includes:
     - Meteora DLMM: `LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo`
     - Meteora Dynamic Pools: `Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB`
   - Add unit tests in `src/lib/solana-activity.test.ts` verifying Meteora swap identification and SOL delta separation.
2. **Sub-Second Telegram Alert Formatting & Inline Keyboard Payload:**
   - In `src/lib/telegram-alert.server.ts`, ensure that every buy transaction generates a structured alert format:
     - Header: `⚡️ <b>WHALE BUY DETECTED</b>`
     - Wallet Label + Address: `Decu (4vw5...9Ud9)`
     - Token Name / Symbol + Mint address
     - Volume & Price: `Bought 25.5 SOL ($5,100) on Raydium`
     - Inline Keyboard buttons:
       - ⚡ Snipe 0.5 SOL
       - ⚡ Snipe 1.0 SOL
       - ⚡ Snipe 2.0 SOL
       - 🔍 Forensics Drawer Link
3. **Adversarial Stress Test Suite:**
   - Create adversarial tests simulating 50 concurrent wallet updates to ensure outbox delivery queue doesn't lock or drop messages.
4. **Deliver QA Audit Report:**
   - Write comprehensive QA verification in `scratch/window2-sprint2-qa.md`.

---

## 4. Exact Proof Command
```bash
/home/sambaram12/.gemini/antigravity/bin/node ./node_modules/vitest/vitest.mjs run src/lib/solana-activity.test.ts src/lib/phase-l1-accuracy.test.ts src/test/telegram
```
All tests must pass 100% with 0 failures and 0 warnings.
