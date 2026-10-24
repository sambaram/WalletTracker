# CADELYT staging migration safety scripts

Local tooling that makes the [staging migration runbook](../../docs/staging-migration-runbook.md)
**enforceable** rather than advisory. Nothing here has been run against a
database; the scripts are exercised by `tests.sh` using stubs only.

## Files

| File | Purpose |
|---|---|
| `migrate.sh` | Fail-closed migration driver. Gates identity, classifies state, and applies **only** the state-derived gap. |
| `cleanup_rehearsal.sh` | Guarded drop of the rehearsal database. Re-verifies the host:port **and dbname** allow-lists immediately before the drop, and refuses when the staging host equals the host of a production variable (same guard as `migrate.sh`). |
| `lib/svcfile.sh` | **Shared, fail-closed pg service-file validator** (deny-by-default key policy, duplicate/emptiness refusal, absolute/symlink-free/permission-checked path, `PG*` purge helpers). Sourced by both scripts so the destructive path cannot have a weaker boundary. |
| `lib/classify.sql` | Read-only, machine-readable state classifier. Emits exactly one value: `S1` \| `S2` \| `S3` \| `S4`. **Never executed — see the classifier verification gate.** |
| `lib/classify-staticcheck.sh` | STATIC structural lint for `classify.sql` (parentheses, single statement, read-only contract, CTE/flag cross-references). Proves no SQL semantics. |
| `tests.sh` | Local stub-only test suite. Never invokes `psql`/`pg_dump`/`pg_restore`; the stub records its argv so the tests assert what the **real** script passed. |
| `lib/reader-tests.sh` | **Fast unit harness** for the service-file readers (`svc_path`, `svc_name`, `svc_scan`, `svc_key_once`, `svc_values`, `svc_key_declared`). It sources the library and calls the functions directly, so it finishes in a few seconds rather than the minutes a full suite run costs. It exists so a mutation to a single reader clause can actually be run: at full-suite cost such a check was too slow to perform, which is how a clause ends up unverified. `mutation-check.sh` uses it for reader-layer mutations. |
| `mutation-check.sh` | Proves `tests.sh` can fail: breaks one guard in a disposable mini-repo copy and requires the suite to go red. Reader-layer mutations run the fast harness instead, so they are cheap enough to run on every change. Copies only; repository files are never modified. |

## State gate (C1/C2)

`migrate.sh` refuses to run unless the classifier returns a verified state, and
the **gap is derived from that state — not from a comment or the operator's
intent**:

| State | Meaning | Action |
|---|---|---|
| **S1** | Clean target; Supabase prerequisites verified; zero expected objects | apply `0000` → `0005` |
| **S2** | Baseline `0000` verified complete (tables, columns, constraints, indexes, policies, functions, triggers); no `0001`+ objects | apply `0001` → `0005` |
| **S3** | Everything present and correct | apply nothing; exit 0 |
| **S4** | Partial, contradictory, unexpected, or unverifiable | **STOP — every path refused** |

Hard refusals: `S2` + start-at-`0000`, and `S1` + start-at-`0001`.
An optional `CADELYT_EXPECT_START` is cross-checked against the derived start; a
mismatch is a hard error.

The classifier inspects **all** required objects and security properties —
including `pg_constraint` (constraints), `pg_indexes` (indexes), policies,
triggers, function `search_path`, ownership/ACL, and the `0003`–`0005` privilege
properties. It does **not** infer anything from `drizzle/migrations/meta/_journal.json`,
which is a repository artifact and says nothing about a live database.

## Classifier verification gate (default CLOSED)

`lib/classify.sql` has **never been executed against a real PostgreSQL**. Its
correctness cannot be established by reading it, so applying a migration on the
strength of an unverified classifier is exactly what this gate prevents.

The **apply** path therefore requires independent evidence that *this exact
revision* of the classifier ran against a real server:

| Variable | Meaning |
|---|---|
| `CADELYT_CLASSIFIER_VERIFIED_SHA256` | SHA-256 of the classifier file **in use** |
| `CADELYT_CLASSIFIER_VERIFIED_PG` | observed `server_version` of that run (e.g. `15.19`) |
| `CADELYT_CLASSIFIER_VERIFIED_AT` | `YYYY-MM-DD` of that run |
| `CADELYT_CLASSIFIER_VERIFIED_BY` | operator / CI identity of that run |

