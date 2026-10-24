# CADELYT - Minimal classifier extension plan for `alert_events`

**Decision: NO-GO for implementation in this task. The extension is feasible and narrow, but it is a gate change and must be a separate, reviewed task.**

This document is a **plan only**. No file was edited, no migration created, no database contacted, `classify.sql` is byte-identical, and the classifier gate remains **CLOSED**.

Line references are exact for the current working tree (`classify.sql`, 959 lines).

---

## 0. The finding that shapes every answer

The classifier already has the right *shape* for a per-migration extension:

- Column, constraint, index, policy and trigger expectations are **data tables** (`col_want`, `con_want`/`fk_want`/`uq_want`, `idx_want`, `pol_want`, `trg_want`), and their "bad" CTEs are generic over those tables.
- Migration completeness is a **flag per migration** (`m0`..`m5`, 840-884) ANDed into the `S3` verdict (955-957).
- Drift is **all-or-nothing** across nine dimensions ANDed into `drift_ok` (939-946); any failure forces `S4` (951).

The problem is not the shape: **six of the nine drift dimensions enumerate the four tables by literal name**, so a new table is invisible to them, and the one dimension that does see it (`no_extra_tables`, 101-104) calls it drift. Extending means changing those literals as one coordinated set - **not** redesigning the classifier. That is what keeps the review small.

---

## 1. Exact assertions and drift dimensions to extend

| Dimension | Lines | Change? | Exact change |
|---|---|---|---|
| `tbl.no_extra_tables` | 101-104 | **YES (allow-list)** | add `'alert_events'` to `not in (...)`. Without this nothing else matters |
| `tbl.no_extra_kinds` | 108-109 | No | global over `public`; already catches a sequence/view/matview/partitioned object. **It also forbids sequences**, so `alert_events.id` must use `gen_random_uuid()` like `0000`/`0001`, or this fires |
| `col.no_extra_cols` | 206-217 (scope 212) | **YES** | add `'alert_events'` to `c.relname in (...)`, and its columns to `col_want` (114-159) |
| `con.no_extra_con` | 329-333 | **YES** | add `to_regclass('public.alert_events')` **and** its constraints to `con_want` (238-256) |
| `idx.no_extra_idx` | 376-382 (scope 381) | **YES** | add `'alert_events'` to `tc.relname in (...)`, and its indexes to `idx_want` (339-352) |
| `pol.no_extra_pol`, `no_true_qual`, `pol_qual_ident_ok` | 448-450, 452-454, 456-459 | **YES (one line)** | add `'alert_events'` to `tc.relname in (...)` at **428** (this single line feeds all three), and its policies to `pol_want` (402-412) |
| `trg.no_extra_trg` | 591-596 (scope 595) | **YES** | add `'alert_events'` to `c.relname in (...)`, and its trigger to `trg_want` (564-569) |
| `fn.no_extra_fn`, `fn.no_overloads` | 541-556 | No, **if** the trigger function is added to the expectations | otherwise the new function is flagged as extra. Add to `fn_attr_want` (479-488) + `fn_path_want` (502-511) |
| privileges | `tbl_priv_want` 607-646 | **YES (data only)** | add `alert_events` rows. `tbl_public_bad` (705-712) and `authenticator_direct_bad` (719-726) are global over `public` and so **already apply** - no change needed |

### 1.1 New expectations the table requires

| Expectation | Add to | Why a reviewer should insist |
|---|---|---|
| exact columns (name/type/nullability) | `col_want` (114-159) | a renamed or retyped column otherwise passes (113) |
| `id` default `gen_random_uuid()`, `created_at` default `now()` | `col_def_bad` values (178-193) | stops a client choosing its own `created_at` |
| pkey, unique, two FKs | `con_want` (238-256) | name-only counting is explicitly rejected (236-237) |
| both FKs target the right table; `activity_id` cascades | `fk_want` (268-272) | a wrong target silently breaks the ownership/cascade model (266-267) |
| **unique on exactly `activity_id`** | `uq_want` (286-290) **needs a 1-column variant** | **the only structural widening.** `uq_bad` (291-309) hard-codes `indnatts = 2`/`indnkeyatts = 2`/`count(...) = 2`. Minimal fix: a `uk_want(t,idx,c1)` + `uk_bad` mirroring 286-309 with `= 1`. Additive, leaves `uq_bad` untouched |
| `select`,`insert` for `authenticated`; no UPDATE/DELETE; nothing for `anon` | `tbl_priv_want` (607-646) | the append-only contract; precedent at 620-645 |
| `own alerts select` (r) / `own alerts insert` (a) | `pol_want` (402-412) | plus an append-only flag mirroring `append_only` (444-446) scoped to `alert_events` |
| WITH CHECK names `auth.uid()` **and** `activity_id` | new flag beside `pol_insert_check_ok` (461-464) | the existing one hard-codes `own activity insert`/`wallet_id` |
| owner-deriving trigger, correct mask | `trg_want` (564-569) | state the mask constant, or it fails **closed** (562-563) |
| trigger fn signature + `search_path=pg_catalog` | `fn_attr_want` (479-488), `fn_path_want` (502-511) | an unpinned definer is a privilege-escalation surface (500-501) |
| trigger body markers (`activity_id`, `user_id`, `p0003`) | `fx` (796-838) | "a function with the right name is not proof" (782-787) |

