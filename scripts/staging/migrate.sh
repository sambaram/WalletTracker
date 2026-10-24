#!/usr/bin/env bash
# ===========================================================================
# migrate.sh — FAIL-CLOSED staging migration driver
# ===========================================================================
# Applies drizzle/migrations/0000..0005 to a STAGING database, but ONLY after:
#   1. the staging identity gate passes (dedicated var + host:port AND dbname
#      allow-lists), and
#   2. an executable state classification yields S1 or S2 for the exact gap.
#
# It REFUSES to run:
#   * 0000 unless the verified state is S1
#   * 0001..0005 unless the verified state is S2
#   * anything at all when the state is S3 (already migrated) or S4 (unknown)
#
# DESIGN RULES
#   * No fallback to LOVABLE_DB_MIGRATION_URL or any production variable.
#   * No credential VALUE ever reaches argv: the connection is a pg service name
#     plus explicitly-stated target keywords derived from validated values, and
#     passwords come from PGPASSWORD/PGPASSFILE only.
#   * The inherited PostgreSQL environment is NEUTRALISED before any client runs
#     (see the connection boundary below). Deny-by-default over the `PG*`
#     namespace.
#   * CRLF is rejected before anything else (see below).
#   * `--dry-run` performs every gate and prints the plan without any write.
#   * Applying is additionally blocked while the state classifier remains
#     unverified (see the CLASSIFIER VERIFICATION GATE below). That gate is
#     default-CLOSED and has no S1/S2 exception.
#
# This script is LF-only by policy. See ../README.md.
#
# NOT EXECUTED against any database during authoring. See tests.sh, which
# exercises the gates with stubs only.
# ===========================================================================

# --- H1: CRLF check MUST be the first executable line ----------------------
# IMPORTANT LIMITATION (verified): bash parses the WHOLE file before executing
# it, so a CRLF-contaminated copy may fail at `set -euo pipefail<CR>` or at
# `for ... do<CR>` BEFORE this guard can run. This guard therefore catches the
# common case and always exits non-zero; it cannot guarantee a friendly message.
# The real defence is the committed LF-only representation plus the .gitattributes
# rule. A CRLF copy MUST be treated as broken, never as "probably fine".
if [ "$(head -c 4096 "$0" | tr -cd '\r' | wc -c)" -gt 0 ]; then
  echo "STOP: CRLF line endings detected in $0. Re-save as LF." >&2
  exit 1
fi

set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"
MIGRATION_DIR="$REPO_ROOT/drizzle/migrations"
CLASSIFY_SQL="$SCRIPT_DIR/lib/classify.sql"

DRY_RUN=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    -h|--help)
      cat <<'USAGE'
Usage: migrate.sh [--dry-run]

  --dry-run   Run every gate and print the plan. Performs NO writes.

Required environment (all fail-closed; unset/empty => STOP):
  CADELYT_STAGING_PG_SERVICE     pg service name for staging (never a URL)
  CADELYT_STAGING_ALLOWED_HOSTS  comma-separated host:port allow-list
  CADELYT_STAGING_ALLOWED_DBNAMS comma-separated dbname allow-list (host:port
                                 alone cannot identify a database)
  CADELYT_STAGING_ALLOWED_USERS  comma-separated db role allow-list (the role
                                 decides the migration's privileges)
  CADELYT_STAGING_ALLOWED_PROJECT (optional) expected project ref
  PGSERVICEFILE                  path to the pg service file

The service section must also pin:  host=  port=  dbname=  user=  sslmode=
  sslmode must be require, verify-ca or verify-full (TLS is never inherited and
  never left to a default). An inherited PG* environment is NEUTRALISED before
  any client runs; only PGPASSWORD/PGPASSFILE are passed through.

Required to APPLY (not required for --dry-run). The classifier has never been
executed, so its correctness cannot be established by inspection:
  CADELYT_CLASSIFIER_VERIFIED_SHA256  SHA-256 of the classifier file in use
  CADELYT_CLASSIFIER_VERIFIED_PG      observed server_version of that run
  CADELYT_CLASSIFIER_VERIFIED_AT      YYYY-MM-DD of that run
  CADELYT_CLASSIFIER_VERIFIED_BY      operator / CI identity of that run

Optional:
  CADELYT_PSQL                   psql binary (default: psql)   [tests stub this]
  CADELYT_EXPECT_START           assert the state-derived start file
USAGE
      exit 0 ;;
    *) echo "STOP: unknown argument '$arg' (use --dry-run or --help)"; exit 2 ;;
  esac
