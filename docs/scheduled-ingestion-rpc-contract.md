# CADELYT — Scheduled-ingestion RPC boundary: authorization contract **DRAFT**

**Verdict: BLOCKED BY MISSING EVIDENCE.** (Full rationale in [§9](#9-section-8--verdict).)

---

## 0. Document status, scope, and rules of evidence

| Property | Value |
|---|---|
| Class | **Design document. Non-executable.** |
| Classifier gate | **CLOSED** — nothing here authorizes implementation |
| Migrations `0001`–`0005` | **Not modified** (read for facts only) |
| Application code | **Not modified** |
| `scripts/staging/lib/classify.sql`, ownership triggers, RLS policies | **Not modified** |
| Database connections made | **None** |
| Migrations / deployments run | **None** |
| SQL in this document | **Proposed interface text only.** No statement here is intended to be run. No provisioning flow, DDL, grant order, or role name in this document has been validated on the deployed backend |

### 0.1 Evidence classes used throughout

Every substantive claim carries one of these tags:

- **`[SRC]`** — source-confirmed from this repository. The cited file was read; the claim is about *repository content*, not about any live database.
- **`[PROPOSED]`** — a design choice made in this document. Not approved, not implemented, not tested.
- **`[RUNTIME-DEPENDENT]`** — can only be settled by inspecting the deployed backend. **None of these is answered in this document.** Each is listed in §8.7.
- **`[UNVERIFIED]`** — asserted by repository documentation (e.g. an isolated-image result) but never confirmed against Supabase Cloud or the deployed project.

Two distinctions from the repository's own documentation are used as-is, because they are the correct ones:

- `[SRC]` `docs/wallet-activity-migration.md` §"Evidence": the deployed database is known to have **lacked** `public.wallet_activity` (PostgREST `PGRST205`). The document records that state as of the incident and does **not** record that `0001`–`0005` were ever applied. Migration state is therefore **unknown, not assumed**.
- `[SRC]` `supabase/rls-test/README.md` §"Remaining limitations": results from the isolated image are *isolated-image* results, explicitly **not** proof of Supabase Cloud equivalence.

### 0.2 What this document deliberately does **not** contain

- No verification that any role, membership, schema-exposure or token mechanism described here exists on the deployed backend.
- No file other than this document was created, edited, or deleted in producing it. (While gathering facts, I created and then removed a build-output directory at `.output/` — generated output only, no source, no dependency tree — and restored the working tree to its original shape.)
- No claim that transaction-local claim manipulation is safe.
- No claim that `NOLOGIN` makes a role safe, or that "not an API-exposed schema" equals "not exposed to a client".
- No provisioning invention. §3.3 says plainly where provisioning is unknown.

## 1. Source-confirmed facts about the current boundary

These are the constraints any proposed RPC must work *inside*. They are facts about repository files, not about the live database.

| # | Fact | Class | Source |
|---|---|---|---|
| F1 | `public.wallet_activity.user_id` is force-derived from the parent wallet by a `BEFORE INSERT OR UPDATE` trigger; a caller-supplied `user_id` is overwritten | `[SRC]` | `drizzle/migrations/0001_wallet_activity.sql:70-93`, `0005:129-169` |
| F2 | The final trigger body (**`0005`**) compares `auth.uid()` to the wallet owner and raises `WALLET_NOT_OWNED` / `P0003` for non-owners **unless** the session is "trusted" | `[SRC]` | `0005:129-169` |
| F3 | "Trusted writer session" is decided **only** from `session_user` plus superuser-ness and the *current* `role` GUC — **not** from `auth.uid()` | `[SRC]` | `0004:55-77` (`public.is_trusted_writer_session()`) |
| F4 | `0003`'s trust predicate was exploitably reduced to "is the `role` GUC `service_role`"; `0004` replaced it because `authenticator` was a member of `service_role` in the isolated image and could forge it | `[SRC]` (code) / `[UNVERIFIED]` (the Cloud membership) | `0004:12-20`, `supabase/rls-test/README.md:390-412` |
| F5 | `wallet_activity` is append-only for `authenticated`: `GRANT select, insert` only; **no** UPDATE/DELETE policy, and no `UPDATE` grant | `[SRC]` | `0001:95-116`, `scripts/staging/lib/classify.sql:620-645` |
| F6 | `0002`'s intended repair pass requires `UPDATE` on `wallet_activity`, which is **deliberately not granted**; the migration records that unblocking it "is a security-model decision for the reviewer" | `[SRC]` | `0002:38-63` |
| F7 | `attempts` (`0002`) is not selected or used anywhere in `src/`; the repair pass is not implemented | `[SRC]` | `src/lib/activity.functions.ts:328-342`; repository search for `attempts` in `src/` returns nothing |
| F8 | Ingestion today runs **inside a user request** through the RLS-scoped publishable-key client (`requireSupabaseAuth` → `auth.uid()` present), never through `supabaseAdmin` | `[SRC]` | `src/lib/activity.functions.ts:102-267`, `src/integrations/supabase/auth-middleware.ts:34-110`; `supabaseAdmin` is exported but has no consumer in `src/` |
| F9 | The checkpoint/insert/`tracked_wallets` update sequence is **not** transactional: separate PostgREST round-trips (wallet read → upsert → wallet update), and the wallet update's `error` is **ignored** | `[SRC]` | `src/lib/activity.functions.ts:110-114`, `236-239`, `263-267` |
| F10 | `tracked_wallets` has **no** checkpoint-concurrency guard: the update sets `checkpoint_signature`/`last_synced_at`/`sync_status` with no comparison to the previous checkpoint | `[SRC]` | `0000:35-61`, `src/lib/activity.functions.ts:251-267` |
| F11 | Checkpoint advancement is computed in application code by a pure function; the database has no opinion | `[SRC]` | `src/lib/solana-checkpoint.ts:17-49` |
| F12 | `tracked_wallets` has an `address_format` CHECK (`^[1-9A-HJ-NP-Za-km-z]{32,44}$`) and `unique (user_id, address)` | `[SRC]` | `0000:49-52` |
| F13 | `wallet_activity` has `unique (wallet_id, signature)` plus signature-length and enum CHECKs | `[SRC]` | `0001:50-57` |
| F14 | A cron authentication helper exists in the repository but is **not wired to any route** (zero importers) | `[SRC]` | `src/integrations/supabase/cron-auth.ts:1-35` |
| F15 | That helper compares SHA-256 digests with `timingSafeEqual`, supports a dual-secret rotation window (`LOVABLE_CRON_SECRET` / `LOVABLE_CRON_SECRET_PREVIOUS`), and **fails closed (HTTP 500)** when the current secret is unset | `[SRC]` | `src/integrations/supabase/cron-auth.ts:5-32` |
| F16 | The deployed target is a **Lovable Cloud** Supabase project; `supabase/config.toml` carries a *different* project id, and whether that is a separate customer-owned project is recorded as **not verified** | `[SRC]` / `[RUNTIME-DEPENDENT]` | `docs/staging-migration-runbook.md:40-60` |
| F17 | There is **no staging environment** and no repository-side mechanism to create one | `[SRC]` | `docs/staging-migration-runbook.md:40-62`, `66-88` |
| F18 | The migration journal lists only `0000`; `0001`–`0005` were applied (if at all) by hand, so `drizzle-kit` state describes no database | `[SRC]` | `drizzle/migrations/meta/_journal.json`, `src/lib/activity-table-contract.test.ts:92-117` |
| F19 | The deployed `auth.uid()` definition is **not known**. Two incompatible claim shapes are documented in-repo (`request.jwt.claim.sub` singular vs `request.jwt.claims` JSON). The test harness shim is explicitly "not Supabase" | `[SRC]` / `[RUNTIME-DEPENDENT]` | `docs/staging-migration-runbook.md:743-746`, `supabase/rls-test/01_auth_shim.sql:1-19` |
| F20 | `0004` records that inside a `SECURITY DEFINER` function `current_user` is the definer, and that a `SECURITY INVOKER` helper called from a definer function **also** reports the definer | `[SRC]` / `[UNVERIFIED]` (measured on the isolated image) | `0004:22-30` |
| F21 | `requireSupabaseAuth` is **per-function middleware**, not a platform-wide gate: it is attached to each `createServerFn` individually, so a future server function that omits it is reachable without a verified JWT. Auth is therefore a property of *each call site*, not of the scheduler boundary | `[SRC]` | `src/lib/activity.functions.ts:102-104`, `src/lib/wallets.functions.ts:13-16,47-50,64-66` |
| F22 | The classifier explicitly does **not** assert `authenticator`'s *inherited* privileges, only direct grants, and records the residual as UNVERIFIED | `[SRC]` | `scripts/staging/lib/classify.sql:713-718` |

> **F20 is load-bearing.** If a `SECURITY INVOKER` helper called from a `SECURITY DEFINER` function reports the definer as `current_user`, then any identity check placed *inside* a definer function is structurally unable to observe the caller's role switching. `0004`'s helper sidesteps this by reading `session_user`, which `SET ROLE` cannot rewrite. This draft reuses that property; it does **not** re-derive it.

---

## 2. Section 1 — Exact RPC interface proposals

> All signatures below are `[PROPOSED]`. Text identifiers are used where a `uuid` might seem natural **on purpose**: type/overload resolution through PostgREST is a `[RUNTIME-DEPENDENT]` property (R15), and a single unambiguous argument list avoids overload ambiguity. Validation happens *inside* the function; parameter types are transport convenience, not a contract.

### 2.0 The premise the whole contract depends on

**Identity is never an argument.** Neither RPC accepts a user id, an owner id, a wallet address, or a checkpoint that the function treats as authoritative:

- **No `p_user_id` / `p_owner`** — the only notion of "who" is the connection principal, read the way `0004` reads it (`[SRC]` F3).
- **No `p_address`** — the address is *read from* `public.tracked_wallets` after the row is selected. A caller-supplied address would let a caller steer ingestion at an arbitrary wallet.
- **No caller-chosen `p_checkpoint` as a value** — the caller may only *echo back* the checkpoint it was given. The echo is a concurrency token: a wrong value can only cause an abort, never an advance.
- **No caller-supplied `p_new_checkpoint`** — the new checkpoint is derived from the rows committed by the same call (§6.6).

### 2.1 RPC A — bounded candidate selection

> **Proposed name:** `public.ingest_claim_candidates(p_limit integer)` — name `[PROPOSED]`, not approved.

**Purpose:** return a *bounded* set of wallets eligible for scheduled ingestion *now*, with each wallet's current checkpoint and the facts the worker needs. Read-only.

**Shape (proposed, non-executable):**

```
public.ingest_claim_candidates(p_limit integer) returns table (
  wallet_id            uuid,
  address              text,
  checkpoint_signature text,      -- may be NULL (never synced)
  checkpoint_at        timestamptz,
  is_paused            boolean,
  sync_status          text
)
```

| Argument / column | Why it is needed | Caller-controlled? | How it is validated |
|---|---|---|---|
| `p_limit` | Bounds work per invocation, and therefore Solana RPC load, memory, and response size | **Yes** — it is the only caller input | Clamped server-side: `least(greatest(coalesce(p_limit, <default>), 1), <cap>)`. A non-integer or `NULL` resolves to a server default or an error. **`p_limit` is never used raw in `LIMIT`** |
| `wallet_id` (out) | Stable handle the worker later passes to RPC B | **No** — derived from `tracked_wallets` | — |
| `address` (out) | Needed for the Solana RPC call | **No** — read from the row | Already constrained by `address_format` (`[SRC]` F12) |
| `checkpoint_signature` (out) | Concurrency token echoed to RPC B | **No** — read from the row | Round-tripped only |
| `checkpoint_at` (out) | Mirrors `addWallet`'s `checkpoint_at` semantics | **No** | `[SRC]` `src/lib/wallets.functions.ts:25` |
| `is_paused` (out) | Lets the worker skip paused wallets before spending Solana budget | **No** | — |
| `sync_status` (out) | Observability; carries no authority | **No** | — |

**Selection predicate `[PROPOSED]`** — paused wallets and malformed addresses are excluded *inside* the function, never by the caller:

```
where w.is_paused = false
  and w.address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'    -- mirrors the table CHECK
  and (<due-for-sync window>)                        -- see below / R7
order by w.checkpoint_at nulls first, w.last_synced_at nulls first
limit <clamped bound>
```

Two candidate window definitions, neither approved:

| Option | Definition | Risk |
|---|---|---|
| A — status-based | `w.sync_status <> 'ok'` | A wallet that succeeded keeps `'ok'` forever and is **never** re-selected; there is no TTL in the schema (`[SRC]` `0000:46` default `'pending'`) |
| B — age-based | `w.last_synced_at is null or w.last_synced_at < now() - interval '<period>'` | Correct cadence, but `last_synced_at` is **user-writeable** by the wallet owner's `UPDATE` grant (`[SRC]` `0000:55`), so a user can make their own wallet due at will — a *load* lever, not a data-access lever |

> **`[RUNTIME-DEPENDENT]` R7:** which of these is safe depends on the invocation cadence and on the per-run cost a user could induce. Re-entrant selection is a *load* concern, not an authorization concern, and is bounded by `p_limit` and caller pacing — but it is not proven here.

**Tenant scope:** RPC A returns rows for **all** users → it is a **cross-tenant read**. It must not be callable by `anon`, `authenticated` or `authenticator` (§4, §7.1). This is a larger disclosure surface than the cross-user *write* `0003`/`0004` fixed.

---

### 2.2 RPC B — atomic one-wallet activity/checkpoint commit

> **Proposed name:** `public.ingest_commit_wallet(p_wallet_id uuid, p_expected_checkpoint text, p_rows jsonb)` — name `[PROPOSED]`.

**Purpose:** commit one wallet's normalized activity rows **and** advance that wallet's checkpoint in **one transaction**, or commit nothing.

| Argument | Why it is needed | Caller-controlled? | How it is validated |
|---|---|---|---|
| `p_wallet_id uuid` | Selects the single wallet this commit is about | **Yes** | Must cast to `uuid` and resolve to **exactly one** `tracked_wallets` row; the row is locked `FOR UPDATE` (§6.1). **Presence of a row is not authorization** — authorization is the session check (§5.2) |
| `p_expected_checkpoint text` | Concurrency token from RPC A; guards against two workers committing from different starting points | **Yes** | Compared to the **locked** row's `checkpoint_signature` with `IS NOT DISTINCT FROM` (so `NULL` = "never synced" is expressible). Mismatch ⇒ abort, no write |
| `p_rows jsonb` | The normalized activity rows | **Yes** | Bounded **before** any per-element work: must be `jsonb_typeof = 'array'` and `jsonb_array_length <= <cap ≤ 50>`; each element validated (§6.4). **Never** trusted for `user_id`, `wallet_id`, `address`, `source_host` |

**What the function does *not* accept, and why:**

| Rejected input | Reason |
|---|---|
| `p_user_id`, `p_owner` | A forged owner claim. `user_id` is derived from the locked wallet row (same rule as `0001`/`0005`) |
| `p_address` | The address is read from the wallet row; accepting it would let a caller claim activity for a different address than the wallet being committed |
| `p_new_checkpoint` | The new checkpoint is computed from the committed row set (§6.6). Accepting it makes checkpoint rollback (F10) an unguarded write |
| `p_source_host` | Describes *our* endpoint; written from a server-derived constant or omitted. `[SRC]` `config.host` is already derived server-side today (`src/lib/solana-rpc.server.ts`) |

**Return (proposed):** one row — `inserted_count int`, `duplicate_count int`, `checkpoint_signature text`, `checkpoint_at timestamptz`, `sync_status text` — plus a **stable machine-readable abort code** (`STALE_CHECKPOINT`, `WALLET_PAUSED`, `WALLET_NOT_FOUND`, `PAYLOAD_TOO_LARGE`, `PAYLOAD_INVALID`). Codes are required so the worker can tell "retry later" from "give up", and so an abort can never be misread as success (§7.8).

### 2.3 Why the worker must not ingest under a **user's** identity

`[SRC]` F8: today `syncWalletActivity` reads the wallet through the caller's RLS client; the *caller is the owner*, so the ownership trigger passes naturally. A scheduled worker has no owner identity. The two available shapes are:

1. **Per-wallet impersonation** — set the owner's claims, run as that user. §5 analyses it and **rejects** it.
2. **A closed, non-user writer identity** the ownership trigger already recognizes through `session_user` (`[SRC]` F3). This is the proposal.

---

## 3. Section 2 — Capability lifecycle

**Vocabulary.** "Capability" = the secret the scheduler presents to obtain *scheduling authority*. It is **not** a database session role: the capability authenticates the *request*; the database role determines what the request can *do* (§4, §5). Neither is sufficient alone (§7.2).

### 3.1 Generation

| Requirement | Proposal | Justification / status |
|---|---|---|
| CSPRNG only | ≥ **256 bits** from an OS CSPRNG (`crypto.randomBytes(32)` / `crypto.getRandomValues`), base64url-encoded | `[PROPOSED]`. 256 bits puts guessing below any meaningful threshold. No repository precedent pins a size; this draft chooses 256 |
| Format | Opaque random string only — **no** embedded version, user id, timestamp, or role claim | `[PROPOSED]`. An opaque token cannot be re-bound by parsing it; everything authoritative lives in the DB row |
| Independence | Must not be derived from, or equal to, `SUPABASE_SERVICE_ROLE_KEY`, `LOVABLE_CRON_SECRET`, a JWT secret, or any value used for another purpose | `[PROPOSED]`. `[SRC]` F15 shows the platform already rotates `LOVABLE_CRON_SECRET` with a previous-secret window; reusing it would couple two independent lifetimes |
| Constant-time comparison | Verification must be a constant-time digest comparison, never `===` on plaintext | `[SRC]` precedent: `cron-auth.ts:20-28` (SHA-256 + `timingSafeEqual`) |

### 3.2 Digest and private storage

**Proposal `[PROPOSED]`:**

- Store **`sha256`** of the token in a table in a **schema not exposed to the API** (§4.7). Digest only; the plaintext token is never stored, never logged, and never returned by any function.
- Verify by **lookup on the digest**, so the comparison is an index probe rather than a scan (a row-count timing oracle is avoided).
- Row shape: `digest`, `issued_at`, `not_before`, `expires_at` (NOT NULL), `revoked_at` (nullable), `label`, `audit_ref`. **No plaintext column.**

> **Why `sha256` and not a slow KDF?** A 256-bit random token has no guessable structure, so a KDF buys nothing. This is a design rationale, not a verified platform property.

> **`[RUNTIME-DEPENDENT]` R3/R4:** whether a non-API-exposed schema can be created at all is unproven, and `[SRC]` `0005:93-121` shows this project already treats "owner lacks `USAGE` on a schema" as a hard migration failure — the same class of problem applies to any new schema.

### 3.3 Provisioning — **partially unknown by design**

The provisioning path **cannot** be specified here, because:

- `[SRC]` F16/F17: there is no staging environment, no verified statement of which project is authoritative, and no declared secret-management surface. The only secret inputs the code reads are `process.env` values (`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `LOVABLE_CRON_SECRET`, `SOLANA_RPC_URL`).
- `[SRC]` F14: `authenticateCronRequest()` exists but **no route consumes it**, so the platform's scheduled-invocation contract is unproven from source.

**Constraints that hold regardless of mechanism (`[PROPOSED]`, mechanism-agnostic):**

| Constraint | Why |
|---|---|
| Token generated **on the server**, outside SQL | A token generated inside a migration lives forever in git history and in every restore of that migration |
| Token **never** in a migration, `COMMENT`, `RAISE NOTICE`, fixture, or seed | Migrations are stored text; `[SRC]` `classify.sql:55-59` shows function bodies are read back from the catalog — a literal in a `SECURITY DEFINER` body is readable by anyone who can see the definition |
| Token never used as a **SQL literal**, even temporarily | Statement text can be captured by `log_statement`, `pg_stat_statements`, and error context |
| Digest write is a single parameterised call from the provisioning runtime; plaintext goes **directly** into the scheduler's secret store | Keeps the token out of text files, shell history and argv (`[SRC]` `docs/staging-migration-runbook.md:133-135` makes the same point for connection strings) |
| Rotation has a **two-secret overlap** (current + previous) with the old digest explicitly revoked at the end of the window | `[SRC]` precedent: `cron-auth.ts:5-28`. A hard cutover causes a scheduled-run outage |
| Revocation is a **row update**, effective on the next request | Not a deploy-time or file-based switch (§3.4) |

> **Explicit non-invention.** This draft does **not** assert that the token should be set via SQL, a dashboard, an edge function, or a platform "secrets" pane. Each is a `[RUNTIME-DEPENDENT]` question (R8/R9). A provisioning flow must be demonstrated on the deployed backend **before** any prototype.

### 3.4 Expiry and revocation policy

| Property | Proposal | Notes |
|---|---|---|
| `expires_at` | **Required, NOT NULL**, ≤ 90 days | Fail-closed default: an omitted expiry must be impossible for a *successful* insert |
| Rotation overlap | ≤ 24 h, previous digest explicitly revoked at window end | Mirrors `LOVABLE_CRON_SECRET_PREVIOUS` |
| Revocation latency | Next request | Per-request digest lookup, not a cached build-time flag |
| **Emergency revocation** | Must be possible **without** a deploy | **`[RUNTIME-DEPENDENT]` R9**: if revocation is only possible via a migration, its latency is deploy latency and must be stated as such |

### 3.5 Fail-closed behavior matrix

Every row is `[PROPOSED]`. The point is that **no absent/invalid state maps to a permitted action**.

| State | Expected behavior | Must NOT happen |
|---|---|---|
| No capability presented | Reject **before** any RPC is invoked | Fall back to "trusted because unauthenticated" — the `0003`→`0004` failure class (F4) in another layer |
| Digest row absent | Reject | "Not found, continue anyway" |
| Expired (`now() > expires_at`) | Reject | Treat `NULL` expiry as "never expires" |
| Revoked | Reject | Honour a cached "valid" copy |
| Digest table **missing** | Reject **and alarm** | A 500-retry path that can ever become 200 |
| Digest table unreadable (permission error) | Reject | Read an error as "no rows ⇒ nothing revoked" |
| Provisioning variable unset | Reject server-side; no RPC call | Default to a built-in value (`[SRC]` precedent: `cron-auth.ts:8-10` returns 500) |
| Clock skew puts `not_before` in the future | Reject and treat as misconfiguration | "Valid until not_before" |

---


## 4. Section 3 — Privilege manifest

> Everything in this section is `[PROPOSED]` and **unvalidated**. Role names other than `anon`, `authenticated`, `service_role`, `authenticator` are placeholders (`<cadelyt_scheduler>`, `<functions>`, `<cadelyt_private>`) because **no role beyond the four the classifier pre-checks has been verified to exist on the deployed backend** (`[SRC]` `classify.sql:82-83`).
>
> **An unresolved conflict, stated rather than papered over.** The manifest revokes `service_role` where it is not needed (M-A), yet `[SRC]` `0003:259-261` already leaves `EXECUTE` on the three trigger functions with `service_role`, and `0005:107-109` *requires the trigger owner* to hold `USAGE` on `auth`. Which of those constraints still holds on the deployed backend (R4a/R4c) decides whether the manifest is achievable as written. This document does not resolve it.

### 4.1 The two candidate boundaries, stated honestly

| Model | Caller | Authorization read from | Own row privileges? |
|---|---|---|---|
| **M-A: closed owner-session writer** (`[PROPOSED]`, preferred) | A **non-login**, `NOLOGIN`/`NOINHERIT` role with no membership in `authenticated`/`authenticator`, holding only its own narrow grants | Nothing — the role itself is the identity; the trigger then takes the **trusted** branch | Only `SELECT`/column-scoped `UPDATE` on `public.tracked_wallets` and `INSERT` on `public.wallet_activity` |
| **M-B: `service_role`-session writer** | `service_role` | Nothing — `[SRC]` `is_trusted_writer_session()` treats `session_user = 'service_role'` as trusted | `service_role` already has `ALL` on the app tables (`[SRC]` `0000:12,31,56`, `0001:96`) — far broader than this job needs |

**M-A is preferred** because it is the only model that does not widen an existing role. M-B is acceptable **only** if it is established that no request path can reach a `service_role` session — and `[SRC]` F4 is direct evidence of a path that *was* reachable on the isolated image.

### 4.2 Privilege manifest `[PROPOSED]` (M-A)

Legend: ✅ grant · ⛔ explicit revoke · ➖ neither (absence is meaningful only once default privileges are pinned, §4.5).

| Object | `PUBLIC` | `anon` | `authenticated` | `authenticator` | `service_role` | `<cadelyt_scheduler>` | RPC owner (`<functions>`) |
|---|---|---|---|---|---|---|---|
| schema `<cadelyt_private>` (new) | ⛔ `USAGE`, `CREATE` | ⛔ both | ⛔ both | ⛔ both | ⛔ both | ✅ `USAGE` only | ✅ `USAGE` (body needs it) |
| `public.tracked_wallets` | ➖ | ⛔ `ALL` (already absent — verify) | unchanged (SELECT/INSERT/UPDATE/DELETE) | ⛔ direct `ALL` (F22 — **not currently asserted**) | ⛔ `ALL` under M-A | ✅ `SELECT` on `wallet_id, address, checkpoint_signature, checkpoint_at, is_paused, sync_status`; ✅ `UPDATE` **column-scoped** to `checkpoint_signature, checkpoint_at, last_synced_at, sync_status` | ✅ what the body needs; **no client-facing use** |
| `public.wallet_activity` | ➖ | ⛔ `ALL` | unchanged (SELECT/INSERT; no UPDATE/DELETE — F5) | ⛔ direct `ALL` (F22) | ⛔ `ALL` under M-A | ✅ `INSERT` (every column the function writes); `SELECT` only if `RETURNING`/read-back is needed | ✅ what the body needs |
| `<cadelyt_private>.ingest_capabilities` (digest table) | ⛔ `ALL` | ⛔ `ALL` | ⛔ `ALL` | ⛔ `ALL` | ⛔ `ALL` | ✅ `SELECT` only | ✅ what the verification function needs; **no** `INSERT/UPDATE/DELETE` for the scheduler |
| `public.ingest_claim_candidates(integer)` | ⛔ `EXECUTE` | ⛔ | ⛔ | ⛔ | ⛔ | ✅ `EXECUTE` | ✅ (owner) |
| `public.ingest_commit_wallet(uuid, text, jsonb)` | ⛔ `EXECUTE` | ⛔ | ⛔ | ⛔ | ⛔ | ✅ `EXECUTE` | ✅ (owner) |
| `<cadelyt_private>.ingest_verify_capability(text)` | ⛔ `EXECUTE` | ⛔ | ⛔ | ⛔ | ⛔ | ➖ (called **by** the definer RPC, never directly) | ✅ `EXECUTE` |
| `public.is_trusted_writer_session()` | unchanged ⛔ | ⛔ | ⛔ | ⛔ | unchanged ⛔ (`0004:79`, `0005:83-84`) | ➖ | ✅ `EXECUTE` **only if** the RPC owner is also the trigger owner (`[SRC]` `0005:58-84`); otherwise the RPC owner must be granted it explicitly, because a DEFINER body calling an INVOKER helper needs the *owner* to hold `EXECUTE` |
| `public.wallet_activity_set_owner()` (trigger fn) | unchanged ⛔ | ⛔ | ⛔ | ⛔ | unchanged ✅ (via `0003:260`) | ➖ | ✅ `EXECUTE` |

> **Sequences:** there are none. `wallet_activity.id` and `tracked_wallets.id` default to `gen_random_uuid()` (`[SRC]` `0001:14`, `0000:36`). If a future design adds one, `USAGE`+`SELECT` would be required — a `[PROPOSED]`-only concern here.

### 4.3 Role-by-role analysis

| Role | Why its privileges are what they are |
|---|---|
| `PUBLIC` | PostgreSQL grants `EXECUTE` to `PUBLIC` on every new function by default. `[SRC]` `0003:30-36,236-247` shows this already caused a finding (KF1), and that **Supabase default privileges also grant `EXECUTE` to `anon`/`authenticated`/`service_role` on new functions**, so revoking `PUBLIC` alone is **insufficient** |
| `anon` | Unauthenticated PostgREST requests. Must not enumerate wallets (RPC A) or commit activity (RPC B) |
| `authenticated` | End users. Must not gain a path that bypasses per-wallet RLS. `[SRC]` F5 keeps them append-only; that is **not** to be widened |
| `authenticator` | PostgREST's login role. It must hold no `EXECUTE` on the RPCs. **`[SRC]` F22: only direct grants are asserted today, inheritance is explicitly unasserted** — so "no direct grant" does **not** mean "cannot execute" |
| `service_role` | Has `ALL` on app tables (`[SRC]`). It must not gain `EXECUTE` in M-A, because M-B is precisely the widening M-A exists to avoid |
| Function owner (`<functions>`) | SECURITY DEFINER executes the body **with the owner's privileges**, so the owner *is* the effective privilege set of RPC A/B. It must hold exactly the table/schema privileges above. `[SRC]` `0005` shows ownership matters twice: as the definer, and as the `EXECUTE`-holder for any invoker helper |
| Trigger owner | Separately significant (`[SRC]` `0005:6-27`). If trigger owner ≠ RPC owner, `0005`'s grant does not help the RPC owner call the helper. **`[RUNTIME-DEPENDENT]` (R5)** |

### 4.4 Transitive-role assumptions — checked, not assumed

`[SRC]` F4 is the cautionary case: `authenticator → service_role` membership existed on the isolated image and made a GUC forgery succeed. Therefore:

- **`NOLOGIN` is not containment.** A `NOLOGIN` role that is a member of `service_role`, or reachable by `SET ROLE` from the connection role, is effectively privileged.
- **`NOINHERIT` is not containment.** It stops implicit inheritance of membership privileges; it does **not** remove `SET ROLE` capability, which follows from membership. `[SRC]` `01_auth_shim.sql:26-34` creates roles with `nologin noinherit` — a creation detail, not a containment proof.
- `has_table_privilege()` / `has_function_privilege()` compute **effective** privileges including inherited ones (`[SRC]` `classify.sql:600-606`). Any manifest check must use them **and** read raw `relacl`/`proacl` so `PUBLIC` entries are visible even when an effective check happens to pass.
- Any role `<cadelyt_scheduler>` could `SET ROLE` to is part of its effective privilege set.

### 4.5 Default privileges and migration execution identity

| Concern | Proposal | Evidence / status |
|---|---|---|
| Default `EXECUTE` to `PUBLIC` | Explicit `REVOKE ALL ... FROM PUBLIC, anon, authenticated, authenticator, service_role` on **every** new function | `[SRC]` `0003:236-241`, `0005:82-84` |
| `ALTER DEFAULT PRIVILEGES` scope | Defaults are **per grantor role**. If migrations run as one role but objects are owned by another, defaults may not apply as intended. Proposal: pin defaults for the **exact owner role**, then verify with a catalog read | **`[RUNTIME-DEPENDENT]` R10**. `[SRC]` `0003:30-36` names the phenomenon; the deployed state is unknown |
| Migration execution identity | `[SRC]` `docs/staging-migration-runbook.md` §2a/§4 documents a dedicated migration variable distinct from any staging URL. The identity behind it is **not** recorded | `[RUNTIME-DEPENDENT]` R10 — object ownership after a migration depends on it |
| `WITH GRANT OPTION` | Prohibited everywhere in the manifest | Prevents re-delegation outside the manifest |

### 4.6 Search-path pinning and fully qualified references

`[SRC]` `0003` → `0004` → `0005` are three successive hardenings (KF2 → trust boundary → `search_path = pg_catalog` + full qualification). The proposal continues that pattern:

- Every new function: `SET search_path = pg_catalog`, and **every** non-catalog object referenced by full name (`public.tracked_wallets`, `public.wallet_activity`, `<cadelyt_private>.ingest_capabilities`, `auth.uid()` if used at all).
- The digest table is **schema-qualified**, never resolved through the search path.
- No `SECURITY DEFINER` function resolves *anything* through an implicit `public`: `public` is writable by the migration owner, and a future grant of `CREATE` on `public` would turn a missing qualification into a hijack.
- `pg_temp` is not on the pinned path (`[SRC]` `0005:126-128`).

**Caveat `[RUNTIME-DEPENDENT]`:** `search_path = pg_catalog` requires the *owner* to hold `USAGE` on every schema it names. `[SRC]` `0005:93-121` shows a hard migration failure is the right response to a missing `USAGE`; the proposal copies that preflight.

### 4.7 API schema exposure

- RPC A/B live in `public` **only because** `tracked_wallets`/`wallet_activity` already do (`[SRC]`). Moving a function to a private schema removes it from the API's function namespace, which is defence in depth — **not** a substitute for `REVOKE`.
- The digest table goes into a **new, non-API-exposed schema**. Whether "not in the exposed schema list" is *sufficient* depends on the deployed PostgREST configuration (R3).
- `[SRC]` F21: a server-function route is **not** a database boundary — `requireSupabaseAuth` is attached function-by-function, so the RPCs' own `REVOKE` list (and the digest table's grants) are the boundary, not the HTTP layer.

### 4.8 What the manifest explicitly does **not** claim

- That `NOLOGIN` confines `<cadelyt_scheduler>`.
- That `authenticator` cannot reach the RPCs just because it has no direct grant.
- That the `<functions>` owner holding `USAGE` on `auth` is acceptable merely because `0005` preflights it (`0005:107-109` *requires* `auth` `USAGE` for the trigger owner — wider than this proposal would like).
- That the manifest has been applied, observed, or is executable as written.

---

## 5. Section 4 — Owner-context analysis

### 5.1 Transaction-local claims are privileged impersonation

`auth.uid()` is the **only** predicate in `wallet_activity`'s RLS policies (`[SRC]` `0001:102,109-113`) and in the owner trigger's non-trusted branch (`[SRC]` `0005:141,156-162`). Setting JWT claims for a user therefore does not *describe* that user — it **becomes** them for every policy and for the trigger check. Nothing in the current schema scopes an impersonated identity beyond what the user could do themselves: if the claims are set with `authenticated` active, the impersonated user's full `tracked_wallets` SELECT/INSERT/UPDATE/DELETE and `wallet_activity` SELECT/INSERT apply (`[SRC]` `0000:55`, `0001:95`).

Second, claims do **not** prove a JWT was ever presented. `auth.uid()` reads a *setting*; a setting can be written by any code path that runs `set_config`/`SET LOCAL`. The 0003→0004 finding is exactly this: a caller-writable setting ("`role` GUC") was mistaken for identity. Transaction-local JWT claims are the *same shape of mistake* — different GUC name, identical trust model.

### 5.2 Is claim manipulation necessary? — **No, on the current source.**

`[SRC]` `0005:156-162`: the ownership guard already has a non-claim branch — the **trusted** branch, decided from `session_user` (`0004:55-77`). A scheduled writer that presents a **closed, non-API, non-login role as its connection principal** satisfies that branch *without* touching `auth.uid()`:

- `auth.uid()` returns `NULL` for such a session (`[SRC]` `0001:82-83` states this explicitly for "service_role / cron / migrations").
- The trigger's `if not is_trusted` is false, so `new.user_id := owner` proceeds.
- `user_id` is still force-derived (`[SRC]` `0005:166`): this path does not grant the ability to *choose* an owner, only to write rows for the wallet named by `p_wallet_id` — which RPC B must itself confirm is a real wallet row.

**Precondition, not proven:** the trusted branch must be unreachable from any request path. That is exactly the failure `0003`→`0004` fixed by moving from a settable GUC to `session_user`; it is **not** proven for the deployed backend (R2, R4b, R5).

**Therefore this draft does not propose claim manipulation.** §5.3 records its obligations so the reviewer can see why it is rejected — not as an implementation plan.

### 5.3 If claim manipulation were proposed anyway — accurate scope analysis

| Case | Documented PostgreSQL behaviour | What must be verified | Status |
|---|---|---|---|
| `set_config(..., is_local => true)` inside a function | Reverts at the **transaction** boundary, not the function boundary | That RPC B is exactly one transaction and is not called inside a longer transaction that does further work | `[RUNTIME-DEPENDENT]` (R13) |
| Normal return | Settings revert at commit | That the same **connection** cannot issue a further privileged statement afterwards | `[RUNTIME-DEPENDENT]` (R13) |
| Caught exception (PL/pgSQL `BEGIN ... EXCEPTION`) | Rolling back the subtransaction **also rolls back `SET LOCAL` changes made inside that block**; settings made *before* the block survive | That no restoration relies on an `EXCEPTION` handler: a restore inside a block that later aborts is a no-op. **The repository contains no measured evidence either way** | `[RUNTIME-DEPENDENT]` |
| Uncaught exception | Nested subtransactions unwind; outer transaction aborts | That the transaction aborts, so the connection is not reused mid-impersonation. `[SRC]` `docs/staging-migration-runbook.md` records the sibling trap in the other direction: "`--single-transaction` makes each **file** atomic, but the **sequence is not**" | `[RUNTIME-DEPENDENT]` |
| Nested calls | Each level's `SET LOCAL` lives until transaction end; the last write wins | That no helper sets claims "for convenience" and leaves them for its caller | `[RUNTIME-DEPENDENT]` |
| Pooled connection reuse | Session-scoped settings (`is_local => false`) would **leak across requests**; transaction-scoped would not — unless pooling is *statement* level | **Which pooling mode fronts the database.** Not recorded anywhere in the repository | `[RUNTIME-DEPENDENT]` (R13) |
| Function-helper indirection | `[SRC]` F20: an invoker helper called from a definer function **also reports the definer**, so the helper cannot tell an impersonating definer from the original caller | The **actual** `auth.uid()` body, not a shim | `[RUNTIME-DEPENDENT]` (R1) |

**What must be verified about the deployed `auth.uid()` before *any* claim technique is called safe:**

1. The exact body (R1a) — which GUC names it reads, and whether it also consults `auth.jwt()`, `request.*`, or a role attribute.
2. Its volatility: an `IMMUTABLE` body may be folded at plan time and ignore later `SET LOCAL`, while a `STABLE` one observes it — **opposite behavior from the same-looking code**.
3. Whether it has any fallback such as "return `current_user` when claims are absent". The harness shim does this in `auth.role()` (`[SRC]` `01_auth_shim.sql:51-59`); a real implementation doing the same would make *clearing* claims a privilege path.
4. Whether RLS is `FORCE`d where it matters: a table owner normally bypasses non-forced RLS regardless of any claim.

**No restoration technique is labeled safe in this document.** `SET LOCAL` + transaction boundaries is *plausible*; the repository has **zero measured evidence** for it, and `[SRC]` F20 shows at least one identity-reading technique that looks safe and is not.

---

## 6. Section 5 — Atomic commit contract (proposed)

> Whole section `[PROPOSED]`. No statement is executable.

### 6.1 Locking

- First statement of the transaction: `SELECT ... FROM public.tracked_wallets WHERE id = p_wallet_id FOR UPDATE;`
- Then, and only then, re-read `user_id`, `address`, `is_paused`, `checkpoint_signature`.
- **One wallet per transaction** — enforced by the API shape (§2.2). If a future shape batches wallets, locks must be taken in a deterministic order (`ORDER BY id`) to avoid deadlocks; that is why §2.2 is one-wallet.
- No `NOWAIT` variant: it converts a benign race into an opaque error with no retry hint. Blocking is bounded because RPC B does no external I/O.

### 6.2 What must **not** be inside the transaction

`[SRC]` `src/lib/activity.functions.ts:151-193` performs all Solana I/O outside any transaction; the RPC boundary **preserves** that. No HTTP, no `pg_net`, no long work inside RPC B — the lock is held only for the commit.

### 6.3 Stale-state detection (in this order, under the lock)

| Check | On failure |
|---|---|
| Wallet row exists | `WALLET_NOT_FOUND` — no write, no partial state |
| `is_paused = false` | `WALLET_PAUSED` — abort the **whole** commit, including rows already validated |
| `checkpoint_signature IS NOT DISTINCT FROM p_expected_checkpoint` | `STALE_CHECKPOINT` — abort |
| Address still matches `^[1-9A-HJ-NP-Za-km-z]{32,44}$` | `PAYLOAD_INVALID` — abort |
| Payload shape/length valid (§6.4) | `PAYLOAD_INVALID` / `PAYLOAD_TOO_LARGE` — abort |

**On `p_expected_checkpoint` authority (restated):** a caller that guesses or omits it can only provoke an abort. It can never make the function skip a check. A missing wallet is therefore a **terminal** abort, not a 404-with-retry.

**Pause recheck is mandatory *after* the lock**: `syncWalletActivity` checks `is_paused` *before* the Solana calls (`[SRC]` `activity.functions.ts:123-129`), so a wallet can be paused during the fetch window. Without the lock-time recheck, a pause would be silently ignored for one commit.

### 6.4 Bounded payload validation (cheapest first — hostile input never reaches an expensive path)

1. `jsonb_typeof(p_rows) = 'array'` — reject otherwise.
2. `jsonb_array_length(p_rows) <= <cap>` (proposed 50) — reject **before** any per-element work.
3. Per element, on the parsed JSON (never `NULL`-swallowed cast failures):
   - `signature` is `text`, 32–128 chars (`[SRC]` `0001:56`), base58 alphabet (`[SRC]` `0000:49`).
   - `status ∈ {success, failed, unknown}`, `classification ∈ {swap, transfer, other, unknown}` (`[SRC]` `0001:52-55`).
   - `slot`, `fee_lamports` are `NULL` or non-negative integers (`[SRC]` `solana-activity.ts:152-158`).
   - `block_time` is `NULL` or a parseable timestamptz.
   - `token_deltas` is an array of `{mint, amountDelta, decimals, uiAmountDelta}` with `amountDelta` a base-10 digit string (u64-safe; `[SRC]` `activity.functions.ts:280-287`, `solana-activity.ts:18-25`), itself bounded (proposed ≤ 64 entries/row, ≤ 256 KiB total).
   - **Caller-sent `user_id`, `wallet_id`, `address`, `source_host` are rejected or ignored, never used.**
4. Duplicate signatures **within** a payload: do not fail; dedupe to the first occurrence and report the collapse.
5. `created_at` is left to the column default (`[SRC]` `0001:47`); a future `block_time` is accepted (the chain can produce them), not rejected.

**Amended rule required by F5/F6:** the insert uses **`ON CONFLICT (wallet_id, signature) DO NOTHING`** (`[SRC]` `0001:50`, intent preserved from `activity.functions.ts:238`), **not** `DO UPDATE`. `DO UPDATE` would need `UPDATE` on `wallet_activity`, which is deliberately not granted (F5/F6), and would widen the append-only contract for the very caller that contract covers.

### 6.5 Deduplication

| Layer | Mechanism | Evidence |
|---|---|---|
| Constraint | `unique (wallet_id, signature)` | `[SRC]` `0001:50` |
| Insert semantics | `ON CONFLICT ... DO NOTHING`; `inserted_count` from `RETURNING`; `duplicate_count = validated_count - inserted_count` — matching the current `upsert(..., ignoreDuplicates: true)` intent | `[SRC]` `activity.functions.ts:234-247` |
| In-payload dedupe | §6.4 step 4 | This document |
| Cross-wallet replay | The row's wallet is the locked wallet, so a payload replayed against wallet B either aborts (stale checkpoint) or conflicts | §6.3 |

### 6.6 Checkpoint update

- New checkpoint = **the oldest signature in the committed row set** (last element of the newest-first array) — the same rule as `nextCheckpoint()` (`[SRC]` `solana-checkpoint.ts:42-49`).
- `p_expected_checkpoint` is the **only** starting value trusted; the **new** value is computed server-side from rows inserted or confirmed present **in this transaction**.
- `checkpoint_at := now()`, `last_synced_at := now()`, `sync_status := 'ok'` only if the full requested slice committed.
- **"Stopped early" must be expressible at the boundary.** Today it is decided in application code (`[SRC]` F11), and the app deliberately does **not** advance the checkpoint when it stops on a rate limit (`[SRC]` `activity.functions.ts:195-198`). Proposed interface rule: a run that stopped early commits its rows but sends **no checkpoint advance** (explicit flag, or null/omitted checkpoint intent) — otherwise a rate-limited run permanently skips unprocessed transactions. The exact encoding is `[RUNTIME-DEPENDENT]` (R7).
- The checkpoint UPDATE is conditional on the same expected value checked under the lock; a statement that does not affect exactly one row is an abort, never a success.
- Side effect to acknowledge: `tracked_wallets` has a `BEFORE UPDATE` `touch_updated_at` trigger (`[SRC]` `0000:81-84`), so scheduled ingestion also bumps `updated_at`, which is user-visible.

### 6.7 Partial commit and ambiguous network timeout

| Scenario | Contract behaviour |
|---|---|
| Statement error mid-function | Transaction aborts; **nothing** visible. The worker gets an error with no bucket-specific claim about what committed |
| Connection drops **after** `COMMIT` was sent | **Ambiguous.** Resolve by **idempotent retry** with the **same** `p_expected_checkpoint` and rows. Either the earlier commit landed (retry aborts `STALE_CHECKPOINT`) or it did not (retry commits). **An abort on retry is not proof of success** — the function cannot distinguish "someone else committed" from "I committed and lost the response". The only safe reading is a **read-back** of the wallet's checkpoint plus its newest activity rows (§8.7 R14) |
| Worker crashes after the Solana fetch, before commit | Nothing committed; checkpoint unchanged; next run re-processes. Safe because dedupe rests on the unique constraint, not on the checkpoint |
| Two workers commit the same wallet | One wins the lock; the other sees the **new** checkpoint and aborts. Wasted Solana I/O, not corruption |
| Re-issued identical commit | `inserted_count = 0`, `duplicate_count = n`; checkpoint advances only if the expected value matched. Never double-advances |

### 6.8 Rollback behaviour

**No explicit rollback logic.** Aborts rely on transaction semantics, and there is **no** `EXCEPTION WHEN` handler that converts an abort into a "continue" path. This is deliberate: `[SRC]` `docs/staging-migration-runbook.md:719-721` notes that a `42501` "can also indicate a **broken deploy** … never record it as a security pass" — an `EXCEPTION` handler is the same class of risk, because it turns a boundary failure into a captured error. Any handler added must re-raise.

---

## 7. Section 6 — Threat model

**Required privilege** = what the attacker must already hold. **▣** = the mitigation rests on a `[RUNTIME-DEPENDENT]` fact, so it is **not yet proven**. Sources are per row.

### 7.1 Unauthorized RPC invocation

| Attack | Required privilege | Impact | Mitigation | Evidence |
|---|---|---|---|---|
| `anon`/`authenticated` call RPC A over PostgREST | The **publishable key**, which is public by design (`[SRC]` `docs/wallet-activity-migration.md:74-76`) | **Cross-tenant read**: every tracked wallet's address, pause/sync state and checkpoint signature. Larger disclosure than the cross-user *write* 0003/0004 fixed | `REVOKE ALL` from `PUBLIC, anon, authenticated, authenticator, service_role`; verify with `has_function_privilege` **and** raw `proacl` | ▣ R2, R5 |
| Same, via `/_serverFn/<id>` | Same | Same, if a server function forwards the call | The DB `REVOKE` is the boundary; the HTTP route is not (`[SRC]` F21) | ▣ R3 |
| `authenticator` calls RPC B | Inheritance through a membership it holds (direct-grant checks do **not** cover this — `[SRC]` F22) | Cross-tenant writes if the trigger takes the trusted branch | Membership audit (R2b) + effective-privilege audit (R2c/R2e) | ▣ R2 |
| Any caller invokes the digest-verification helper directly | `EXECUTE` on it | Oracles on token validity; possible bypass if a caller passes a token it guessed | Helper in a non-exposed schema; no grant to any client role; only the definer RPC calls it | ▣ R3, R4 |

### 7.2 Capability leakage or replay

| Vector | Required privilege | Impact | Mitigation | Evidence |
|---|---|---|---|---|
| Token stored in SQL (migration, `COMMENT`, function-body literal) | Read access to the repo or to `pg_proc.prosrc` | Full scheduling authority until revoked | Digest only; never a literal (§3.3) | `[PROPOSED]` |
| Token in logs / error context | Log access | Same | Never echo the token; no `RAISE ... DETAIL` carrying it | `[PROPOSED]` |
| Token in a client bundle | Anyone with the bundle | Same | Provision server-side only; `[SRC]` `client.server.ts:60-63` already documents that `*.server.ts` is where secrets belong and `*.functions.ts` ships to the client | `[SRC]` precedent |
| Replay of a captured request | Network/edge log capture | Repeated scheduling authority | **Capability alone is insufficient**: the DB role must also match, and RPC B's stale-checkpoint rule makes replays abort rather than duplicate | ▣ R13 |
| Replay after revocation | Revoked token | None | Per-request digest lookup with `revoked_at` checked | `[PROPOSED]` |
| Brute force | None | — | 256-bit CSPRNG, constant-time compare (`[SRC]` `cron-auth.ts:20-28`) | `[SRC]` precedent |

### 7.3 Forged owner claims

| Attack | Required privilege | Impact | Mitigation | Evidence |
|---|---|---|---|---|
| Set `request.jwt.claims`/`request.jwt.claim.sub` to another user and write | A DB session, or a server path that sets claims from user input | Cross-tenant writes that pass the owner check — the impersonation in §5.1 | **No claim manipulation at all** (§5.2). Any accepted claim must come from a **verified** JWT (`[SRC]` `auth-middleware.ts:94-101` calls `getClaims` and requires `.sub`), never from a request body | ▣ R1 |
| Forge `role = 'service_role'` (the 0003 bug, F4) | Membership in `service_role` from the connection role | Full cross-user write | `[SRC]` `0004` binds trust to `session_user`; this contract depends on that predicate surviving and must not reintroduce a `role`-GUC check anywhere | ▣ R2, R4 |
| Supply `user_id` in `p_rows` | Caller of RPC B | Wrong attribution **if** the trigger were absent | `user_id` rejected/ignored; the trigger force-derives (`[SRC]` F1) | ▣ R4b |
| Clear claims to exploit the old KF2 short-circuit (`auth.uid() is not null and ...`) | A session with no claims | In `0001`'s trigger this skipped the owner check; `0003`/`0005` fail closed with `P0003` | Verify the **deployed** trigger body is the `0005` one, not `0001`'s | ▣ R4d |

### 7.4 Cross-tenant wallet access

| Attack | Required privilege | Impact | Mitigation | Evidence |
|---|---|---|---|---|
| Call RPC B with another tenant's `p_wallet_id` | `EXECUTE` on RPC B | Rows stay attributed to the right owner, but that tenant's **checkpoint advances**, so the skipped range is **never fetched** — silent data loss for them — and injected rows appear in their feed | RPC B has no per-tenant notion; the **only** control is that it cannot be called by a non-scheduler (§7.1). A defence-in-depth scoping column is `[PROPOSED]` and absent from the current schema | ▣ R11 |
| Read another tenant's activity via RPC A | `EXECUTE` on RPC A | See §7.1 | Same | ▣ R11 |
| Steer ingestion at a chosen wallet by passing `address` | — | RPC-budget theft; rows for a wallet absent from `tracked_wallets` cannot be written (FK `[SRC]` `0001:17`) | Address read from the row, never accepted | `[PROPOSED]` |
| Learn other tenants' wallet ids | RLS-scoped reads cannot (`[SRC]` `0000:58`); RPC A can | Speeds up the first attack | §7.1 | ▣ |

### 7.5 Privilege escalation through function ownership or role membership

| Attack | Required privilege | Impact | Mitigation | Evidence |
|---|---|---|---|---|
| RPC owned by a role that is a member of `service_role` | Control of the owner role, or of whoever sets it | Every RPC call executes as `service_role` (BYPASSRLS + `ALL`) | Owner must be low-privilege, `NOLOGIN`, `NOINHERIT`, with exactly §4.2's grants; verify **effective** privileges **and** memberships | ▣ R2, R4 |
| Grant the new role `authenticated`/`authenticator` membership "so the design works" | `CREATE ROLE` | The scheduler inherits user privileges and can `SET ROLE authenticated` with arbitrary claims | **Forbidden.** If the design needs this, the design is wrong | `[PROPOSED]` |
| `WITH GRANT OPTION` anywhere in the manifest | Grant admin | Re-delegation outside the manifest | Prohibited (§4.5) | `[PROPOSED]` |
| Trigger owner ≠ RPC owner, so the helper is not executable by the RPC owner | — | **Availability defect** (`42501` on every insert), which a naive test reads as "the boundary works" — exactly the false positive `[SRC]` `0005:23-27` describes | Grant to the **actual current** owner dynamically, as `0005:58-80` does | ▣ R4c |
| Retained `CREATE` on the private schema | `CREATE` | Shadow objects beside the digest table | Revoke `CREATE` from all roles | `[PROPOSED]` |
| A default-privileges rule re-grants `EXECUTE` after the `REVOKE` | Migration identity | The boundary silently reopens | Verify the **final state** by catalog read (R4a), never by "the migration ran" | ▣ R10 |

### 7.6 Search-path injection

| Attack | Required privilege | Impact | Mitigation | Evidence |
|---|---|---|---|---|
| Shadow `tracked_wallets`, `auth.uid()` or the digest helper via a schema earlier on the path | `CREATE` on such a schema, or an injection point in the function's SQL | A `SECURITY DEFINER` write redirected to an attacker object, or `auth.uid()` returning an attacker's id | `SET search_path = pg_catalog` **and** full qualification of every non-catalog reference | ▣ R3 (`pg_proc.proconfig` **and** `pg_get_functiondef`) |
| `pg_temp` shadow | Temp object creation | Same | `pg_temp` not on the pinned path (`[SRC]` `0005:126-128`) | `[SRC]` pattern |
| Dynamic SQL inside a definer function (`EXECUTE '...'`) | — | The pinned `search_path` survives, but the **text** is unvalidated | No dynamic SQL in the proposed functions; reviewed if ever added | `[PROPOSED]` |

### 7.7 Duplicate or stale commits

| Attack / failure | Required privilege | Impact | Mitigation | Evidence |
|---|---|---|---|---|
| Replay RPC B with an old `p_expected_checkpoint` | `EXECUTE` | Would move a checkpoint per the caller's choice — **this is the current application's state** (`[SRC]` F10: no compare at all) | `FOR UPDATE` + `IS NOT DISTINCT FROM` + abort (§6.3) | `[PROPOSED]` |
| Replay identical rows with a matching checkpoint | `EXECUTE` | None: `DO NOTHING`; checkpoint resolves to the same value | §6.5 | `[PROPOSED]` |
| Advance the checkpoint past unprocessed signatures | `EXECUTE`, or a worker bug | **Permanent data loss** for that wallet (`[SRC]` `activity.functions.ts:195-198`) | `stopped_early` must suppress the advance (§6.6) | ▣ R7 |
| Set the checkpoint **backwards** | `EXECUTE` | Re-fetch and duplicate inserts; `DO NOTHING` keeps it truthful but wasteful | A caller checkpoint is never a *new* value (§2.2) | `[PROPOSED]` |

### 7.8 Partial commit and ambiguous network timeout

| Attack / failure | Required privilege | Impact | Mitigation | Evidence |
|---|---|---|---|---|
| Timeout after `COMMIT` was sent | Network position, or ordinary flakiness | Worker believes failure while data committed; retry may double-count | Idempotent retry + read-back (§6.7) | ▣ R14 |
| Worker treats an abort as success | — | "Blocked" reported as "done" — the false-positive class the runbook warns about (`[SRC]` `docs/staging-migration-runbook.md:712-721`) | Distinct error codes; never map an abort to success | `[PROPOSED]` |
| Partial write visible | — | Cross-wallet inconsistency | Single-wallet transaction; no cross-wallet unit of work | `[PROPOSED]` |
| `tracked_wallets` update error ignored | — | Today the update's `error` is **discarded** (`[SRC]` `activity.functions.ts:263-267`): activity can be written while the checkpoint never advances (benign) — or, if the order of operations ever changes, the reverse (not benign) | RPC B returns the checkpoint it actually wrote; a failed update aborts the insert | `[SRC]` gap found; fix `[PROPOSED]` |

---

## 8. Section 7 — Runtime evidence checklist (READ-ONLY; **not executed**)

> **Nothing below was run.** No connection was opened. Every query is a `SELECT` against system catalogs; none writes and none is wrapped in a state-changing command. No query reads application rows.

### 8.1 R1 — Deployed `auth.uid()` definition (**gates everything else**)

| # | Query | Answers |
|---|---|---|
| R1a | `select n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) as args, p.provolatile, p.prosecdef, p.proconfig, pg_get_functiondef(p.oid) as def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'auth' and p.proname in ('uid','role','jwt');` | Which GUC names it reads; `STABLE`/`IMMUTABLE`; `SECURITY DEFINER`; pinned `search_path`; any fallback to `current_user` |
| R1b | `select p.oid::regprocedure, p.proacl from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'auth' and p.proname = 'uid';` | Raw ACL **including a `PUBLIC` entry** (a `NULL` `proacl` means default privileges, which include `PUBLIC` — `[SRC]` `classify.sql:691-693`) |
| R1c | `select r.rolname, has_function_privilege(r.oid, 'auth.uid()', 'EXECUTE') as can_execute from pg_roles r where r.rolname in ('anon','authenticated','service_role','authenticator');` | Effective `EXECUTE` per API role |
| R1d | `select current_setting('request.jwt.claims', true) as claims, current_setting('request.jwt.claim.sub', true) as singular_sub;` | Which GUC names the platform populates (compare with R1a) |

**Why R1 gates everything:** §5 and §7.3 are only meaningful once the real body is known. The in-repo shim (`[SRC]` `01_auth_shim.sql:42-49`) reads `request.jwt.claims`; the runbook records an image reading `request.jwt.claim.sub` (`[SRC]` `docs/staging-migration-runbook.md:743-746`). Both are `[UNVERIFIED]` for the deployment.

### 8.2 R2 — Roles, memberships, and transitive privileges

| # | Query | Answers |
|---|---|---|
| R2a | `select rolname, rolcanlogin, rolinherit, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb from pg_roles where rolname not like 'pg\_%' order by 1;` | The full role set — **any proposed new role must appear here**; `NOLOGIN` alone is **not** containment |
| R2b | `select m.roleid::regrole as role, m.member::regrole as member, m.admin_option, m.inherit_option, m.set_option from pg_auth_members m order by 1,2;` | Whether `authenticator` (or anyone) can reach `service_role`; whether `SET ROLE` is available along an edge (`inherit_option`/`set_option` columns vary by version — note in the output if absent) |
| R2c | `select r.rolname, p.oid::regprocedure, has_function_privilege(r.oid, p.oid, 'EXECUTE') as can_execute from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join pg_roles r where n.nspname = 'public' and r.rolname in ('anon','authenticated','service_role','authenticator') order by 1,2;` | Effective `EXECUTE` on **every** public function per API role |
| R2d | `select table_schema, table_name, privilege_type, grantee from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon','authenticated','service_role','authenticator') order by 1,2,4,3;` | **Cross-check only** — this view is visibility-filtered; `[SRC]` `classify.sql:600-605` calls a count over it a fail-**open** check |
| R2e | `select t, r, p from (values ('tracked_wallets'),('wallet_activity'),('plans'),('subscriptions')) x(t) cross join (values ('anon'),('authenticated'),('service_role'),('authenticator')) y(r) cross join (values ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER')) z(p) where to_regclass('public.' \|\| t) is not null and has_table_privilege(r, 'public.' \|\| t, p) order by 1,2,3;` | **Effective** table privileges — what R2d cannot see (`[SRC]` F22) |

### 8.3 R3 — API-exposed schemas and PostgREST surface

| # | Query / check | Answers |
|---|---|---|
| R3a | `select e.evtname, e.evtowner::regrole, e.evtfoid::regprocedure, e.evtenabled, t.typname from pg_event_trigger e left join pg_type t on t.oid = e.evtfoid;` | Whether schema-relay triggers exist and what they target (`[SRC]` `classify.sql:548` already excludes event-trigger functions from drift) |
| R3b | `select n.nspname, has_schema_privilege('anon', n.nspname, 'USAGE') as anon_usage, has_schema_privilege('authenticated', n.nspname, 'USAGE') as auth_usage, has_schema_privilege('authenticator', n.nspname, 'USAGE') as authenticator_usage from pg_namespace n where n.nspname not like 'pg\_%' and n.nspname <> 'information_schema' order by 1;` | Which schemas client roles can reach |
| R3c | `select rolname, has_schema_privilege(oid, 'public', 'CREATE') as can_create_public from pg_roles where rolname in ('anon','authenticated','service_role','authenticator');` | Whether a search-path *shadow* is even possible from a client role (`[SRC]` `0005:30-35` measured "no" on the image — re-measure here) |
| R3d | Dashboard/CLI only, possibly not visible via SQL: `db-schemas` / `db-extra-search-path` for the deployed PostgREST | Whether a new private schema would be exposed. **Operator-visible evidence required** |

**R3 gates §3.2 and §4.7.** Without it, "put the digest table in a private schema" is an unproven assumption.

### 8.4 R4 — Function owners, trigger wiring, and the trust boundary

| # | Query | Answers |
|---|---|---|
| R4a | `select p.oid::regprocedure as fn, pg_get_userbyid(p.proowner) as owner, p.prosecdef as security_definer, p.provolatile, coalesce(array_to_string(p.proconfig, ','), '<unset>') as config, p.proacl from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' order by 1;` | Owners, DEFINER flags, `search_path` pinning, raw ACL for **every** public function |
| R4b | `select t.tgname, c.relname, pg_get_userbyid(c.relowner) as table_owner, p.oid::regprocedure as fn, pg_get_userbyid(p.proowner) as fn_owner, t.tgenabled, pg_get_triggerdef(t.oid) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid where not t.tgisinternal order by 1;` | Table owner vs function owner, enabled state, trigger definitions |
| R4c | `select p.oid::regprocedure, pg_get_userbyid(p.proowner) as owner, has_function_privilege(pg_get_userbyid(p.proowner), p.oid, 'EXECUTE') as owner_can_execute from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('is_trusted_writer_session','wallet_activity_set_owner');` | The `0005` F1 condition (a superuser owner masks a missing grant — `[SRC]` `0005:12-17`) |
| R4d | `select p.oid::regprocedure, pg_get_functiondef(p.oid) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('wallet_activity_set_owner','is_trusted_writer_session','user_wallet_limit','current_wallet_limit','service_user_wallet_limit','enforce_wallet_limit');` | That the **deployed** bodies actually match `0005`/`0003` — not merely that a function exists |

### 8.5 R5 — RLS, policies, column grants, and append-only state

| # | Query | Answers |
|---|---|---|
| R5a | `select c.oid::regclass, c.relrowsecurity, c.relforcerowsecurity, pg_get_userbyid(c.relowner) as owner from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' order by 1;` | RLS enabled/forced, and who owns each table |
| R5b | `select c.relname, p.polname, p.polcmd, p.polpermissive, coalesce((select string_agg(r.rolname, ',') from pg_roles r where r.oid = any(p.polroles)), 'PUBLIC') as roles, pg_get_expr(p.polqual, p.polrelid) as using_expr, pg_get_expr(p.polwithcheck, p.polrelid) as with_check from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' order by 1,2;` | **Text** of each policy — still not *behaviour* (`[SRC]` `classify.sql:30-33`) |
| R5c | `select table_schema, table_name, column_name, privilege_type, grantee from information_schema.column_privileges where table_schema = 'public' and table_name in ('tracked_wallets','wallet_activity') order by 1,2,4,5;` | Column-scoped grants — decisive for the proposed checkpoint `UPDATE` scope (§4.2) and for confirming append-only (F5) |
| R5d | `select c.oid::regclass, c.relacl, c.relowner::regrole from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r';` | Raw ACL including `PUBLIC` entries and grant-option bits |

### 8.6 R6 — Migration state

| # | Check | Answers |
|---|---|---|
| R6a | The repository's classifier, **if** an authorized environment exists: `scripts/staging/lib/classify.sql` emits exactly one row (`S1`/`S2`/`S3`/`S4`). `[SRC]` states its statements are all `SELECT` **and** that it "HAS NEVER BEEN EXECUTED" (`classify.sql:8-13`) — so its output must not be treated as authoritative on its own |
| R6b | `select to_regclass('public.wallet_activity') as wallet_activity, to_regclass('public.tracked_wallets') as tracked_wallets, to_regprocedure('public.wallet_activity_set_owner()') as owner_trigger_fn, to_regprocedure('public.is_trusted_writer_session()') as trust_helper;` | Whether `0001`–`0005` are present **at all** |
| R6c | `select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'wallet_activity' and column_name = 'attempts';` | Whether `0002` landed |
| R6d | `select current_user, session_user, current_setting('role', true), current_setting('search_path');` | The migration execution identity context (R10) |
| R6e | `select c.relname, c.relkind from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r','v','m','p','S') order by 1;` | Whether **any** object exists that no migration in the repository creates — i.e. whether the deployed schema is the thing these documents describe at all. `[SRC]` `classify.sql:101-109` treats any such object as `S4` |

**Never infer migration state from `_journal.json`** — `[SRC]` `docs/wallet-activity-migration.md:150-169` records exactly this mistake; the journal is a repository artifact.

### 8.7 R7–R15 — Remaining runtime-dependent items

| ID | Question | Why the design cannot proceed without it |
|---|---|---|
| R7 | Can the candidate-selection window be expressed deterministically at the platform's invocation cadence, and can "stopped early" be expressed at the RPC boundary? | Whether §2.1 starves/over-selects, and whether §6.6 can avoid skipping unprocessed transactions |
| R8 | What scheduled-invocation mechanism exists, and does it authenticate with `LOVABLE_CRON_SECRET`? | `[SRC]` F14: the helper exists but nothing consumes it. **No mechanism is invented here** |
| R9 | Can a digest row be created / rotated / revoked **without a deploy**, and by whom? | Whether §3.4's revocation latency is real |
| R10 | Which identity runs migrations, and what are that identity's `ALTER DEFAULT PRIVILEGES` settings? | Whether §4.5's list produces the intended final state or is overridden |
| R11 | Is there any per-tenant or per-scheduler scoping concept in the schema? (Source says no.) | §§2, 7.4 — without it, RPC B can target any wallet if invoked |
| R12 | Is a `service_role` session reachable from a client request path on the deployed backend? | Whether M-B (§4.1) is categorically forbidden or merely discouraged |
| R13 | Which pooling mode fronts the database (transaction / statement / session), and are `SET ROLE`/`SET LOCAL` reset between requests? | §5.3; a statement-mode pooler would make claim-based techniques leak across requests |
| R14 | Can a worker read back a wallet's checkpoint and newest activity rows after an ambiguous timeout? | §6.7's only safe resolution path |
| R15 | Does the deployed PostgREST resolve the proposed signatures unambiguously (no overload surprises on `integer`, `text`, `jsonb`)? | §2 preamble; interface shape |

---

## 9. Section 8 — Verdict

### **BLOCKED BY MISSING EVIDENCE**

Not **SAFE TO PROTOTYPE** — several *preconditions of safety* are unproven, not merely unverified details. Not **NEEDS REDESIGN** — the core design (a `session_user`-trusted, non-API, non-login writer committing one wallet atomically with an expected-checkpoint echo) contradicts no **source-confirmed** fact; it depends on facts nobody has measured.

The blocking items, each of which changes the answer if it comes back unfavourable:

| # | Unknown | What it decides |
|---|---|---|
| 1 | **Deployed `auth.uid()` body** (R1) | The entire §5 owner-context analysis |
| 2 | **Deployed trigger + trust predicate bodies** (R4) | Whether the trusted branch exists at all, and whether it is the `0005` version or an earlier one. The deployment is documented as having *lacked* `wallet_activity` at one point (`[SRC]` `docs/wallet-activity-migration.md:17-40`) |
| 3 | **API-exposed schema list** (R3) | Whether §3.2's private-schema assumption holds |
| 4 | **Memberships + default privileges** (R2, R10) | `[SRC]` F4 and `[SRC]` `classify.sql:713-718` both say a direct-grant check is not a boundary |
| 5 | **Provisioning path** (R8, R9) | The repository has a cron auth helper that nothing calls; inventing a flow would violate the document's own constraints |
| 6 | **Pooling semantics** (R13) | What makes any claim-based approach undecidable on evidence alone |

### 9.1 What would move this forward (explicitly **not** an implementation plan)

- R1–R6 executed **read-only** against an **authorized** environment. Staging does not exist (`[SRC]` F17), so even gathering this evidence requires authorization outside this task.
- Then a re-assessment of whether M-A's trusted trigger branch is reachable only by the scheduler.
- **No prototype before that** — a prototype would have to *guess* every item above.

---

## 10. Claim register

### 10.1 Source-confirmed facts
F1–F22 (§1). Nothing in this document overrides them.

### 10.2 Design proposals (unapproved, reversible)
| ID | Proposal | Section |
|---|---|---|
| P1 | Two RPCs with no identity/owner/address/new-checkpoint arguments | §2.0–§2.3 |
| P2 | `p_limit` clamped server-side; row bound ≤ 50 | §2.1, §6.4 |
| P3 | `p_expected_checkpoint` as a concurrency token only, never authority | §2.2, §6.3 |
| P4 | 256-bit CSPRNG capability, SHA-256 digest, private-schema storage, per-request constant-time lookup | §3.1–§3.2 |
| P5 | Digest CRUD by a **non-SQL** provisioning step, never in migrations | §3.3 |
| P6 | Expiry required (≤ 90 d), 2-secret rotation (≤ 24 h), revocation by row update | §3.4–§3.5 |
| P7 | M-A: closed non-login writer role whose grants are exactly §4.2 | §4.1–§4.8 |
| P8 | **No** claim manipulation | §5.2 |
| P9 | `FOR UPDATE` → pause/stale/format validation → bounded payload → `DO NOTHING` insert → checkpoint from committed rows | §6.1–§6.8 |
| P10 | Idempotent retry + read-back as the only ambiguity resolution | §6.7 |

### 10.3 Runtime-dependent assumptions (none answered here)
R1–R15 (§8), plus every **▣** row in §7.

### 10.4 Deliberately **not** asserted
- That `0001`–`0005` are applied on the deployed backend.
- That any role besides `anon`, `authenticated`, `service_role`, `authenticator` exists.
- That the proposed RPC names can be created conflict-free, or that PostgREST exposes them as intended.
- That the proposed privilege statements produce the intended final state.
- That any SQL sketch above is syntactically or semantically correct — they are **interface descriptions**, never parsed by a database.





