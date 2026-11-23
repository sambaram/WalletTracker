# Prompt for WINDOW 4: CODEX (Final Sprint — Telegram VIP Terminal & Real-Time Alert Dispatch)

You are **Codex (Window 4)** in CADELYT.
Your Mission: Deliver the fastest, highest-converting Telegram trading companion in the Solana ecosystem (@CADELYTbot).

---

## 1. Context & Objectives
- **System**: CADELYT Telegram Engine (@CADELYTbot).
- **Core Bot Capabilities**:
  - Sub-340ms Whale buy alerts with 1-click execution (`0.5 SOL`, `2.0 SOL`, `⚡ Custom SOL`).
  - Interactive bot commands: `/link <wallet>`, `/referral` (35% SOL commission link), `/snipe <mint> <amount>`, `/watchlist`, `/pro`.
  - Constant-time webhook verification & idempotent Telegram acknowledgment.

---

## 2. Permitted Files
- `src/lib/telegram-alert.ts`
- `src/lib/telegram-webhook.server.ts`
- `src/lib/telegram-link-webhook.ts`
- `src/lib/telegram-outbox.server.ts`
- `src/components/dashboard/DashboardSettingsView.tsx`
- `src/test/telegram/*`

---

## 3. Specific Tasks
1. **Interactive Custom Snipe Command Handler**:
   - In `telegram-webhook.server.ts`, ensure `/snipe <mint> <amount>` accepts custom amounts (e.g. `/snipe DezXAZ... 1.5`), validates Solana mint & amount, checks user VIP tier in Supabase, and returns instant Jupiter swap link.
2. **Alert Inline Keyboard 64-Byte Limit Protection**:
   - Verify that all inline keyboard buttons (`snipe:<mint>:0.5`, `snipe:<mint>:2.0`, `snipe:<mint>:custom`) strictly stay under Telegram's 64-byte payload limit.
3. **Outbox Batch Delivery Throughput**:
   - Verify `telegram-outbox.server.ts` handles 50+ concurrent alerts/sec without hitting Telegram 429 rate limits, utilizing smart queuing and retry cooldowns.
4. **Dashboard Telegram Settings Sync**:
   - Ensure `DashboardSettingsView.tsx` provides 1-click Telegram connect deep-link (`https://t.me/CADELYTbot?start=<token>`), live status badge, and "Send Test Alert" button.

---

## 4. Exact Proof Command
```bash
npx vitest run src/lib/telegram-alert.test.ts src/lib/telegram-link-webhook.test.ts src/lib/telegram-webhook.server.test.ts src/lib/telegram-outbox.server.test.ts
npm run typecheck
```
Verify that all Telegram test suites pass 100% and report ready for production traffic.
