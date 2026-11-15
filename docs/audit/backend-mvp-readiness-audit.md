# CADELYT — Backend & Infrastructure MVP Readiness Audit

**Document type:** Read-only backend audit (no code, schema, config, or test mutations)
**Audit date:** 2026-11-15
**Auditor role:** Backend & Infrastructure Audit Lead
**Target baseline:** commit `c04fa16362a36fe34a3efd19dab89f4c2c245975`
**Launch target:** December 2026 B2C MVP (Solana-only wallet monitoring)

---

## 1. Executive Summary

CADELYT's backend is in **substantially better condition than a typical pre-launch MVP**. The Solana RPC layer, the checkpoint/idempotency model, the RLS policy set, and the billing settlement design are all genuinely well-engineered and defensively coded. This is not a codebase where the auditor must invent defects to fill a report.

However, the product **cannot launch into production as configured today**, for reasons that are mostly *operational and integration-layer* rather than architectural:

1. **The monitoring scheduler runs once per day.** `vercel.json` declares cron `0 0 * * *`. For a wallet-monitoring product whose core value is timely detection, a 24-hour sweep is not an MVP — it is a daily report. The repository's own docs acknowledge this and prescribe a manual workaround.
2. **The Solana RPC is not configured in any committed environment template** — `SOLANA_RPC_URL` is commented out in `.env.example`. Unconfigured, `readRpcConfig()` returns `null` and every sync fails closed with `not_configured`. Failing closed is correct behavior; shipping that state is not.
3. **Cron wallet selection is unfair by construction.** The worker orders by `checkpoint_at ASC NULLS FIRST`, but `checkpoint_at` is written **only at wallet INSERT** and never updated by any sync. Wallets therefore never rotate out of the front of the queue, and wallets beyond `batch_limit` are permanently unmonitored.
4. **Observability is `console.*` only.** ~17 `console.error/warn/info` call sites across server modules, a rich in-process `rpcMetrics` counter set that is **never emitted to any sink**, and no APM/alerting integration. Failures are invisible unless a human reads logs.
5. **The live-activity SSE endpoint accepts the user JWT in a URL query string.** Ownership is correctly enforced via RLS, so this is **not** an IDOR — but a bearer JWT in a URL leaks into access logs, proxy logs, and `Referer` headers.

Net assessment: **the hard parts are largely done; the launch-blocking gaps are configuration, scheduling, and operational visibility.** The single highest-risk item (RLS/cross-tenant isolation) is in good shape and has an unusually rigorous, honest test harness behind it.

**Verdict:** *Not launch-ready at this baseline.* Five P0/P1 items (§8) must close first.

---

## 2. Workspace and Commit Verification

All checks executed before any read of application code.

| Check | Command | Result | Status |
|---|---|---|---|
| Workspace path | `pwd` | `C:\Users\Adm\Desktop\cadelyt-cline` | … |
| Git toplevel | `git rev-parse --show-toplevel` | `C:/Users/Adm/Desktop/cadelyt-cline` | … |
| Branch | `git branch --show-current` | `work/cline-task` | … matches required |
| HEAD | `git rev-parse HEAD` | `c04fa16362a36fe34a3efd19dab89f4c2c245975` | … matches stated baseline |
| Working tree | `git status --short` | *(empty)* | … clean |

### 2.1 Baseline discrepancy — confirmed as expected, not a defect

The task brief states the primary worktree holds 7 modified tracked files and ~145 untracked entries not copied here. This was verified indirectly and is **consistent with a clean checkout**: this worktree reports **zero** modifications, meaning it is a faithful checkout of `c04fa16` with no working-tree carry-over.

**Consequence for this audit:** every finding below is assessed against the **committed baseline only**. Where an implementation may already exist uncommitted in the primary worktree, it is flagged as a *baseline/worktree discrepancy* rather than a code defect. One such discrepancy was positively identified:

> **DISCREPANCY-1 (informational, not a bug).** Two files referenced in adjacent workstream context — `src/test/fixtures/solana-parser-evidence.ts` and `src/test/solana-parser-evidence.test.ts` — **do not exist** in this worktree, and `src/lib/solana-activity.ts`, `src/lib/solana-activity.test.ts`, `src/test/user-journey.test.ts` are at baseline. This is the expected worktree delta, **not** missing functionality. No finding in this report depends on them.

---


## 3. Architecture Assessment

---

### 3.1 Stack (verified from `package.json`)

| Layer | Technology | Version |
|---|---|---|
| Framework | TanStack Start (SSR) + React | `@tanstack/react-start` 1.168.60, React 19.2 |
| Router | TanStack Router | 1.170.41 |
| Build | Vite | 8.1.5 |
| Runtime adapter | Nitro | 3.0.260603-beta |
| Database | Supabase Postgres | `@supabase/supabase-js` 2.118.0 |
| ORM / migrations | Drizzle | `drizzle-orm` 0.x, `drizzle-kit` 0.x |
| Validation | Zod | 3.25.76 |
| Tests | Vitest | 4.1.10 (lockfile `4.1.11`) |
| Language | TypeScript | 5.8.3 (lockfile `5.9.3`) |

### 3.2 Request topology

Two distinct entry paths, both correctly separated:


---

### 3.3 Layering quality

Server-only modules are consistently named `*.server.ts` and the separation is **enforced by test**: `src/test/multi-tenant-security.test.ts` includes
- `it("verifies that client routes and components NEVER import client.server.ts")`
- `it("verifies that router.tsx and start.ts never reference server-only modules")`

Independent verification: a grep for `SUPABASE_SECRET_KEY|SERVICE_ROLE|client\.server` across `src/components/**`, `src/routes/**`, `src/hooks/*` returned **zero** matches, and a grep for `VITE_`-prefixed secret names across all `src/**` returned **zero** matches. **No server secret reaches the client bundle.** This is a genuinely strong result.

### 3.4 Architectural weaknesses

| ID | Issue | Evidence |
|---|---|---|
| A-1 | `createScopedWalletClient(userId)` **ignores its argument** and returns the service-role client unchanged | `cron-worker.server.ts:81-84` |
| A-2 | `executeListWalletActivity` filters by `wallet_id` only — no `user_id` predicate | `activity.functions.ts:910-915` |
| A-3 | Duplicated `createSupabaseFetch` helper in two server modules instead of shared | `auth-middleware.ts:14-32`, `live-activity-stream.server.ts:26-40` |
| A-4 | No logging abstraction; `console.*` everywhere | 17 sites across `src/lib/*.server.ts` |

**A-1 and A-2 are not currently exploitable**, and this is important to state precisely rather than inflate severity:

- **A-1**: despite the misleading name and no-op body, the cron path is *not* a cross-tenant break. `runSync` loads the wallet with `.eq("id", walletId).maybeSingle()` and every subsequent write is scoped `.eq("id", walletId).eq("user_id", userId)` (`activity.functions.ts:247-252`), with `userId` supplied by the worker from the DB row, not from a request. Writes cannot reach another user's rows. **The defect is that the documented safety invariant** (*"Preserves per-wallet tenant isolation by creating owner-scoped Supabase client interfaces"*, `cron-worker.server.ts:7`) **is not actually upheld by the code.** That is a latent hazard: any future code that trusts the "scoped" client will introduce a real breach. Classified **P2**.
- **A-2**: correct **only because** RLS policy `"own activity select"` (`0001_wallet_activity.sql:101-102`) restricts reads to `auth.uid() = user_id`. `listWalletActivity` runs on the **user-scoped** client from `requireSupabaseAuth` (`activity.functions.ts:977-986`), so RLS is the sole control. Defense-in-depth is absent: if that policy is ever dropped, or if the handler is later refactored onto a service-role client, this becomes an immediate cross-tenant read. Classified **P2**, with a note that it is **one policy deletion away from P0**.

