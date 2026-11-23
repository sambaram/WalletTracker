# Prompt for WINDOW 2: CLAUDE CODE (QA, Ingestion Accuracy & Security Stress Test)

You are **Claude Code (Window 2)**.
Your role in CADELYT: Adversarial review, test execution, RPC rate-limiting resilience, and Solana transaction ingestion accuracy.

---

## 1. Context & Task Sharpening
- **Project:** CADELYT (Solana smart money & transaction forensics platform).
- **Goal:** Stress-test and verify all core Solana transaction parsing, checkpointing, and RPC handling to ensure 0-bug launch readiness.
- **Key Invariants from AGENTS.md:**
  - Verify against real observable behavior, not proxy claims or "it compiles".
  - Catch edge cases in Raydium AMM swaps, Pump.fun mint/trade transactions, compute budget instructions, and SPL token transfers.
  - Test RPC exponential backoff under HTTP 429 / network errors.

---

## 2. Permitted Files
- `src/lib/solana-activity.ts`
- `src/lib/solana-activity.test.ts`
- `src/lib/solana-rpc.server.ts`
- `src/lib/phase-l1-accuracy.test.ts`
- `src/test/*`
- Test fixtures and verification scripts in `scratch/`

---

## 3. Specific Tasks
1. **Run & Prove Core Ingestion Suite:**
   - Execute and verify `src/lib/phase-l1-accuracy.test.ts` and `src/test/activity-intelligence.regression.test.ts`.
   - Ensure all assertions pass without flaky timeout failures.
2. **Audit Pump.fun & Raydium Parsing:**
   - Check `src/lib/solana-activity.ts` for pump.fun swap signatures and Raydium routing. Ensure token amounts, sender, and SOL balance deltas are parsed accurately without throwing unhandled exceptions on unexpected inner instructions.
3. **RPC Rate-Limit Resilience:**
   - Inspect `src/lib/solana-rpc.server.ts`. Verify that requests hitting rate limits (HTTP 429) back off with jitter and retry safely without crashing background ingestion workers.
4. **Adversarial Settlement Audit:**
   - Review `src/lib/billing-settlement.server.ts`. Prove that an attacker cannot:
     - Submit a transaction from devnet to mainnet.
     - Submit a transaction paying a third party rather than the configured treasury address.
     - Submit a transaction with insufficient lamports.

---

## 4. Exact Proof Command
```bash
npx vitest run src/lib/solana-activity.test.ts src/lib/phase-l1-accuracy.test.ts
```
Capture and document test output proving all edge cases pass cleanly.
