# Supabase Security & RLS Assurance Audit — 2026-11-16

| | |
|---|---|
| **Repository** | `C:\Users\Adm\Desktop\cadelyt-worktrees\cline-billing-identity` |
| **Branch** | `agent/cline-billing-identity` |
| **Starting HEAD** | `f765f2068e8dd8d669a10c63c4681df81275584f` |
| **Final HEAD** | see §12 |
| **Scope** | Entire user-facing Supabase security boundary: RLS, grants, SECURITY DEFINER, and app-level authorization |

No production or staging database was contacted. No remote migration was applied.
All database evidence comes from a **disposable local PostgreSQL 17.11** cluster
created for this audit and destroyed afterwards.

## 1. Method and a correction to first-pass results

Verification tiers used, and what each actually proves:

| Tier | Used | Proves |
|---|---|---|
| Source inspection | yes | Intent and structure only |
| Unit tests (TS) | yes | Application-layer behaviour with mocks |
| **SQL policy tests on real PostgreSQL** | **yes** | **Actual RLS/grant enforcement** |
| Supabase Cloud / staging | **no** | Not attempted; Docker daemon unavailable |

`auth.uid()` was a documented **shim** (`request.jwt.claim.sub` primary, plural
`request.jwt.claims` fallback). Results are therefore
**"shim-validated, not Supabase-Cloud-verified"**.

**Correction (important, recorded honestly).** A first-pass harness granted
`service_role` membership to the `authenticator` role. That produced an apparent
**P0** — an authenticated user escalating to `service_role` and reading another
user's data. Investigation showed the membership was **created by my bootstrap
script, not by any repository migration** (`grep` over `drizzle/migrations`
confirms no `grant service_role to authenticator`). After removing it, the same
test passes and the escalation is refused with `42501`. **This was a harness
artifact, not a product defect.** It is documented here because the first-pass
number was wrong and must not be cited as a vulnerability.

## 2. Tables audited

Ten tables exist in `public`, all with RLS **enabled**:

| Table | RLS | Client grant | Notes |
|---|---|---|---|
| `plans` | ✅ | `anon`,`authenticated` SELECT | Public pricing; intended |
| `subscriptions` | ✅ | `authenticated` SELECT | Owner-only read |
| `tracked_wallets` | ✅ | `authenticated` SELECT/INSERT/UPDATE/DELETE | Owner-only CRUD |
| `wallet_activity` | ✅ | `authenticated` SELECT/INSERT | No update/delete policy (append-only) |
| `invoices` | ✅ | `authenticated` SELECT | Client writes denied by policy |
| `billing_payment_signatures` | ✅ | **none** | service_role only |
| `telegram_link_tokens` | ✅ | **none** | service_role only |
| `telegram_links` | ✅ | `authenticated` SELECT | Owner-only read |
| `telegram_alert_deliveries` | ✅ | `authenticated` SELECT | Owner-only read |
| `cron_locks` | ✅ | **none** | service_role only |

**`FORCE ROW LEVEL SECURITY` is not set on any table.** Assessed, not assumed:
every table is owned by `postgres`; **no client role owns a table**; and
`authenticated` has **no `CREATE` on `public`**. RLS therefore already applies to
every client. `FORCE` is redundant here — recorded as **P3 hardening**, not a
vulnerability.

## 3. RLS policy inventory (from `pg_policies`, not from migration text)

| Table | Policy | Cmd | Predicate |
|---|---|---|---|

## 4. SECURITY DEFINER review

All 19 `SECURITY DEFINER` functions were inspected in the catalog.