## 4. Solana / RPC Assessment

---

### 4.1 RPC client architecture — strong

`src/lib/solana-rpc.server.ts` (717 lines) is dependency-free (plain `fetch` + Zod) and deliberately so, for testability. Verified capabilities:

| Capability | Implementation | Evidence |
|---|---|---|
| Config validation | URL parse, protocol allow-list, timeout clamp ‰¤60 s | `:58-81` |
| Credential redaction | `redactUrl()` strips path/query → host only | `:84-91` |
| Response schema validation | Zod schemas per method; rejects malformed shapes | `:93-120`, `:682-686` |
| Error taxonomy | 7 typed kinds (`not_configured`, `unauthorized`, `rate_limited`, `timeout`, `network`, `malformed`, `rpc_error`) | `:23-49` |
| Per-call timeout | `AbortController` + `setTimeout`, caller-abort aware | `:490-524` |
| HTTP 429 handling | Honours `Retry-After` and `x-ratelimit-reset` | `:534-545`, `parseRetryAfterHeader` |
| Transient 5xx retry | 502/503/504 retryable; 401/403 never retried | `:547-553`, `:526-532` |
| JSON-RPC error codes | 429 / `-32005` mapped to `rate_limited` | `:578-588` |
| Exponential backoff + full jitter | Bounded by `maxDelayMs` | `calculateBackoffDelay` |
| Concurrency semaphore | Default 10 concurrent / 100 queue depth; queue-full → 429 | `:476`, `:412-419` |
| Metrics | `rpcMetrics` counters (requests, retries, rate-limits, queue depth) | `:221-249` |

**Test coverage is correspondingly strong** — `src/lib/solana-rpc-resilience.test.ts` (322 lines) asserts Retry-After parsing (numeric, RFC 7231 date, clamping, custom reset header), jitter bounds, semaphore queueing, 429→retry→success, 503 retry, retry-budget exhaustion → `rate_limited`, and **no retry on 401**. This is genuinely good engineering.

### 4.2 QuickNode configuration — BLOCKER

### 4.3 WebSocket / real-time layer

`src/lib/quicknode-wss.server.ts` multiplexes wallet subscriptions over one upstream socket per process, with reference-counted listeners, a 25 s ping heartbeat with pong timeout, and jittered reconnect with subscription restoration. Its own header honestly documents the key limitation: **multiplexing is process-local**, so each serverless instance maintains its own pool (`:13-16`). Consequences: subscription state is not shared across instances, cold starts re-subscribe, and per-instance QuickNode connection counts scale with concurrency. Acceptable for MVP; a scaling consideration thereafter (**P2**).

1. **Server functions** — `createServerFn` + `requireSupabaseAuth` middleware, used for all user-facing data operations (`wallets.functions.ts`, `activity.functions.ts`, `billing.functions.ts`, `telegram-settings.functions.ts`). Identity derives from `context.userId`, never from client input.
2. **Raw `fetch` handler** — `src/server.ts` intercepts three paths before delegating to TanStack SSR:
   - `/api/telegram/webhook` (and `/api/telegram-webhook`)
   - `/api/cron/sync-wallets`
   - `/api/live-activity`

**Evidence:** `src/server.ts:51-64`.

This is a clean design. The `normalizeCatastrophicSsrResponse` wrapper (`src/server.ts:23-36`) is a thoughtful defense against h3 swallowing thrown errors into opaque 500s.

### 4.4 Ingestion correctness — strong

| Property | Evidence |
|---|---|
| Incremental checkpointing | `solana-checkpoint.ts` — pure, unit-testable |
| Correct "new" slice semantics | `sliceNewSignatures()` handles no-checkpoint / checkpoint-not-in-page / checkpoint-in-page (`:17-28`) |
| Never skip on early stop | `nextCheckpoint()` returns `null` if `stoppedEarly` (`:42-49`) |
| Idempotency | `upsert(..., { onConflict: "wallet_id,signature", ignoreDuplicates: true })` (`activity.functions.ts:558-561`) backed by DB unique constraint `wallet_activity(wallet_id, signature)` |
| Backfill bounded | `MAX_BACKFILL_PAGES = 8`; ceiling reached → `backfill_incomplete`, checkpoint **not** advanced (`:358-423`) |
| Partial-run protection | `planCheckpointWrite()` refuses to write on `partial` or `stoppedEarly` (`:170-174`) |
| Checkpoint write proof | `.update(...).select("id")` because PostgREST reports RLS-filtered updates as 0 rows with no error (`:236-253`) |

The `writeWalletSyncState` comment at `:236-239` demonstrates the author understood a subtle PostgREST footgun that most implementations get wrong — an RLS-filtered `UPDATE` returns success with zero rows, so a naive implementation would believe the checkpoint advanced when it did not. This layer is **production-grade**.

A further positive: the result carries `inserted_activity_ids` explicitly rather than re-querying, with a comment naming the read-then-write duplicate race this avoids (`activity.functions.ts:86-91`). That is exactly the right instinct.

### 4.5 Historical data limitation

`getSignaturesForAddress` uses `before`-cursor pagination. RPC providers prune signature history (QuickNode/Mainnet typically offer a limited window unless an archive add-on is purchased). `getTransaction` returns `null` for pruned records, treated as non-fatal "unavailable" (`:689-716`). **Consequence:** a wallet's true history beyond the provider's retention window is unrecoverable, and the product will present a truncated history without necessarily disclosing the truncation. **P2** — needs either an explicit UI disclosure or an archive-tier decision.

### 4.6 Cron fairness defect — CONFIRMED BUG


---


## 5. Database and Security Assessment

---

### 5.1 Schema and migrations

13 migrations `0000`—`0012` plus a **SHA-256 manifest** (`src/lib/migration-manifest.ts`) with CRLF-normalized hashing for deterministic cross-platform verification, consumed by a safe runner with advisory locking (`847291038`), project allow-list, and per-migration atomic transactions (per `docs/production-backup-recovery-audit.md` §1.3). This is **above** typical MVP practice. `drizzle.config.ts` reads `LOVABLE_DB_MIGRATION_URL` and defaults to an empty string — meaning a misconfigured environment fails loudly rather than silently targeting the wrong database.

### 5.2 RLS coverage — strong

Every table with user data has RLS enabled and explicit policies:

| Table | RLS | Policies |
|---|---|---|
| `plans` | … | read-all to anon+authenticated |
| `subscriptions` | … | select own |
| `tracked_wallets` | … | select/insert/update/delete own (`auth.uid() = user_id`) |
| `wallet_activity` | … | select own; insert only into owned wallet; **no update/delete** (append-only) |
| `invoices` | … | select own; explicit **deny** insert/update/delete for clients |
| `billing_payment_signatures` | … | **no policies** → service_role only (deliberate deny) |
| `telegram_link_tokens` / `telegram_links` | … | select own; no client write |
| `telegram_alert_deliveries` | … | select own; no client write |

Evidence: `0000_migration.sql:13-61`, `0001_wallet_activity.sql:95-116`, `0006_...:35-50`, `0007_...:76-79,302-324`, `0009_...:45-53`.