done

PSQL_BIN="${CADELYT_PSQL:-psql}"
CLASSIFY_BIN="${CADELYT_CLASSIFY:-$CLASSIFY_SQL}"

fail() { printf 'STOP: %s\n' "$*" >&2; exit 1; }
note() { printf '%s\n' "$*"; }

# ---------------------------------------------------------------------------
# Service-file validator (shared with cleanup_rehearsal.sh). It is sourced
# AFTER fail() because every refusal inside it goes through fail().
#
# `source` is used rather than `.` for one reason: when bash is given arguments
# it refuses to source with arguments at all (observed on bash 5.3.9 with
# `set -u`), and `source` reports that as a plain failure that `|| fail` can
# turn into a STOP. A missing or unreadable validator is a HARD STOP - the
# validation must never be silently skipped.
#
# The validator is NEVER trusted blind: svcfile_lib_ready() confirms that the
# exact function it promises actually exists in this shell.
# ---------------------------------------------------------------------------
# shellcheck source=lib/svcfile.sh
source "$SCRIPT_DIR/lib/svcfile.sh" \
  || fail "cannot load the service-file validator ($SCRIPT_DIR/lib/svcfile.sh). Refusing to run without it."
command -v svcfile_validate >/dev/null 2>&1 \
  || fail "the service-file validator loaded but does not define svcfile_validate(). Refusing to run without it."


# ---------------------------------------------------------------------------
# LF check for OTHER files (the script itself is checked at the top).
# ---------------------------------------------------------------------------
check_lf() {
  local f="$1"
  if LC_ALL=C grep -qU $'\r' "$f" 2>/dev/null; then
    fail "CRLF line endings detected in $f. Re-save as LF (see .gitattributes)."
  fi
}

# ---------------------------------------------------------------------------
# Read one key from the named pg service section.
#
# The implementation now lives in lib/svcfile.sh, SHARED with
# cleanup_rehearsal.sh. Two independent parsers would drift, and the destructive
# path having a weaker parser than the migration driver is exactly the failure a
# shared implementation prevents.
#
# Semantics are unchanged for callers:
#   * empty output => the key is absent (a present-but-EMPTY key is refused
#     separately by svcfile_validate(), which is the only reader that knows the
#     key is present);
#   * non-zero exit => the key appears more than once; the caller MUST treat
#     that as fatal. This script would otherwise validate the first occurrence
#     while libpq might use a different one, and duplicate-key precedence is NOT
#     established here, so the ambiguity is refused outright rather than guessed
#     at.
# ---------------------------------------------------------------------------
service_key() {
  local raw
  raw="$(svc_key_once "$1")" || return $?
  printf '%s' "${raw#1 }"
}

# ---------------------------------------------------------------------------
# CONNECTION BOUNDARY.
#
# Every client invocation goes through run_psql(), which
#   1. PURGES every inherited variable in the `PG*` namespace except an explicit
#      credential allow-list. The rule is a NAMESPACE match, so it is
#      deny-by-default: a libpq variable introduced by a future release is
#      neutralised without anyone having to extend a list here;
#   2. re-exports PGSERVICEFILE as the ABSOLUTE path this script validated, so
#      the file used for validation and the file the client is told to read are
#      provably the same one, and no other service file can be selected through
#      the environment;
#   3. STATES the intended target explicitly (host/port/dbname/user/sslmode) as
#      connection keywords taken from the values that were validated. The
#      redundancy with `service=` is deliberate: both sources are built from the
#      same validated values, so the target does not depend on knowing which
#      source libpq prefers.
#
# NOT ESTABLISHED HERE (requires runtime verification; never assumed):
#   * libpq's INTERNAL precedence between an explicit keyword and a service-file
#     entry. The values agree by construction, so this cannot change the target,
#     but it is not proven by this script.
#   * A compiled-in system-wide service file could still be read if it defines
#     the SAME service name. PGSYSCONFDIR is purged, so it cannot be redirected
#     via the environment - but the compiled-in path is not inspectable here.
#   * TLS material other than sslmode (sslrootcert, sslcert, sslkey, ...) is NOT
#     accepted from the environment; it must be declared in the service file.
# ---------------------------------------------------------------------------
PG_ENV_KEEP="PGPASSWORD PGPASSFILE"