| Function | `search_path` | Body qualified | EXECUTE grantees |
|---|---|---|---|
| `billing_apply_invoice_payment` | `pg_catalog, pg_temp` | ✅ | service_role |
| `telegram_claim_pending_alerts` / `_fenced_alerts` | `pg_catalog, pg_temp` | ✅ | service_role |
| `telegram_consume_and_link` / `consume_link_token` | `pg_catalog, pg_temp` | ✅ | service_role |
| `telegram_mark_alert_*` / `_release_claimed_alert` | `pg_catalog, pg_temp` | ✅ | service_role |
| `telegram_reconcile_outbox_alerts` | `pg_catalog, pg_temp` | ✅ | service_role |
| `wallet_activity_set_owner` | `pg_catalog` | ✅ (`public.tracked_wallets`) | service_role |
| `service_user_wallet_limit` | `public` | ✅ | service_role |
| `enforce_wallet_limit` | `public` | ✅ | service_role |
| `current_wallet_limit` / `user_wallet_limit` | `public` | ✅ | authenticated (self-only via `auth.uid()`) |
| `acquire/release/renew_cron_lease`, `try/release_cron_sync_lock` | `public, pg_catalog` | ✅ | service_role |

`is_trusted_writer_session()` and `touch_updated_at()` are **SECURITY INVOKER**.
The former uses `search_path = pg_catalog`, returns only a boolean, and is **not
granted to any client role** — verified by calling it as `anon` and
`authenticated` (both `42501`).


## 5. Role-based test matrix (real PostgreSQL)

34 assertions executed against the applied schema. `auth.uid()` shim.

| ID | Assertion | Expected | Observed | Result |
|---|---|---|---|---|
| B0a | Fixture: A sees exactly 1 own invoice | 1 | 1 | PASS |
| B0b | Fixture: B's invoice invisible to A | 0 | 0 | PASS |
| B1a | A cannot read B invoices | 0 rows | 0 | PASS |
| B1b | A's unfiltered invoice read sees only own | 0 rows | 0 | PASS |
| B1c | A cannot INSERT an invoice | 42501 | 42501 | PASS |
| B1d | A cannot UPDATE an invoice (self-mark paid) | 42501 | 42501 | PASS |
| B1e | A cannot DELETE an invoice | 42501 | 42501 | PASS |
| B2a | A cannot read B subscription | 0 rows | 0 | PASS |
| B2b | A cannot self-upgrade subscription | 42501 | 42501 | PASS |
| B2c | A cannot INSERT subscription row | 42501 | 42501 | PASS |
| B3a | A cannot read B wallets | 0 rows | 0 | PASS |
| B3b | A cannot INSERT wallet owned by B | 42501 | 42501 | PASS |
| B3c | A cannot UPDATE B wallets | 0 rows | 0 | PASS |
| B3d | A cannot DELETE B wallets | 0 rows | 0 | PASS |
| B3e | A cannot reassign wallet owner | 42501 | 42501 | PASS |
| B4a | authenticated cannot exec settlement RPC | 42501 | 42501 | PASS |
| B4b | authenticated cannot exec `service_user_wallet_limit` | 42501 | 42501 | PASS |
| B4c | authenticated cannot exec `is_trusted_writer_session` | 42501 | 42501 | PASS |
| B4d | authenticated cannot exec `acquire_cron_lease` | 42501 | 42501 | PASS |
| B4e | authenticated cannot exec `telegram_claim_pending_alerts` | 42501 | 42501 | PASS |
| B5a | authenticated cannot read `billing_payment_signatures` | 42501 | 42501 | PASS |
| B5b | authenticated cannot read `telegram_link_tokens` | 42501 | 42501 | PASS |
| B5c | authenticated cannot read `cron_locks` | 42501 | 42501 | PASS |
| B5d | `telegram_links` read confined to owner | 0 rows | 0 | PASS |
| B5e–h | anon cannot read signatures/subscriptions/wallets/invoices | 42501 | 42501 | PASS |
| B6a | A sees OWN wallets (positive) | 1 | 1 | PASS |
| B6b | A sees no foreign subscription (positive) | 0 | 0 | PASS |
| B6c | A can insert OWN wallet (positive) | 1 | 1 | PASS |
| B6d | `current_wallet_limit()` answers for caller | 3 | 3 | PASS |
| B6e | `user_wallet_limit(own)` answers | 3 | 3 | PASS |
| B6f | anon can read plans (positive) | 2 | 2 | PASS |

**34 passed / 0 failed** on a freshly built database. Exit code **0**.

## 6. Cross-user isolation results