**Notably good:** `billing_payment_signatures` revokes all client grants and deliberately defines **no policies**, with the comment *"service_role bypasses RLS, everyone else is denied"* (`0007:75-79`) — a correct and often-missed pattern.

**Also good:** a `WALLET_NOT_OWNED` trigger guard re-derives `user_id` server-side so a forged `user_id` cannot widen access (`0001:84-93`), and `enforce_wallet_limit()` raises `WALLET_LIMIT_REACHED` at the database layer (`0000`).

### 5.3 Verified security positives

| Control | Evidence |
|---|---|
| Bearer-only auth, 3-segment JWT shape check | `auth-middleware.ts:57-74` |
| Token verified via `getClaims()`, `sub` required | `auth-middleware.ts:94-101` |
| Cron secret compared with `timingSafeEqual` over SHA-256 digests | `cron-auth.ts:21-29` |
| Cron dual-secret rotation window | `cron-auth.ts:7,26-29` |
| Cron fails **closed** (500) when secret unset | `cron-auth.ts:9-11` |
| All user mutations scoped `.eq("user_id", context.userId)` | `wallets.functions.ts:55-73` |
| Zod validation on every server function input | `wallets.functions.ts:6-11`, `activity.functions.ts` `listSchema` |
| Solana address validated in the schema, not just at use | `wallets.functions.ts:7` |
| RPC provider key never logged (redacted) | `solana-rpc.server.ts:84-91` |
| Owner re-verification on live SSE stream | `live-activity-stream.server.ts:87-95` |
| PostgREST error text never surfaced to client | `activity.functions.ts:595-599` (logs code only) |

---

### 5.4 Security findings

| ID | Finding | Severity | Evidence |
|---|---|---|---|
| **S-1** | **JWT in URL query string** on `/api/live-activity`. The handler accepts `?token=<jwt>` (`live-activity-stream.server.ts:50-51`) and the client *constructs* the URL that way (`useLiveActivity.ts:100`). Bearer tokens in URLs leak into server access logs, CDN/proxy logs, browser history, and `Referer` headers. | **P1** | see evidence |
| **S-2** | `createScopedWalletClient` is a no-op returning service_role (`cron-worker.server.ts:81-84`) — documented invariant not upheld | **P2** (latent P0) | §3.4 |
| **S-3** | `listWalletActivity` has no `user_id` predicate; RLS is the only control | **P2** (latent P0) | `activity.functions.ts:910-915` |
| **S-4** | **KF1**: `user_wallet_limit(_user uuid)` is `SECURITY DEFINER` and accepts the user id as a parameter → any authenticated user can read another user's plan limit. Sensitivity **LOW** (no wallet contents leak). | **P3** | `0000_migration.sql` fn body; documented `supabase/rls-test/README.md:529-532` |
| **S-5** | **KF2**: owner trigger guard is inert when `auth.uid()` is NULL (`if auth.uid() is not null and owner <> auth.uid()`). Compensated by the `with check` at `0001:108`. | **P3** (compensated) | `0001_wallet_activity.sql:84`, `README.md:534-539` |

**S-1 is the only security item that must close before launch.** Ownership *is* correctly enforced (`.eq("id", walletId)` through a user-scoped client, `live-activity-stream.server.ts:87-95`), so S-1 is a *credential-confidentiality* defect, not an authorization defect. The severity claim is deliberately precise: **no cross-user data access was found in this path.**

### 5.5 Billing authorization

Billing is unusually well-designed: fixed server-side lamport pricing (`billing.functions.ts:41`), treasury address from validated env with fail-closed on missing/invalid base58 (`:11-12`), and atomic idempotent settlement via `billing_apply_invoice_payment` with `PRIMARY KEY(signature)` preventing replay across invoices (`0007:70-73`). Client input cannot override amount, recipient, network, or duration. `getUserEntitlement` drops expired Pro to Free (`:16-17`). **No billing-authorization defect found.**

The honest caveat: real-money collection is **disabled by default** (RPC URL commented out), so the billing path is **not launch-exercisable** without configuration, and the on-chain verifier has therefore never been exercised in production.

| Fact | Evidence |
|---|---|
| Worker selects wallets by `checkpoint_at ASC NULLS FIRST` | `cron-worker.server.ts:61` |
| `checkpoint_at` written **only** at wallet INSERT | `wallets.functions.ts:25` |
| Sync patch writes `checkpoint_signature`, `last_synced_at`, `sync_status` — **never `checkpoint_at`** | `activity.functions.ts:510-517` |
| Repo-wide grep for writers of `checkpoint_at` | only `wallets.functions.ts:25` (insert) + `cron-worker.server.ts:61` (read) + a test assertion at `wallets.functions.test.ts:159` |

**Problem:** the ordering column is frozen at creation time. Regardless of sync activity, the wallet added earliest always sorts first. With `DEFAULT_CRON_WALLET_BATCH_LIMIT = 10` (`cron-worker.server.ts:17`), once the active wallet count exceeds 10 the same wallets are serviced every run and **all others are never monitored**. Because Pro tier advertises *up to 25 wallets* (`docs/closed-beta-release-package.md:37`), a **single paying Pro user exceeds the batch limit on their own** — meaning some of that customer's own wallets are never polled.

This is a silent correctness failure of the core product promise. Severity **P1** (effectively P0 for Pro customers).


- `readRpcConfig()` reads `SOLANA_RPC_URL` from server env (`:58-81`).
- `.env.example:84` shows `SOLANA_RPC_URL` **commented out**, under the header *"Solana Billing RPC (server-only, DISABLED by default)"*.
- With the variable unset, `runSync` returns `{ ok: false, code: "not_configured" }` (`activity.functions.ts:342-349`) — correctly refusing to fabricate data.

**Assessment:** the code is right; the deployment configuration is absent. QuickNode is named in the brief as the intended provider, and a QuickNode-style host appears only in a *test fixture* (`solana-rpc-resilience.test.ts:16`) — **no committed configuration enables it**. This is a **launch blocker on configuration**, not on code. See **P0-2**.

Also note: the same variable feeds both billing verification and activity ingestion, and the env template frames it as *billing* configuration. Operators must understand it is the **primary activity RPC**, or they will leave it unset and conclude monitoring is broken.


## 6. Production-Readiness Assessment

---

### 6.1 Scheduler cadence — the single largest product blocker

`vercel.json` schedules `/api/cron/sync-wallets` at `0 0 * * *` = **once daily at midnight UTC**. For a wallet *monitoring* product this is functionally a daily digest, not monitoring.

The repository **already knows this**:

> *"Vercel Hobby cron runs once per day (`0 0 * * *`). For near-real-time alerts in beta, the founder should trigger the `/api/cron/sync-wallets` endpoint periodically via an external cron service (or upgrade to Vercel Pro cron: `*/5 * * * *`)."*
> — `docs/closed-beta-release-package.md:127-128`

A documented manual workaround is not a production architecture: it depends on an external service that is **not committed, not monitored, and not tested**. Either the platform tier changes or a committed external scheduler is added. **P0-1.**

Secondary concern: a 5-minute cadence driving 25 wallets Ãƒ— up to 25 detail fetches would mean substantial RPC volume against the shared semaphore (10 concurrent). Cadence and batch/plan limits must be sized together against the QuickNode plan's rate limits, or the system will 429 itself.

### 6.2 Observability

`rpcMetrics` (`solana-rpc.server.ts:221-249`) tracks exactly the right signals — total requests, retries, rate-limit responses, queue depth, queue-full rejections — but is **only** consumed by tests (`solana-rpc-resilience.test.ts`). Nothing emits it to any sink. Combined with no APM and no cron-failure alerting, the operational posture is: *the first signal of a production incident is a customer complaint.*

