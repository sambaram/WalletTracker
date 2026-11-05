# CADELYT — Staging Wallet Synchronization Scheduler Runbook

This document details the operational architecture, verification procedures, credential management, and failure diagnosis for the automated wallet synchronization scheduler on CADELYT Preview.

---

## 1. Scheduler Architecture & Platform Constraints

### Platform Constraints
1. **GitHub Actions Scheduled Workflows (`schedule: - cron: '...'`)**:
   GitHub Actions scheduled workflows **only execute from the repository default branch (`main`)**. Because CADELYT development and preview validation occur strictly on the authorized branch (`migration/vercel-preview-20261029`), GitHub Actions cannot serve as the recurring scheduler. The workflow `.github/workflows/preview-wallet-sync-cron.yml` is maintained exclusively as an on-demand diagnostic and verification tool via `workflow_dispatch`.
2. **Vercel Native Cron**:
   Native Vercel Cron declared in `vercel.json` **only executes against Production deployments**, not Preview deployments. Furthermore, Vercel Hobby accounts are limited to daily cron executions (1 run per day).
3. **The Solution: Supabase Staging Native Scheduler**:
   Automated 5-minute synchronization for the Preview environment is executed by the Supabase Staging PostgreSQL instance (`zafbemoqtnhtbccubfgu`) using:
   - `pg_cron` (v1.6.4 in `pg_catalog`): Recurring cron scheduler (`*/5 * * * *`).
   - `pg_net` (v0.20.4 in `public`): Asynchronous, non-blocking HTTP POST dispatcher.
   - `supabase_vault` (v0.3.1 in `vault`): Secure encrypted credential store (`vault.decrypted_secrets`).
   - `public.cron_sync_executions`: Operational telemetry table logging every dispatch, HTTP status, and response summary.

```
+-------------------------------------------------------------------------------+
|                        SUPABASE STAGING (zafbemoqtnhtbccubfgu)                |
|                                                                               |
|  [pg_cron: */5 * * * *]                                                       |
|           |                                                                   |
|           v                                                                   |
|  public.invoke_preview_wallet_sync_cron()                                      |
|           |                                                                   |
|           +---> Reads vault.decrypted_secrets                                 |
|           |       - cadelyt_preview_cron_url                                  |
|           |       - cadelyt_cron_secret                                       |
|           |       - vercel_protection_bypass_secret                           |
|           |                                                                   |
|           +---> Dispatches net.http_post()                                    |
|           |                                                                   |
|           +---> Logs to public.cron_sync_executions                           |
+-------------------------------------------------------------------------------+
                                    |
                                    | HTTPS POST /api/cron/sync-wallets?limit=10
                                    v
+-------------------------------------------------------------------------------+
|                         VERCEL PREVIEW GATEWAY & RUNTIME                       |
|                                                                               |
|  [Vercel Edge Gateway (Deployment Protection / SSO)]                          |
|    - Verified with x-vercel-protection-bypass header                          |
|           |                                                                   |
|           v                                                                   |
|  [/api/cron/sync-wallets (TanStack / Nitro Server Route)]                     |
|    - Authenticated via Authorization: Bearer <CRON_SECRET>                    |
|    - Executes executeScheduledMonitoringRun()                                 |
|    - Scans active wallets from tracked_wallets                                |
|    - Queries Solana RPC for latest signatures                                 |
|    - Upserts new activity to wallet_activity (deduplicated by constraint)     |
|    - Advances checkpoint_signature atomically                                 |
|    - Enqueues new alerts into telegram_alert_deliveries                       |
|    - Returns JSON processing summary                                          |
+-------------------------------------------------------------------------------+
```

---

## 2. Target URL Resolution & Production Safety Boundaries

The invocation function `public.invoke_preview_wallet_sync_cron()` resolves the target URL dynamically from Supabase Vault:
- **Secret Name**: `cadelyt_preview_cron_url`
- **Target URL Validation**:
  - Strictly requires `https://` protocol.
  - Strictly requires `*.vercel.app` domain.
  - **Hardcoded Invariant**: If the resolved URL contains `cadelyt.com`, execution raises an immediate exception (`CRITICAL: targeting production domain cadelyt.com is strictly prohibited`) and halts before any HTTP dispatch.

---

## 3. Secret Names and Storage Locations

| Secret Name | Location | Scope | Purpose |
|---|---|---|---|
| `cadelyt_preview_cron_url` | Supabase Vault (`vault.decrypted_secrets`) | Staging | Target base URL of current Preview deployment |
| `cadelyt_cron_secret` | Supabase Vault (`vault.decrypted_secrets`) | Staging | Application Bearer token matching `CRON_SECRET` |
| `vercel_protection_bypass_secret` | Supabase Vault (`vault.decrypted_secrets`) | Staging | Vercel Automation Bypass token for Deployment Protection |
| `CRON_SECRET` | Vercel Project Environment Variables | Preview | Validates `/api/cron/sync-wallets` incoming requests |
| `CRON_SECRET` | GitHub Actions Secrets | Repository | Powers manual diagnostic workflow runs |
| `VERCEL_AUTOMATION_BYPASS_SECRET` | GitHub Actions Secrets | Repository | Optional bypass for manual diagnostic workflow runs |

