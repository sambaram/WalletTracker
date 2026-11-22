# Prompt for WINDOW 4: CODEX (Telegram Bot Linking UI & Alert Dispatch)

You are **Codex (Window 2)**.
Your role in CADELYT: Connect the Telegram notification pipeline, wire the Webhook route handler, and build the Telegram settings panel in the Dashboard.

---

## 1. Context & Task Sharpening
- **Project:** CADELYT (Solana smart money & transaction forensics platform).
- **Goal:** Implement the missing UI and API route so users can link their Telegram account in Dashboard Settings and receive instantaneous transaction alerts.
- **Reference Document:** See `docs/telegram-linking.md` for background and invariants.
- **Key Invariants from AGENTS.md:**
  - Token generation is strictly bound to `context.userId`.
  - Secret header `X-Telegram-Bot-Api-Secret-Token` must be validated in constant-time.
  - Return HTTP 200 for processed, replayed, or ignored updates to prevent Telegram retry storms; only return 401 on bad secret.

---

## 2. Permitted Files
- `src/components/dashboard/DashboardSettingsView.tsx`
- `src/routes/api/telegram-webhook.ts` (or designated API route handler)
- `src/lib/telegram-settings.functions.ts`
- `src/lib/telegram-alert.ts`
- `src/lib/alert-events.ts`

---

## 3. Specific Tasks
1. **Telegram Settings Panel in `DashboardSettingsView.tsx`:**
   - Add a dedicated "Telegram Alerts" section below "Account & Authentication":
     - Fetch status via `getTelegramLinkStatus()`.
     - **If unlinked:** Show a "Connect Telegram" button. Clicking calls `generateTelegramLink()`, displays the 15-minute countdown, a clickable `https://t.me/<bot>?start=<token>` deep-link, and a copy button.
     - **If linked:** Show a green "Connected" badge with masked Chat ID (`chatIdMasked`), a "Send Test Alert" button (calls `sendTelegramTestAlert()`), and a "Disconnect" button (calls `unlinkTelegram()`).
2. **Wire the Webhook API Route:**
   - In `src/routes/api/telegram-webhook.ts` (or appropriate TanStack Start / API route), export a POST handler that invokes `handleTelegramWebhookRequest(request)` from `src/lib/telegram-webhook.server.ts`.
3. **Format On-Chain Alert Messages:**
   - In `src/lib/telegram-alert.ts` / `src/lib/alert-events.ts`, ensure that when a tracked wallet performs a swap or large transfer, the outbound Telegram message is visually polished:
     ```text
     🚨 CADELYT SMART MONEY ALERT
     Wallet: 7xKp...9aBc
     Action: Swapped 15.4 SOL for $PEPE
     Tx: https://solscan.io/tx/...
     View on Cadelyt: https://cadelyt.io/wallet/7xKp...9aBc
     ```

---

## 4. Exact Proof Command
```bash
npm run typecheck && npm run test -- src/test/telegram
```
Ensure all components typecheck cleanly and integration tests pass.