### 1.2 An object that must be *locked*, not just added

`classify.sql:691-693` states a `NULL` `proacl` means default privileges, which include `PUBLIC`; `fn_public_bad` (694-703) therefore treats a function as PUBLIC-executable unless `proacl` is non-null. **A new trigger function must be explicitly revoked**, or the check fails closed after the migration - a predictable first-run `S4`.

---

## 2. How the expected-state matrix should represent `alert_events`

### 2.1 The `S1`/`S2` boundary (the risky part)

Presence probes drive `S1`/`S2` and are **deliberately weaker** than completeness flags (886-888):

| Probe | Lines | Meaning |
|---|---|---|
| `any_0000` | 926-927 | any `0000` artifact |
| `any_0001plus` | 928-930 | any `0001+` artifact, including **`wallet_activity` itself** |

Verdict logic (948-959): `S1` = no `0000` artifact **and** no `0001+` artifact; `S2` = `m0` complete **and** no `0001+` artifact.

**Consequence:** `0006` is neither probed nor counted. A database with `0000`-`0005` applied **and** `alert_events` present still classifies `S3` (correct) - but a database with a **half-created** `alert_events` *also* classifies `S3`. A partial `0006` would be reported as fully migrated: exactly the fail-open the contract (15-24) forbids.

**Recommended representation (additive):**

1. New CTE `p0006_artifacts` beside 902-924, probing `to_regclass('public.alert_events')` and its trigger function.
2. `any_0006` by analogy to 926-930, then a **new verdict branch** before the final `else 'S4'`:
   - `when m0..m5 complete and not any_0006 then 'S5'` - new state meaning "`0000`-`0005` complete, `0006` absent";
   - `when m0..m6 complete then 'S3'` - `S3` redefined as "all applied".
3. `S1`/`S2` are unchanged, because a later migration cannot exist in either.

> **This changes what `S3` means and adds a state**, so it touches `migrate.sh`'s contract, not only the SQL. If a new state is unacceptable, the fallback is to keep `S3` = "`0000`-`0005` complete" and treat `alert_events` presence as an *optional refinement* (`S3` either way). That preserves every existing verdict but **cannot detect a half-applied `0006`** - a fail-safe-but-blind trade-off that must be an explicit reviewer decision, not an implementation accident.

### 2.2 Matrix document

Add one section modelled on the `0005` block (204-215):

- a "`0006` - `alert_events`" block: table, 6 columns with type/nullability, 2 defaults, pkey + unique + 2 FKs, the unique-on-`activity_id` shape, 1-2 policies, 1 trigger with mask, 1 function with `search_path=pg_catalog` and body markers, and privilege rows;
- a before/after table:

| Object | Before `0006` | After `0006` |
|---|---|---|
| `public.alert_events` | absent | present, RLS enabled |
| unique index on `activity_id` | absent | present, exactly 1 key column |
| alert trigger + function | absent | present, `search_path=pg_catalog`, `proacl` non-null |
| expected verdict | `S5` (new) or `S3` (fallback) | `S3` |

- an entry in **"Expected failure modes on the FIRST real run"** (237-254), which exists so a first-run `S4` is not mistaken for a broken target.

---

## 3. Regression tests that prove silent skipping is impossible