Properties of the gate:

- It **cannot be satisfied by setting a variable to `true`**: the value must be
  the SHA-256 of the classifier byte-for-byte, so **any later edit re-closes it
  automatically**.
- It applies to **S1, S2 and S3 alike** — there is no exception for the "clean
  target" case.
- It guards only the **apply** path. `--dry-run` writes nothing and is the
  sanctioned way to *obtain* the evidence; requiring it there would make
  verification impossible.
- If no `sha256sum`/`shasum`/`openssl` is available it **fails closed**.

Static structural lint (`lib/classify-staticcheck.sh`) runs in `tests.sh` and
checks balanced parentheses, exactly one statement, the read-only contract,
resolvable CTE names, unique CTE names, resolvable `<cte>.<flag>` references, the
absence of dollar-quoting and block comments (which would invalidate its own
stripping assumptions), and paired quote characters. It **cannot** prove
PostgreSQL syntax or catalogue behaviour, and is not a substitute for the gate
above.

## Connection boundary — service file is treated as hostile input

A pg service file is an **input to the connection**, not a settings file: every
key in the selected section is a connection parameter, and some of them can
change the target, the authentication, TLS verification or the session with **no
`PG*` variable involved**. Purging the environment is therefore not sufficient,
because it says nothing about what the file injects.

Both scripts validate the service file through one shared implementation
(`lib/svcfile.sh`), so the **destructive** path can never have a weaker boundary
than the migration driver. The policy is **deny by default**:

| Key | Verdict | Why |
|---|---|---|
| `host` `port` `dbname` `user` `sslmode` | **required** | validated by value, single-valued, strict charset; `sslmode` must be `require`/`verify-ca`/`verify-full` |
| `application_name`, `connect_timeout`, `tcp_user_timeout`, `keepalives`, `keepalives_idle`, `keepalives_interval`, `keepalives_count` | **tolerated** | cannot change the target, identity, TLS policy or session |
| `options` | **REFUSED** | session-parameter injection: a startup-packet options string that can set GUCs such as `-c role=service_role`. Refused **unconditionally** — there is no validated need for it here |
| `passfile` / `pgpassfile` | **REFUSED** | redirects the credential file to a path the script cannot validate |
| `sslkey` `sslcert` `sslrootcert` `sslcrl` `sslcrldir` `sslsni` `sslpassword` `sslcertmode` `requirepeer` `requiressl` `gssencmode` | **REFUSED** | injects TLS/auth material or a transport mode past the pinned `sslmode` |
| `hostaddr` `host`-aliases `target_session_attrs` `load_balance_hosts` `service` `servicefile` `replication` | **REFUSED** | redirects which server answers, or re-enters service resolution with a file never read |
| **anything else** | **REFUSED by name** | an unrecognised key is assumed hostile, never ignored. This is what stops a libpq variable added by a future release from silently becoming accepted |

Other enforced properties:

- **No key may be duplicated** (in the section, or declared more than once
  anywhere in the file): the script would read one occurrence while the client
  might use another, and duplicate precedence is **not established** here.
- A **present-but-empty** required key is refused, and is reported differently
  from an absent key.
- `PGSERVICEFILE` must be an **absolute** path to a regular file that is **not a
  symlink**, is **owned by the invoking user** and is **not group/other
  writable**. The resolved path is re-exported and handed to the client, so the
  file that was validated is the file the client is told to read.
- The validated file is **re-checked immediately before every client invocation**
  (inode:size:mtime). The service file is read once, at connect time, so a swap
  between validation and connect would otherwise let the script validate one
  target while the client connects to another — for `cleanup_rehearsal.sh` that
  means dropping on an unvalidated host. A change, or an inability to check,
  aborts the run before the client is spawned.
- The inherited `PG*` namespace is **purged deny-by-default** except
  `PGPASSWORD`/`PGPASSFILE`, on **every** client invocation.

### Confidence levels — read this before trusting the above

- **PROVEN (static + database-free tests):** the key policy, duplicate and
  emptiness refusals, the path/symlink/permission guards, the `PG*` purge, and
  that the values validated are the values interpolated into the connection
  string.
