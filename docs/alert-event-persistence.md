# CADELYT - Alert-event persistence: design, threat review, and status

**Status: DESIGN ONLY for persistence. NOT IMPLEMENTED. Blocked on a classifier change.**

| Property | Value |
|---|---|
| Migrations created | **None** |
| Application behaviour changed | **None** |
| Migrations `0001`-`0005`, `classify.sql`, classifier gate | **Untouched** |
| Database connections / migrations run / deploys | **None** |
| Live RPC endpoints contacted | **None** |
| Telegram delivery, cron, privileged RPCs, claim manipulation, service-role ingestion | **Not built** (out of scope by instruction) |

Evidence classes (same taxonomy as `docs/scheduled-ingestion-rpc-contract.md`):

- **`[SRC]`** - confirmed by reading this repository.
- **`[PROPOSED]`** - a design choice; not approved, not implemented.
- **`[RUNTIME-DEPENDENT]`** - only settleable against the deployed backend; **none answered here**.
- **`[UNVERIFIED]`** - asserted by repository docs (e.g. isolated-image results) but not confirmed for the deployment.

---

## 1. Source-confirmed starting point

| # | Fact | Source |
|---|---|---|
| A1 | `wallet_activity` is keyed by `unique (wallet_id, signature)`; `id uuid primary key default gen_random_uuid()` | `[SRC]` `drizzle/migrations/0001_wallet_activity.sql:14,50` |
| A2 | `wallet_activity.user_id` is force-derived from the parent wallet by the `wallet_activity_owner` trigger; the final body is the `0005` version | `[SRC]` `0001:70-93`, `0005:129-169` |
| A3 | `authenticated` holds only `select, insert` on `wallet_activity`; there is **no** UPDATE/DELETE policy - users treat it as append-only | `[SRC]` `0001:95-116`, `classify.sql:620-645` |
| A4 | The client uses the **RLS-scoped** publishable-key client with the caller's verified JWT (`requireSupabaseAuth` -> `getClaims` -> `.sub`) | `[SRC]` `src/integrations/supabase/auth-middleware.ts:76-101` |
| A5 | `runSync` upserts activity with `ignoreDuplicates: true` and `.select("id")`, so it already sees **exactly which rows were newly inserted** | `[SRC]` `src/lib/activity.functions.ts:390-403` |
| A6 | The activity insert and the checkpoint write are **separate PostgREST calls**, i.e. not one transaction | `[SRC]` `src/lib/activity.functions.ts:392-410` |
| A7 | The classifier's drift gate requires **exactly four** ordinary tables in `public` and forces `S4` on any other | `[SRC]` `classify.sql:100-104,939-951` |
| A8 | The classifier also forbids extra constraints, indexes, policies, triggers and columns on those four tables | `[SRC]` `classify.sql:939-944`, `EXPECTED-STATE-MATRIX.md:217-235` |
| A9 | No alert/Telegram code exists in `src/` yet | `[SRC]` repository search |

---

## 2. Requirement 1 - smallest safe alert-event data model

### 2.1 What the "event" actually is

An alert event exists to answer one question: **"this user has not yet been told about this transaction on this wallet."** The transaction itself is already modelled - `wallet_activity` is the durable record, and `(wallet_id, signature)` is already the natural key `[SRC]` A1. Alert persistence therefore does **not** need to re-model the transaction.

**`[PROPOSED]` minimal model:** the persisted alert event *is an activity row that is provably new to the system*, identified by `wallet_activity.id`.

Nothing else is stored that the reaction cannot already read:

| Candidate field | Needed? | Why not |
|---|---|---|
| its own surrogate id | no | `wallet_activity.id` already exists and is stable |
| copy of `signature`, `slot`, `fee_lamports`, `token_deltas` | no | duplicating them creates a second copy that can drift from the record |
| `user_id` | see 2.2 | already on the activity row and force-derived there |
| `type` / `severity` / `classification` | no | derived from `status`/`classification`/`token_deltas` at render time; storing it freezes a policy choice |
| `delivery_state` | see 2.3 | not needed until delivery exists, and it cannot be added without a schema change anyway |
| `created_at` | no | `wallet_activity.created_at` exists |

### 2.2 Two candidate persistences, and why neither ships today

| Model | What is persisted | Requirement met? |
|---|---|---|
| **P-A: activity row *is* the event** | nothing new | No - there is no way to mark "already alerted", so a retry re-derives the same events indefinitely |
| **P-B: dedicated `alert_event` table** | `(id, user_id, wallet_id, activity_id UNIQUE, signature, kind, created_at)` with "no UPDATE/DELETE policy" = append-only, consumed-on-read | Yes, but it **requires a new migration** - see `[SRC]` A7/A8 |