pg_env_is_kept() {
  local v="$1" k
  for k in $PG_ENV_KEEP; do
    [ "$v" = "$k" ] && return 0
  done
  return 1
}

# Names (never values) of inherited PG* variables that run_psql() neutralises.
pg_env_purge_names() {
  local v
  while IFS= read -r v; do
    case "$v" in
      PG*) pg_env_is_kept "$v" || printf '%s ' "$v" ;;
    esac
  done < <(compgen -e)
}

run_psql() {
  [ -n "${CONNINFO:-}" ] || fail "internal: connection not resolved. The identity gate must run before any client invocation."
  [ -n "${SERVICE_FILE_ABS:-}" ] || fail "internal: service file not resolved. Refusing to invoke a client."
  # Re-confirm the file validated at gate time is STILL the same file (same
  # inode, size and mtime) immediately before the client is spawned. The service
  # file is read once, at connect time, so a swap between validation and connect
  # would otherwise let this script validate one target and connect to another.
  # This is a TOCTOU check, and it runs on EVERY client invocation - including
  # the classifier - because the purge below is only meaningful for the file that
  # was actually validated.
  svcfile_recheck "migrate"
  local -a purge=()
  local v
  for v in $(pg_env_purge_names); do purge+=(-u "$v"); done
  env "${purge[@]}" PGSERVICEFILE="$SERVICE_FILE_ABS" \
    "$PSQL_BIN" "$CONNINFO" "$@"
}