- **NOT PROVEN (UNVERIFIED — requires a real PostgreSQL):** what a service-file
  `options` key would actually do if it reached libpq, and what duplicate-key
  precedence libpq applies. Neither needs to be known for safety, because both
  are **refused** rather than resolved; if the behaviour were ever established,
  `options` would still require a rigorously justified need plus explicit
  validation before it could be allowed.
- **Not settled by this tooling:** whether libpq's internal precedence lets an
  inherited variable override an explicitly-stated one. The design does not rely
  on it — the environment is purged and every keyword is stated in argv.

**Do not treat an allow-list match as proof that the connection went where the
allow-list says.** Verify target identity from *inside* the session (runbook
§2a.3) on the first authorized run.

## Identity gate

`migrate.sh` requires **all** of the following. Any absence is a STOP:

- `CADELYT_STAGING_PG_SERVICE` — a pg **service name** (a URL is rejected).
- `PGSERVICEFILE` — must exist.
- `CADELYT_STAGING_ALLOWED_HOSTS` — comma-separated `host:port` allow-list; the
  service's host:port must be an **exact** member.
- `CADELYT_STAGING_ALLOWED_DBNAMS` — comma-separated **database name** allow-list;
  the service's `dbname` must be an **exact** member. `host:port` alone cannot
  identify a database: two databases in the same cluster are indistinguishable
  by host and port, so without this a mis-set `dbname` would pass every gate and
  the migration would land on the wrong database.
- The target **host** must not equal the host of `LOVABLE_DB_MIGRATION_URL` or
  `SUPABASE_URL`. The host is parsed out of each URL and compared; comparing a
  `host:port` string to a whole URL can never match, so that form would be inert.

**No fallback** to any production variable exists. No real hostnames or project
ids are embedded anywhere.

## Credentials

Connections use `service=<name>` with `PGSERVICEFILE`/`PGPASSFILE` (mode `600`),
so no password-bearing URL ever reaches `argv`/`ps`. The scripts print no
connection strings.

## Line endings (H1)

These scripts are **LF-only**. `.gitattributes` at the repo root enforces `eol=lf`
for `*.sh` and `scripts/staging/**` (narrow scope, documented there).

**Verified limitation:** bash parses a whole file before executing it, so a
CRLF-contaminated copy can fail with a parse error *before* the in-file CRLF
check runs. The guard therefore always exits non-zero for CRLF, but cannot
guarantee a friendly message. A CRLF copy must be treated as broken. `tests.sh`
asserts both that CRLF is refused and that the committed files are LF-only.

## Usage

```bash
# Review only — performs every gate, writes nothing. Requires staging identity;
# does NOT require the classifier verification evidence (it cannot write).
bash scripts/staging/migrate.sh --dry-run

# Local tests (stubs only; no database).
bash scripts/staging/tests.sh

# Prove the tests can fail (mutates disposable copies only; no database).
bash scripts/staging/mutation-check.sh

# Static structure lint for the classifier (no database, no SQL semantics).
bash scripts/staging/lib/classify-staticcheck.sh
```

Real application requires the runbook's authorization gates, including the
verified backup + restore rehearsal. `--dry-run` is the only form safe to run
without those approvals.

## Documented deviations from the runbook

- **The manual security-test harness uses `ON_ERROR_STOP=0`** so that a failing
  assertion is *observed* rather than aborting the run. `migrate.sh` uses
  `ON_ERROR_STOP=1` because a migration must abort on the first error.
- **Transaction compatibility** (`--single-transaction` per file) is a **static
  inspection** of the six migration files, **NOT EXECUTED**.
- **The drift detector scope (UPDATED).** `classify.sql` now detects extra
  **tables, relations of other kinds, columns, constraints, indexes, policies,
  triggers, functions and per-role/PUBLIC privileges**. Sequences, views and
  types are caught by kind, not by name. Extra constraints/indexes/policies/
  triggers/functions/columns now force **S4 by design**; if a real environment
  legitimately contains such objects (for example Supabase infrastructure
  functions that are neither extension members nor event-trigger functions), the
  remedy is an explicitly reviewed exclusion - never a weaker count-based check.

## Status

No migration has been applied and no restore rehearsal has been performed. The
local stub tests cover the gates; they do not prove database behaviour.