**Existing gap first.** `scripts/staging/tests.sh` exercises the classifier **only through a stub** (`STUB_STATE`, 60-62, 80-85; sections 14-15 at 389-438). Section 16 (440) runs `classify-staticcheck.sh`, which checks *structure* (balanced parentheses, one statement, no DDL, CTE references, final projection) and explicitly cannot prove catalog behaviour (5-9). **No test today feeds a catalog state to the classifier and asserts the verdict.** An extension must not be approved on stub coverage alone.

### Tier A - static, no database, runnable today

| # | Case | Why it matters |
|---|---|---|
| A1 | every new `*_want` CTE is consumed by a `<cte>.<flag>` reference | rule 6 (123-133) already fails an **unused** CTE, so a half-wired `uk_want` is caught |
| A2 | `alert_events` appears in **every** scope list that contains `wallet_activity` (212, 331-332, 381, 428, 595) | **a dimension left un-extended is exactly the silent-skip bug** |
| A3 | final projection still `end as state;` | rule 5 (116-120) |
| A4 | any new state token is **explicitly** accepted by `migrate.sh:408-410` | that `case` silently maps an unknown token to `S4`, so a new state must be added deliberately |

### Tier B - catalog behaviour (authorized disposable database; **not** for this review)

| # | Fixture | Expected | Proves |
|---|---|---|---|
| B1 | `0000`-`0005` complete, no `alert_events` | `S5` (or `S3` under the fallback) | new branch is reachable, not dead code |
| B2 | B1 + `alert_events` complete | `S3` | happy path |
| B3 | B2 minus the unique index on `activity_id` | `S4` | the dedupe contract is asserted, not assumed |
| B4 | B2 with the unique reduced to 2 columns (`wallet_id, activity_id`) | `S4` | the 1-column shape check discriminates |
| B5 | B2 + an extra column | `S4` | `no_extra_cols` covers the new table |
| B6 | B2 + an extra CHECK/FK | `S4` | `no_extra_con` covers it |
| B7 | B2 + an extra policy | `S4` | `pol_actual` scope (428) covers it |
| B8 | B2 + an extra trigger | `S4` | `no_extra_trg` scope (595) covers it |
| B9 | B2 with the trigger function's `search_path` unpinned | `S4` | `fn_path_bad` is reached with the new signature |
| B10 | B2 with `UPDATE` granted to `authenticated` on `alert_events` | `S4` | append-only asserted, mirroring 644 |
| B11 | B2 + a PUBLIC `SELECT` on `alert_events` | `S4` | `tbl_public_bad` (705-712) applies with **no code change** |
| B12 | B2 with the table renamed to `alert_event` | `S4` | a typo cannot pass by creating "some table" |
| B13 | `0000`-`0005` complete, no `alert_events`, plus a stray `public.foo` | `S4` | the allow-list was not widened to "any table" |

**Residual risk, stated not hidden:** B3-B13 need a real PostgreSQL. Until they exist, behavioural correctness of the extension is a **hypothesis** - exactly what `classify.sql:8-13` already says of the whole file.

**Strongest offline guard:** a structural assertion that the table-name literals in the five scope lists equal the table set in `col_want`, so adding a table to one list without the others fails CI.

---

## 4. Migration-history and runtime assumptions to verify first

| # | Assumption | Blocking? | How to verify |
|---|---|---|---|
| H1 | `0006` is the correct next index | No (established) | `0000`-`0005` contiguous, `0005` highest |
| H2 | `0001`-`0005` are actually applied wherever `0006` would protect | **YES** | `_journal.json` lists only `0000` (`activity-table-contract.test.ts:92-117`); the deployed incident had no `wallet_activity` at all (`docs/wallet-activity-migration.md`). An alert table referencing `wallet_activity` cannot be applied where that table is absent |
| H3 | The classifier's SHA changes, so the apply gate **re-closes by itself** | **YES (process)** | `migrate.sh:377` refuses until `CADELYT_CLASSIFIER_VERIFIED_SHA256` matches the new file. Editing it closes the gate until re-verified (`tests.sh:412-424`) |
| H4 | A new state token is accepted by `migrate.sh` | **YES if §2.1's `S5` is adopted** | `migrate.sh:408-410` accepts `S1\|S2\|S3` only; `plan_for_state` (425-432) and `tests.sh:209-231` would need updating |
| H5 | `plan_for_state` includes `0006` in the `S1`/`S2` gap | **YES if adopted** | `migrate.sh:427-428` list `0000`-`0005` literally |
| H6 | `tests.sh` section 11 asserts the exact apply file list | **YES** | `tests.sh:346-373` - a new file changes those expectations |
| R1 | Deployed `auth.uid()` reads a verified JWT, not a settable GUC | **YES** | Unverified item R1 in `docs/scheduled-ingestion-rpc-contract.md` §8.1; all alert RLS rests on it |
| R2 | `auth.uid()` volatility is as assumed | **YES** | catalog read of `pg_proc.provolatile` |
| R3 | PostgREST exposes `public` and the new table | No for classification, **YES** for the app | deployed `db-schemas` config |
| R4 | `gen_random_uuid()` available with no sequence | **YES** | `no_extra_kinds` (108-109) forbids sequences; `0000`/`0001` already rely on this |
| R5 | Edited scripts stay LF and pass the static check | **YES** | `tests.sh:275-280`, `classify-staticcheck.sh` |

