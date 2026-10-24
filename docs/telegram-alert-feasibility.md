# CADELYT - Telegram alert feasibility spike

**Assessment only. No files edited except this report. No DB, migrations, deploy, live RPC, or Telegram call made.**

## Verdict in one line

A **demo-grade** alert (operator recipient, user-triggered, no persistence) is reachable in one small slice. A **production-grade** alert is **not** possible on the existing schema and is blocked on the same classifier/migration decision already recorded as NO-GO.

---

## 1. Is a safe end-to-end alert possible with the existing schema?

**Partly - and the split matters.**

| Capability | Exists? | Evidence |
|---|---|---|
| Detect newly ingested activity | **Yes** | `runSync` returns `inserted_activity_ids` (only rows this run created) - `src/lib/activity.functions.ts:61,444` |
| Derive the alert key (dedupe) | **Yes** | `deriveAlertEvents` (`src/lib/alert-events.ts`), keyed on `wallet_activity.id` |
| Know *who* to notify | **No** | no chat-id column anywhere; `types.ts` holds only `plans/subscriptions/tracked_wallets/wallet_activity` |
| Remember an alert was emitted | **No** | no `alert_events`; blocked by `classify.sql:101-104`, `939-951` |
| Retry a failed send | **No** | no outbox, no delivery state |
| Send at all | **Not yet** | zero hits for `telegram\|bot_token\|chat_id\|webhook\|fetch(` in `src/` |

**The detection half exists; the recipient, record, and delivery halves do not.** A safe demo can therefore only go *detect → format → send to an env-configured operator chat*, with no per-user attribution and no durable record.

---

## 2. Exact missing components

| # | Component | Missing? | Smallest safe shape | Schema needed? |
|---|---|---|---|---|
| C1 | **Bot configuration** | Missing | server-only `TELEGRAM_BOT_TOKEN` via `process.env`, like `SOLANA_RPC_URL`; never `VITE_`-prefixed (`.env.example` already states the server-only rule) | No |
| C2 | **Recipient linking** | **Missing** | demo: one operator `TELEGRAM_CHAT_ID` from env. Production: per-user chat id + a linking flow | **Yes** (prod only) |
| C3 | **Event selection** | Partly | `deriveAlertEvents` gives "new this run"; *which* classifications qualify is an open product decision | No |
| C4 | **Delivery** | Missing | `sendTelegramMessage()` over `fetch` + Zod, modelled on `src/lib/solana-rpc.server.ts` (timeout, error kinds); must be a `.server.ts` module | No |
| C5 | **Token hygiene** | Missing | never log the token; never put the bot URL in errors - `redactUrl()` (`solana-rpc.server.ts:75-82`) is the precedent | No |
| C6 | **Retry** | Missing | demo: none (report the failure). Production: delivery-state + bounded attempts, mirroring `0002`'s `attempts` | **Yes** (prod only) |
| C7 | **Delivery deduplication** | Partly | candidates are already deduped by `activity_id`; durable "already sent" needs a table | **Yes** (prod only) |
| C8 | **Trigger point** | Design choice | **user-triggered** from `syncWalletActivity` for the demo; a scheduler is out of scope | No (demo) |

**Why the demo needs no service-role:** the sync already runs as the caller via `requireSupabaseAuth`, and `inserted_activity_ids` is already in hand at `runSync`'s return (`activity.functions.ts:437-446`). Delivery needs no RLS bypass, no privileged RPC, and no new claims. `supabaseAdmin` (`client.server.ts:32-56`) must not be used.

---

## 3. Smallest implementation sequence

### Stage A - local/demo spike (no schema, no scheduler, no per-user recipients)

1. `src/lib/telegram.server.ts` - `readTelegramConfig(env)` + `sendTelegramMessage()`, modelled on `solana-rpc.server.ts`. Fails closed when unconfigured; the bot token is never logged or echoed; URLs are redacted in errors.
2. `src/lib/telegram-alert.ts` - **pure**: `{ inserted ids, rows }` → one formatted message (no I/O), so it is testable offline.
3. Call it at the end of `runSync` **only when configured**, wrapped so a delivery failure can never change the sync result. The sync stays authoritative; delivery is best-effort.
4. Offline tests: config fail-closed, redaction, message formatting, and "delivery failure does not alter `SyncResult`".
5. Operator sets `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` in the environment; one manual "Refresh" yields one message.

**What Stage A can honestly claim:** at-most-once *attempt* per sync call. **It cannot** suppress duplicates across runs, target a specific user, or serve as an audit trail.

### Stage B - production-safe delivery (blocked today)

6. Resolve the classifier blocker (`docs/classifier-extension-plan.md`: NO-GO until `classify.sql` is extended and re-verified) → `0006` per `docs/alert-event-persistence.md` Appendix A.
7. Recipient linkage + `alert_events` insert from the sync path (`ON CONFLICT DO NOTHING`).
8. Bounded retry + delivery state; a scheduler to drain it.
9. Only then can "one alert per transaction per user" be claimed - and still **not exactly-once**.

---

## 4. Must classifier and migration work precede production delivery?

**Yes for production. No for the demo.**

| Delivery mode | Needs `alert_events`? | Needs classifier extension? |
|---|---|---|
| Stage A demo (env-configured operator chat, user-triggered) | No | **No** |
| Production (per-user recipients, retry, no duplicate alerts) | **Yes** | **Yes** - a fifth public table forces `S4` (`classify.sql:101-104`), and the extension changes what `S3` means |

Stage A is scoped so it needs neither, **provided** it never claims durable dedupe or per-user routing.

---

## 5. One concrete next task

**Task: Stage A spike - server-only Telegram module + pure formatter + offline tests, wired to `runSync` behind config.**

Files most likely to change:

| File | Change |
|---|---|
| `src/lib/telegram.server.ts` | **new** - config + send, fail-closed, redacted |
| `src/lib/telegram-alert.ts` | **new** - pure formatting/selection |
| `src/lib/telegram-alert.test.ts` | **new** - offline tests |
| `src/lib/activity.functions.ts` | small: best-effort delivery call after the result is built (must not alter `SyncResult`) |
| `src/lib/activity.functions.test.ts` | assert delivery failure cannot change the sync result |
| `.env.example` | document `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` as server-only |

**Explicitly out of that task:** schema changes, `0006`, classifier edits, cron, per-user chat linking, service-role use, retry queues, and any exactly-once claim.

---

## Residual risks, stated up front

1. **Independent failures (as instructed):** the activity commit, the checkpoint write, and the Telegram send can each succeed or fail separately. Stage A can therefore send an alert for activity whose checkpoint later fails to advance - a duplicate alert on the next refresh is possible and must be described to the user, not hidden.
2. **A bot token is a credential** granting messaging as the bot: server env only, never client code, never logs. Follow `redactUrl()` and the `*Bearer <key>` stripping in `auth-middleware.ts`.
3. **The demo recipient is operator-scoped**, so a multi-tenant deployment must not ship Stage A as-is.