`bash scripts/staging/tests.sh` → **246 passed, 0 failed, 3 skipped** (stub-only), ~283 s.
`bash scripts/staging/lib/reader-tests.sh` → **45 passed, 0 failed** (fast unit harness), ~12 s.

The 3 skips are checks whose **precondition cannot be created on this platform**
(Windows/Git-bash: `ln -s` copies instead of linking, POSIX mode bits are not
honoured, and a minimal `PATH` cannot be built from symlinks). They are counted
and printed as `SKIP`, never as passes, and the summary says so explicitly. On
Linux/macOS they run and must pass.

## Mutation verdicts, by verification method

`bash scripts/staging/mutation-check.sh` proves the tests can fail: each guard is
broken in a disposable copy, and the relevant target must go red. A guard is
disabled the way that actually removes its authority — the clause is made to
**accept** (`: ;;`) — not merely renamed, since a renamed key falls through to the
`*)` catch-all and is still refused.

Each mutation is checked by the cheapest target that can *faithfully* observe it:

| Verdict | Meaning |
|---|---|
| **DETECTED (fast)** | `lib/reader-tests.sh` went red. The guard decides an outcome and the harness can see it in isolation. |
| **DETECTED (full)** | `tests.sh` went red. The guard needs the end-to-end client path (stub argv, gate ordering, apply/abort behaviour). |
| **EXPECTED-REDUNDANT** | Removing the guard leaves the tests **green**, because an independent check already covers the same input. Recorded as redundancy, **not** as coverage and **not** as a gap. |
| **BROKEN** | The mutation failed to apply or produced a syntax error. Never counted as a detection. |

### Detected by the fast harness

| Guard removed | Protects |
|---|---|
| `duplicate-service-key-scan` | `svc_scan`'s `MULT:` marker (one of the two duplicate layers) |
| `duplicate-service-key-once` | `svc_key_once`'s own duplicate refusal (the other layer) |
| `svc-values-presence` | present-but-empty vs absent (`SVC_ONE` vs `SVC_NONE`) |
| `svc-unknown-denied` | deny-by-default for unrecognised keys |
| `svc-tls-keys-refused` | TLS material not injected by the service file |
| `svc-hostaddr-refused` | address cannot bypass the allow-listed host |
| `svc-absolute-path-guard` | `PGSERVICEFILE` must be an absolute path |

### Detected by the full suite

`dbname-allow-list`, `classifier-error-guard`, `production-host-guard`,
`single-transaction`, `dry-run-short-circuit`, `cleanup-dbname-guard`,
`classifier-gate-removed`, `classifier-hash-ignored`, `classifier-error-as-S1`,
`svc-toctou-recheck-on`, `svc-toctou-recheck-call`, `svc-lib-load-fails-closed`,
`lint-flagcheck-off`, `cleanup-production-host`.

### Expected-redundant (measured, not assumed)

| Guard removed | Why it changes no verdict |
|---|---|
| `svc-empty-key-refused` | an empty value is also rejected by the **charset** check (`*[!A-Za-z0-9.:_-]*` matches `""`), so the file is refused either way |
| `svc-options-early-grep` | for **every** shape of `options=` (plain, indented, tab-indented) another layer already refuses it: the policy clause for a parsed key, `svc_key_once`'s indented-line refusal for an indented one |
| `svc-options-clause` | **unreachable as a decider**: any key named `options`/`OPTIONS`/`OpTiOnS` is caught by the whole-file `optcnt` grep, which runs *before* `svc_scan`, so the clause can never fire first |

These three are independent layers kept deliberately. A mutation test can only
observe a guard that **decides** an outcome; these cannot decide one, so they are
reported honestly rather than dressed up as coverage. If a future change ever
makes one of them decisive, `mutation-check.sh` prints
`CLASSIFICATION STALE` instead of silently passing.

> Note: the earlier comment in `svcfile.sh` claimed an `options=` line is refused
> "even when commented". It is not, and should not be: `#` is not `[[:space:]]`
> and a comment is not a libpq key, so refusing it would break any service file
> that documents the option. The comment has been corrected and the **ACCEPTED**
> case is now asserted, so the boundary is pinned in both directions.

**`--dry-run` still opens a database connection.** It runs every gate — including
`lib/classify.sql` through `psql` — so it is a `[STAGING]` action, not an offline
review. It performs no writes, but it does contact the target. `[LOCAL]` means
reading repository files only.