**Ordering constraint:** H3 means editing `classify.sql` **closes the gate until a new verification run**. Doing that edit and creating `0006` in one change leaves an unappliable migration behind a closed gate - correct by design, but it must be an accepted explicit state, not a surprise.

---

## 5. Can the extension stay narrow and preserve existing classifications?

**Yes - one caveat, one condition.**

| Existing verdict | Effect |
|---|---|
| `S1` (nothing present) | **Unchanged.** `alert_events` cannot exist when nothing else does; the allow-list only gains an entry, so a stray `public.foo` still forces `S4` |
| `S2` (`0000` complete, nothing else) | **Unchanged.** Probe list (928-930) is not extended for `0006` |
| `S3` (`0000`-`0005` complete) | **Changed by design** under §2.1 (becomes `S5` until `0006` is applied). **The one place an existing verdict is redefined** |
| `S4` (anything else) | **Unchanged and strictly stronger**: six dimensions gain a table, so more real drift is caught |

**Condition for narrowness:** every change is additive data or a scope literal, with **one** exception - the `uq_bad` 1-column limitation (§1.1), which needs a parallel `uk_want`/`uk_bad`. No existing predicate, threshold, or role list should be edited. If a review finds itself rewriting `uq_bad`'s `= 2` in place, the change has stopped being narrow.

**Offline-provable:** for the S1/S2/S4 paths the inputs are unchanged; the only delta is that `alert_events`-related objects now **fail** where they previously passed silently. Pass->fail can only move verdicts toward `S4`, so it can never open the gate.

---

## 6. Go / no-go

| Question | Answer |
|---|---|
| Feasible? | **Yes** - six allow-lists/scope literals, expectation rows, one 1-column unique helper, one presence probe + verdict branch |
| Narrow? | **Yes**, if additive-only and `uq_bad` is left intact |
| Does it weaken the classifier? | **No** - every change adds coverage or renames a state; none relaxes a check |
| Doable without a database? | The edit, yes. **Verification cannot** be - Tier B needs an authorized disposable database |
| Safe to implement **now**? | **NO-GO** |

**No-go reasons (each must be resolved by the next, separately reviewed task):**

1. It is a **gate change**: editing `classify.sql` re-closes the apply gate (H3), a process event needing explicit authorization.
2. It changes the meaning of **`S3`** and, if adopted, adds **`S5`**, reaching into `migrate.sh` and `tests.sh` (H4-H6).
3. **H2 is unresolved** - the sequence's application state is unknown, so `0006` has no verified baseline.
4. The behavioural tests that would justify the change (Tier B) **cannot run here** - no database contact is permitted.
5. `classify.sql` is, per its own header (8-13), a file whose runtime correctness was never established; extending it compounds an unverified artifact, which a reviewer must accept knowingly.

**If the reviewer approves a next task, the minimal order:**

1. H2 evidence (read-only inventory) - otherwise stop.
2. Additive edit to `classify.sql` (§1, §2.1) + `EXPECTED-STATE-MATRIX.md` (§2.2).
3. Extend `classify-staticcheck.sh` with case A2 (the offline silent-skip guard).
4. Only then create `0006`, whose DDL is already reviewed in `docs/alert-event-persistence.md` Appendix A.
5. Re-verify on an authorized database and record a new `CADELYT_CLASSIFIER_VERIFIED_SHA256`; the gate reopens only then.

**Stopping here as instructed.** No file outside this plan was modified, `classify.sql` is unchanged, and the gate remains CLOSED.
