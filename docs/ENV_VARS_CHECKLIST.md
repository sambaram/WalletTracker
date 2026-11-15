# CADELYT — Environment Variables Checklist

All environment variables required for deployment across Preview, Staging, and Production.

---

## 1. Client Environment Variables (Public)

| Variable Name | Purpose | Example / Format | Required In |
| :--- | :--- | :--- | :--- |
| `VITE_SUPABASE_URL` | Supabase Project API URL | `https://zafbemoqtnhtbccubfgu.supabase.co` | Preview, Staging, Production |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase Anon Key | `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...` | Preview, Staging, Production |

---

## 2. Server Runtime Environment Variables (Confidential)

| Variable Name | Purpose | Sensitivity | Scope |
| :--- | :--- | :--- | :--- |
| `SUPABASE_URL` | Server-side Supabase REST / PostgREST endpoint | Confidential | Server Function |
| `SUPABASE_SECRET_KEY` | Modern Supabase Secret Key | **HIGH (Service Role)** | Server Function |
| `SUPABASE_SERVICE_ROLE_KEY` | Legacy fallback for service role key | **HIGH (Service Role)** | Server Function |
| `LOVABLE_CRON_SECRET` | Primary Bearer secret for `/api/cron/sync-wallets` | **HIGH (Cron Secret)** | Server Function & Scheduler |
| `CRON_SECRET` | Vercel Cron Bearer secret header | **HIGH (Cron Secret)** | Vercel Cron System |
| `LOVABLE_CRON_SECRET_PREVIOUS` | Rotated previous secret for zero-downtime rotation | Optional | Server Function |
| `SOLANA_RPC_URL` | QuickNode or Solana JSON-RPC HTTPS endpoint | Confidential | Server Function |
| `SOLANA_WS_URL` | QuickNode or Solana WSS endpoint for realtime subscriptions | Confidential | Server Function |
| `SOLANA_TREASURY_WALLET` | Base58 public address of the billing settlement treasury | Public Address | Server Function |
| `TELEGRAM_BOT_TOKEN` | Telegram Bot API token for outbox dispatch | **HIGH (Bot Secret)** | Server Function |
| `TELEGRAM_WEBHOOK_SECRET` | Secret token verifying incoming Telegram webhooks | **HIGH (Webhook Secret)** | Server Function |

---

## 3. Environment Separation Rules

1. **Staging vs Production Isolation:**
   - Staging MUST point strictly to Supabase Project `zafbemoqtnhtbccubfgu`.
   - Production MUST point strictly to Supabase Project `jlocpfuhffavjrnqirnb`.
   - Never cross-wire service role keys between staging and production.
2. **Zero Hardcoded Secrets:**
   - No `.env` files with real keys are committed to Git.
   - All tests use mock environment variables (`test-cron-secret...`) that are cleared and restored in `afterEach`.
3. **Secret Redaction:**
   - RPC error logs must NEVER print the RPC URL or auth token.
   - Cron error logs must NEVER echo the Bearer token.