`[PROPOSED]` P-B is the right shape, if and when the drift gate is resolved. Its exact definition is in the *proposed but not applied* Appendix A.

---

## 3. Requirement 2 - the deterministic deduplication key

### 3.1 Derivation without a schema change

`[PROPOSED]` key: **`activity_id` = `wallet_activity.id`**.

Why it is deterministic and correct:

1. `wallet_activity.id` is generated **once, at insert**, and is never updated - the table has no UPDATE policy for users `[SRC]` A3, and its only trigger (`wallet_activity_owner`) writes `user_id` only `[SRC]` `0005:166`.
2. It is backed by `unique (wallet_id, signature)` `[SRC]` A1, so it identifies one chain transaction for one watched wallet.
3. A retried sync re-offers the same signatures, `ignoreDuplicates` discards them, and `.select("id")` returns only **newly inserted** rows `[SRC]` A5 - so the same set of ids is produced for the same set of new transactions, and nothing is produced for rows that already existed.
4. It does not depend on arrival order, page boundaries, `created_at`, or the client.

### 3.2 Why not a hash of the signature

A derived key such as `sha256(user_id || wallet_id || signature)` is *also* deterministic, but worse here: it is a **second, independent source of truth** that can disagree with the unique constraint, it is computable by anyone holding a signature, and it adds a hash to a path that does not need one. Reusing the primary key makes the two contracts identical by construction.

### 3.3 What this key can and cannot give

| Property | Guaranteed by the key alone? |
|---|---|
| No duplicate event for the same `(wallet, transaction)` **in one database** | **Yes**, via `UNIQUE (activity_id)` `[PROPOSED]` |
| No duplicate event caused by *retrying* a sync | **Yes** - a retry produces no new `activity_id` |
| No duplicate event caused by *two concurrent* refreshes | **Only with `ON CONFLICT DO NOTHING`** - the unique index must be the arbiter, never a read-then-write check |
| No duplicate **delivery** | **No** - a message can still be sent twice if the app crashes after sending and before recording it. Out of scope (no delivery yet) |

> **`[RUNTIME-DEPENDENT]`** whether PostgREST exposes the proposed table and its unique constraint the way the app would assume. Not testable here.

---

## 4. Requirement 3 - wallet ownership without trusting client-supplied user IDs

Three independent layers must hold. The first two already exist; the third is `[PROPOSED]`.

| Layer | Mechanism | Status |
|---|---|---|
| 1. Identity | `userId` comes from the verified JWT (`getClaims().sub`), never from the request body; the activity insert does **not** send `user_id` at all | `[SRC]` A2/A4 |
| 2. Wallet scoping | the wallet is loaded through the caller's RLS client, so a wallet they do not own is "not found"; every wallet write is filtered by `id = wallet.id AND user_id = userId` | `[SRC]` A4, `runSync` |
| 3. Event ownership | the event's `activity_id` **must** reference an activity row the caller can see, and the event's `user_id` **must** be force-derived, not submitted | `[PROPOSED]` Appendix A |

**Rules binding on any future implementation:**

- **Never send `user_id` in the event insert.** Derive it server-side from the same verified `userId`/wallet row used for the sync.
- **Never accept an `activity_id`, `signature`, or `wallet_id` from the client.** They come from the `.select("id")` result of the activity upsert.
- **Do not rely on the RLS INSERT policy alone.** Follow the precedent in `0001:79-81`, where the trigger re-derives the owner *because* a policy alone was judged insufficient defence in depth. An event table needs the equivalent: a `BEFORE INSERT` trigger resolving `user_id` from the **parent activity row** (itself already force-derived), raising `P0003` on a mismatch when a real identity is present - using `session_user`-based trust like `0004`/`0005`, never the settable `role` GUC.
- **The policy must also require ownership**: `auth.uid() = user_id AND EXISTS (activity row with id = activity_id AND user_id = auth.uid())`, mirroring `0001:106-114`.

**A cross-table hazard the FK does not solve:** `activity_id` proves the row exists, not that it belongs to the caller. A user who learned another tenant's `activity_id` could reference it. The trigger (owner re-derivation) and the `EXISTS` clause close that - **not** the foreign key.

---

## 5. Requirement 4 - preserving append-only and tenant isolation