# ---------------------------------------------------------------------------
# L1/2a: staging identity gate. Executable, fail-closed.
# Never falls back to a production variable; never accepts a URL in place of a
# pg service name.
# ---------------------------------------------------------------------------
gate_identity() {
  # 1. Dedicated staging service name must be present and non-empty.
  if [ -z "${CADELYT_STAGING_PG_SERVICE:-}" ]; then
    fail "CADELYT_STAGING_PG_SERVICE is unset/empty. Refusing to guess a target."
  fi
  case "${CADELYT_STAGING_PG_SERVICE}" in
    *://*) fail "CADELYT_STAGING_PG_SERVICE looks like a URL. Use a pg service NAME (no password in argv)." ;;
    *cadel_staging*) : ;;   # expected shape
    *) fail "CADELYT_STAGING_PG_SERVICE is not a recognized staging service name." ;;
  esac

  # 2. A service file must be configured, and must exist.
  if [ -z "${PGSERVICEFILE:-}" ]; then
    fail "PGSERVICEFILE is unset. Configure it per the runbook §2b."
  fi
  [ -f "$PGSERVICEFILE" ] || fail "PGSERVICEFILE does not exist: $PGSERVICEFILE"

  # 3. ALL THREE allow-lists must be present and non-empty.
  if [ -z "${CADELYT_STAGING_ALLOWED_HOSTS:-}" ]; then
    fail "CADELYT_STAGING_ALLOWED_HOSTS is unset/empty. No allow-list => no apply."
  fi
  if [ -z "${CADELYT_STAGING_ALLOWED_DBNAMS:-}" ]; then
    fail "CADELYT_STAGING_ALLOWED_DBNAMS is unset/empty. host:port cannot identify a database; no dbname allow-list => no apply."
  fi
  if [ -z "${CADELYT_STAGING_ALLOWED_USERS:-}" ]; then
    fail "CADELYT_STAGING_ALLOWED_USERS is unset/empty. The role the migration runs as decides its privileges; no user allow-list => no apply."
  fi

  # 4. Resolve the service file ONCE to an absolute, physically-resolved,
  #    symlink-free path owned by this user and not group/other writable. That
  #    single path is used for validation AND handed to the client, so the file
  #    that was validated is provably the file libpq is told to read.
  svcfile_guard_path "migrate"
  SERVICE_FILE_ABS="$SVCFILE_ABS"

  # 5. Read host/port/dbname/user/sslmode from that file with the FULL key
  #    policy applied in one place (lib/svcfile.sh): every other key must be
  #    explicitly tolerated or the run STOPS, a duplicated key STOPS the run,
  #    and a present-but-EMPTY required key STOPS the run. HOST:PORT, DBNAME and
  #    USER must each be validated - host:port alone cannot identify a database,
  #    and the user decides which privileges the migration runs with. Values are
  #    never echoed and are never taken from a URL or from the environment.
  svcfile_validate "migrate"
  local svc_host="$SVCFILE_HOST"           svc_port="$SVCFILE_PORT"
  local svc_dbname="$SVCFILE_DBNAME"       svc_user="$SVCFILE_USER"
  local svc_sslmode="$SVCFILE_SSLMODE"

  # 5b. Exact allow-list membership for all three identity properties.
  local target="${svc_host}:${svc_port}" matched=0 entry
  IFS=',' read -r -a _allowed <<< "${CADELYT_STAGING_ALLOWED_HOSTS}"
  for entry in "${_allowed[@]}"; do
    entry="$(printf '%s' "$entry" | tr -d '[:space:]')"
    [ -n "$entry" ] || continue
    if [ "$entry" = "$target" ]; then matched=1; break; fi
  done
  [ "$matched" -eq 1 ] || fail "target host:port is NOT on CADELYT_STAGING_ALLOWED_HOSTS (allow-list mismatch)"

  local db_matched=0
  IFS=',' read -r -a _allowed_db <<< "${CADELYT_STAGING_ALLOWED_DBNAMS}"
  for entry in "${_allowed_db[@]}"; do
    entry="$(printf '%s' "$entry" | tr -d '[:space:]')"
    [ -n "$entry" ] || continue
    if [ "$entry" = "$svc_dbname" ]; then db_matched=1; break; fi
  done
  [ "$db_matched" -eq 1 ] || fail "service dbname is NOT on CADELYT_STAGING_ALLOWED_DBNAMS (allow-list mismatch)"

  local user_matched=0
  IFS=',' read -r -a _allowed_user <<< "${CADELYT_STAGING_ALLOWED_USERS}"
  for entry in "${_allowed_user[@]}"; do
    entry="$(printf '%s' "$entry" | tr -d '[:space:]')"
    [ -n "$entry" ] || continue
    if [ "$entry" = "$svc_user" ]; then user_matched=1; break; fi
  done
  [ "$user_matched" -eq 1 ] || fail "service user is NOT on CADELYT_STAGING_ALLOWED_USERS (allow-list mismatch)"

  # 6. The target host must not BE the production backend.
  #    NOTE: this compares a HOST to the HOST of each production URL. Comparing
  #    a "host:port" string to a whole URL can never be equal, so the previous
  #    form could never fire.
  local prod_host _pv purged
  for _pv in "${LOVABLE_DB_MIGRATION_URL:-}" "${SUPABASE_URL:-}"; do
    [ -n "$_pv" ] || continue
    prod_host="$(printf '%s' "$_pv" \
      | sed -e 's#^[a-zA-Z][a-zA-Z0-9+.-]*://##' \
            -e 's#^[^/@]*@##' \
            -e 's#^\([^/:?#]*\).*#\1#')"
    case "$prod_host" in
      ""|*[!A-Za-z0-9.:_-]*) fail "could not parse a host out of a production variable; refusing." ;;
    esac
    if [ "$prod_host" = "$svc_host" ]; then
      fail "staging host equals the host of a production variable (LOVABLE_DB_MIGRATION_URL/SUPABASE_URL); refusing."
    fi
  done

  # 7. Build the connection string from the SAME validated values, then report
  #    which inherited PG* variables run_psql() will neutralise (names only).
  CONNINFO="service=${CADELYT_STAGING_PG_SERVICE} host=${svc_host} port=${svc_port} dbname=${svc_dbname} user=${svc_user} sslmode=${svc_sslmode}"
  note "OK: identity gate passed (allow-listed host:port, dbname and user; sslmode pinned; no credentials printed)"
  purged="$(pg_env_purge_names)"
  if [ -n "${purged// /}" ]; then
    note "NOTE: inherited PG* variables will be neutralised before connecting: ${purged% }  (names only; values never printed)"
  fi
}

