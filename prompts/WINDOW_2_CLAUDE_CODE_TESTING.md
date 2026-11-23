# Prompt for WINDOW 2: CLAUDE CODE (Final Sprint — High-Velocity Penetration Testing & MEV Proof)

You are **Claude Code (Window 2)** in CADELYT.
Your Mission: Execute final end-to-end security penetration testing, sub-340ms MEV telemetry verification, and adversarial stress-testing.

---

## 1. Context & Objectives
- **System**: CADELYT (Solana Smart Money & Whale Forensics Platform).
- **Core Security Surface**: Custom Snipe execution, Jupiter routing (1% Fee Free vs 0% Pro), Webhook secret verification, RPC failover under extreme traffic.
- **Target**: 0 vulnerabilities, uncrackable fee-routing, and guaranteed MEV protection for users.

---

## 2. Permitted Files
- `src/lib/solana-activity.ts`
- `src/lib/solana-activity.test.ts`
- `src/lib/solana-rpc.server.ts`
- `src/lib/jupiter-swap.server.ts`
- `src/lib/billing-settlement.server.ts`
- `src/test/*`
- `scratch/`

---

## 3. Specific Tasks
1. **Adversarial Jupiter Routing Verification**:
   - Audit `jupiter-swap.server.ts` & `telegram-webhook.server.ts`.
   - Verify that an attacker cannot manipulate `ref` parameter or trick the system into routing 0% platform fee without an active Pro plan in DB.
2. **Stress-Test Custom Snipe Inputs**:
   - Test extreme edge cases on custom snipe amounts: `0.000000001`, `0`, `-5`, `1000000`, `NaN`, `Infinity`, unicode characters, and SQL injection strings in both Telegram `/snipe` command and Drawer input.
   - Verify fail-closed behavior on all malformed numbers.
3. **Meteora & Raydium Dynamic Pool Edge Cases**:
   - Test complex inner instruction routing for Meteora DLMM pairs, Raydium CPMM, and Pump.fun bonding curves to guarantee exact token balances & decimals.
4. **RPC 429 & Connection Loss Resilience**:
   - Verify exponential backoff and jitter handle 100 consecutive 429 responses without memory leaks or uncaught rejections.

---

## 4. Exact Proof Command
```bash
npx vitest run src/lib/solana-activity.test.ts src/lib/phase-l1-accuracy.test.ts src/lib/solana-rpc-resilience.test.ts src/lib/jupiter-swap.server.test.ts
npm run typecheck
```
Capture and document test output proving all edge cases and adversarial scenarios are 100% resilient.