| Property | How the alert design keeps it |
|---|---|
| `wallet_activity` stays append-only | the design performs **no** UPDATE/DELETE on `wallet_activity`; the only new statement would be `INSERT` into a **different** table |
| Activity trigger/ownership unchanged | `wallet_activity_set_owner()` and its grants are untouched; no migration `0001`-`0005` is modified |
| Tenant isolation on events | RLS enabled + `WITH CHECK` bound to `auth.uid()` **and** to an owned parent activity row; **no UPDATE/DELETE policy** => append-only, same pattern as `wallet_activity` |
| No new client read path for other tenants | an event's `SELECT` policy is `auth.uid() = user_id` only |

---

## 6. Threat review

**Required privilege** = what the attacker must already hold. **v** = mitigated by a source-confirmed mechanism; **o** = mitigated only by a proposed mechanism.

| # | Attack | Required privilege | Impact | Mitigation | Status |
|---|---|---|---|---|---|
| T1 | Submit `user_id` in the event insert to plant events on another tenant | `authenticated` (INSERT on the table) | Spoofed alerts delivered to a victim | `user_id` never submitted; force-derived by trigger; `WITH CHECK auth.uid() = user_id` | o |
| T2 | Reference another tenant's `activity_id` | `authenticated` | Event created against a victim's activity; possible cross-tenant disclosure via joins | Trigger resolves the owner from the parent activity; policy requires `EXISTS (... user_id = auth.uid())`; the FK alone is **not** sufficient | o |
| T3 | Replay / retry the same sync to fan out duplicate alerts | `authenticated` | Alert spam / cost | `UNIQUE (activity_id)` + `ON CONFLICT DO NOTHING`; retries produce no new activity ids | o |
| T4 | Two concurrent refreshes both emit events | `authenticated` | Duplicate alerts | Uniqueness is the arbiter (insert-and-ignore), never a read-then-write check | o |
| T5 | Forge the trusted-session branch (the `0003` bug) to bypass the owner check | membership in `service_role` | Cross-tenant writes | Reuse `0004`'s `session_user` trust predicate; never the `role` GUC | v (existing pattern) |
| T6 | Mutate or delete an emitted event to hide activity | `authenticated` | Audit gap | No UPDATE/DELETE grant or policy, exactly as `wallet_activity` `[SRC]` A3 | o |
| T7 | Read another tenant's events | `authenticated` (the publishable key is public) | Cross-tenant disclosure | RLS `auth.uid() = user_id`; **must be verified against the deployed PostgREST** | [RUNTIME-DEPENDENT] |
| T8 | Use events to pivot into activity reads | `authenticated` | - | Events reference activity by FK; reading events does not grant reading `wallet_activity`, whose own RLS still applies | v |
| T9 | Exhaust resources by inserting unbounded events | `authenticated` | Load | Events are only created by the sync path, bounded by `SYNC_LIMIT_MAX` (25) per call | v (`clampLimit`) |
| T10 | Search-path hijack of the new trigger | `CREATE` on a path schema | Redirect the definer write | `SET search_path = pg_catalog` + fully qualified references `[PROPOSED]` | o |

---

## 7. Blocker: the drift gate forbids a new public table

**`[SRC]` A7/A8** are the obstacle. `classify.sql` asserts:

```sql
(select count(*) from pg_class ... where n.nspname = 'public' and c.relkind = 'r'
    and c.relname not in ('plans','subscriptions','tracked_wallets','wallet_activity')) = 0
    as no_extra_tables
```

and `drift_ok` is evaluated in **every** state, with the verdict `when not (select ok from drift_ok) then 'S4'`. Consequences of adding `public.alert_event`:

1. `no_extra_tables` -> false -> `drift_ok` false -> **the classifier returns `S4` on a database that is otherwise perfect**.
2. `migrate.sh` treats anything other than `S1`/`S2`/`S3` as STOP, so the gate would refuse to apply migrations to **any** database that had the new table.
3. `col.no_extra_cols`, `con.no_extra_con`, `idx.no_extra_idx`, `pol.no_extra_pol`, `trg.no_extra_trg` are all scoped to the four known tables, so they would **not** cover the new table - the classifier would go from "too strict" to "silently blind" across five drift dimensions for it.

Fixing this means **editing `classify.sql`** (and `EXPECTED-STATE-MATRIX.md`), which requirement 6 forbids. There is no repository-side way to add a table without touching it.

### 7.1 Is the migration sequence establishable? (Req. 8)