# ---------------------------------------------------------------------------
# CLASSIFIER VERIFICATION GATE — default CLOSED.
#
# lib/classify.sql has NEVER been executed against a real PostgreSQL. Unlike
# every other gate in this script, its correctness cannot be established by
# inspection: the queries are hypotheses about catalogue behaviour. Applying a
# migration because an UNVERIFIED classifier said "S1" would be exactly the
# failure this gate exists to prevent.
#
# Therefore the APPLY path (not --dry-run, which writes nothing) additionally
# requires independent evidence that this EXACT revision of the classifier ran
# against a real server and produced the expected states:
#
#   CADELYT_CLASSIFIER_VERIFIED_SHA256  the SHA-256 of the classifier file used
#   CADELYT_CLASSIFIER_VERIFIED_PG      observed server_version (e.g. 15.19)
#   CADELYT_CLASSIFIER_VERIFIED_AT      YYYY-MM-DD of that run
#   CADELYT_CLASSIFIER_VERIFIED_BY      operator / CI identity for that run
#
# This cannot be satisfied by setting a variable to "true": the digest must
# match the file byte-for-byte, so ANY later edit to the classifier re-closes
# the gate automatically. There is no exception for S1 or S2.
# Read-only: hashing does not execute the classifier.
# ---------------------------------------------------------------------------
sha256_of() {
  local f="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$f" 2>/dev/null | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$f" 2>/dev/null | awk '{print $1}'
  elif command -v openssl >/dev/null 2>&1; then
    openssl dgst -sha256 "$f" 2>/dev/null | awk '{print $NF}'
  else
    return 1
  fi
}

gate_classifier_verified() {
  local actual expect
  actual="$(sha256_of "$CLASSIFY_BIN")" || true
  case "$actual" in
    ''|*[!0-9a-fA-F]*)
      fail "cannot compute the classifier SHA-256 (no sha256sum/shasum/openssl, or unreadable '$CLASSIFY_BIN'). Refusing to APPLY with an unverifiable classifier." ;;
  esac
  actual="$(printf '%s' "$actual" | tr 'A-Z' 'a-z')"

  expect="${CADELYT_CLASSIFIER_VERIFIED_SHA256:-}"
  if [ -z "$expect" ]; then
    fail "CLOSED: classifier verification gate is not satisfied. '$CLASSIFY_BIN' has never been verified against a real PostgreSQL. Run 'bash scripts/staging/migrate.sh --dry-run' against an authorized isolated database, confirm the S-state, then set CADELYT_CLASSIFIER_VERIFIED_SHA256=$actual plus _PG/_AT/_BY. No apply path is available until then (no S1/S2 exception)."
  fi
  expect="$(printf '%s' "$expect" | tr 'A-Z' 'a-z')"
  if [ "$expect" != "$actual" ]; then
    fail "CLOSED: classifier SHA-256 mismatch. evidence=$expect actual=$actual. The classifier changed after it was verified; re-run the isolated verification and record the NEW hash."
  fi

  [ -n "${CADELYT_CLASSIFIER_VERIFIED_PG:-}" ] \
    || fail "CADELYT_CLASSIFIER_VERIFIED_PG (observed server_version, e.g. 15.19) must be set."
  [ -n "${CADELYT_CLASSIFIER_VERIFIED_BY:-}" ] \
    || fail "CADELYT_CLASSIFIER_VERIFIED_BY (operator/CI identity) must be set."
  case "${CADELYT_CLASSIFIER_VERIFIED_AT:-}" in
    [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]) : ;;
    *) fail "CADELYT_CLASSIFIER_VERIFIED_AT must be YYYY-MM-DD (got '${CADELYT_CLASSIFIER_VERIFIED_AT:-}')." ;;
  esac

  note "OK: classifier revision $(printf '%s' "$actual" | cut -c1-12)… verified ${CADELYT_CLASSIFIER_VERIFIED_AT} by ${CADELYT_CLASSIFIER_VERIFIED_BY} on ${CADELYT_CLASSIFIER_VERIFIED_PG}"
}

# ---------------------------------------------------------------------------
# C2: executable state classification. Any non-S1/S2/S3 output => S4.
# ---------------------------------------------------------------------------
classify_state() {
  local out
  # Parameterised via CADELYT_CLASSIFY so tests can stub the classifier.
  if [ -x "$CLASSIFY_BIN" ] || [ -f "$CLASSIFY_BIN" ]; then
    out="$(run_psql -v ON_ERROR_STOP=1 -tAq -f "$CLASSIFY_BIN" 2>/dev/null)" || out=""
  else
    out="$("$CLASSIFY_BIN" 2>/dev/null)" || out=""
  fi
  out="$(printf '%s' "$out" | tr -d '[:space:]')"
  case "$out" in
    S1|S2|S3) printf '%s' "$out" ;;
    *) printf 'S4' ;;   # anything unparseable/empty/error => S4
  esac
}

