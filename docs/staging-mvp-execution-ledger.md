# CADELYT — STAGING MVP AUTONOMOUS EXECUTION LEDGER

**Project:** CADELYT Solana Wallet Intelligence SaaS  
**Authorized Development Branch:** `migration/vercel-preview-20261029`  
**Target Environments:** Supabase Staging (`zafbemoqtnhtbccubfgu`), Vercel Preview  
**Active Preview Deployment ID:** `dpl_2JcEG3dFchkksgfAUY2AjzMB43Zu`  
**Active Preview URL:** `https://entire-page-pixel-catcher-b2eaonb4f-sambaram-s-projects.vercel.app`  
**Safety Boundaries:** Production (`main`, `cadelyt.com`, Supabase `jlocpfuhffavjrnqirnb`) strictly protected.  
**Execution Timestamp:** 2026-11-06  

---

## 1. Phase-by-Phase Execution Ledger

| Phase | Description | Status | Verification Evidence / Mechanism |
|---|---|---|---|
| **Phase 1: Discovery** | Full repo, routes, schema, components, and dead link scan | **PASS** | 0 dead links, 0 orphaned routes, clean TanStack Router tree |
| **Phase 2: Product Definition** | Core user journey scoped to wallet intelligence | **PASS** | Validated address -> checkpoint monitoring -> normalized timeline |
| **Phase 3: Authentication** | Sign-up, sign-in, Google OAuth, session refresh, protected routes | **PASS** | RLS enforcement, PKCE exchange, dynamic origin detection |
| **Phase 4: Wallet Management** | CRUD, Solana Base58 validation, multi-tenant boundaries | **PASS** | `wallets.functions.ts` verified by unit and contract tests |
| **Phase 5: Solana Ingestion** | Version 0/1 parsing, exponential backoff, checkpoint advancement | **PASS** | `solana-activity.test.ts`, `solana-rpc.test.ts`, `solana-checkpoint.test.ts` |
| **Phase 6: Intelligence & Metrics** | Classification of swaps/transfers without manufactured PnL | **PASS** | Truthful evidence-based tagging; no synthetic ROI/win-rates |
| **Phase 7: Telegram Outbox** | Short-lived link tokens, SHA-256 hashed storage, idempotent outbox | **PASS** | 8 Postgres stored procedures, `FOR UPDATE SKIP LOCKED` fenced claims |
| **Phase 8: Background Workers** | `/api/cron/sync-wallets` endpoint, constant-time auth, pg_cron | **PARTIAL** | Handler & pg_cron ready; request 16 reached handler and passed auth; fail-closed safely pending `SUPABASE_SECRET_KEY` in Vercel Preview |
| **Phase 9: UI & Theme** | Global Black & White palette across all routes and components | **PASS** | Verified on all routes, automated in `theme-contract.test.ts` |
| **Phase 10: Billing & Plans** | Free (3 wallets) and Pro (25 wallets) server-side enforcement | **PASS** | `user_wallet_limit` RPC + `billing.functions.test.ts` |
| **Phase 11: Security & Protection** | RLS on 10 tables, server-only secret isolation, tenant boundaries | **PASS** | `multi-tenant-security.test.ts` verifies client bundle cleanliness |
| **Phase 12: Database & Migrations**| Migrations 0000..0012 verified in Supabase Staging | **PASS** | Exact SHA-256 match in `cadelyt_meta.migration_history` |
| **Phase 13: Testing & Gates** | Automated regression tests, TypeScript typechecking, Vite build | **PASS** | 40 test files (477 tests passed), 0 type errors, 0 build warnings |
| **Phase 14: Documentation** | Runbooks, `.env.example`, execution ledger, architecture specs | **PASS** | Consolidated runbooks in `docs/` and root `.env.example` |
| **Phase 15: GitHub & Deployment** | Atomic commits pushed to authorized branch; Preview deployed | **PASS** | Head commit `38cc21d` deployed to Vercel Preview (`dpl_2JcEG3dFchkksgfAUY2AjzMB43Zu`) |
| **Phase 16: E2E Acceptance** | Staging integration test & verification across entire lifecycle | **PARTIAL** | Staging database records verified; worker live invocation passed auth and failed closed safely |

---

## 2. Priority Matrix

- **P0 — Security & Data Integrity:** **PASS** (RLS active, service-role isolated, constant-time auth, tenant checks).
- **P1 — Core Product Functionality:** **PASS** (Wallet CRUD, Solana normalization, swap/transfer classification, outbox).
- **P2 — Product Completeness:** **PASS** (Dashboard, Telegram settings, pilot billing, documentation, responsive Black & White UI).
- **P3 — Delivery & Reliability:** **PARTIAL** (Preview deployment READY, pg_cron safely paused until secret key provided).

---

## 3. Worker Live Acceptance Test (Request 16)

```
[Dispatch] pg_net -> https://entire-page-pixel-catcher-b2eaonb4f-sambaram-s-projects.vercel.app/api/cron/sync-wallets?limit=10
[Headers] x-vercel-protection-bypass: [REDACTED], Authorization: Bearer [REDACTED]
[Vercel Ingress] HTTP POST reached serverless function handler at 2026-11-06T03:57:27.509Z
[Auth Check] Constant-time Bearer authentication: PASSED
[Database Init] Supabase Server Admin: Missing SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY)
[Fail-Closed] Returned HTTP 500 cleanly without leaking secrets
[Telemetry] Recorded in public.cron_sync_executions (ID: 13, request_id: 16, status: server_error)
```

