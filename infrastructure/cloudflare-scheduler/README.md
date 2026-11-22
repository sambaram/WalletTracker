# CADELYT — Cloudflare Worker Cron Scheduler

Dedicated, high-availability Cloudflare Worker that executes scheduled wallet monitoring sweeps every 5 minutes (`*/5 * * * *`) against CADELYT production (`https://cadelyt.com/api/cron/sync-wallets`).

---

## 1. Architectural Purpose

- **Vercel Hobby Plan Limitation:** Vercel Hobby accounts enforce a strict limit of one scheduled cron job per 24 hours (`0 0 * * *`).
- **Product Requirement:** Whale activity monitoring and Telegram alert delivery require continuous, short-interval polling (target: 5 minutes) to capture Solana transactions before signatures expire from recent history.
- **Solution:** A serverless Cloudflare Worker scheduled via Cron Triggers (`*/5 * * * *`). It dispatches authenticated HTTP POST requests containing `Authorization: Bearer <CRON_SECRET>` to the CADELYT API endpoint.
- **Resilience:** Built-in 55-second abort timeout, structured logging, safe token redaction, and idempotency guarantees backed by CADELYT's distributed PostgreSQL lease (`cron:sync-wallets`).

---

## 2. Directory Structure

```
infrastructure/cloudflare-scheduler/
├── wrangler.jsonc       # Worker configuration, cron triggers, environment variables
├── src/
│   └── index.ts         # Scheduled handler, manual HTTP triggers, and health checks
├── package.json         # Scripts and Cloudflare type dependencies
├── tsconfig.json        # TypeScript configuration for Workers runtime
└── README.md            # Operational runbook & deployment guide
```

---

## 3. Configuration & Secrets

### Environment Variables (`wrangler.jsonc`)
| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `CADELYT_API_URL` | `https://cadelyt.com` | Target base URL of CADELYT application |
| `SYNC_BATCH_LIMIT` | `10` | Maximum number of active wallets to process per 5-minute sweep |

### Required Secret (`CRON_SECRET`)
Set securely via Cloudflare Wrangler CLI (never commit this value to git):

```bash
cd infrastructure/cloudflare-scheduler
npx wrangler secret put CRON_SECRET
# Enter the secret value matching LOVABLE_CRON_SECRET or CRON_SECRET on Vercel/Supabase
```

---

## 4. Deployment Instructions

### One-Click Deploy via Wrangler CLI

```bash
cd infrastructure/cloudflare-scheduler

# 1. Login to Cloudflare account (if not already authenticated)
npx wrangler login

# 2. Configure the secret token
npx wrangler secret put CRON_SECRET

# 3. Deploy the Worker to Cloudflare edge network
npx wrangler deploy
```

---

## 5. Verification & Observability

### Health Check
Once deployed, verify that the Worker is live by requesting the health check endpoint:

```bash
curl -i https://cadelyt-cron-scheduler.<your-subdomain>.workers.dev/health
```

Expected response (`200 OK`):
```json
{
  "service": "cadelyt-cron-scheduler",
  "status": "healthy",
  "target": "https://cadelyt.com",
  "schedule": "*/5 * * * *",
  "timestamp": "2026-11-22T08:00:00.000Z"
}
```

### Manual Trigger Test
To trigger a manual sweep without waiting for the next 5-minute cron:

```bash
curl -X POST https://cadelyt-cron-scheduler.<your-subdomain>.workers.dev/trigger \
  -H "Authorization: Bearer <YOUR_CRON_SECRET>"
```

### Real-Time Live Logs
Stream real-time invocation logs directly from the Cloudflare edge:

```bash
npx wrangler tail
```