What those assertions do and **not** establish:

- They exercise the **real** `migrate.sh` / `cleanup_rehearsal.sh` with a stub
  `psql` that records its argv. They assert the exact files, flags, ordering and
  count of `psql` calls — including that `--dry-run` hands **no** migration file
  to `psql` (also under repeated/conflicting arguments), that an apply aborts on
  the first *and* on a later failing file, and that a closed verification gate
  applies nothing.
- They assert the service-file **key policy** end to end *and* as direct unit
  tests of the policy function, so each clause has coverage of its own (an
  end-to-end refusal can be produced by an earlier layer, which would leave a
  mutated clause undetected).
- They assert the **TOCTOU** guard fires when the service file is swapped between
  validation and connect, in the mode where a second client call exists (apply),
  and that no migration reaches the client after the change is detected.
- They assert the verification evidence is bound to the classifier **bytes**: a
  recorded digest is rejected once the classifier is edited or a different
  classifier path is used, and accepted again when it is restored.
- They assert the gate **fails closed when no hash utility exists** (verified by
  running with a `PATH` that contains no `sha256sum`/`shasum`/`openssl`), and
  that the refusal names that reason.
- They assert an inherited `DRY_RUN` cannot change the mode in either direction.
- They are **mutation-checked** by `mutation-check.sh`. Breaking any of these
  turns the suite red: the dbname allow-list, the classifier-error guard, the
  production-host guard (both scripts), `--single-transaction`, the `--dry-run`
  short-circuit, the cleanup dbname guard, the duplicate-service-key guard, the
  classifier verification gate, the digest comparison, and the linter's flag
  cross-check. A test that cannot fail is not coverage.
- They do **not** execute `lib/classify.sql` against PostgreSQL. Its runtime
  correctness is **UNVERIFIED**, and the apply path is gated closed until it is
  executed and recorded.
- They do **not** prove the gates behave identically on Supabase Cloud, and they
  do **not** settle whether the inherited `PG*` environment can redirect a
  connection (see the residual above).

### Classifier limitations (static analysis — NOT runtime-verified)

The classifier now inspects function **bodies** (normalised text fingerprints
with markers and anti-markers), exact constraint/index/trigger inventories,
policy predicates and role lists, and privileges via
`has_table_privilege()`/`has_function_privilege()` plus raw `relacl`/`proacl`.
It still does **not** verify:

- **RLS behaviour.** Only policy presence, `cmd`, role list and predicate text
  are asserted. Whether a policy actually denies a row needs runtime testing.
- **Role membership topology.** Because the privilege calls compute *effective*
  privileges, an inheriting role is *detected*, but the reason is not reported.
  `authenticator` is only checked for **direct** grants; privileges it inherits
  by membership are deliberately not asserted, because migration `0004` states
  that "grant-based gating alone is therefore NOT a sufficient boundary" and
  binds trust to `session_user` instead.
- **`auth.uid()` semantics.** Only existence, schema and arity are checked; its
  JWT behaviour is a Supabase-platform property.
- Function-body fingerprints are **marker-based**, not semantic equality: a
  rewrite that preserves every marker and anti-marker would pass.
- PostgREST exposure / schema-cache readiness remain **out of scope**.

### Previously reported weaknesses, now addressed

These were static findings against the earlier classifier and are fixed (each is
now an explicit catalogue assertion rather than a count):

| Was | Now |
|---|---|
| `information_schema.role_table_grants` is visibility-filtered, so `count(...) = 0` could pass spuriously | `has_table_privilege()`/`has_function_privilege()` (effective privilege) + raw `relacl`/`proacl` for direct and PUBLIC grants |
| `has_function_privilege()` returns TRUE for a **superuser** owner regardless of ACL, so `0005`'s grant could not actually be verified | `fn_owner_acl` inspects the ACL itself (owner identity, explicit `X` entry, or PUBLIC entry) — not satisfiable by superuser bypass |
| Function **bodies** were never inspected | `fx` compares normalised bodies against markers **and** anti-markers |
| `i0000 >= 4` accepted an incomplete index inventory | every expected index name is required by identity, plus a shape check on the auto-named 0000 index |
| Extra constraints/indexes/policies/triggers/columns/per-role grants escaped detection | exact-set checks for all of them, plus relation-kind and overload detection |