- **Reads:** A never observes B's wallets, invoices, subscriptions, activity, or
  alert deliveries — proven with a real B invoice and B wallet present.
- **Writes:** A cannot insert, update, delete or re-own B's rows. Cross-user
  UPDATE/DELETE are filtered to **0 rows** (grant exists, policy filters); INSERT
  with a foreign `user_id` and owner-reassignment raise **42501**.
- **Activity:** attaching activity to B's wallet is blocked by the trigger + RLS.
  The trigger is Antigravity-owned and was not modified.
- **Billing integrity:** A cannot create an invoice, mark one paid, insert a

## 8. Findings and classification

| ID | Sev | Status | Finding |
|---|---|---|---|
| RLS-01 | — | **RESOLVED** | Cross-user read/write/IDOR across all user tables: refused (34/34) |
| RLS-02 | — | **RESOLVED** | Privileged RPC access by `anon`/`authenticated`: refused (42501) |
| RLS-03 | — | **RESOLVED** | `service_role` forge from a real `authenticator` login (0004): refused |
| RLS-04 | — | **RESOLVED** | `is_trusted_writer_session` not client-callable |
| RLS-05 | P3 | **UNRESOLVED (hardening)** | No `FORCE ROW LEVEL SECURITY`. Safe today — no client role owns a table and `authenticated` lacks `CREATE` on `public` — but one ownership mistake would silently disable RLS for the owner. Proposal in §13. |
| RLS-06 | P3 | **UNRESOLVED (pre-existing test defect)** | `10_test_isolation.sql` and `40_test_hardening.sql` fail with `permission denied for table tracked_wallets` when run as `anon`: they call `expect_zero_rows` on a table `anon` cannot `SELECT`, so they expect rows instead of `42501`. Pre-existing; those files are **not** modified here. |
| RLS-07 | P2 | **UNVERIFIED** | No Supabase Cloud/staging run. RLS is proven against a local `auth.uid()` shim, not the platform implementation. |

## 9. Application-layer authorization review

| Surface | Identity source | Verdict |
|---|---|---|
| `wallets.functions.ts` CRUD | `context.userId` + `.eq("user_id", …)` + RLS | No IDOR; defence in depth |
| `billing.functions.ts` (entitlement/invoice/settlement) | `context.userId`; service-role but scoped, and the settlement RPC re-checks ownership under row lock | Correct |
| `activity.functions.ts` `listWalletActivity` | user-scoped client; filters `wallet_id`, relies on RLS | **Verified** — proven to return 0 rows for a foreign wallet |
| `live-activity-ticket.functions.ts` | RLS-scoped read; identical response for missing vs foreign | No existence disclosure |
| `telegram-settings.functions.ts` | `context.userId` throughout | Correct |

No server function trusts a client-supplied user id.

## 10. Files changed

- `supabase/rls-test/50_test_billing_isolation.sql` (new — 34 assertions)
- `docs/audit/supabase-security-rls-audit-2026-11-16.md` (this report)

No Antigravity-owned files, no migrations 0015/0016, no migration manifest, and no
integration-candidate changes.

## 11. Commands and exit codes

```
psql -f drizzle/migrations/0000…0016.sql                  # 17/17 applied, exit 0
psql -f supabase/rls-test/02_test_helpers.sql             # exit 0
psql -f supabase/rls-test/03_fixtures.sql                 # exit 0
psql -f supabase/rls-test/50_test_billing_isolation.sql   # exit 0  (34 passed / 0 failed)

# mutation checks — prove the suite has teeth
mut1 (invoice read isolation removed + client UPDATE granted)
  → B0a,B0b,B1a,B1b,B1d FAIL (2 foreign rows visible; UPDATE succeeded)
mut2 (wallet read isolation removed + privileged RPC re-granted)
  → B3a,B4b FAIL (foreign wallet visible; RPC executable)
```

## 12. Commit

- **Starting HEAD:** `f765f2068e8dd8d669a10c63c4681df81275584f`
- **Final HEAD:** the tip commit of this branch, message `test(security): add 34-assertion RLS isolation suite for user data boundaries`
  (`test(security): add 34-assertion RLS isolation suite for user data boundaries`)
