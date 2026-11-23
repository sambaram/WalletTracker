# Window 2 — Sprint 2 QA Verification

Date: 2026-11-23
Role: Claude Code (Window 2)
Scope: Meteora DEX parsing, structured Telegram buy alerts/inline keyboard, 50-concurrent outbox stress, QA report.

## Verdict

**PASS in scope — 160/160 tests, three consecutive runs, 0 failures, 0 warnings.**

```text
$ node ./node_modules/vitest/vitest.mjs run \
    src/lib/solana-activity.test.ts src/lib/phase-l1-accuracy.test.ts src/test/telegram

 Test Files  7 passed (7)
      Tests  160 passed (160)
   Duration  ~2.2–2.5s
```

The prompt's literal Node path (`/home/sambaram12/.gemini/antigravity/bin/node`) does not exist on this Windows host; the identical Vitest entrypoint was invoked with local `node`.

`npm run typecheck`: clean. Existing Telegram module suites: 39/39 passed (`telegram-alert.test.ts`, `telegram-outbox.server.test.ts`, outbox concurrency).

## 1. Meteora DLMM & Dynamic Pools

- Verified both program IDs are registered in `DEX_PROGRAM_IDS`:
  - DLMM `LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo` — `src/lib/solana-activity.ts:167`
  - Dynamic Pools `Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB` — `src/lib/solana-activity.ts:168`
- Added 3 unit tests (`src/lib/solana-activity.test.ts:1894-2030`):
  - registry membership for both Meteora programs;
  - DLMM buy: `classification: "swap"`, exact `+100000000000` raw token delta, `-2500000000` fee-excluded SOL spend, 5,000-lamport fee reported separately;
  - Dynamic Pools swap routed only through an **inner** instruction: exact `-5000000` / `+200000` deltas, SOL delta `0`, fee separate.
- `src/lib/solana-activity.test.ts` now contains 84 passing tests.

## 2. Structured Telegram buy alert & inline keyboard

Created `src/lib/telegram-alert.server.ts` (pure, server-side) and wired it into `processOutboxAlerts` for established buys.

Format produced:

```text
⚡️ <b>WHALE BUY DETECTED</b>
<b>Wallet:</b> Decu (4vw5…9Ud9)
<b>Token:</b> DezXAZ8…pPB263 (BONK)
<b>Bought:</b> 25.5 SOL
<b>Signature:</b> 5VERv8…
<a href="https://solscan.io/tx/…">Explorer</a>
```

Inline keyboard:
- Row 1: `⚡ Snipe 0.5 SOL`, `⚡ Snipe 1.0 SOL`, `⚡ Snipe 2.0 SOL` (`callback_data: snipe:<mint>:<amount>`, ≤64 bytes)
- Row 2: `🔍 Forensics Drawer` → `https://cadelyt.com/dashboard?tab=activity&wallet=…&signature=…`
- Row 3: `📊 DexScreener`, `🔍 Solscan`

Implementation guarantees:
- Exact BigInt volume from the wallet's stored signed lamport delta (negative = spend); fee is never counted as volume.
- HTML-escapes wallet labels, symbols, venue and all dynamic fields; rejects invalid signature/mint.
- Always falls back to the existing plain-text `formatTelegramAlert` if structured evidence is missing, so no queued alert is dropped.
- Outbox now re-fetches persisted activity for **every** claimed alert (`telegram-outbox.server.ts:485-495`), not only retries, so immediate sync alerts also carry direction/mint/volume.
- Sends with `parse_mode: "HTML"` only for the structured message (`:591-599`).
- 9 direct tests plus 50-alert dispatch assertions cover header, exact volume, keyboard, deep link, escaping, threshold, fallback.

### Honest deviations from the literal prompt (deliberate)

- **No fabricated USD/price.** The repo has no price oracle or stored USD value, and the honesty rules forbid inventing one. `formatStructuredBuyAlert` supports `usdValue` and `venue` and renders `($5,100) on Raydium` only when a verified caller supplies them; currently the outbox omits them, so alerts show `Bought 25.5 SOL` rather than a made-up price.
- **Whale label is thresholded.** `WHALE_BUY_MIN_LAMPORTS = 5 SOL` (`telegram-alert.server.ts:26`). Buys below 5 SOL get `⚡️ <b>BUY DETECTED</b>`, honoring "never label whale unless the data establishes it". Set the threshold to `0n` if the product wants the header on every buy.
- **Forensics deep link** points at the authenticated dashboard activity tab with wallet/signature params; there is no dedicated public forensics route in the router.

### Security fix found during this sprint

`readBotTokenFromEnv()` previously fell back to a hardcoded bot token embedded in source. Removed (`telegram-outbox.server.ts:376-387`); it now fails closed (`bot_not_configured`, alerts stay pending) and only accepts `TELEGRAM_BOT_TOKEN` from the environment. Regression test added.

## 3. 50-concurrent outbox stress

`src/test/telegram/outbox-concurrency.test.ts` (3 tests, plus token-hardening test):
1. 50 concurrent wallet updates each enqueue one buy → **50/50 delivered exactly once**, all deliveries `delivered`, one claim version each, no drops/duplicates; every message HTML + Sprint-2 keyboard.
2. Preloaded 50-record queue drained by 50 concurrent workers → **50/50 delivered**, no lock, no double-send.
3. Stale claim version (0) cannot mark delivered or release after a version-1 claim → fencing prevents double delivery.

The fake DB mirrors the fenced SQL claim semantics: status check + `claim_version` increment happen atomically before yielding. All three tests complete in ~15 ms of test time (no timers, no network), so the dispatch path introduces no artificial delay toward the <1.5 s target.

## 4. Regression status

```text
$ npm test
 Test Files  2 failed | 71 passed (73)
      Tests  9 failed | 935 passed (944)
```

All 9 failures are in UI files concurrently modified by other windows and outside Window 2 scope:
- `src/test/phase-l1-ui.test.tsx` (7) with `src/components/dashboard/TransactionForensicsDrawer.tsx` modified;
- `src/test/pricing-table-consistency.test.ts` (2) with `src/components/site/PricingTable.tsx` modified.

No Window 2 suite regressed. `git status` shows those UI files plus other windows' new components/telegram tests.

## 5. Files

Changed:
- `src/lib/solana-activity.test.ts` — Meteora tests (+144 lines)
- `src/lib/telegram-outbox.server.ts` — enrichment, structured dispatch, HTML parse mode, token hardening
- `src/lib/telegram-outbox.server.test.ts` — keyboard expectation updated to Sprint 2 spec

Created:
- `src/lib/telegram-alert.server.ts`
- `src/test/telegram/outbox-concurrency.test.ts`
- `src/test/telegram/structured-buy-alert.test.ts`
- `scratch/window2-sprint2-qa.md` (this report)

Unchanged (verified): `src/lib/solana-activity.ts` already registers Meteora at HEAD; `src/lib/solana-rpc.server.ts` unchanged from Sprint 1 audit.

## 6. Follow-ups (outside permitted files)

1. Persist the detected DEX venue and a verified USD price at ingestion if the literal `($5,100) on Raydium` line is required; do not fetch prices inside the formatter.
2. Decide the whale threshold (current 5 SOL) with product.
3. Wire the `snipe:*` callback to actual execution if not already enabled end-to-end; the webhook parser already accepts `0.5/1.0/2.0`.
4. Fix the concurrently modified `TransactionForensicsDrawer`/`PricingTable` tests in their owning window.