*Note: Plaintext secret values are never committed to Git, logged in console outputs, or stored in unencrypted tables.*

---

## 4. Inspection & Operational Monitoring

### 4.1 Inspecting Scheduled Invocations (`pg_cron`)
Run on Supabase Staging (`zafbemoqtnhtbccubfgu`):
```sql
SELECT 
  jobid, 
  runid, 
  command, 
  status, 
  return_message, 
  start_time, 
  end_time 
FROM cron.job_run_details 
ORDER BY start_time DESC 
LIMIT 10;
```

### 4.2 Inspecting HTTP Dispatch Telemetry (`cron_sync_executions`)
Run on Supabase Staging (`zafbemoqtnhtbccubfgu`):
```sql
SELECT 
  id, 
  request_id, 
  target_url, 
  triggered_at, 
  headers_metadata, 
  status, 
  response_status_code, 
  response_body_preview 
FROM public.cron_sync_executions 
ORDER BY id DESC 
LIMIT 10;
```

### 4.3 Inspecting Failed Wallet Sync Batches
Filter for unsuccessful dispatches or non-200 responses:
```sql
SELECT 
  id, 
  triggered_at, 
  status, 
  response_status_code, 
  response_body_preview 
FROM public.cron_sync_executions 
WHERE status != 'completed' OR response_status_code != 200 
ORDER BY triggered_at DESC;
```

When a batch completes with HTTP 200, inspect `response_body_preview` to confirm whether wallets actually processed:
- `summary.walletsAttempted`: Total active wallets eligible for processing.
- `summary.walletsSucceeded`: Wallets where signatures were fetched and checkpoint advanced.
- `summary.walletsFailed`: Wallets that encountered RPC errors (isolated, does not fail the batch).
- `summary.totalInserted`: New transactions added to `wallet_activity`.
- `summary.totalDuplicates`: Existing transactions detected and skipped.

### 4.4 Inspecting Pending Telegram Outbox Deliveries
Run on Supabase Staging:
```sql
SELECT 
  id, 
  user_id, 
  wallet_id, 
  chat_id, 
  status, 
  attempts, 
  claim_version, 
  next_attempt_at, 
  created_at 
FROM public.telegram_alert_deliveries 
WHERE status IN ('pending', 'processing') 
ORDER BY created_at ASC;
```

---

## 5. Scheduler Management: Pause and Resume

To safely pause or resume the scheduler without dropping any configuration:

### To Pause:
```sql
UPDATE cron.job 
SET active = false 
WHERE jobname = 'cadelyt-preview-sync-wallets';
```

### To Resume:
```sql
UPDATE cron.job 
SET active = true 
WHERE jobname = 'cadelyt-preview-sync-wallets';
```

### To Verify Status:
```sql
SELECT jobid, jobname, schedule, active FROM cron.job WHERE jobname = 'cadelyt-preview-sync-wallets';
```

---

## 6. Zero-Downtime Secret Rotation

To rotate the `CRON_SECRET` without dropping in-flight scheduler requests:
1. Set `LOVABLE_CRON_SECRET_PREVIOUS` in Vercel Preview environment variables to the existing secret.
2. Set `CRON_SECRET` in Vercel Preview to the new secret.
3. Update the secret in Supabase Vault:
   ```sql
   SELECT vault.update_secret(
     (SELECT id FROM vault.decrypted_secrets WHERE name = 'cadelyt_cron_secret'),
     '<new-cron-secret-token>'
   );
   ```
4. Verify the next scheduled execution succeeds in `public.cron_sync_executions`.
5. Remove `LOVABLE_CRON_SECRET_PREVIOUS` from Vercel.

---

## 7. Verification Classification Matrix

To maintain test integrity and avoid confusing unit simulations with live infrastructure:

| Check | Classification | Scope | Verification Method |
|---|---|---|---|
| Request authentication & secret timing comparison | **Unit Test** | TypeScript / Vitest | `src/test/cron-request-path.test.ts` (Cases 1, 2, 4) |
| Bounded wallet batch & checkpoint logic | **Unit Test** | TypeScript / Vitest | `src/test/cron-request-path.test.ts` (Case 5) |
| Database unique deduplication & outbox idempotency | **Unit Test** | TypeScript / Vitest | `src/test/cron-request-path.test.ts` (Case 6) |
| RPC failure isolation across wallets | **Unit Test** | TypeScript / Vitest | `src/test/cron-request-path.test.ts` (Case 7) |
| Optimistic concurrency & claim fencing | **Unit Test** | TypeScript / Vitest | `src/test/cron-request-path.test.ts` (Case 8) |
| Vercel Deployment Protection SSO interception | **Gateway Simulation** | Vitest contract | `src/test/cron-request-path.test.ts` (Case 3) |
| Multi-tenant Row-Level Security isolation | **Live Database Integration** | Supabase Staging (`zafbemoqtnhtbccubfgu`) | Authenticated PostgreSQL roles (`auth.uid()`) simulation |
| Automated 5-minute scheduler execution | **Live Infrastructure** | Staging `pg_cron` & `pg_net` | Real execution verified in `cron.job_run_details` & `cron_sync_executions` |