---

### 6.3 Backup and recovery

The backup audit (`docs/production-backup-recovery-audit.md`) is commendably honest about its own limits:
- WAL archiving active — 59 archived segments, 0 failed.
- `validateBackupAttestation()` **validates operator metadata, not restore-ability** (§1.4).
- The isolated restore rehearsal was **not executed** because no disposable Postgres was available (§1.6).
- Final verdict in that document: **`AWAITING HUMAN DBA BACKUP AND RESTORE VERIFICATION`**.

An MVP should not launch on an unrehearsed restore path. **P1.** (Separately: `pg_cron` and `pg_net` are **not installed** in production, which forecloses the simplest in-database scheduling option.)

### 6.4 Missing environment variables at deploy time

Beyond `SOLANA_RPC_URL`, the following must be present for a functioning deployment and are all absent from a default checkout: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` (cron only), `LOVABLE_CRON_SECRET` / `CRON_SECRET`. Both `cron-auth.ts:9-11` and `live-activity-stream.server.ts:66-68` fail closed if missing, which is correct — but it means an under-provisioned deploy produces a silently non-functional product rather than an obviously broken one.



## 7. Test Coverage Assessment

---

### 7.1 Volume (measured statically)

| Metric | Value |
|---|---|
| Test files | **54** |
| Test lines | **15,564** |
| `it()`/`test()` blocks (sampled dirs) | **713** |
| Non-test / non-UI source lines | **18,717** |
| Ratio (test:source) | **Œˆ0.83:1** |

A near-1:1 test-to-source ratio with 713 assertions is strong for an MVP.

### 7.2 Coverage by required area

| Required area | Coverage | Assessment |
|---|---|---|
| Solana parser | `solana-activity.test.ts`, `solana.test.ts`, `solana-format.ts`, fixtures `tx1-3.json` + `solana-transactions.ts` | … Good |
| RPC resilience | `solana-rpc-resilience.test.ts` (322 lines), `solana-reliability.regression.test.ts` | … **Excellent** |
| Checkpoint logic | `solana-checkpoint.test.ts` | … Good |
| API behavior under failure | `activity.functions.test.ts`, `cron-endpoint.server.test.ts`, `cron-worker.server.test.ts`, `live-activity*.test.ts` | … Good |
| Database / RLS (SQL) | `supabase/rls-test/` — 14 SQL files + Docker compose + client-boundary runner | … **Excellent**, with honest scope limits |
| Multi-tenant isolation | `src/test/multi-tenant-security.test.ts` — explicit "P0 Multi-Tenant Security & Isolation Matrix" | … Good |
| Migration safety | `migration-manifest.test.ts`, `safe-migration-runner.test.ts` + `.integration.test.ts` | … Good |
| Client/server boundary | assertions that components never import `client.server.ts` | … Good |
| Schema contracts | `database-schema-contracts.test.ts`, `activity-table-contract.test.ts` | … Good |

### 7.3 The RLS harness deserves specific credit

`supabase/rls-test/` is genuinely rigorous and, importantly, **honest**:
- Documents the `set_config(is_local => TRUE)` trap that would silently make every assertion meaningless (`README.md:21-36`) — and avoids it by using session scope with explicit resets.
- Uses `assert_role_authenticated()` / `assert_role_anon()` to hard-fail on wrong effective role (`:34-36`) — *"A wrong role is a hard failure, not a warning."*
- Records known findings as `reproduced` / `not_reproduced` / `errored` — *"never as an ordinary pass"* (`:550-551`).
- States limits plainly: *"This is an isolated-image result, **not** a security certification and **not** proof of Supabase Cloud equivalence"* (`:9-10`).
- Makes an unrun client test **impossible to mistake for green** (`H8d` records `unverified` → FAILED, `:65-67`).

This is better security-test discipline than most funded startups ship.

### 7.4 Gaps
| ID | Gap | Priority |
|---|---|---|
| T-1 | **No test asserts scheduler cadence vs. required latency.** Nothing fails if `vercel.json` regresses to weekly, or if cadence drifts from the product SLA. | P1 |
| T-2 | **No test covers `checkpoint_at` staleness / cron fairness.** The 4.6 bug is unguarded - a test asserting "wallets rotate" would have caught it. | P1 |
| T-3 | RLS suite is **not run in CI**; it is a manual Docker harness. Regressions are not automatically caught. | P1 |
| T-4 | No test asserts that a JWT is **absent** from the SSE URL (S-1 would pass silently). | P2 |
| T-5 | Server-function-level isolation is untested against a service-role client - the README flags "Tests database-level security only, not the server functions". | P2 |
| T-6 | No load/soak test on the cron batch under realistic wallet counts or against QuickNode rate limits. | P2 |
| T-7 | No test asserts that `rpcMetrics` is emitted anywhere (it is not). | P3 |

### 7.5 Reproducibility

`package.json` scripts are clean and separable: `test` (excludes `*.integration.test.ts`), `test:integration` (`--maxWorkers=1`), `typecheck`, `lint`, `build`. Vitest is configured with `jsdom`, `globals: true`, and `./src/test/setup.ts`.

**Important honesty note:** in this session **no test command was executed.** The available shell enforces a hard 30-second per-command cap (empirically verified: a 32-second `Start-Sleep` was killed at 30 000 ms), which cannot complete a 54-file suite, and this audit is read-only by instruction. All §7.1 figures are **static measurements**, not runtime results. Runtime verification requires separate authorization.

---


## 8. Top 5 Prioritized Implementation Tasks

Ordered by launch-blocking severity. Each is scoped to be independently shippable.

---

### P0-1 — Establish a production-grade monitoring scheduler cadence

**1. Title:** Replace daily-only cron with a committed, monitored scheduling topology
**2. Priority / severity:** **P0** — Critical production blocker. The product's core promise (timely wallet monitoring) is not met at 24-hour granularity.
**3. Affected files:**
- `vercel.json` (cron schedule)
- `docs/closed-beta-release-package.md` (the documented manual workaround must be retired)
- `src/lib/cron-endpoint.server.ts` (overlap guard)
- Optional new: `.github/workflows/cron-dispatch.yml` (if an external scheduler is chosen)

**4. Current implementation and evidence:**
`vercel.json` declares exactly one cron: `{"path": "/api/cron/sync-wallets", "schedule": "0 0 * * *"}`. The endpoint itself accepts GET and POST (`cron-endpoint.server.ts:20-28`), authenticates timing-safely, and processes a bounded batch. Capability is present; cadence is not.
Repo docs acknowledge the gap: *"Vercel Hobby cron runs once per day … For near-real-time alerts in beta, the founder should trigger the `/api/cron/sync-wallets` endpoint periodically via an external cron service (or upgrade to Vercel Pro cron: `*/5 * * * *`)"* (`docs/closed-beta-release-package.md:127-128`).

**5. Technical problem:**
A daily sweep cannot support a monitoring product. Additionally there is **no overlap guard**: two concurrent invocations (Vercel cron + manual trigger + retry) would both select the same wallets — `cron-worker.server.ts:56-62` has no `FOR UPDATE SKIP LOCKED` or lease — causing duplicate RPC spend and racing checkpoint writes.

**6. Recommended solution:**
- Choose one committed cadence (e.g. `*/5 * * * *` on Pro, or an external scheduler holding the cron secret) and make it the single source of truth.
- Add an **execution lease**: acquire `pg_try_advisory_lock` (or a `cadelyt_meta.cron_lease` row) at handler entry, release in `finally`. Return `409` on contention.
- Derive cadence from a code constant so a test can assert it against `vercel.json` (closes gap T-1).
- Retire the manual-workaround guidance so operators do not double-schedule.

**7. Dependencies:** Requires **P1-1** first — running an unfair selector 288Ãƒ—/day multiplies starvation rather than coverage. Requires **P0-2** or every run fails closed with `not_configured`.

**8. Risks and regressions:**
- Higher frequency multiplies RPC volume and must be sized against the QuickNode plan limit and the semaphore (10 concurrent, `solana-rpc.server.ts:476`), else the system self-throttles into `429`.
- Vercel cron does not retry on failure; P1-5 alerting must land alongside or outages stay silent.
- Serverless duration limits may cap a run before the batch completes — batch size must fit inside the platform timeout.

---

### P1-1 — Fix cron wallet-selection fairness (`checkpoint_at` never advances)

**1. Title:** Make cron wallet selection fair and self-rotating
**2. Priority / severity:** **P1** — Silent correctness failure of the core feature; effectively P0 for any user with more wallets than the batch limit.
**3. Affected files:**
- `src/lib/cron-worker.server.ts` (`getActiveTrackedWallets`, `:56-79`)
- `src/lib/activity.functions.ts` (patch construction, `:510-517`)
- `drizzle/migrations/` (new migration for index/column)
- `src/lib/cron-worker.server.test.ts` (fairness assertions)

**4. Current implementation and evidence:**
```ts
// cron-worker.server.ts:61
.order("checkpoint_at", { ascending: true, nullsFirst: true })
.limit(limit);
```
`checkpoint_at` is written **only** at wallet creation (`wallets.functions.ts:25`). The sync patch never updates it (`activity.functions.ts:514-517`):
```ts
const patch: Record<string, unknown> = {
  ...checkpointWrite,          // { checkpoint_signature } or nothing
  last_synced_at: new Date().toISOString(),
  sync_status: partial ? "partial" : "ok",
};
```
Repo-wide grep for writers of `checkpoint_at` returns only that INSERT; the other hits are the cron read and a test assertion (`wallets.functions.test.ts:159`).

**5. Technical problem:**
The ordering key is frozen at insert time, so the wallet created earliest always sorts first, forever. With `DEFAULT_CRON_WALLET_BATCH_LIMIT = 10` (`cron-worker.server.ts:17`) and Pro advertising 25 wallets (`docs/closed-beta-release-package.md:37`), the worker services the same 10 wallets and **never monitors the rest**. `nullsFirst: true` compounds it: a NULL `checkpoint_at` is pinned to the front permanently instead of meaning "never synced, sync first". The failure is invisible — no error surfaces, activity is simply missing.

**6. Recommended solution:**
Pick **one** design; do not half-implement both.
- **(A) Preferred — advance the ordering key on every attempt.** Add `last_synced_at: new Date().toISOString()` unconditionally (already present) and order by `last_synced_at ASC NULLS FIRST`, treating the column as "last attempt", not "last success". A failing wallet then still rotates instead of monopolising the front.
- **(B) Round-robin** — order by `last_synced_at ASC NULLS FIRST`, keeping `checkpoint_at` purely historical.

Either way: add a composite index on `(is_paused, last_synced_at)` and a claim mechanism (coordinate with P0-1) so two workers cannot select the same wallet.

**7. Dependencies:** Must land **before** P0-1 raises frequency. Independent of P0-2.
**8. Risks and regressions:**
- Redefining `checkpoint_at` semantics breaks any consumer treating it as "last successful sync" — audit consumers first (`.order("checkpoint_at"…)` is currently the only production reader).
- A persistently failing wallet will be retried as often as a healthy one; add `sync_status='error'` backoff if RPC cost matters.
- Requires a migration → must follow the manifest/runner process (`src/lib/migration-manifest.ts`, `scripts/run-safe-migrations.ts`) with a new SHA-256 entry.

**9. Test plan:**
- Unit (cron-worker): seed 25 wallets, limit 10, run 3 cycles → **all 25 attempted**, none twice while another is pending.
- Unit: a wallet whose sync **fails** still advances and does not block the queue.

---

### P0-2 — Provision and validate the QuickNode RPC configuration path

**1. Title:** Make the Solana RPC a first-class, validated, production-configured dependency
**2. Priority / severity:** **P0** — Critical blocker. With the RPC unset, every sync fails closed and the product does nothing.
**3. Affected files:**
- `.env.example` (uncomment/reframe `SOLANA_RPC_URL`)
- `src/lib/solana-rpc.server.ts` (`readRpcConfig`)
- `src/lib/activity.functions.ts` (`not_configured` path)
- `docs/` (deployment runbook)

**4. Current implementation and evidence:**
`readRpcConfig()` reads `SOLANA_RPC_URL` (`solana-rpc.server.ts:58-81`) and returns `null` when unset. `runSync` then returns:
```ts
{ ok: false, code: "not_configured",
  error: "Solana RPC is not configured. Set SOLANA_RPC_URL in the server environment to enable activity tracking." }