# ---------------------------------------------------------------------------
# C1: enforced apply-start gate.
# The migration gap is DERIVED from the verified state, never taken from a
# comment or from the operator's intent:
#   S1 -> gap starts at 0000
#   S2 -> gap starts at 0001
#   S3 -> nothing to do (success, exit 0)
#   S4 -> refuse EVERY path
# The plan is then cross-checked against an explicit --expect-start override, so
# a mismatch is a hard error rather than a silent wrong-start.
# ---------------------------------------------------------------------------
plan_for_state() {
  case "$1" in
    S1) printf '0000_migration.sql 0001_wallet_activity.sql 0002_wallet_activity_repair_attempts.sql 0003_harden_wallet_limit_and_owner_guard.sql 0004_harden_service_role_trust_boundary.sql 0005_fix_trigger_helper_execute_and_search_path.sql' ;;
    S2) printf '0001_wallet_activity.sql 0002_wallet_activity_repair_attempts.sql 0003_harden_wallet_limit_and_owner_guard.sql 0004_harden_service_role_trust_boundary.sql 0005_fix_trigger_helper_execute_and_search_path.sql' ;;
    S3) printf '' ;;   # already migrated
    *)  printf 'REFUSE' ;;
  esac
}

enforce_gap() {
  local state="$1" expect_start="${CADELYT_EXPECT_START:-}"
  local plan; plan="$(plan_for_state "$state")"

  case "$state" in
    S4|''|*[!S1234567890]*) : ;;  # fallthrough handled below
  esac

  case "$state" in
    S4) fail "state=S4 (partial/contradictory/unknown). Refusing every apply path." ;;
    S3) note "state=S3: already fully migrated. Nothing to apply."; return 3 ;;
    S1) : ;;
    S2) : ;;
    *)  fail "state='$state' is not a verified state. Treating as S4." ;;
  esac

  # Cross-check the derived start against any explicit expectation.
  if [ -n "$expect_start" ]; then
    local derived_start="${plan%% *}"
    if [ "$expect_start" != "$derived_start" ]; then
      fail "expect-start mismatch: state=$state implies start='$derived_start' but CADELYT_EXPECT_START='$expect_start'. Refusing."
    fi
  fi

  # Hard refusals for the two classic wrong-start mistakes.
  case "$state:$expect_start" in
    S2:0000_migration.sql) fail "state=S2 (0000 already verified) must NOT start at 0000." ;;
    S1:0001_wallet_activity.sql) fail "state=S1 (clean target) must NOT start at 0001; 0000 is required first." ;;
  esac

  printf '%s' "$plan"
  return 0
}

apply_one() {
  local f="$1"
  if [ "$DRY_RUN" -eq 1 ]; then
    note "DRY-RUN would apply: $f"
    return 0
  fi
  note "== applying $f"
  run_psql -v ON_ERROR_STOP=1 --single-transaction -f "$MIGRATION_DIR/$f"
}

main() {
  check_lf "$CLASSIFY_SQL"

  gate_identity

  # The verification gate guards ONLY the apply path. --dry-run writes nothing
  # and is the sanctioned way to obtain the evidence in the first place, so
  # enforcing it there would make verification impossible.
  if [ "$DRY_RUN" -eq 1 ]; then
    note "DRY-RUN: classifier verification gate NOT enforced (no write is possible)."
  else
    gate_classifier_verified
  fi

  local state; state="$(classify_state)"
  note "state=$state"

  local plan rc=0
  plan="$(enforce_gap "$state")" || rc=$?
  if [ "$rc" -eq 3 ]; then exit 0; fi   # S3: nothing to do
  [ "$rc" -eq 0 ] || exit 1

  [ -n "$plan" ] || fail "internal: empty plan for a verified state"

  local f
  for f in $plan; do
    [ -f "$MIGRATION_DIR/$f" ] || fail "migration file missing: $MIGRATION_DIR/$f"
    apply_one "$f"
  done

  if [ "$DRY_RUN" -eq 1 ]; then
    note "DRY-RUN complete: no writes performed."
    exit 0
  fi

  note "== requesting PostgREST schema reload"
  run_psql -c "notify pgrst, 'reload schema';"
  note "done."
}

# Allow tests to source the guards without executing main().
if [ "${CADELYT_SOURCE_ONLY:-0}" != "1" ]; then
  main
fi