| Question | Answer | Evidence |
|---|---|---|
| Do the files form a contiguous numeric sequence? | Yes: `0000`-`0005` | `[SRC]` directory listing |
| Is the highest index established? | Yes: `0005` | `[SRC]` |
| Is the **next** index therefore `0006`? | Yes, mechanically | `[SRC]` |
| Is the sequence's **application state** established? | **No** | `_journal.json` lists only `0000`; `0001`-`0005` were applied by hand if at all; `activity-table-contract.test.ts:92-117` pins "0001 is NOT journaled" |
| Would writing `0006_*.sql` be honest? | **Only with heavy caveats** - it would be a *sixth* file `drizzle-kit` never applies, and a hand-applied deployment would be indistinguishable, from the journal, from one that never ran it | `[SRC]` |

**Decision:** the numeric sequence *is* establishable, so Req. 8's first branch is technically available. It is **still not exercised**, because a new table cannot be introduced safely while the classifier forbids it, and no application code could use the table until that is resolved. An unappliable `0006` would create exactly the "looks applied, isn't" artifact this repository repeatedly warns about.

---

## 8. What was implemented instead (and why it is safe)

Waiting on a schema decision must not block the *logic*. One seam was added. It is correct under either outcome, contains no schema change, and is the natural place a future writer would attach:

- **`deriveAlertEvents(...)`** in `src/lib/alert-events.ts` - a pure function returning the ordered, deduplicated list of `activity_id`s this run should treat as new alert events, given the ids actually inserted.
- **`runSync` now returns the same list as `inserted_activity_ids`** (`SyncResult`, ok-branch), so a future consumer never has to re-derive "what was new" by querying - a re-derivation is exactly where a read-then-write race would creep in (T4).

This is deliberately **not** persistence: nothing is written, no table is referenced, no migration exists, and deleting the module would not change any behaviour.

---

## Appendix A - proposed schema (NOT applied, NOT written as a migration)

Recorded here so the design is reviewable. It is **not** a file in `drizzle/migrations/`, and it must not be applied until §7 is resolved.

```sql
-- PROPOSED ONLY - do not apply. Blocked by classify.sql's no_extra_tables gate.
create table public.alert_event (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null,                                    -- force-derived, never client-supplied
  wallet_id   uuid not null references public.tracked_wallets(id) on delete cascade,
  activity_id uuid not null references public.wallet_activity(id) on delete cascade,
  created_at  timestamptz not null default now(),
  constraint alert_event_activity_unique unique (activity_id)   -- the dedupe key
);
```

Plus, as `[PROPOSED]` only: `enable row level security`; a `SELECT` policy `auth.uid() = user_id`; an `INSERT` policy requiring `auth.uid() = user_id AND EXISTS (owned activity)`; **no** UPDATE/DELETE policy; a `BEFORE INSERT` trigger that re-derives `user_id` from the parent activity and rejects a mismatched non-null identity with `P0003`; and `revoke`/`grant` mirroring `0001:95-96`. Every statement would need the same review the `0001`-`0005` series received.

---

## 9. Security assumptions (explicit)

1. The event's owner is derived from the **parent activity row**, and the activity row's owner is already force-derived by `wallet_activity_set_owner()` - so a forged `user_id` cannot reach either table. `[SRC]` + `[PROPOSED]`
2. `auth.uid()` in the deployed database reads a **verified** JWT claim set by PostgREST, not a caller-writable GUC. This is the same `[RUNTIME-DEPENDENT]` assumption recorded as R1 in `docs/scheduled-ingestion-rpc-contract.md` - **still unverified**.
3. The unique constraint, not application code, is the dedupe arbiter.
4. `activity_id` values handed to any future writer come only from `.select("id")` on the caller's own RLS-scoped insert.
5. No alert path runs with `service_role`, no claim is set by the app, and nothing depends on `current_user` inside a definer function.

## 10. Remaining blockers

| # | Blocker | Who can resolve it |
|---|---|---|
| B1 | `classify.sql` forbids a fifth public table, so any alert table forces `S4` and closes the migration gate | A reviewed change to `classify.sql` + `EXPECTED-STATE-MATRIX.md` (requires a classifier decision, out of scope here) |
| B2 | Even then, the five other drift dimensions are scoped to the four tables and would not cover a new one | Same change as B1 |
| B3 | Migration application state is unknown; `_journal.json` lists only `0000` | Deployment evidence (`docs/staging-migration-runbook.md` §4.2) |
| B4 | Deployed `auth.uid()` semantics unverified (assumption 2) | Read-only catalog query R1 |
| B5 | Delivery-state, retry-after-send, and Telegram are **out of scope** by instruction and by design | Future slice, after B1-B4 |