- Prior commits preserved: `f765f20`, `b532783`, `6715198`.
- Working tree clean.

## 13. Remaining risks (P0–P3)

- **P0:** none found.
- **P1:** none found.
- **P2:** RLS-07 — platform-level verification outstanding.
- **P3:** RLS-05 (`FORCE RLS` hardening), RLS-06 (pre-existing 10/40 test defect).

### Proposed hardening SQL (NOT applied — requires coordination)

`FORCE` is a table-level change and migration numbering is Antigravity-owned, so
it is proposed, not applied:

```sql
-- Additive, idempotent, no data change. Makes RLS apply to the table OWNER too, so
-- a future ownership or SECURITY DEFINER mistake cannot silently bypass RLS.
alter table public.plans                      force row level security;
alter table public.subscriptions              force row level security;
alter table public.tracked_wallets            force row level security;
alter table public.wallet_activity            force row level security;
alter table public.invoices                   force row level security;
alter table public.billing_payment_signatures force row level security;
alter table public.telegram_link_tokens       force row level security;
alter table public.telegram_links             force row level security;
alter table public.telegram_alert_deliveries  force row level security;
alter table public.cron_locks                 force row level security;
```

**Caution:** `FORCE` also binds objects and `SECURITY DEFINER` functions that run
as the table owner. Apply and regression-test together with the cron/ingestion
paths, which belong to Antigravity.

## 14. Items for Antigravity

1. **Migration numbering** for the `FORCE ROW LEVEL SECURITY` proposal (§13),
   reconciled with 0017+ sequencing.
2. **Ingestion regression** if `FORCE RLS` is adopted — `wallet_activity_set_owner()`
   and the cron write path act as the table owner.
3. **RLS-06:** the `anon` cases in `10_test_isolation.sql` / `40_test_hardening.sql`
   need `expect_denied(…, '42501')` (or an explicit harness `grant select`). Not
   changed here.

## 15. Honest limits

This audit proves the user-data boundary holds against a faithful local PostgreSQL
17 schema with a documented `auth.uid()` shim, under 34 assertions and 2 mutation
checks. It does **not** prove Supabase-Cloud equivalence, does not cover
PostgREST/JWT handling, and does not certify the cron/ingestion paths.

  subscription, or self-upgrade to Pro. After all attempts B remained `free` with a
  `pending` invoice.

## 7. Confirmed vulnerabilities

**None at P0/P1 in the audited user-facing surface.** Every cross-user read, write,
spoof, and privileged-RPC call was refused on a real database, and legitimate owner
operations still succeed.

**Trust-boundary check (migration 0004).** From a real non-superuser
`authenticator` login, `SET ROLE authenticated` then
`set_config('role','service_role')` is **refused with `42501`**, as is a direct
`SET ROLE service_role`. 0004's switch from GUC-trust to `session_user`-trust holds
under test. **RESOLVED.**

| plans | plans readable | SELECT | `true` |
| subscriptions | own subscription | SELECT | `auth.uid() = user_id` |
| tracked_wallets | own wallets select | SELECT | `auth.uid() = user_id` |
| tracked_wallets | own wallets insert | INSERT | `auth.uid() = user_id` |
| tracked_wallets | own wallets update | UPDATE | USING+CHECK `auth.uid() = user_id` |
| tracked_wallets | own wallets delete | DELETE | `auth.uid() = user_id` |
| wallet_activity | own activity select | SELECT | `auth.uid() = user_id` |
| wallet_activity | own activity insert | INSERT | `auth.uid() = user_id AND EXISTS(own wallet)` |
| invoices | own invoices select | SELECT | `auth.uid() = user_id` |
| invoices | no client insert/update/delete | I/U/D | `false` |
| telegram_links | own select / no write | S/I | `auth.uid() = user_id` / `false` |
| telegram_alert_deliveries | own select / no write | S/I | `auth.uid() = user_id` / `false` |

Ownership derives from `auth.uid()` in **every** user-facing predicate. No policy
accepts a client-supplied user id.