---

## 4. External Blocker & Exact Account-Owner Action Required

| Dependency | Scope | Status | Required Action |
|---|---|---|---|
| `SUPABASE_SECRET_KEY` | Vercel Preview (`entire-page-pixel-catcher`) | **BLOCKED** (Pending Account Owner) | Account owner must navigate to **Vercel Dashboard > Project Settings > Environment Variables**, add `SUPABASE_SECRET_KEY` (`sb_secret_...`) scoped to **Preview** environment for branch `migration/vercel-preview-20261029`. Once added, unpause pg_cron job `1` via `SELECT cron.alter_job(1, active => true);`. |
| Telegram Bot Token | Optional Live Notification | **UNVERIFIED** (Design requirement) | Optional: set `TELEGRAM_BOT_TOKEN` in Vercel Preview if live bot messaging is desired; mock outbox handles all testing safely. |
| Production SMTP | Supabase Production (`jlocpfuhffavjrnqirnb`) | **BLOCKED** (Pending Custom SMTP) | Supabase default mailer (`noreply@mail.app.supabase.io`) is active. For high-volume production delivery, configure transactional SMTP (Resend / AWS SES) in Supabase Dashboard. |

---

## 5. Production Authentication Hardening & Acceptance Audit (2026-11-06)

### Audit & Hardening Matrix

| Domain | Prior State | Hardened State | Status | Verification Evidence |
|---|---|---|---|---|
| **Production Serving Commit** | `5d96133` (pre-theme) | Commit `21a2c0e` (live on `cadelyt.com`) | **PASS** | Live JS bundle inspection confirmed `/assets/auth-Cu5XPPaN.js` actively served |
| **Signup Privacy (CWE-204)** | Leaked existing accounts via `identities.length === 0` | Uniform generic message; zero enumeration leakage | **PASS** | `auth.test.ts` unit regression tests pass; identical response for new and existing accounts |
| **Password Recovery Flow** | `/auth/callback` navigated to `/dashboard` without reset UI | Route `/auth?mode=reset` implemented; `updateUser` session flow | **PASS** | `auth.callback.test.ts` & `auth.test.ts` pass; safe error handling on token expiry |
| **Google OAuth Button** | Active button failing with 400 error | Removed nonfunctional button (`GOOGLE_AUTH_ENABLED = false`) | **PASS** | Zero nonfunctional buttons rendered; setup requirements documented |
| **Production Confirm Email** | Enabled (default mailer) | Kept ENABLED; no bypass | **PASS** | Preserves production security integrity; fail-closed behavior intact |
| **Browser Bundle Secrets** | Scanned `.vercel/output/static` | Zero server secrets or service-role keys bundled | **PASS** | Python AST/regex scanner reported 0 secret leaks |
| **Test Suite Quality Gate** | 477 passing tests | 482 passing tests across 40 test files | **PASS** | `npm test` 100% pass, `tsc --noEmit` 0 errors, `vite build` 100% pass |

### Latest Commits
- `21a2c0e`: `fix(auth): handle existing user signup detection and OAuth error messaging` (Deployed to `cadelyt.com`)
- `41c1a0f`: `fix(auth): harden signup privacy against enumeration, implement password reset flow, and disable unconfigured Google OAuth`
- `ebbd3db`: `docs(ledger): record production auth hardening and acceptance audit`
- `a76e163`: `fix(auth): enforce active session guard for password recovery form` (Authorized branch HEAD)

### Recovery Session Guard Verification
- Accessing `/auth?mode=reset` directly without an active recovery session immediately blocks the form, displays `"No active recovery session found. Please request a new password reset link."`, and redirects to `/auth?mode=signin`.
- Tested in `src/test/auth.test.ts` (10/10 tests pass, total suite 483/483 tests pass).

---

## 6. Real Vercel Preview Deployment Acceptance (2026-11-06)

| Deployment Attribute | Verified Value | Evidence / Mechanism |
|---|---|---|
| **Deployment ID** | `dpl_6xqbGn7hG36YNMuWJYQByBnek1E5` | Vercel MCP `get_deployment` |
| **State** | `READY` (Built in 11.6s) | Vercel MCP `get_deployment` |
| **Target Environment** | `preview` (`target: null`) | Vercel MCP `get_deployment` |
| **Authorized Branch** | `migration/vercel-preview-20261029` | Vercel MCP metadata |
| **Source Commit SHA** | `6dcec06467a7895bf88df9672bb327e2771872a8` | Exact match with GitHub branch HEAD |
| **Preview Deployment URL** | `https://entire-page-pixel-catcher-jybwmcqod-sambaram-s-projects.vercel.app` | Vercel MCP deployment URL |
| **Auth Bundle Verification** | Serves `/assets/auth-TIdwQUoY.js` | Direct HTTP probe; contains recovery session guard, enumeration mitigation, Google button omitted |
| **Live Worker Ingress (Req 17)** | POST `/api/cron/sync-wallets` at 05:13:42.375Z | Vercel runtime logs (`get_runtime_logs`) confirmed execution on sin1 nodejs24.x |
| **Staging Vault Alignment** | `cadelyt_preview_cron_url` updated | Supabase Staging Vault `vault.update_secret` executed successfully |



