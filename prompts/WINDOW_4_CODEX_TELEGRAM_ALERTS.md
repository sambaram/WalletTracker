# Prompt for WINDOW 4: CODEX (Telegram Bot 1-Click Trading & Copy-Trade Engine)

You are **Codex (Window 4)**.
Your role in CADELYT: Own the Telegram Bot (`@CADELYTbot`), webhook command handlers, interactive inline keyboards, and the 1-Click Buy/Sell/Snipe execution engine.

---

## 1. Context & $1M Net Worth Mission
- **Project:** CADELYT (Solana smart money & transaction forensics platform).
- **Mission:** Turn `@CADELYTbot` into the sharpest, fastest trading bot on Solana. Degens get whale alerts in Telegram with 1-click buy buttons (0.5 SOL, 1 SOL, 2 SOL) that route directly to Jupiter Swaps with 0% platform fee for Pro ($49) and 1% fee for Free, creating massive volume and revenue.
- **Key Invariants from AGENTS.md:**
  - Bot Token: configured via `TELEGRAM_BOT_TOKEN` in environment.
  - Secret token verification: `X-Telegram-Bot-Api-Secret-Token` verified on every webhook request.
  - Treasury fee routing: Free trades route 1.0% to `5GP135Vqtfg6NtYbtpJJxotn4JLVVGbGLYujEExY9UYz`. Pro trades route with 0% fee (no ref).

---

## 2. Permitted Files
- `src/lib/telegram-webhook.server.ts`
- `src/lib/telegram.server.ts`
- `src/lib/telegram-settings.functions.ts`
- `src/test/telegram/*`
- `src/components/dashboard/DashboardSettingsView.tsx`

---

## 3. Specific Tasks
1. **Interactive Inline Snipe Callbacks (`callback_snipe_amount`):**
   - In `src/lib/telegram-webhook.server.ts`, support dynamic inline callbacks:
     - `snipe:0.5:<mint>`
     - `snipe:1.0:<mint>`
     - `snipe:2.0:<mint>`
     - `track:<address>`
   - When a user taps a snipe button, the bot replies with the instant 1-Click Jupiter swap URL (deep link) with:
     - Input mint: SOL (`So11111111111111111111111111111111111111112`)
     - Output mint: Target token mint
     - Exact amount in SOL pre-filled
     - Fee routing: 0% fee if user is Pro; 1% fee with referral if Free.
2. **Implement Interactive Bot Commands:**
   - `/start`: Welcomes user, gives quick start guide, and links dashboard account.
   - `/track <address> [label]`: Allows users to add a Solana wallet to their watchlist directly inside Telegram!
   - `/watchlist`: Displays their active tracked wallets with 1-click `[ Mute ]` or `[ Remove ]` buttons.
   - `/pro`: Direct 1-Click Solana Pay invoice checkout to upgrade to Pro ($49 USD) right in Telegram!
   - `/help`: Detailed command cheatsheet.
3. **Comprehensive Test Suite:**
   - Add unit tests in `src/test/telegram/telegram-interactive-trading.test.ts` covering:
     - `/track` command adds wallet and respects quota.
     - `callback_snipe` generates 0% fee link for Pro user and 1% fee for Free user.
     - Invalid addresses or malformed webhook payloads fail gracefully with human-friendly messages.

---

## 4. Exact Proof Command
```bash
/home/sambaram12/.gemini/antigravity/bin/node ./node_modules/vitest/vitest.mjs run src/test/telegram
npm run typecheck
```
Deliver clean tests, 0 warnings, and report completion back to the orchestrator.