```
(`activity.functions.ts:342-349`)
But `.env.example:84` has `SOLANA_RPC_URL` **commented out**, filed under *"Solana Billing RPC (server-only, DISABLED by default)"*. The only QuickNode-looking host in the repo is a test fixture (`solana-rpc-resilience.test.ts:16`).

**5. Technical problem:**
The code behavior is *correct* (fail closed, never fabricate) — that is a strength and should not be changed. The problem is purely provisioning plus a **naming/docs trap**: the template frames the variable as *billing* configuration, so an operator provisioning activity monitoring may reasonably never set it. The result is a deploy that appears healthy but monitors nothing.

There is no startup-time validation: nothing verifies the endpoint is reachable, authorized, and Solana-mainnet before traffic arrives. A wrong-network (devnet) or expired-key URL would be discovered only when the first user notices missing data.

**6. Recommended solution:**
- Rename the section in `.env.example` to reflect its dual role, uncomment `SOLANA_RPC_URL` and `SOLANA_RPC_TIMEOUT_MS`, and document QuickNode as the intended provider.
- Add a **readiness probe** (`/api/health/rpc` or a boot-time check) issuing a cheap `getHealth`/`getSlot` and surfacing `ok|unreachable|unauthorized|wrong_network`.
- Assert **network identity** (mainnet-beta genesis hash) at startup so devnet cannot be shipped by accident.
- Document the required QuickNode plan's rate limits and set `SOLANA_RPC_TIMEOUT_MS` accordingly.

**7. Dependencies:** Feeds **P0-1** (frequency raises volume) and unblocks billing verification. Independent of P1-1.
**8. Risks and regressions:**
- `redactUrl()` (`:84-91`) must remain the only place the URL is logged; the probe must not echo the key.
- A hard-fail-at-boot policy can take the whole app down on a transient provider blip — prefer *degraded, reported* over *crash*, but never silent.
- Changing `.env.example` affects every environment; coordinate rollout so existing deploys are not broken.

**9. Test plan:**
- Unit: `readRpcConfig` returns `null` for unset, throws `not_configured` for malformed/non-http(s) URLs, clamps timeout to ‰¤60 s.
- Unit: readiness probe returns `unauthorized` on 401/403 and `unreachable` on network error, **without** logging the URL.

---

### P1-2 — Remove the JWT from the live-activity URL

**1. Title:** Move SSE authentication from query string to header or short-lived ticket
**2. Priority / severity:** **P1** — Credential confidentiality. Not an IDOR (ownership is enforced), but bearer tokens in URLs are logged and cached.
**3. Affected files:**
- `src/hooks/useLiveActivity.ts` (`:100` URL construction)
- `src/lib/live-activity-stream.server.ts` (`:49-56` token extraction)
- `src/lib/live-activity-stream.server.test.ts`
- `src/lib/live-activity-single-flight.test.ts` (if it asserts the URL shape)

**4. Current implementation and evidence:**
Client:
```ts
// useLiveActivity.ts:100
const sseUrl = `/api/live-activity?walletId=${encodeURIComponent(walletId)}&token=${encodeURIComponent(token)}`;
const es = new EventSource(sseUrl);
```
Server accepts either header **or** query param:
```ts
// live-activity-stream.server.ts:49-51
const authHeader = request.headers.get("authorization");
const queryToken = url.searchParams.get("token");
const token = authHeader?.startsWith("Bearer ") ? authHeader.replace("Bearer ", "").trim() : queryToken?.trim();
```
The existing test already exercises the query-token path (`live-activity-stream.server.test.ts:39`).

**5. Technical problem:**
The browser `EventSource` API cannot set custom headers, which is presumably why the query parameter exists. But a full user JWT in a URL is a real confidentiality leak:
- written to server access logs, CDN/proxy logs, and any WAF
- retained in browser history
- transmitted in the `Referer` header to any third party the stream page links to
- visible to anyone with log-read access, for the token's full lifetime

Session JWTs are long-lived. This is a **P1** and must close before launch.

**6. Recommended solution:**
Preferred ordering:
1. **Short-lived stream ticket.** Add a server function `issueStreamTicket(walletId)` behind `requireSupabaseAuth` that returns an opaque, single-use, ‰¤60 s ticket bound to `(userId, walletId)`. The URL carries only the ticket. Server exchanges it for the session, then behaves exactly as today.
2. **Fallback (no ticket store):** keep `EventSource` but issue via `fetch` + `ReadableStream` instead, which *can* send `Authorization`. This removes `EventSource` ergonomics (auto-reconnect) — the hook already implements its own reconnect/backoff (`useLiveActivity.ts:126-145`), so the loss is tolerable.
3. Regardless of choice: **remove query-token acceptance** on the server so the leak cannot recur, and keep `redactUrl`-style discipline in logs.

**7. Dependencies:** Needs the ownership check preserved exactly (`.eq("id", walletId)` on a user-scoped client, `:87-95`). Coordinate with P1-4 (observability) so log redaction covers query strings globally.
**8. Risks and regressions:**
- Multi-tab `BroadcastChannel` coordination (`:31-57`) and gap recovery (`:104-114`) must keep working — regression risk if ticket issuance races reconnect.
- A ticket that is not truly single-use becomes a replayable URL, i.e. the same bug with extra steps. Enforce single-use or very short TTL at the store.
- Removing query-token support **is** a breaking API change for any external SSE consumer; verify none exist.

**9. Test plan:**
- Unit: server rejects a request carrying `?token=` (401) once the path is removed.
- Unit: ticket is bound to one `walletId`/`userId` and rejected for a different wallet (the key cross-tenant assertion).
- Unit: expired ticket → 401; reused ticket → 401.
- Unit: header-auth path still returns `live` status and streams an activity event.

---

### P1-3 — Operational observability: metrics emission, structured logs, failure alerting

**1. Title:** Make the backend's health visible in production
**2. Priority / severity:** **P1** — Required for a reliable launch. Today every failure mode is silent.
**3. Affected files:**
- `src/lib/solana-rpc.server.ts` (`rpcMetrics`, `:221-249`)
- `src/lib/cron-worker.server.ts`, `src/lib/cron-endpoint.server.ts` (run summary)
- `src/lib/activity.functions.ts`, `src/lib/live-activity-stream.server.ts` (17 `console.*` sites)
- New: `src/lib/logger.server.ts` (structured logger)
- New: `/api/health` route in `src/server.ts`

**4. Current implementation and evidence:**
`rpcMetrics` tracks the right counters:
```ts
// solana-rpc.server.ts:221-249 — totalRequests, retriesCount, rateLimitResponses,
// queueDepth, queueFullRejections, activeRequests
```
but a repo-wide grep shows they are consumed **only** by `solana-rpc-resilience.test.ts`. No emission anywhere.
Cron failures are logged and returned, never alerted (`cron-endpoint.server.ts:102-114`). Grep for `sentry|datadog|opentelemetry|posthog|vercel-analytics` across `src/**` → **0 matches**. 17 `console.*` calls in `src/lib/*.server.ts`.

**5. Technical problem:**
The system fails *closed* (correct) but **silently**. `not_configured`, `rate_limited`, exhausted retries, checkpoint-write failures, and whole-cron-run failures all degrade to a log line in a platform log viewer nobody is watching. `rpcMetrics` — the single best early-warning signal the codebase already computes — is discarded at process exit. For a monitoring product, an unmonitored monitoring backend is the most dangerous possible failure mode: the user sees "no activity" and cannot distinguish *nothing happened* from *we are broken*.

**6. Recommended solution:**
- **Structured logger** (`logger.server.ts`) emitting JSON with `level`, `event`, `walletId` (hashed/opaque), `errorKind`, `durationMs` — and a hard allow-list so secrets/URLs can never be logged. Replace the 17 `console.*` sites.
- **Metrics sink.** Emit `rpcMetrics` as a periodic snapshot plus per-run summaries (`CronExecutionSummary` already collects everything needed: `cron-worker.server.ts:29-38`).
- **Alertable events** with explicit thresholds: cron run failed, `walletsFailed > 0` beyond threshold, `rateLimitResponses` spike, `checkpoint_saved === false`, `not_configured` at runtime, SSE subscription churn.
- **`/api/health`** returning `{ db, rpc, cron_last_run_at, cron_last_status }` so an uptime monitor can distinguish "up" from "working".

**7. Dependencies:** Should land with/just after **P0-1** (a cron that fails silently at 5-minute cadence is worse than one that fails daily). Independent of P1-2.
**8. Risks and regressions:**
- Log volume spikes could cost real money on a log platform — sample high-frequency events, always log state transitions.
- Must never log: JWTs, `SOLANA_RPC_URL` (contains provider key), `SUPABASE_SECRET_KEY`, Telegram bot token. Reuse `redactUrl()` discipline.
- Adding `/api/health` expands attack surface; it must reveal no internal topology or credential state beyond coarse status.

**9. Test plan:**
- Unit: logger redacts a secret-bearing URL and a JWT-shaped string (assert the raw value is absent from output).
- Unit: `getRpcMetrics()` snapshot is emitted on cron completion with all counters populated.
- Unit: cron summary with `walletsFailed > 0` raises the alert event exactly once.
- Unit: `/api/health` returns `degraded` when RPC config is absent, `ok` when both DB and RPC respond.

---

### P1-4 — Rehearse and automate backup/restore before launch

**1. Title:** Execute a verified restore rehearsal and put the RLS suite into CI
**2. Priority / severity:** **P1** — Required for a reliable MVP. A data product must prove it can recover data, and that its RLS cannot silently regress.
**3. Affected files:**
- `docs/production-backup-recovery-audit.md` (currently `AWAITING HUMAN DBA …`)
- `supabase/rls-test/*` (harness exists; not in CI)
- New: `.github/workflows/rls-test.yml`
- New: `docs/restore-rehearsal-report.md`

**4. Current implementation and evidence:**
- Backup audit verdict: **`AWAITING HUMAN DBA BACKUP AND RESTORE VERIFICATION`**.
- §1.4: `validateBackupAttestation()` *"validates operator metadata … It does not parse dump file internals or query the Supabase PITR API. It serves as an attestation gate, not physical proof of backup restorable state."*
- §1.6: restore rehearsal *"has not been executed"*.
- Positives: WAL archiving active (59 segments, 0 failed); safe runner enforces advisory lock `847291038`, project allow-list, manifest SHA-256 verification, atomic per-migration transactions.
- The RLS harness is thorough but **manual** — a Docker compose + psql suite invoked by hand (gap T-3).

**5. Technical problem:**
Two independent gaps:
(a) **Restore is unrehearsed.** WAL archiving proves *archiving* works, not that a restore reconstructs a working database with correct RLS and data. The first real restore attempt would happen during an incident.
(b) **RLS regressions are undetected.** The policies are excellent today, but nothing prevents a future migration from dropping `"own activity select"` — and per §3.4/S-3, that single policy is the only thing preventing cross-tenant reads in `listWalletActivity`. A security control with no automated regression guard is a control waiting to be lost.

**6. Recommended solution:**
- Execute the restore rehearsal into a disposable Postgres 17 instance; record time-to-restore (RTO), row counts, and RLS re-verification. Fill in the verdict line in the existing doc rather than creating a parallel narrative.
- Add the pipeline the harness README already prescribes: `03_fixtures → run_client_boundary.sh → 40_test_hardening.sql → run_client_boundary.sh`, with `H8d` required to be `PASS` (never `unverified`).
- Wire `supabase/rls-test/` into CI on any migration change (`drizzle/migrations/**`) so a policy drop fails the build.
- Extend the harness with an assertion that **every table in `public`** has RLS enabled **and** at least one policy or an explicit documented deny — a schema-wide invariant test that would catch future tables shipping unprotected.

**7. Dependencies:** Independent of P0-1/P0-2. Should precede any production migration (`0013+`) including the one P1-1 requires.
**8. Risks and regressions:**
- `down -v` permanently destroys the disposable volume — CI must never point at anything but a throwaway instance.
- The harness requires `psql` and session-scope `set_config`; leaking a `set_config(is_local => TRUE)` would silently void every assertion (README `:21-36`) — the existing role guards mitigate this; keep them.
- Restore rehearsal must not touch production credentials.

**9. Test plan:**
- CI: RLS suite runs and fails the build if any assertion or `H8d` is not `PASS`.
- New test: iterate `information_schema.tables` in `public` → assert `rowsecurity` for each, allow-list documented exceptions (`billing_payment_signatures` deny-only).

---

## 9. Additional P2 / P3 Findings

Not launch blockers, but they should be scheduled and not lost.

### P2 — Important, not launch-blocking

| ID | Finding | Evidence | Recommended action |
|---|---|---|---|
| P2-1 | `createScopedWalletClient` is a **no-op** returning the service-role client; the documented tenant-isolation invariant is not upheld | `cron-worker.server.ts:81-84` vs. stated guarantee `:7` | Either implement real scoping or **rename to `getAdminClient`** and correct the comment. Do not leave a misleading name. |
| P2-2 | `listWalletActivity` filters by `wallet_id` only — RLS is the sole control | `activity.functions.ts:910-915` | Add `.eq("user_id", userId)` for defense-in-depth. One policy drop from P0. |
| P2-3 | Duplicated `createSupabaseFetch` helper (two near-identical copies) | `auth-middleware.ts:14-32`, `live-activity-stream.server.ts:26-40` | Extract to one shared server util; divergent copies are a future auth bug. |
| P2-4 | Historical truncation beyond provider retention is not disclosed to the user | `solana-rpc.server.ts:689-716` (`null` = unavailable) | Surface an explicit "history begins at X" indicator, or buy archive tier. |
| P2-5 | QuickNode WSS multiplexing is **process-local**; pool not shared across serverless instances | `quicknode-wss.server.ts:13-16` | Document per-instance connection scaling; revisit if connection count/cost spikes. |
| P2-6 | RLS suite covers DB layer only, **not** server functions | `supabase/rls-test/README.md:592-593` (self-stated) | Add server-function isolation tests against a service-role client. |
| P2-7 | No load/soak test of cron batch vs. QuickNode rate limits | absent | Add a soak test before raising cadence (P0-1). |
| P2-8 | Cron batch default 10 / max 50 vs. Pro tier up to 25 wallets | `cron-worker.server.ts:17-18`, `closed-beta-release-package.md:37` | Size batch and tier limits together; a single Pro user can exceed batch. |
| P2-9 | `pg_cron` / `pg_net` **not installed** in production, foreclosing in-DB scheduling | `docs/production-backup-recovery-audit.md:44` | Affects P0-1 option space — platform scheduler or external service required. |
| P2-10 | Client-supplied `limit` on cron is silently clamped, not rejected | `cron-endpoint.server.ts:40-45` | Acceptable; consider logging when clamping occurs so misuse is visible. |

### P3 - Post-launch / roadmap


| ID | Finding | Evidence | Action |
|---|---|---|---|
| P3-1 | **KF1**: `user_wallet_limit(_user uuid)` is `SECURITY DEFINER` taking user id as a parameter, so any authenticated user can read another user plan limit (LOW sensitivity) | `0000_migration.sql` fn body; `rls-test/README.md:529-532` | Read `auth.uid()` internally instead of accepting a parameter. |
| P3-2 | **KF2**: owner trigger guard inert when `auth.uid()` is NULL | `0001_wallet_activity.sql:84` | Compensated by `with check` at `:108` - do **not** remove that. Tighten when practical. |
| P3-3 | No APM/tracing beyond logs | grep returned 0 matches | Covered by P1-3; full tracing is post-launch. |
| P3-4 | Smart Money / wallet intelligence routes exist as marketing surfaces only | `src/routes/smart-money.tsx`, `wallet-intelligence.tsx` | Roadmap per brief; not a backend blocker. |
| P3-5 | Telegram per-user linking incomplete end-to-end | `.env.example:66-72` (self-documented) | Out of scope for MVP core; leave disabled and documented. |
---

## 10. Explicit MVP Blockers

A December 2026 launch is **not achievable** until all of the following are true. These are the only items with veto power.

| # | Blocker | Why it is a veto | Closes with |
|---|---|---|---|
| **B1** | Monitoring cadence is once daily | Product does not perform its core function | P0-1 |
| **B2** | `SOLANA_RPC_URL` unset in all committed config | Every sync fails closed; product does nothing | P0-2 |
| **B3** | Cron wallet selection never rotates | Users with more wallets than batch limit are permanently unmonitored, silently | P1-1 |
| **B4** | Session JWT accepted in URL query string | Credential leakage via logs / Referer / history | P1-2 |
| **B5** | No production observability or failure alerting | Outages are invisible; "no activity" is indistinguishable from "broken" | P1-3 |
| **B6** | Restore path unrehearsed; RLS suite not in CI | Unproven recoverability; unprotected security control | P1-4 |

**Explicitly NOT blockers** (per the brief's scope guidance):
- Smart Money / advanced wallet intelligence — marketing-only routes; no backend dependency blocks them.
- Telegram per-user linking incompleteness — already disabled and documented; operator-level alerts still function.
- Real-money billing — correctly disabled by default; can ship as "coming soon" if B2 lands first.
- Multi-chain support — out of scope by instruction.
- KF1 / KF2 — LOW sensitivity and compensated; tracked as P3.

---

## 11. Recommended Implementation Sequence

Ordered to avoid rework and respect dependencies. Each phase ends in a testable, shippable state.

```
PHASE 0 — Unblock & observe (parallel, no interdependency)
  P0-2  Provision/validate RPC                    [S]  —— unblocks real traffic
  P1-3  Observability: logger + metrics + alerts  [M]  —— do EARLY: every later phase
                                                          needs signal to verify it
  P1-4  Restore rehearsal + RLS suite in CI       [M]  —— protects every migration after

PHASE 1 — Correctness before frequency
  P1-1  Cron fairness (checkpoint_at rotation)    [M]  —— MUST precede P0-1
        €— requires migration 0013 + manifest entry

PHASE 2 — Turn on monitoring properly
  P0-1  Scheduler cadence + overlap lease         [S]  —— depends on P1-1, P0-2, P1-3
        €— size cadence Ãƒ— batch Ãƒ— plan limits vs. QuickNode rate limit

---

## 12. Exact File Ownership Recommendations

Suggested ownership boundaries. No individual names are assigned (not available in evidence); these are **roles**, to be mapped by the team.

| Role | Files | Notes |
|---|---|---|
| **RPC / Ingestion Owner** | `src/lib/solana-rpc.server.ts`, `src/lib/solana-activity.ts`, `src/lib/solana-checkpoint.ts`, `src/lib/quicknode-wss.server.ts`, `src/lib/activity.functions.ts` | Owns P0-2, P1-1 write path. Highest blast radius — require Security review. |
| **Scheduler / Platform Owner** | `src/lib/cron-worker.server.ts`, `src/lib/cron-endpoint.server.ts`, `vercel.json`, `.github/workflows/*` | Owns P0-1, P1-1 selection query, P1-4 CI wiring. |
| **Security Owner** | `src/integrations/supabase/auth-middleware.ts`, `cron-auth.ts`, `src/lib/live-activity-stream.server.ts`, `supabase/rls-test/*`, `drizzle/migrations/*` | Owns P1-2, P1-4 harness, P2-1/P2-2 review, KF1/KF2. **Must approve any RLS-touching migration.** |
| **Database / Migrations Owner** | `drizzle/schema.ts`, `drizzle/migrations/**`, `src/lib/migration-manifest.ts`, `src/lib/safe-migration-runner.ts`, `scripts/run-safe-migrations.ts` | Sole owner of manifest SHA-256 updates. Every new migration routes through this role. |
| **Observability Owner** | new `src/lib/logger.server.ts`, `/api/health` in `src/server.ts`, `src/lib/error-capture.ts` | Owns P1-3. |
| **Billing Owner** | `src/lib/billing.functions.ts`, `billing-settlement.server.ts`, `solana-payment.server.ts`, `drizzle/migrations/0006`,`0007` | Billing is sound; only needs RPC config (P0-2) to be exercisable. |
| **Frontend Owner** | `src/hooks/useLiveActivity.ts`, `src/components/site/WalletActivityPanel.tsx`, `src/components/dashboard/*` | Must co-own P1-2 (hook refactor). |
| **Test/QA Owner** | `src/test/*`, `src/lib/*.test.ts` | Owns gap closures T-1…T-3; adds fairness, cadence, and secret-redaction assertions. |

### Coordination matrix for the top 5

| Task | Primary | Must coordinate with |
|---|---|---|
| P0-1 | Scheduler/Platform | RPC Owner (volume), Product (SLA), QA (cadence test) |
| P0-2 | RPC/Ingestion | Platform/DevOps (secret + plan), Finance (cost) |
| P1-1 | Scheduler + RPC | Database/Migrations (index), QA (fairness test) |
| P1-2 | Security | Frontend (hook), QA (replay/TTL tests) |
| P1-3 | Observability | Platform/DevOps (sink), Security (redaction) |
| P1-4 | Security + Database | DBA (rehearsal), Platform (CI) |

---

## 13. Methodology, Evidence Classes, and Limitations

### 13.1 What was inspected
Configuration (`package.json`, `.env.example`, `vercel.json`, `vitest.config.ts`, `drizzle.config.ts`, `.gitignore`, `AGENTS.md`); server modules (`server.ts`, `solana-rpc.server.ts`, `quicknode-wss.server.ts`, `activity.functions.ts`, `wallets.functions.ts`, `cron-worker.server.ts`, `cron-endpoint.server.ts`, `live-activity-stream.server.ts`, `billing.functions.ts`, `solana-checkpoint.ts`, `auth-middleware.ts`, `cron-auth.ts`, `error-capture.ts`); all 13 migrations (grep + targeted reads); the RLS harness (`supabase/rls-test/`); `docs/` (19 files, targeted); test inventory across 54 files.

### 13.2 Commands executed
`pwd`, `git rev-parse --show-toplevel`, `git branch --show-current`, `git rev-parse HEAD`, `git status --short`, `git ls-files`, `Get-ChildItem`, `Get-Content`, `Select-String` (repeated greps for RLS/policies/secrets/metrics/`checkpoint_at`), line and `it()` counting via `Measure-Object`.

### 13.3 What was NOT executed
- **No tests were run.** The shell enforces a hard 30 s per-command cap (verified: a 32 s sleep was killed at 30 000 ms); a 54-file suite cannot complete, and this audit is read-only by instruction.
- **No builds, typechecks, or lints.**
- **No database connections, no RPC calls, no production access.**
- No package installs. No git staging, commits, or pushes.

### 13.4 Evidence classification used
- `[SRC]` — read directly from source at the cited line.
- `[CFG]` — read from a config file.
- `[STATIC-METRIC]` — counted statically (file/line/`it()` counts); **not** a runtime result.
- `[DOC]` — asserted by in-repo documentation, treated as a claim by the authors and quoted with file:line.

### 13.5 Honest limitations
1. **Static only.** Runtime behavior, actual RLS enforcement against Supabase Cloud, and real RPC behavior are **unverified**. The RLS harness's own disclaimer applies: isolated-image results are *"not a security certification and not proof of Supabase Cloud equivalence."*
2. **No parser-level deep review.** `solana-activity.ts` (62,947 bytes at baseline) was assessed structurally and via its test suite, not line-by-line; a dedicated parser audit is warranted.
3. **Baseline-only assessment.** Anything uncommitted in the primary worktree (7 modified, ~145 untracked) is invisible here and may already address some findings — notably around `solana-activity.ts`.
4. **`drizzle/schema.ts` vs. migrations divergence** was not exhaustively reconciled; migrations were treated as authoritative for RLS.
5. No cost analysis of QuickNode tiers at the proposed cadence was performed.

### 13.6 Auditor's summary judgement

> The engineering here is better than the launch readiness. The hard, subtle work — idempotent ingestion, checkpoint safety, RLS with a self-critical test harness, timing-safe cron auth, atomic billing settlement — is **done and done well**. What is missing is the unglamorous operational layer: a scheduler that actually runs often, a configured RPC, a queue that rotates fairly, a way to see failures, and a proven restore. Every one of those is **smaller than what has already been built.** The risk to December 2026 is not engineering difficulty; it is that these six items are operational and therefore easy to defer until they become an outage.

---

*End of report. Read-only audit — no application source, configuration, schema, migration, or test file was modified.*
