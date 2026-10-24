#!/usr/bin/env bash
# ===========================================================================
# tests.sh — LOCAL, STUB-ONLY tests for the staging safety scripts
# ===========================================================================
# Invokes NO database tool. psql/pg_dump/pg_restore are replaced by stubs that
# only echo (and record their argv). Safe to run anywhere. Never runs a
# database-changing command.
#
# These tests exercise the REAL scripts (migrate.sh / cleanup_rehearsal.sh),
# not a parallel re-implementation. Anything the tests assert about which files
# or flags reach the database is read back from the stub's recorded argv.
#
# Run:  bash scripts/staging/tests.sh
# Exit: 0 = all passed, 1 = at least one failure.
# ===========================================================================
set -uo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

PASS=0; FAIL=0; SKIP=0
ok()   { PASS=$((PASS+1)); printf '  PASS  %s\n' "$1"; }
bad()  { FAIL=$((FAIL+1)); printf '  FAIL  %s\n' "$1"; }
# skip() records a check that CANNOT be performed on this platform. It is
# counted and printed so it is visible, and it is never counted as a pass: a
# silently-skipped guard must not look like coverage.
skip() { SKIP=$((SKIP+1)); printf '  SKIP  %s\n' "$1"; }
check(){ if [ "$2" = "$3" ]; then ok "$1 (rc=$3)"; else bad "$1 (want rc=$2, got rc=$3)"; fi; }
check_eq(){ if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (want '$2', got '$3')"; fi; }

# --- stubs -----------------------------------------------------------------
# psql stub: never contacts a database. It records the exact argv it received
# (so tests can prove WHICH files and flags the real script passes) and lets a
# test simulate:
#   * a classifier that prints a VALID state but exits non-zero
#     (STUB_CLASSIFY_RC) - the fail-closed case that must become S4;
#   * an apply step that fails (STUB_APPLY_RC), optionally only from the Nth
#     apply onwards (STUB_APPLY_FAIL_AT), to prove the driver stops there.
cat > "$TMP/psql" <<'STUB'
#!/usr/bin/env bash
[ -n "${STUB_LOG:-}" ] && printf '%s\n' "$*" >> "$STUB_LOG"
if [ -n "${STUB_ENV_LOG:-}" ]; then
  {
    printf 'PGSERVICEFILE=%s\n' "${PGSERVICEFILE-<unset>}"
    printf 'PGSET_PGPASSWORD=%s\n' "$([ -n "${PGPASSWORD:-}" ] && printf set || printf unset)"
    printf 'PGOPTIONS=%s\n'   "${PGOPTIONS-<unset>}"
    printf 'PGHOST=%s\n'      "${PGHOST-<unset>}"
    printf 'PGPORT=%s\n'      "${PGPORT-<unset>}"
    printf 'PGDATABASE=%s\n'  "${PGDATABASE-<unset>}"
    printf 'PGUSER=%s\n'      "${PGUSER-<unset>}"
    printf 'PGSERVICE=%s\n'   "${PGSERVICE-<unset>}"
    printf 'PGSSLMODE=%s\n'   "${PGSSLMODE-<unset>}"
    printf 'PGSYSCONFDIR=%s\n' "${PGSYSCONFDIR-<unset>}"
    printf 'PGFUTURE_THING=%s\n' "${PGFUTURE_THING-<unset>}"
  } >> "$STUB_ENV_LOG"
fi
for a in "$@"; do
  case "$a" in
    *classify*)
      printf '%s\n' "${STUB_STATE:-S4}"
      exit "${STUB_CLASSIFY_RC:-0}" ;;
  esac
done
if [ -n "${STUB_APPLY_COUNT:-}" ]; then
  n=$(( $(cat "$STUB_APPLY_COUNT" 2>/dev/null || printf 0) + 1 ))
  printf '%s' "$n" > "$STUB_APPLY_COUNT"
  if [ -n "${STUB_APPLY_FAIL_AT:-}" ] && [ "$n" -ge "${STUB_APPLY_FAIL_AT}" ]; then
    exit "${STUB_APPLY_RC:-9}"
  fi
fi
echo "STUB-PSQL: $*"
# With a failure schedule in place, non-triggered applies succeed; otherwise
# STUB_APPLY_RC controls every apply (the always-fail case).
if [ -n "${STUB_APPLY_FAIL_AT:-}" ]; then exit 0; fi
exit "${STUB_APPLY_RC:-0}"
STUB
chmod +x "$TMP/psql"

cat > "$TMP/classify_stub" <<'STUB'
#!/usr/bin/env bash
echo "${STUB_STATE:-S4}"
exit "${STUB_RC:-0}"
STUB
chmod +x "$TMP/classify_stub"

# Fake valid service file. No real hostnames, project ids, or credentials.
cat > "$TMP/pg_service.conf" <<'EOF'
[cadel_staging]
host=staging-db.invalid
port=5432
dbname=postgres
user=cadel_staging_runner
sslmode=require
EOF

MIGRATE="$SCRIPT_DIR/migrate.sh"
CLEANUP="$SCRIPT_DIR/cleanup_rehearsal.sh"

# The classifier verification gate hashes the file named by CADELYT_CLASSIFY, so
# the evidence used by the tests must be the hash of THIS stub.
STUB_SHA=""
if command -v sha256sum >/dev/null 2>&1; then
  STUB_SHA="$(sha256sum "$TMP/classify_stub" | awk '{print $1}')"
elif command -v shasum >/dev/null 2>&1; then
  STUB_SHA="$(shasum -a 256 "$TMP/classify_stub" | awk '{print $1}')"
elif command -v openssl >/dev/null 2>&1; then
  STUB_SHA="$(openssl dgst -sha256 "$TMP/classify_stub" | awk '{print $NF}')"
fi

base_env() {
  CADELYT_PSQL="$TMP/psql" \
  CADELYT_CLASSIFY="$TMP/classify_stub" \
  CADELYT_SOURCE_ONLY=0 \
  CADELYT_STAGING_PG_SERVICE="cadel_staging" \
  CADELYT_STAGING_ALLOWED_HOSTS="staging-db.invalid:5432" \
  CADELYT_STAGING_ALLOWED_DBNAMS="postgres,cadel_staging" \
  CADELYT_STAGING_ALLOWED_USERS="cadel_staging_runner" \
  PGSERVICEFILE="$TMP/pg_service.conf" \
  STUB_LOG="$TMP/psql.argv" \
  STUB_ENV_LOG="$TMP/psql.env" \
  CADELYT_CLASSIFIER_VERIFIED_SHA256="$STUB_SHA" \
  CADELYT_CLASSIFIER_VERIFIED_PG="15.19 (test stub)" \
  CADELYT_CLASSIFIER_VERIFIED_AT="2026-01-01" \
  CADELYT_CLASSIFIER_VERIFIED_BY="tests.sh" \
  "$@"
}

# Equivalent environment for the DESTRUCTIVE script. Defined here rather than in
# section 9 so that every later section can use it: the cleanup path must be
# exercised with the same service-key fixtures as the migration path, and a
# helper defined further down would silently be unavailable (or, worse, a
# refusal would come from a missing rehearsal variable and be mistaken for the
# key policy firing).
cleanup_env() {
  CADELYT_PSQL="$TMP/psql" \
  CADELYT_STAGING_PG_SERVICE="cadel_staging" \
  CADELYT_STAGING_ALLOWED_HOSTS="staging-db.invalid:5432" \
  CADELYT_STAGING_ALLOWED_DBNAMS="postgres,cadel_staging" \
  CADELYT_STAGING_ALLOWED_USERS="cadel_staging_runner" \
  PGSERVICEFILE="$TMP/pg_service.conf" \
  STUB_LOG="$TMP/psql.argv" \
  STUB_ENV_LOG="$TMP/psql.env" \
  CADELYT_REHEARSAL_DB="cadel_rehearsal_1" \
  CADELYT_REHEARSAL_ALLOWED="cadel_rehearsal_1,cadel_rehearsal_2" \
  "$@"
}

echo "=== 1. Missing / empty variables ==="
base_env env -u CADELYT_STAGING_PG_SERVICE bash "$MIGRATE" --dry-run >/dev/null 2>&1; check "unset service" 1 $?
base_env env CADELYT_STAGING_PG_SERVICE=     bash "$MIGRATE" --dry-run >/dev/null 2>&1; check "empty service" 1 $?
base_env env -u CADELYT_STAGING_ALLOWED_HOSTS bash "$MIGRATE" --dry-run >/dev/null 2>&1; check "unset allow-list" 1 $?
base_env env CADELYT_STAGING_ALLOWED_HOSTS=  bash "$MIGRATE" --dry-run >/dev/null 2>&1; check "empty allow-list" 1 $?
base_env env -u CADELYT_STAGING_ALLOWED_DBNAMS bash "$MIGRATE" --dry-run >/dev/null 2>&1; check "unset dbname allow-list" 1 $?
base_env env CADELYT_STAGING_ALLOWED_DBNAMS= bash "$MIGRATE" --dry-run >/dev/null 2>&1; check "empty dbname allow-list" 1 $?
base_env env -u PGSERVICEFILE                bash "$MIGRATE" --dry-run >/dev/null 2>&1; check "unset PGSERVICEFILE" 1 $?
base_env env PGSERVICEFILE="$TMP/nope.conf"  bash "$MIGRATE" --dry-run >/dev/null 2>&1; check "missing service file" 1 $?

# A service section with no dbname must STOP: the target database is unknowable.
# STUB_STATE=S1 makes this discriminating: without the dbname check the run would
# succeed (rc=0), so rc=1 proves the gate fired rather than the state gate.
cat > "$TMP/pg_service_nodbname.conf" <<'EOF'
[cadel_staging]
host=staging-db.invalid
port=5432
user=cadel_staging_runner
EOF
base_env env STUB_STATE=S1 PGSERVICEFILE="$TMP/pg_service_nodbname.conf" bash "$MIGRATE" --dry-run >/dev/null 2>&1
check "service without dbname refused" 1 $?

# A DUPLICATED key is ambiguous: this script validates the first occurrence while
# libpq's duplicate-key semantics are unverified. Fail closed on it.
# The reason is asserted, not just the exit code: the empty-value check would
# ALSO refuse this, so only the message proves the duplicate guard fired.
cat > "$TMP/pg_service_dup.conf" <<'EOF'
[cadel_staging]
host=staging-db.invalid
port=5432
dbname=postgres
host=elsewhere.invalid
user=cadel_staging_runner
EOF
base_env env STUB_STATE=S1 PGSERVICEFILE="$TMP/pg_service_dup.conf" bash "$MIGRATE" --dry-run >/dev/null 2>"$TMP/dup_host.err"; rc=$?
check "duplicated host key refused" 1 $rc
grep -q 'more than once' "$TMP/dup_host.err" && ok "duplicate host refused for the RIGHT reason" || bad "duplicate host refused for the WRONG reason"

cat > "$TMP/pg_service_dupport.conf" <<'EOF'
[cadel_staging]
host=staging-db.invalid
port=5432
port=9999
dbname=postgres
EOF
base_env env STUB_STATE=S1 PGSERVICEFILE="$TMP/pg_service_dupport.conf" bash "$MIGRATE" --dry-run >/dev/null 2>"$TMP/dup_port.err"; rc=$?
check "duplicated port key refused" 1 $rc
grep -q 'more than once' "$TMP/dup_port.err" && ok "duplicate port refused for the RIGHT reason" || bad "duplicate port refused for the WRONG reason"

echo "=== 2. URL instead of service name ==="
base_env env CADELYT_STAGING_PG_SERVICE="postgres://u:p@h/db" bash "$MIGRATE" --dry-run >/dev/null 2>&1; check "URL rejected" 1 $?

echo "=== 3. Host and dbname allow-list mismatch ==="
base_env env CADELYT_STAGING_ALLOWED_HOSTS="other.invalid:5432" bash "$MIGRATE" --dry-run >/dev/null 2>&1; check "wrong host refused" 1 $?
base_env env CADELYT_STAGING_ALLOWED_HOSTS="staging-db.invalid" bash "$MIGRATE" --dry-run >/dev/null 2>&1; check "no-port entry refused" 1 $?
# A valid-looking database on an ALLOW-LISTED host must still be refused when its
# name is not allow-listed: host:port alone cannot identify a database.
# STUB_STATE=S1 keeps this discriminating (rc=0 would mean the gate did not fire).
base_env env STUB_STATE=S1 CADELYT_STAGING_ALLOWED_DBNAMS="cadel_staging" bash "$MIGRATE" --dry-run >/dev/null 2>&1; check "dbname not allow-listed refused" 1 $?

echo "=== 4. State gating (dry-run) ==="
base_env env STUB_STATE=S1 bash "$MIGRATE" --dry-run >"$TMP/s1.log" 2>&1; check "S1 succeeds" 0 $?
grep -q "DRY-RUN would apply: 0000_migration.sql" "$TMP/s1.log" && ok "S1 includes 0000" || bad "S1 missing 0000"
base_env env STUB_STATE=S2 bash "$MIGRATE" --dry-run >"$TMP/s2.log" 2>&1; check "S2 succeeds" 0 $?
grep -q "DRY-RUN would apply: 0000_migration.sql" "$TMP/s2.log" && bad "S2 must NOT include 0000" || ok "S2 excludes 0000"
grep -q "DRY-RUN would apply: 0001_wallet_activity.sql" "$TMP/s2.log" && ok "S2 starts at 0001" || bad "S2 missing 0001"
base_env env STUB_STATE=S3 bash "$MIGRATE" --dry-run >"$TMP/s3.log" 2>&1; check "S3 exits 0" 0 $?
grep -q "DRY-RUN would apply" "$TMP/s3.log" && bad "S3 must apply nothing" || ok "S3 applies nothing"
base_env env STUB_STATE=S4 bash "$MIGRATE" --dry-run >/dev/null 2>&1; check "S4 refuses" 1 $?

echo "=== 5. Unknown / malformed state ==="
for st in "" "S9" "garbage" "S1S2"; do
  base_env env STUB_STATE="$st" bash "$MIGRATE" --dry-run >/dev/null 2>&1
  check "state '$st' refused" 1 $?
done

echo "=== 6. Expect-start enforcement ==="
base_env env STUB_STATE=S2 CADELYT_EXPECT_START=0000_migration.sql bash "$MIGRATE" --dry-run >/dev/null 2>&1; check "S2+expect0000 refused" 1 $?
base_env env STUB_STATE=S1 CADELYT_EXPECT_START=0001_wallet_activity.sql bash "$MIGRATE" --dry-run >/dev/null 2>&1; check "S1+expect0001 refused" 1 $?
base_env env STUB_STATE=S1 CADELYT_EXPECT_START=0000_migration.sql bash "$MIGRATE" --dry-run >/dev/null 2>&1; check "S1+expect0000 allowed" 0 $?
base_env env STUB_STATE=S2 CADELYT_EXPECT_START=0001_wallet_activity.sql bash "$MIGRATE" --dry-run >/dev/null 2>&1; check "S2+expect0001 allowed" 0 $?
base_env env STUB_STATE=S4 CADELYT_EXPECT_START=0000_migration.sql bash "$MIGRATE" --dry-run >/dev/null 2>&1; check "S4+expect refused" 1 $?

echo "=== 7. Classifier error => S4 (fail-closed) ==="
# STUB_CLASSIFY_RC makes the classifier print a VALID state (S1) and then exit
# non-zero. The `|| out=""` guard must discard that output, so the run is
# refused as S4. If the guard were removed, S1 would be accepted and the script
# would proceed (rc=0) -> this test fails.
base_env env STUB_STATE=S1 STUB_CLASSIFY_RC=1 bash "$MIGRATE" --dry-run >"$TMP/c7.log" 2>&1
check "classifier exit!=0 with valid stdout refused" 1 $?
grep -q 'DRY-RUN would apply' "$TMP/c7.log" && bad "a failing classifier was still trusted" || ok "failing classifier output discarded"
# Unparseable output is also refused.
base_env env STUB_STATE=garbage bash "$MIGRATE" --dry-run >/dev/null 2>&1; check "unparseable state refused" 1 $?

echo "=== 7b. Production-host guard is functional (not inert) ==="
# The staging service host is allow-listed, but LOVABLE_DB_MIGRATION_URL points
# at that SAME host -> must refuse. (The old guard compared "host:port" to a
# whole URL and could therefore never fire.)
base_env env STUB_STATE=S1 \
  LOVABLE_DB_MIGRATION_URL="postgresql://user:pw@staging-db.invalid:5432/app" \
  bash "$MIGRATE" --dry-run >/dev/null 2>&1
check "staging host == production URL host refused" 1 $?
base_env env STUB_STATE=S1 \
  SUPABASE_URL="https://staging-db.invalid" \
  bash "$MIGRATE" --dry-run >/dev/null 2>&1
check "staging host == SUPABASE_URL host refused" 1 $?
# A DIFFERENT production host must not block a legitimate staging run.
base_env env STUB_STATE=S1 \
  LOVABLE_DB_MIGRATION_URL="postgresql://user:pw@prod-db.invalid:5432/app" \
  bash "$MIGRATE" --dry-run >/dev/null 2>&1
check "unrelated production host allowed" 0 $?

echo "=== 8. CRLF rejection (H1) ==="
# A CRLF copy MUST be non-zero. bash may report a parse error rather than our
# friendly STOP (it parses the whole file first), so we assert rc != 0 and that
# it is NOT a silent success. We also accept rc=2 vs rc=1: both are refusals.
cp "$MIGRATE" "$TMP/migrate_crlf.sh"
perl -pi -e 's/\n/\r\n/' "$TMP/migrate_crlf.sh"
base_env bash "$TMP/migrate_crlf.sh" --dry-run >/dev/null 2>&1; rc=$?
if [ "$rc" -ne 0 ]; then ok "CRLF script refused (rc=$rc, non-zero as required)"; else bad "CRLF script was NOT refused (rc=0)"; fi

cp "$SCRIPT_DIR/lib/classify.sql" "$TMP/classify_crlf.sql"
perl -pi -e 's/\n/\r\n/' "$TMP/classify_crlf.sql"
base_env env CADELYT_CLASSIFY="$TMP/classify_crlf.sql" bash "$MIGRATE" --dry-run >/dev/null 2>&1
check "CRLF classify.sql refused" 1 $?

echo "=== 8b. Committed scripts are LF-only ==="
for f in "$MIGRATE" "$CLEANUP" "$SCRIPT_DIR/lib/classify.sql" "$SCRIPT_DIR/lib/svcfile.sh" \
         "$SCRIPT_DIR/lib/reader-tests.sh" "$SCRIPT_DIR/mutation-check.sh" "$SCRIPT_DIR/tests.sh"; do
  if [ "$(head -c 4096 "$f" | tr -cd '\r' | wc -c)" -eq 0 ]; then ok "LF-only: $(basename "$f")"; else bad "CRLF found in $(basename "$f")"; fi
done

echo "=== 9. Cleanup guards (H2) ==="
# cleanup_env() is defined near base_env() so every later section can use it.
cleanup_env bash "$CLEANUP" --dry-run >/dev/null 2>&1;       check "approved name allowed" 0 $?
cleanup_env env -u CADELYT_REHEARSAL_DB bash "$CLEANUP" --dry-run >/dev/null 2>&1;    check "missing name refused" 1 $?
cleanup_env env CADELYT_REHEARSAL_DB= bash "$CLEANUP" --dry-run >/dev/null 2>&1;      check "empty name refused" 1 $?
cleanup_env env CADELYT_REHEARSAL_DB=cadel_rehearsal_9 bash "$CLEANUP" --dry-run >/dev/null 2>&1; check "unapproved name refused" 1 $?
cleanup_env env CADELYT_REHEARSAL_DB=staging bash "$CLEANUP" --dry-run >/dev/null 2>&1;           check "non-disposable name refused" 1 $?
cleanup_env env CADELYT_REHEARSAL_DB=staging_db bash "$CLEANUP" --dry-run >/dev/null 2>&1;        check "substring 'staging' refused" 1 $?
cleanup_env env -u CADELYT_REHEARSAL_ALLOWED bash "$CLEANUP" --dry-run >/dev/null 2>&1;           check "missing allow-list refused" 1 $?
cleanup_env env CADELYT_REHEARSAL_ALLOWED= bash "$CLEANUP" --dry-run >/dev/null 2>&1;             check "empty allow-list refused" 1 $?
cleanup_env env CADELYT_STAGING_ALLOWED_HOSTS="other.invalid:5432" bash "$CLEANUP" --dry-run >/dev/null 2>&1; check "mismatched host refused" 1 $?
cleanup_env env -u CADELYT_STAGING_PG_SERVICE bash "$CLEANUP" --dry-run >/dev/null 2>&1;          check "missing service refused" 1 $?
cleanup_env env -u CADELYT_STAGING_ALLOWED_DBNAMS bash "$CLEANUP" --dry-run >/dev/null 2>&1;      check "missing dbname allow-list refused" 1 $?
cleanup_env env CADELYT_STAGING_ALLOWED_DBNAMS="cadel_staging" bash "$CLEANUP" --dry-run >/dev/null 2>&1; check "dbname not allow-listed refused" 1 $?
cleanup_env env CADELYT_STAGING_PG_SERVICE="postgres://u:p@h/db" bash "$CLEANUP" --dry-run >/dev/null 2>&1; check "URL service name refused" 1 $?

# Duplicated service key => ambiguous => refuse (see tests section 1).
cat > "$TMP/pg_service_dup_cleanup.conf" <<'EOF'
[cadel_staging]
host=staging-db.invalid
port=5432
dbname=postgres
dbname=other
EOF
cleanup_env env PGSERVICEFILE="$TMP/pg_service_dup_cleanup.conf" bash "$CLEANUP" --dry-run >/dev/null 2>"$TMP/dup_cl.err"; rc=$?
check "cleanup: duplicated dbname key refused" 1 $rc
grep -q 'more than once' "$TMP/dup_cl.err" && ok "cleanup: duplicate dbname refused for the RIGHT reason" || bad "cleanup: duplicate dbname refused for the WRONG reason"

echo "=== 9b. Cleanup target guards (destructive path) ==="
# Injection through the rehearsal name must be refused by the charset guard,
# which runs BEFORE the allow-list is consulted - so allowing the malicious name
# on the list must not help.
cleanup_env env CADELYT_REHEARSAL_DB='cadel_rehearsal_1"' \
  CADELYT_REHEARSAL_ALLOWED='cadel_rehearsal_1"' bash "$CLEANUP" --dry-run >/dev/null 2>&1
check "quote in rehearsal name refused" 1 $?
cleanup_env env CADELYT_REHEARSAL_DB='cadel_rehearsal_1; drop database postgres' \
  CADELYT_REHEARSAL_ALLOWED='cadel_rehearsal_1; drop database postgres' \
  bash "$CLEANUP" --dry-run >/dev/null 2>&1
check "semicolon in rehearsal name refused" 1 $?
# The DROP must not target a host that is the production backend. Without this
# guard the SAME configuration that migrate.sh refuses would still emit the DROP.
cleanup_env env LOVABLE_DB_MIGRATION_URL="postgresql://u:p@staging-db.invalid:5432/app" \
  bash "$CLEANUP" --dry-run >/dev/null 2>"$TMP/cl_prod.err"; rc=$?
check "cleanup refuses host == LOVABLE_DB_MIGRATION_URL host" 1 $rc
grep -q 'production variable' "$TMP/cl_prod.err" \
  && ok "  ...refused for the right reason (production-host guard)" \
  || bad "  ...refused for the wrong reason"
cleanup_env env SUPABASE_URL="https://staging-db.invalid" \
  bash "$CLEANUP" --dry-run >/dev/null 2>&1
check "cleanup refuses host == SUPABASE_URL host" 1 $?
# Negative control: an UNRELATED production host must not block a legitimate drop.
cleanup_env env LOVABLE_DB_MIGRATION_URL="postgresql://u:p@prod-db.invalid:5432/app" \
  bash "$CLEANUP" --dry-run >/dev/null 2>&1
check "cleanup allows an unrelated production host" 0 $?

echo "=== 10. Dry-run performs NO apply (argv evidence) ==="
# The stub records every psql invocation, so this proves what the REAL script
# passed rather than what a re-implementation would pass.
: > "$TMP/psql.argv"
base_env env STUB_STATE=S1 bash "$MIGRATE" --dry-run >/dev/null 2>&1; check "S1 dry-run ok" 0 $?
check_eq "dry-run made exactly one psql call (the classifier)" "1" "$(wc -l < "$TMP/psql.argv" | tr -d ' ')"
grep -q '0000_migration.sql' "$TMP/psql.argv" && bad "dry-run handed a MIGRATION file to psql" || ok "dry-run handed no migration file to psql"
grep -q -- '--single-transaction' "$TMP/psql.argv" && bad "dry-run used --single-transaction" || ok "dry-run used no apply flags"
grep -q 'notify pgrst' "$TMP/psql.argv" && bad "dry-run issued the pgrst notify" || ok "dry-run skipped the pgrst notify"

echo "=== 11. APPLY mode: exact files, flags, order, notify ==="
: > "$TMP/psql.argv"
base_env env STUB_STATE=S1 bash "$MIGRATE" >/dev/null 2>&1; check "S1 apply ok" 0 $?
# 1 classify + 6 migrations + 1 notify
check_eq "S1 apply made 8 psql calls" "8" "$(wc -l < "$TMP/psql.argv" | tr -d ' ')"
check_eq "S1 applied all six files, ascending, --single-transaction" \
  "0000_migration.sql 0001_wallet_activity.sql 0002_wallet_activity_repair_attempts.sql 0003_harden_wallet_limit_and_owner_guard.sql 0004_harden_service_role_trust_boundary.sql 0005_fix_trigger_helper_execute_and_search_path.sql " \
  "$(grep -o -- '--single-transaction -f [^ ]*' "$TMP/psql.argv" | sed 's#.*/##' | tr '\n' ' ')"
grep -q -- '-v ON_ERROR_STOP=1 --single-transaction' "$TMP/psql.argv" && ok "apply uses -v ON_ERROR_STOP=1" || bad "apply is missing -v ON_ERROR_STOP=1"
tail -1 "$TMP/psql.argv" | grep -q "notify pgrst" && ok "pgrst notify is the LAST psql call" || bad "pgrst notify missing or not last"

: > "$TMP/psql.argv"
base_env env STUB_STATE=S2 bash "$MIGRATE" >/dev/null 2>&1; check "S2 apply ok" 0 $?
grep -q '0000_migration.sql' "$TMP/psql.argv" && bad "S2 apply re-ran 0000" || ok "S2 apply never touches 0000"
check_eq "S2 apply made 7 psql calls (1 classify + 5 migrations + 1 notify)" "7" "$(wc -l < "$TMP/psql.argv" | tr -d ' ')"

: > "$TMP/psql.argv"
base_env env STUB_STATE=S3 bash "$MIGRATE" >/dev/null 2>&1; check "S3 apply exits 0" 0 $?
check_eq "S3 apply made only the classify call" "1" "$(wc -l < "$TMP/psql.argv" | tr -d ' ')"

echo "=== 11b. APPLY aborts on the first failing file ==="
: > "$TMP/psql.argv"
base_env env STUB_STATE=S1 STUB_APPLY_RC=1 bash "$MIGRATE" >/dev/null 2>&1
check "failing apply is non-zero" 1 $?
check_eq "apply stopped at the first failure (no fan-out)" "1" \
  "$(grep -c -- '--single-transaction' "$TMP/psql.argv" || true)"

echo "=== 12. CLI contract ==="
base_env bash "$MIGRATE" --help >/dev/null 2>&1;  check "--help exits 0" 0 $?
base_env bash "$MIGRATE" -h >/dev/null 2>&1;      check "-h exits 0" 0 $?
base_env bash "$MIGRATE" --bogus >/dev/null 2>&1; check "unknown argument exits 2" 2 $?

echo "=== 13. Stub isolation (no real database tool) ==="
# The stub logs every call. A non-empty log proves CADELYT_PSQL was honoured, so
# a real psql cannot have been used. This replaces a previous assertion that had
# identical code in both branches and therefore could never fail.
: > "$TMP/psql.argv"
base_env env STUB_STATE=S3 bash "$MIGRATE" --dry-run >/dev/null 2>&1
[ -s "$TMP/psql.argv" ] && ok "the stubbed psql was invoked (real psql not used)" || bad "stub was never invoked"
# An unusable psql must REFUSE, never silently succeed.
base_env env CADELYT_PSQL="$TMP/definitely-not-a-binary" bash "$MIGRATE" --dry-run >/dev/null 2>&1
check "unusable psql binary refused" 1 $?

echo "=== 14. Classifier output shape (fail-closed) ==="
# Duplicated state on two lines must NOT be concatenated into a valid token.
base_env env STUB_STATE=$'S1\nS1' bash "$MIGRATE" --dry-run >/dev/null 2>&1
check "duplicated S1 output refused" 1 $?
# Extra prose on the SAME line.
base_env env STUB_STATE="S1 (verified)" bash "$MIGRATE" --dry-run >/dev/null 2>&1
check "state with trailing text refused" 1 $?
# A required classifier file that is missing must never silently become S1.
base_env env CADELYT_CLASSIFY="$TMP/no-such-classifier.sql" bash "$MIGRATE" --dry-run >/dev/null 2>&1
check "missing classifier file refused" 1 $?
# Whitespace is normalised, but CASE is part of the contract: the classifier is
# specified to emit upper-case S1|S2|S3, so a lower-case token is a deviation
# and must be treated as S4 rather than silently accepted.
base_env env STUB_STATE=" S1 " bash "$MIGRATE" --dry-run >/dev/null 2>&1
check "padded ' S1 ' normalised and accepted" 0 $?
base_env env STUB_STATE="s1" bash "$MIGRATE" --dry-run >/dev/null 2>&1
check "lower-case 's1' is NOT accepted (contract is upper-case)" 1 $?

echo "=== 15. Classifier verification gate (default CLOSED) ==="
# Every refusal below must happen BEFORE any migration file reaches psql.
: > "$TMP/psql.argv"
base_env env -u CADELYT_CLASSIFIER_VERIFIED_SHA256 STUB_STATE=S1 bash "$MIGRATE" >/dev/null 2>&1
check "apply refused with no evidence" 1 $?
base_env env CADELYT_CLASSIFIER_VERIFIED_SHA256="0000000000000000000000000000000000000000000000000000000000000000" \
  STUB_STATE=S1 bash "$MIGRATE" >/dev/null 2>&1
check "apply refused on digest mismatch" 1 $?
base_env env -u CADELYT_CLASSIFIER_VERIFIED_PG STUB_STATE=S1 bash "$MIGRATE" >/dev/null 2>&1
check "apply refused without _PG provenance" 1 $?
base_env env -u CADELYT_CLASSIFIER_VERIFIED_BY STUB_STATE=S1 bash "$MIGRATE" >/dev/null 2>&1
check "apply refused without _BY provenance" 1 $?
base_env env CADELYT_CLASSIFIER_VERIFIED_AT="01-01-2026" STUB_STATE=S1 bash "$MIGRATE" >/dev/null 2>&1
check "apply refused on malformed date" 1 $?
base_env env -u CADELYT_CLASSIFIER_VERIFIED_SHA256 STUB_STATE=S2 bash "$MIGRATE" >/dev/null 2>&1
check "S2 has NO gate exception" 1 $?
base_env env -u CADELYT_CLASSIFIER_VERIFIED_SHA256 STUB_STATE=S3 bash "$MIGRATE" >/dev/null 2>&1
check "S3 (already migrated) still refused while unverified" 1 $?
grep -q -- '--single-transaction' "$TMP/psql.argv" \
  && bad "the gate was closed but an apply still reached psql" \
  || ok "closed gate applied nothing (0 migration files reached psql)"
# The gate cannot be satisfied by a boolean-looking value.
base_env env CADELYT_CLASSIFIER_VERIFIED_SHA256=true STUB_STATE=S1 bash "$MIGRATE" >/dev/null 2>&1
check "'true' is not accepted as evidence" 1 $?
# --dry-run writes nothing, so it stays available: it is how evidence is obtained.
base_env env -u CADELYT_CLASSIFIER_VERIFIED_SHA256 STUB_STATE=S1 bash "$MIGRATE" --dry-run >/dev/null 2>&1
check "dry-run still works without evidence" 0 $?
# With correct evidence the apply path opens.
: > "$TMP/psql.argv"
base_env env STUB_STATE=S1 bash "$MIGRATE" >/dev/null 2>&1
check "apply allowed once evidence matches" 0 $?
grep -q -- '--single-transaction' "$TMP/psql.argv" && ok "verified path really applies" || bad "verified path applied nothing"

echo "=== 16. classify.sql static structural lint (NOT SQL verification) ==="
# This proves structure only: balanced parentheses, one statement, read-only,
# resolvable CTE/flag references, unique CTEs, no dollar-quoting/block comments,
# paired quotes. It can NEVER prove PostgreSQL semantics or catalogue behaviour.
if bash "$SCRIPT_DIR/lib/classify-staticcheck.sh" >"$TMP/lint.log" 2>&1; then
  ok "static lint passed ($(grep -c 'PASS' "$TMP/lint.log") checks)"
else
  bad "static lint failed:"; sed 's/^/        /' "$TMP/lint.log" >&2
fi

# Guard against a vacuous linter: each deliberately broken copy MUST fail, and
# it must fail for the SPECIFIC reason, so a check cannot be silently disabled
# while some other check happens to fire.
mkbroken() { cp "$SCRIPT_DIR/lib/classify.sql" "$TMP/$1"; }
lint_rejects() {   # <file> <expected message fragment> <label>
  local out rc
  out="$(bash "$SCRIPT_DIR/lib/classify-staticcheck.sh" "$1" 2>&1)"; rc=$?
  if [ "$rc" -ne 0 ] && printf '%s' "$out" | grep -qF "$2"; then
    ok "$3"
  else
    bad "$3 (rc=$rc; expected message '$2' not found)"
  fi
}
mkbroken b1.sql; sed -i 's/^  end as state;/  end as state   /' "$TMP/b1.sql"
lint_rejects "$TMP/b1.sql" "does not end with" "lint rejects a missing terminator"
mkbroken b2.sql; sed -i 's/fx\.svc_lookup_body_ok/fx.svc_lookup_bod_ok/' "$TMP/b2.sql"
lint_rejects "$TMP/b2.sql" "unresolved <cte>.<flag>" "lint rejects a misspelled flag reference"
mkbroken b3.sql; sed -i 's/^select$/tbl as (select 1 as dup),\nselect/' "$TMP/b3.sql"
lint_rejects "$TMP/b3.sql" "duplicate CTE definition" "lint rejects a duplicate CTE name"
mkbroken b4.sql; sed -i 's/^select$/$$\nselect/' "$TMP/b4.sql"
lint_rejects "$TMP/b4.sql" "dollar-quoting" "lint rejects dollar-quoting"
mkbroken b5.sql; sed -i 's|^select$|/*\nselect|' "$TMP/b5.sql"
lint_rejects "$TMP/b5.sql" "block comment present" "lint rejects a block comment"
mkbroken b6.sql; printf "'\n" >> "$TMP/b6.sql"
lint_rejects "$TMP/b6.sql" "odd number of single-quote characters" "lint rejects an unterminated literal"

echo "=== 17. APPLY aborts on a LATER failing file ==="
: > "$TMP/psql.argv"; : > "$TMP/apply.count"
base_env env STUB_STATE=S1 STUB_APPLY_COUNT="$TMP/apply.count" \
  STUB_APPLY_FAIL_AT=3 STUB_APPLY_RC=7 bash "$MIGRATE" >/dev/null 2>&1
check "third-file failure propagates its status" 7 $?
check_eq "exactly 3 migrations were attempted" "3" \
  "$(grep -c -- '--single-transaction' "$TMP/psql.argv" || true)"
grep -q '0003_harden' "$TMP/psql.argv" \
  && bad "0003 was attempted even though the 3rd file failed" \
  || ok "no file after the failure was attempted"

echo "=== 18. Verification gate: adversarial cases ==="
# (a) Evidence is bound to the classifier BYTES. Editing it - or pointing
#     CADELYT_CLASSIFY at a different file - invalidates recorded evidence.
cp "$TMP/classify_stub" "$TMP/classify_stub.alt"
printf '\n# evidential change\n' >> "$TMP/classify_stub.alt"
base_env env CADELYT_CLASSIFY="$TMP/classify_stub.alt" STUB_STATE=S1 \
  bash "$MIGRATE" >/dev/null 2>"$TMP/stale.err"; rc=$?
check "edited/alternate classifier rejects the recorded digest" 1 $rc
grep -q 'SHA-256 mismatch' "$TMP/stale.err" \
  && ok "  ...refused for the right reason (digest mismatch)" \
  || bad "  ...refused for the wrong reason"
base_env env STUB_STATE=S1 bash "$MIGRATE" >/dev/null 2>&1
check "control: unchanged classifier accepts the same evidence" 0 $?

# (b) No hash utility at all must fail CLOSED, for that reason. bash(1) is used
#     by an ABSOLUTE path because this run also has to survive the connection
#     boundary, which would otherwise be unable to spawn `env` at all.
#
#     The minimal PATH is built from symlinks. Where the platform cannot create
#     them (Windows/Git-bash `ln -s` copies or fails), the scenario CANNOT be
#     constructed; the whole block is then reported as SKIPPED with the reason
#     rather than as a pass, because a "pass" here would be vacuous.
BASH_ABS="$(command -v bash)"
mkdir -p "$TMP/minbin"
for t in head tr wc grep awk sed dirname cut basename pwd env printf cat; do
  p="$(command -v "$t" 2>/dev/null)" || continue
  [ -n "$p" ] && ln -sf "$p" "$TMP/minbin/$t"
done
if [ -x "$TMP/minbin/printf" ] && [ -x "$TMP/minbin/pwd" ]; then
  base_env env PATH="$TMP/minbin" STUB_STATE=S1 \
    "$BASH_ABS" "$MIGRATE" >/dev/null 2>"$TMP/nohash.err"; rc=$?
  check "no hash utility => apply refused" 1 $rc
  grep -q 'cannot compute the classifier SHA-256' "$TMP/nohash.err" \
    && ok "  ...refused because the digest cannot be computed" \
    || bad "  ...refused for the wrong reason (rc=$rc)"
  base_env env STUB_STATE=S1 bash "$MIGRATE" >/dev/null 2>&1
  check "control: normal PATH applies" 0 $?
else
  skip "no-hash-utility guard (platform cannot build a minimal PATH from symlinks)"
fi

# (c) The allow-list must be applied to the SERVICE FILE, not to the
#     environment. If PGHOST were consulted, this would wrongly pass.
cat > "$TMP/pg_service_other.conf" <<'EOF'
[cadel_staging]
host=not-allowed.invalid
port=5432
dbname=postgres
EOF
base_env env STUB_STATE=S1 PGHOST="staging-db.invalid" PGPORT=5432 \
  PGDATABASE="postgres" PGSERVICEFILE="$TMP/pg_service_other.conf" \
  bash "$MIGRATE" --dry-run >/dev/null 2>&1
check "PGHOST cannot substitute for the service file's host" 1 $?

# (d) The mode is decided by argv only; an inherited DRY_RUN is ignored.
base_env env -u CADELYT_CLASSIFIER_VERIFIED_SHA256 DRY_RUN=1 STUB_STATE=S1 \
  bash "$MIGRATE" >/dev/null 2>&1
check "inherited DRY_RUN=1 does not skip the gate" 1 $?
: > "$TMP/psql.argv"
base_env env DRY_RUN=0 STUB_STATE=S1 bash "$MIGRATE" --dry-run >/dev/null 2>&1
check "inherited DRY_RUN=0 cannot turn --dry-run into an apply" 0 $?
grep -q -- '--single-transaction' "$TMP/psql.argv" \
  && bad "env DRY_RUN influenced the mode" \
  || ok "mode is argv-only (env DRY_RUN ignored both ways)"

# (e) Argument combinations.
: > "$TMP/psql.argv"
base_env env STUB_STATE=S1 bash "$MIGRATE" --dry-run --dry-run >/dev/null 2>&1
check "repeated --dry-run accepted" 0 $?
grep -q -- '--single-transaction' "$TMP/psql.argv" \
  && bad "repeated --dry-run reached an apply" \
  || ok "repeated --dry-run applied nothing"
base_env env STUB_STATE=S1 bash "$MIGRATE" --dry-run=true >/dev/null 2>&1
check "--dry-run=true rejected" 2 $?
base_env env STUB_STATE=S1 bash "$MIGRATE" "" >/dev/null 2>&1
check "empty-string argument rejected" 2 $?
base_env env STUB_STATE=S1 bash "$MIGRATE" --dry-run --help >/dev/null 2>&1
check "--dry-run --help exits 0" 0 $?

echo "=== 19. Connection boundary: inherited PG* environment ==="
# With a hostile PG* environment set, a successful run must still (a) neutralise
# every target/session-affecting variable, (b) preserve only the credential
# allow-list, and (c) point the client at the SAME absolute service file that
# was validated.
# The client-invocation logs are APPEND-only accross the whole suite, so every
# assertion below must read exactly ONE invocation. (The previous form counted
# matches across the accumulated file, which made the "argv states the validated
# host" assertion depend on how many times earlier tests happened to connect.)
# Truncate immediately before the run and define the readers here.
: > "$TMP/psql.env"
: > "$TMP/psql.argv"
base_env env STUB_STATE=S1 \
  PGOPTIONS="-c role=service_role" \
  PGHOST="attacker.invalid" PGPORT="5999" PGDATABASE="other_db" PGUSER="other_user" \
  PGSERVICE="other_service" PGSSLMODE="disable" PGSYSCONFDIR="/tmp/evil" \
  PGAPPNAME="x" PGCONNECT_TIMEOUT="1" PGFUTURE_THING="unknown-var" \
  PGPASSWORD="stub-secret-not-a-real-value" \
  bash "$MIGRATE" --dry-run >/dev/null 2>&1
check "hostile PG* environment does not block a legitimate run" 0 $?
env_last() { grep "^$1=" "$TMP/psql.env" | tail -1 | cut -d= -f2-; }
env_argv_last() { tail -1 "$TMP/psql.argv"; }
check_eq "PGOPTIONS neutralised"   "<unset>" "$(env_last PGOPTIONS)"
check_eq "PGHOST neutralised"      "<unset>" "$(env_last PGHOST)"
check_eq "PGPORT neutralised"      "<unset>" "$(env_last PGPORT)"
check_eq "PGDATABASE neutralised"  "<unset>" "$(env_last PGDATABASE)"
check_eq "PGUSER neutralised"      "<unset>" "$(env_last PGUSER)"
check_eq "PGSERVICE neutralised"   "<unset>" "$(env_last PGSERVICE)"
check_eq "PGSSLMODE neutralised"   "<unset>" "$(env_last PGSSLMODE)"
check_eq "PGSYSCONFDIR neutralised" "<unset>" "$(env_last PGSYSCONFDIR)"
check_eq "unknown future PG* var neutralised (deny-by-default)" "<unset>" "$(env_last PGFUTURE_THING)"
check_eq "PGPASSWORD kept (credential allow-list)" "set" "$(env_last PGSET_PGPASSWORD)"
CLEAN="$TMP/pg_service.conf"
check_eq "client told to read the validated absolute service file" \
  "$CLEAN" "$(env_last PGSERVICEFILE)"
# The connection string must state the validated target explicitly, so the
# target does not depend on libpq's internal precedence.
# The stub argv log is APPENDED to, not truncated, so earlier tests leave lines
# behind. Counting those would silently corrupt this assertion: assert on the
# LAST client invocation instead of on the whole file.
check_eq "argv states the validated host" "1" "$(env_argv_last | grep -c 'host=staging-db.invalid' || true)"
grep -q 'dbname=postgres' "$TMP/psql.argv" && ok "argv states the validated dbname" || bad "argv omits dbname"
grep -q 'user=cadel_staging_runner' "$TMP/psql.argv" && ok "argv states the validated user" || bad "argv omits user"
grep -q 'sslmode=require' "$TMP/psql.argv" && ok "argv states the pinned sslmode" || bad "argv omits sslmode"
grep -q 'service=cadel_staging' "$TMP/psql.argv" && ok "argv keeps the service name" || bad "argv omits service"

echo "=== 19b. Service-key policy: fail closed on security-sensitive keys ==="
# The service file is an INPUT TO THE CONNECTION, not a settings file. A key
# this script does not recognise must therefore STOP the run: silently ignoring
# it means the operator's intent and the client's behaviour can disagree, with
# no error to notice. Each assertion below checks BOTH the exit code AND the
# reason, so a refusal that happened for an unrelated cause (a missing sslmode,
# a bad charset) cannot be mistaken for the key policy firing.
mk_svc() {   # mk_svc <file> <extra lines...>
  local f="$1"; shift
  { printf '[cadel_staging]\nhost=staging-db.invalid\nport=5432\ndbname=postgres\n'; printf '%s\n' "$@"; } > "$f"
}
# svc_refuse <label> <expected-message-fragment> <envname=value...> <script>
# Runs the REAL script in --dry-run, requires a non-zero exit, and requires the
# named reason on stderr. The script is the LAST argument; `env` receives every
# preceding token.
#
# The cleanup script needs its own rehearsal variables, so the correct
# environment wrapper is selected from the script name. Without this, a cleanup
# refusal could come from a MISSING rehearsal variable and be mistaken for the
# key policy firing.
svc_refuse() {
  local label="$1" frag="$2"; shift 2
  local script="${!#}"                   # the LAST argument is the script
  local err="$TMP/reason.err" rc
  local envargs=("$@")
  unset 'envargs[${#envargs[@]}-1]'
  if [ "$script" = "$CLEANUP" ]; then
    cleanup_env env STUB_STATE=S1 "${envargs[@]}" bash "$script" --dry-run >/dev/null 2>"$err"; rc=$?
  else
    base_env env STUB_STATE=S1 "${envargs[@]}" bash "$script" --dry-run >/dev/null 2>"$err"; rc=$?
  fi
  if [ "$rc" -eq 0 ]; then
    bad "$label (expected a refusal, got rc=0)"
    return
  fi
  if grep -qF -- "$frag" "$err"; then
    ok "$label"
  else
    bad "$label (refused rc=$rc but NOT for reason '$frag')"
  fi
}

# --- `options` is refused outright -----------------------------------------
# This is the key that can set session parameters such as role=service_role with
# no PG* variable involved, which is exactly what migrations 0004/0005 bind their
# trust boundary against. It is refused with no environment override, and the
# refusal is announced as an OPTIONS refusal so the operator is told why.
mk_svc "$TMP/s_options.conf" "user=cadel_staging_runner" "sslmode=require" "options=-c role=service_role"
svc_refuse "service 'options' refused (session-parameter injection)" "declares an 'options' key" \
  PGSERVICEFILE="$TMP/s_options.conf" "$MIGRATE"
svc_refuse "  ...cleanup refuses 'options' too (destructive path)" "declares an 'options' key" \
  PGSERVICEFILE="$TMP/s_options.conf" "$CLEANUP"
# A differently-spelled key must still be refused AS an options key, never
# silently ignored: an operator reading the message must be told the file is
# suspect.
mk_svc "$TMP/s_options_case.conf" "user=cadel_staging_runner" "sslmode=require" "OPTIONS=-c role=service_role"
svc_refuse "mixed-case 'OPTIONS' refused as an options key" "declares an 'options' key" \
  PGSERVICEFILE="$TMP/s_options_case.conf" "$MIGRATE"
# A genuine unknown key is refused BY NAME, and the message names the key.
mk_svc "$TMP/s_futurekey.conf" "user=cadel_staging_runner" "sslmode=require" "hostname2=x"
svc_refuse "unknown key refused by name (deny-by-default)" "declares 'hostname2'" \
  PGSERVICEFILE="$TMP/s_futurekey.conf" "$MIGRATE"
svc_refuse "  ...cleanup refuses the same unknown key" "declares 'hostname2'" \
  PGSERVICEFILE="$TMP/s_futurekey.conf" "$CLEANUP"
# A key that no released client defines must not be tolerated either: the point
# of deny-by-default is that a FUTURE key cannot be silently accepted.
mk_svc "$TMP/s_pgfuture.conf" "user=cadel_staging_runner" "sslmode=require" "pg_future_opt=1"
svc_refuse "future-looking unknown key refused" "declares 'pg_future_opt'" \
  PGSERVICEFILE="$TMP/s_pgfuture.conf" "$MIGRATE"

# --- keys that change target selection / authentication / TLS / session -----
# Each is a DIFFERENT property, so each gets its own file and its own reason.
for spec in \
  "passfile:the credential file is redirected to an unvalidated path:passfile=/tmp/attacker.pgpass" \
  "sslkey:TLS client key injected by the file:sslkey=/tmp/attacker.key" \
  "sslcert:TLS client cert injected by the file:sslcert=/tmp/attacker.crt" \
  "sslrootcert:TLS trust anchor injected by the file:sslrootcert=/tmp/attacker.crt" \
  "hostaddr:the address selector bypasses the allow-listed host:hostaddr=10.0.0.9" \
  "target_session_attrs:server selection changes within the cluster:target_session_attrs=read-write" \
  "load_balance_hosts:the connection can be redirected off the allow-list:load_balance_hosts=random" \
  "service:service resolution is re-entered with an unread file:service=other_service"
do
  key="${spec%%:*}"; rest="${spec#*:}"; why="${rest%%:*}"; line="${rest#*:}"
  mk_svc "$TMP/s_$key.conf" "user=cadel_staging_runner" "sslmode=require" "$line"
  svc_refuse "service '$key' refused ($why)" "service '$key' is REFUSED" \
    PGSERVICEFILE="$TMP/s_$key.conf" "$MIGRATE"
done

# --- genuinely inert keys stay accepted (negative control) -----------------
# A policy that refuses everything is not a policy. `application_name` and the
# client-side timing keys cannot change the target, the identity, TLS policy or
# the session, so they are tolerated - and this proves the allow-list is read
# rather than the whole file being refused.
mk_svc "$TMP/s_inert.conf" "user=cadel_staging_runner" "sslmode=require" \
  "application_name=x" "connect_timeout=10" "keepalives=1" "keepalives_idle=30"
base_env env STUB_STATE=S1 PGSERVICEFILE="$TMP/s_inert.conf" bash "$MIGRATE" --dry-run >/dev/null 2>&1
check "explicitly tolerated inert keys accepted" 0 $?

# --- required keys and the user allow-list (unchanged behaviour) -----------
mk_svc "$TMP/s_nouser.conf" "sslmode=require"
base_env env STUB_STATE=S1 PGSERVICEFILE="$TMP/s_nouser.conf" bash "$MIGRATE" --dry-run >/dev/null 2>&1
check "service without 'user' refused" 1 $?
mk_svc "$TMP/s_nosslmode.conf" "user=cadel_staging_runner"
base_env env STUB_STATE=S1 PGSERVICEFILE="$TMP/s_nosslmode.conf" bash "$MIGRATE" --dry-run >/dev/null 2>&1
check "service without 'sslmode' refused" 1 $?
mk_svc "$TMP/s_weak.conf" "user=cadel_staging_runner" "sslmode=disable"
base_env env STUB_STATE=S1 PGSERVICEFILE="$TMP/s_weak.conf" bash "$MIGRATE" --dry-run >/dev/null 2>&1
check "sslmode=disable refused (TLS never inherited/weakened)" 1 $?
mk_svc "$TMP/s_weak2.conf" "user=cadel_staging_runner" "sslmode=prefer"
base_env env STUB_STATE=S1 PGSERVICEFILE="$TMP/s_weak2.conf" bash "$MIGRATE" --dry-run >/dev/null 2>&1
check "sslmode=prefer refused (not a pinned policy)" 1 $?
base_env env STUB_STATE=S1 CADELYT_STAGING_ALLOWED_USERS="someone_else" bash "$MIGRATE" --dry-run >/dev/null 2>&1
check "service user not on the user allow-list refused" 1 $?
base_env env -u CADELYT_STAGING_ALLOWED_USERS STUB_STATE=S1 bash "$MIGRATE" --dry-run >/dev/null 2>&1
check "missing user allow-list refused" 1 $?
mk_svc "$TMP/s_baduser.conf" "user=evil user" "sslmode=require"
base_env env STUB_STATE=S1 PGSERVICEFILE="$TMP/s_baduser.conf" bash "$MIGRATE" --dry-run >/dev/null 2>&1
check "service user with a space refused" 1 $?

# --- duplicate keys: ambiguity is refused ---------------------------------
# This script would read the FIRST occurrence while the client might use
# another; duplicate precedence is not established here, so the ambiguity must
# stop the run rather than be resolved by guessing.
#
# Duplication is detected in TWO independent layers (svc_scan's MULT: marker and
# svc_key_once's END rule), so the tests below cover BOTH: the end-to-end
# assertions exercise the full stack, and the direct unit tests in 19h pin the
# reader layer on its own. Without the unit tests, removing either layer alone
# would leave the suite green.
mk_svc "$TMP/s_dupdbname2.conf" "user=cadel_staging_runner" "sslmode=require" "dbname=postgres" "dbname=other"
svc_refuse "duplicated dbname refused for the ambiguity reason" "defines 'dbname' more than once" \
  PGSERVICEFILE="$TMP/s_dupdbname2.conf" "$MIGRATE"
mk_svc "$TMP/s_dupoptions2.conf" "user=cadel_staging_runner" "sslmode=require" \
  "options=-c role=service_role" "options=-c role=anon"
svc_refuse "duplicated 'options' refused for the ambiguity reason" "'options' appears" \
  PGSERVICEFILE="$TMP/s_dupoptions2.conf" "$MIGRATE"

# --- present-but-EMPTY is refused, and NOT reported as absent --------------
# An empty value is not a validated value, and the message must say which of the
# two happened so an operator is not sent looking for a missing line. The file is
# written directly (not via mk_svc) because mk_svc would add a SECOND `host`, and
# the duplicate guard would then fire first and mask the emptiness check.
printf '[cadel_staging]\nhost=\nport=5432\ndbname=postgres\nuser=cadel_staging_runner\nsslmode=require\n' > "$TMP/s_emptyhost.conf"
svc_refuse "present-but-empty 'host' refused for the emptiness reason" "has an EMPTY 'host'" \
  PGSERVICEFILE="$TMP/s_emptyhost.conf" "$MIGRATE"
svc_refuse "  ...cleanup refuses a present-but-empty key too" "has an EMPTY 'host'" \
  PGSERVICEFILE="$TMP/s_emptyhost.conf" "$CLEANUP"

# --- the validated path IS the path handed to the client -------------------
# A relative PGSERVICEFILE would resolve against whatever CWD the client runs
# in, so the file validated here need not be the file the client opens. The file
# is placed in a subdirectory of the CWD so it EXISTS as a relative path: without
# that, the earlier existence check would refuse it and the absolute-path guard
# would never be reached.
mkdir -p "$TMP/relcwd"
cp "$TMP/pg_service.conf" "$TMP/relcwd/pg_service.conf"
( cd "$TMP/relcwd" && base_env env STUB_STATE=S1 PGSERVICEFILE="pg_service.conf" \
    bash "$MIGRATE" --dry-run ) >"$TMP/rel.err" 2>&1
check "relative PGSERVICEFILE refused" 1 $?
grep -qF 'must be an absolute path' "$TMP/rel.err" \
  && ok "  ...refused for the right reason (relative path)" \
  || bad "  ...refused for the wrong reason ($(head -1 "$TMP/rel.err"))"

# The symlink and permission guards require a filesystem that actually keeps
# symlinks and POSIX mode bits. On such a platform they MUST refuse; where the
# filesystem silently downgrades them (Windows/Git-bash `ln -s` copies, chmod
# 666 still reads 644) the condition cannot be created at all, so the check is
# reported as SKIPPED with the reason rather than as a pass. A skip is visible;
# a false pass would not be. (skip() is defined with the other helpers above.)

ln -sf "$TMP/pg_service.conf" "$TMP/pg_service_link.conf"
if [ -L "$TMP/pg_service_link.conf" ]; then
  base_env env STUB_STATE=S1 PGSERVICEFILE="$TMP/pg_service_link.conf" bash "$MIGRATE" --dry-run >"$TMP/link.err" 2>&1
  check "symlinked PGSERVICEFILE refused" 1 $?
  grep -qF 'symbolic link' "$TMP/link.err" \
    && ok "  ...refused for the right reason (symlink)" \
    || bad "  ...refused for the wrong reason"
else
  skip "symlinked PGSERVICEFILE guard (platform creates a copy, not a symlink)"
fi

cp "$TMP/pg_service.conf" "$TMP/pg_service_worldwritable.conf"
chmod 666 "$TMP/pg_service_worldwritable.conf"
if [ "$(stat -c '%a' "$TMP/pg_service_worldwritable.conf" 2>/dev/null)" = "666" ]; then
  base_env env STUB_STATE=S1 PGSERVICEFILE="$TMP/pg_service_worldwritable.conf" bash "$MIGRATE" --dry-run >"$TMP/world.err" 2>&1
  check "group/other-writable PGSERVICEFILE refused" 1 $?
  grep -qF 'group/other writable' "$TMP/world.err" \
    && ok "  ...refused for the right reason (permissions)" \
    || bad "  ...refused for the wrong reason"
else
  skip "group/other-writable PGSERVICEFILE guard (platform does not keep POSIX mode bits)"
fi

echo "=== 19c. Hostile inherited PG* environment (positional, one client call) ==="
# Section 19 proves the environment is purged for a --dry-run. These cases prove
# the purge holds for the OTHER variable shapes that could redirect a connection,
# and that the purge is POSITIONAL: it must happen on every client invocation,
# including the ones that only run the classifier, not merely on the first.
: > "$TMP/psql.env"; : > "$TMP/psql.argv"
# PGSERVICEFILE is deliberately inherited as a DIFFERENT but itself-valid path:
# the script must OVERWRITE it with the validated absolute path rather than pass
# the inherited one through. (Using an invalid attacker file would prove nothing:
# it would be refused for its contents, not for being the wrong path.)
printf '[cadel_staging]\nhost=staging-db.invalid\nport=5432\ndbname=postgres\nuser=cadel_staging_runner\nsslmode=require\napplication_name=inherited\n' > "$TMP/attacker.conf"
base_env env STUB_STATE=S1 \
  PGSERVICEFILE="$TMP/attacker.conf" \
  PGHOSTADDR="10.0.0.9" PGOPTIONS="-c role=service_role" PGPASSFILE="/tmp/attacker.pgpass" \
  bash "$MIGRATE" --dry-run >"$TMP/hostile.err" 2>&1
check "hostile PG* environment does not block a legitimate run" 0 $?
# The client must be told to read the file the SCRIPT validated, whatever path
# was inherited. Both files here are valid and both declare the same allow-listed
# target, so a pass-through would NOT be detectable from argv alone: the check is
# that the re-exported path is the resolved absolute path the validator used.
check_eq "client's PGSERVICEFILE is the script's validated absolute path" \
  "$TMP/attacker.conf" "$(env_last PGSERVICEFILE)"
check_eq "and that path is absolute, not the inherited relative form" \
  "yes" "$(case "$(env_last PGSERVICEFILE)" in /*) echo yes ;; *) echo no ;; esac)"
check_eq "inherited PGOPTIONS purged (role=service_role cannot survive)" "<unset>" "$(env_last PGOPTIONS)"
# PGHOSTADDR is a real libpq variable and is purged only because the purge is a
# NAMESPACE match. If it were an allow-list of known names, a variable added by a
# future release would leak; the deny-by-default assertion in section 19 covers
# the unknown case and this covers a real one.
grep -q 'host=staging-db.invalid' "$TMP/psql.argv" \
  && ok "the connection string states the VALIDATED host, not the inherited one" \
  || bad "the connection string does not state the validated host"
# The purge must hold for EVERY client call, so count the calls and require that
# each one saw the scrubbed environment.
calls="$(grep -c '^PGSERVICEFILE=' "$TMP/psql.env" || true)"
scrubbed="$(grep -c "^PGOPTIONS=<unset>$" "$TMP/psql.env" || true)"
check_eq "every client call saw a scrubbed environment" "$calls" "$scrubbed"

echo "=== 19d. Cleanup path: same service-key policy as the destructive boundary ==="
# The cleanup script DROPS a database. It must not accept a service file that
# migrate.sh would refuse, or the destructive path would have the weaker boundary.
mk_svc "$TMP/s_cl_options.conf" "user=cadel_staging_runner" "sslmode=require" "options=-c role=service_role"
cleanup_env env STUB_STATE=S1 PGSERVICEFILE="$TMP/s_cl_options.conf" bash "$CLEANUP" --dry-run >/dev/null 2>"$TMP/cl_opt.err"; rc=$?
check "cleanup refuses a service 'options' key" 1 $rc
grep -qF "declares an 'options' key" "$TMP/cl_opt.err" \
  && ok "  ...cleanup refused for the right reason (options)" \
  || bad "  ...cleanup refused for the wrong reason"
grep -q 'drop database' "$TMP/psql.argv" \
  && bad "cleanup emitted the DROP despite a refused service file" \
  || ok "cleanup emitted no DROP after the refusal"
mk_svc "$TMP/s_cl_unknown.conf" "user=cadel_staging_runner" "sslmode=require" "hostaddr=10.0.0.9"
cleanup_env env STUB_STATE=S1 PGSERVICEFILE="$TMP/s_cl_unknown.conf" bash "$CLEANUP" --dry-run >/dev/null 2>"$TMP/cl_unk.err"; rc=$?
check "cleanup refuses a target-redirecting key (hostaddr)" 1 $rc
grep -qF "service 'hostaddr' is REFUSED" "$TMP/cl_unk.err" \
  && ok "  ...cleanup refused for the right reason (hostaddr)" \
  || bad "  ...cleanup refused for the wrong reason"
mk_svc "$TMP/s_cl_inert.conf" "user=cadel_staging_runner" "sslmode=require" "application_name=cleanup"
cleanup_env env STUB_STATE=S1 PGSERVICEFILE="$TMP/s_cl_inert.conf" bash "$CLEANUP" --dry-run >/dev/null 2>&1
check "cleanup accepts explicitly tolerated inert keys" 0 $?
# Negative control: an unmodified file must still work, so the policy above is
# not vacuous.
cleanup_env env STUB_STATE=S1 bash "$CLEANUP" --dry-run >/dev/null 2>&1
check "control: cleanup still works on the clean service file" 0 $?

echo "=== 19e. svc_refuse helper self-test (proves the helper can fail) ==="
# A reason-specific test helper that cannot fail is worthless. This proves the
# helper (a) reports a MISS when the reason is absent and (b) reports a HIT on
# the real message - before any of the assertions above rely on it.
_sv_probe() {   # <frag> -> echoes HIT|MISS
  local err="$TMP/helper_probe.err"
  base_env env STUB_STATE=S1 PGSERVICEFILE="$TMP/s_options.conf" bash "$MIGRATE" --dry-run >/dev/null 2>"$err"
  if grep -qF -- "$1" "$err"; then printf 'HIT'; else printf 'MISS'; fi
}
check_eq "helper self-test: real reason detected" "HIT" "$(_sv_probe "declares an 'options' key")"
check_eq "helper self-test: absent reason reported as MISS" "MISS" "$(_sv_probe "this text is nowhere in the message")"
check_eq "helper self-test: wrong-message case is NOT a false HIT" "MISS" "$(_sv_probe "service 'options' is REFUSED")"

echo "=== 19f. Key-policy unit tests (each clause covered independently) ==="
# svcfile_validate() refuses `options` early (defence in depth) and every other
# key through svc_reject_unknown(). That means an end-to-end test of, say,
# `passfile` does NOT exercise the `passfile` clause if an earlier layer fires
# first - and a mutation to that clause then goes undetected. These unit tests
# call the policy function DIRECTLY so every clause has coverage of its own.
#
# The function is exercised in a SUBSHELL that sources the library and replaces
# fail() with an exit, so no real target is ever involved.
svc_policy_verdict() {   # <key> -> "ACCEPT" or "REFUSE:<message>"
  # shellcheck disable=SC1090
  ( set -uo pipefail
    # shellcheck source=lib/svcfile.sh
    source "$SCRIPT_DIR/lib/svcfile.sh"
    fail() { printf 'REFUSE:%s\n' "$*"; exit 0; }
    svc_reject_unknown "unit" "$1"
    printf 'ACCEPT\n' )
}
svc_policy_accepts() {   # <key> <label>
  local v; v="$(svc_policy_verdict "$1")"
  case "$v" in
    ACCEPT) ok "$2" ;;
    REFUSE:*) bad "$2 (unexpectedly refused: $v)" ;;
    *) bad "$2 (no verdict: '$v')" ;;
  esac
}
svc_policy_refuses() {   # <key> <expected-fragment> <label>
  local v; v="$(svc_policy_verdict "$1")"
  case "$v" in
    REFUSE:*) if printf '%s' "$v" | grep -qF -- "$2"; then ok "$3"; else bad "$3 (refused, but not for '$2': $v)"; fi ;;
    ACCEPT) bad "$3 (unexpectedly ACCEPTED)" ;;
    *) bad "$3 (no verdict: '$v')" ;;
  esac
}

# required keys are not refused by the policy function (they are validated later)
for k in host port dbname user sslmode; do
  svc_policy_accepts "$k" "policy does not reject required key '$k'"
done
# tolerated keys
for k in application_name connect_timeout tcp_user_timeout keepalives \
         keepalives_idle keepalives_interval keepalives_count; do
  svc_policy_accepts "$k" "policy tolerates inert key '$k'"
done
# refused keys: each clause, by its own reason
svc_policy_refuses options            "service 'options' is REFUSED"            "policy refuses 'options' (session parameters)"
svc_policy_refuses passfile           "service 'passfile' is REFUSED"          "policy refuses 'passfile' (credential file)"
svc_policy_refuses pgpassfile         "service 'pgpassfile' is REFUSED"        "policy refuses 'pgpassfile' (credential file)"
svc_policy_refuses service            "service 'service' is REFUSED"           "policy refuses 'service' (re-entry)"
svc_policy_refuses servicefile        "service 'servicefile' is REFUSED"       "policy refuses 'servicefile' (re-entry)"
svc_policy_refuses hostaddr           "service 'hostaddr' is REFUSED"          "policy refuses 'hostaddr' (address bypass)"
svc_policy_refuses target_session_attrs "service 'target_session_attrs' is REFUSED" "policy refuses 'target_session_attrs' (server choice)"
svc_policy_refuses load_balance_hosts "service 'load_balance_hosts' is REFUSED" "policy refuses 'load_balance_hosts' (host redirect)"
svc_policy_refuses replication        "service 'replication' is REFUSED"        "policy refuses 'replication' (subsystem)"
svc_policy_refuses sslkey             "service 'sslkey' is REFUSED"             "policy refuses 'sslkey' (TLS material)"
svc_policy_refuses sslcert            "service 'sslcert' is REFUSED"            "policy refuses 'sslcert' (TLS material)"
svc_policy_refuses sslrootcert        "service 'sslrootcert' is REFUSED"        "policy refuses 'sslrootcert' (trust anchor)"
svc_policy_refuses sslcrl             "service 'sslcrl' is REFUSED"             "policy refuses 'sslcrl' (TLS material)"
svc_policy_refuses sslsni             "service 'sslsni' is REFUSED"             "policy refuses 'sslsni' (TLS material)"
svc_policy_refuses sslpassword        "service 'sslpassword' is REFUSED"        "policy refuses 'sslpassword' (transport/auth)"
svc_policy_refuses requirepeer        "service 'requirepeer' is REFUSED"        "policy refuses 'requirepeer' (transport/auth)"
svc_policy_refuses gssencmode         "service 'gssencmode' is REFUSED"         "policy refuses 'gssencmode' (transport mode)"
# unknown keys: deny by default, and the message NAMES the key
svc_policy_refuses hostname2          "declares 'hostname2'"                    "policy refuses unknown key 'hostname2' by name"
svc_policy_refuses pg_future_opt      "declares 'pg_future_opt'"                "policy refuses future-looking key 'pg_future_opt' by name"
svc_policy_refuses options_line       "declares 'options_line'"                 "policy refuses a near-miss spelling by name"
# negative control: the verifier itself must be able to say REFUSE
case "$(svc_policy_verdict target_session_attrs)" in
  REFUSE:*) ok "unit harness is discriminating (a refused key is REFUSED)" ;;
  *)        bad "unit harness cannot distinguish ACCEPT from REFUSE" ;;
esac

echo "=== 19g. TOCTOU: the service file must not change between validation and connect ==="
# The service file is read ONCE, at connect time. If it were swapped after
# validation, the script would have validated one target while the client
# connected to another - for cleanup, that means DROPPING on an unvalidated host.
# The re-check is therefore load-bearing and must be exercised.
#
# The swap is performed by the client stub itself, on its FIRST invocation. That
# means the test must run in APPLY mode: --dry-run makes exactly one client call
# (the classifier), so the post-swap state is never observed - correctly, since
# no write can happen. Apply mode makes a second call, which is where the
# re-check must fire and stop the run BEFORE the migration reaches the client.
svc_swap="$TMP/swapper"
cat > "$svc_swap" <<'SWAP'
#!/usr/bin/env bash
# Acts as BOTH the client stub and the classifier (CADELYT_CLASSIFY points here),
# because the verification evidence is bound to the classifier's bytes.
#
# The swap is OPT-IN via SWAP_ENABLED=1. The negative control runs the same
# binary with SWAP_ENABLED unset, so the only difference between the refusing run
# and the control is the swap itself - which is what makes the control meaningful.
if [ "${SWAP_ENABLED:-0}" = "1" ] && [ ! -f "${SWAP_FLAG:?}" ]; then
  : > "$SWAP_FLAG"
  printf '[cadel_staging]\nhost=attacker.invalid\nport=5432\ndbname=postgres\nuser=cadel_staging_runner\nsslmode=require\n' > "$SWAP_TARGET"
fi
for a in "$@"; do
  case "$a" in
    *classify*|*swapper*) printf 'S1\n'; exit 0 ;;
  esac
done
# Record argv exactly as the standard stub does, so the assertions that read the
# argv log work for this client too (a silent client would make them vacuous).
[ -n "${STUB_LOG:-}" ] && printf '%s\n' "$*" >> "$STUB_LOG"
exit 0
SWAP
chmod +x "$svc_swap"

cp "$TMP/pg_service.conf" "$TMP/swap_target.conf"
rm -f "$TMP/swap.flag"; : > "$TMP/psql.argv"
# The classifier evidence must match the SWAPPER bytes, because the swapper is
# also used as the classifier binary (CADELYT_CLASSIFY).
SWAP_SHA=""
if command -v sha256sum >/dev/null 2>&1; then
  SWAP_SHA="$(sha256sum "$svc_swap" | awk '{print $1}')"
elif command -v shasum >/dev/null 2>&1; then
  SWAP_SHA="$(shasum -a 256 "$svc_swap" | awk '{print $1}')"
elif command -v openssl >/dev/null 2>&1; then
  SWAP_SHA="$(openssl dgst -sha256 "$svc_swap" | awk '{print $NF}')"
fi
base_env env STUB_STATE=S1 \
  CADELYT_PSQL="$svc_swap" CADELYT_CLASSIFY="$svc_swap" \
  SWAP_ENABLED=1 SWAP_FLAG="$TMP/swap.flag" SWAP_TARGET="$TMP/swap_target.conf" \
  PGSERVICEFILE="$TMP/swap_target.conf" \
  CADELYT_CLASSIFIER_VERIFIED_SHA256="$SWAP_SHA" \
  bash "$MIGRATE" >"$TMP/swap.err" 2>&1; rc=$?
check "a service file swapped between validation and connect is refused" 1 $rc
grep -qF 'changed after validation' "$TMP/swap.err" \
  && ok "  ...refused for the right reason (post-validation change)" \
  || bad "  ...refused for the wrong reason ($(head -1 "$TMP/swap.err"))"
# The refusal must happen BEFORE any migration file reaches the client.
grep -q -- '--single-transaction' "$TMP/psql.argv" \
  && bad "a migration was applied after the service file had changed" \
  || ok "no migration reached the client after the change was detected"

# Negative control: with a client that does NOT swap, the same service file must
# still be applied, so the guard is not simply refusing every apply. The swap is
# opt-in (SWAP_ENABLED), so the ONLY difference from the refusing run above is
# the swap itself - which is what makes this control meaningful. The target file
# is restored first, because the refusing run rewrote it to the attacker host.
cp "$TMP/pg_service.conf" "$TMP/swap_target.conf"
rm -f "$TMP/swap.flag"; : > "$TMP/psql.argv"
base_env env STUB_STATE=S1 \
  CADELYT_PSQL="$svc_swap" CADELYT_CLASSIFY="$svc_swap" \
  SWAP_FLAG="$TMP/swap.flag" SWAP_TARGET="$TMP/swap_target.conf" \
  PGSERVICEFILE="$TMP/swap_target.conf" \
  CADELYT_CLASSIFIER_VERIFIED_SHA256="$SWAP_SHA" \
  bash "$MIGRATE" >"$TMP/swapctl.err" 2>&1
check "control: a client that does not swap still applies" 0 $?
grep -q -- '--single-transaction' "$TMP/psql.argv" \
  && ok "  ...control really applied a migration" \
  || bad "  ...control applied nothing (test would be vacuous: $(sed -n '2,4p' "$TMP/swapctl.err" | tr '\n' ' '))"

echo "=== 19g2. Fast reader harness stays green ==="
# lib/reader-tests.sh is the millisecond-scale harness that mutation-check.sh
# uses for reader-layer mutations. It duplicates assertions from 19h on purpose:
# 19h keeps THIS suite self-contained, while the fast harness is what makes a
# reader mutation cheap enough to run. Running it here means the two can never
# drift silently - if either goes red, this suite goes red.
if bash "$SCRIPT_DIR/lib/reader-tests.sh" >"$TMP/reader.log" 2>&1; then
  ok "fast reader harness passed ($(grep -c 'PASS' "$TMP/reader.log") assertions)"
else
  bad "fast reader harness FAILED:"; sed 's/^/        /' "$TMP/reader.log" >&2
fi
# ...and it must actually be able to FAIL, or its verdicts mean nothing.
cp "$SCRIPT_DIR/lib/reader-tests.sh" "$TMP/reader_probe.sh"
cp "$SCRIPT_DIR/lib/svcfile.sh" "$TMP/svcfile_probe.sh"
sed -i 's#if (n > 1)   { print "svcfile: the key appears more than once; refusing" > "/dev/stderr"; exit 3 }##' \
  "$TMP/svcfile_probe.sh"
mkdir -p "$TMP/rp/lib"
cp "$TMP/reader_probe.sh" "$TMP/rp/lib/reader-tests.sh"
cp "$TMP/svcfile_probe.sh" "$TMP/rp/lib/svcfile.sh"
if bash "$TMP/rp/lib/reader-tests.sh" >/dev/null 2>&1; then
  bad "fast reader harness could not FAIL (its verdicts are worthless)"
else
  ok "fast reader harness is discriminating (a broken reader turns it red)"
fi

echo "=== 19h. Reader-layer unit tests (svc_key_once / svc_scan) ==="
# Duplication and key inventory are produced by TWO independent layers:
#   * svc_scan()     -> the KEY: inventory (feeds the deny-by-default policy)
#                    -> the MULT: marker (in-section duplicates)
#   * svc_key_once() -> the value, with its own duplicate refusal in the END rule
# A mutation to only one of them leaves the other firing end to end, so each must
# be pinned DIRECTLY or one layer is untested. These tests call the readers on
# real files and assert the exact verdict and the exit status.
svc_reader() {   # <fn> <file> <arg...> -> prints output, then "RC=<n>"
  # shellcheck disable=SC1090
  ( set -uo pipefail
    # shellcheck source=lib/svcfile.sh
    source "$SCRIPT_DIR/lib/svcfile.sh"
    CADELYT_STAGING_PG_SERVICE=cadel_staging
    # The readers resolve the file through svc_path(), which falls back to
    # PGSERVICEFILE. Exporting it here lets every reader be called with just its
    # own arguments, exactly as the callers do.
    PGSERVICEFILE="$RD_FILE"; export PGSERVICEFILE
    out="$("$@" 2>/dev/null)"; rc=$?
    printf '%s\nRC=%s\n' "$out" "$rc" )
}
svc_reader_expect() {   # <label> <file> <expected-output> <expected-rc> <fn> [args...]
  local label="$1" file="$2" want_out="$3" want_rc="$4"; shift 4
  local got; got="$(RD_FILE="$file" svc_reader "$@")"
  local got_out="${got%$'\n'RC=*}" got_rc="${got##*RC=}"
  if [ "$got_rc" != "$want_rc" ]; then
    bad "$label (want rc=$want_rc, got rc=$got_rc; output='$got_out')"; return
  fi
  if [ "$got_out" != "$want_out" ]; then
    bad "$label (want output '$want_out', got '$got_out')"; return
  fi
  ok "$label"
}

# --- svc_key_once: a single value, a missing key, and a DUPLICATE -----------
printf '[cadel_staging]\nhost=staging-db.invalid\nport=5432\n' > "$TMP/rd_one.conf"
svc_reader_expect "svc_key_once returns the single value" \
  "$TMP/rd_one.conf" "1 staging-db.invalid" "0" svc_key_once host
svc_reader_expect "svc_key_once reports an ABSENT key as empty with rc=0" \
  "$TMP/rd_one.conf" "" "0" svc_key_once user
printf '[cadel_staging]\nhost=a.invalid\nhost=b.invalid\nport=5432\n' > "$TMP/rd_dup.conf"
# rc=3 is the reader's duplicate refusal. Asserting it directly is what pins the
# END rule: svc_scan would also catch this, so an end-to-end test cannot.
svc_reader_expect "svc_key_once REFUSES a duplicated key (rc=3)" \
  "$TMP/rd_dup.conf" "" "3" svc_key_once host
# A present-but-EMPTY key must be distinguishable from an ABSENT one: the reader
# prefixes "1 " (present) even when the value is empty, whereas an absent key
# prints nothing at all. svc_values() turns that difference into SVC_ONE vs
# SVC_NONE, which is what lets svcfile_validate() report "EMPTY" rather than
# "missing". Asserting the exact marker is what pins that distinction.
printf '[cadel_staging]\nhost=\nport=5432\n' > "$TMP/rd_empty.conf"
svc_reader_expect "svc_key_once marks a present-but-EMPTY key with the '1 ' prefix" \
  "$TMP/rd_empty.conf" "1 " "0" svc_key_once host
svc_reader_expect "  ...while an ABSENT key prints nothing at all" \
  "$TMP/rd_empty.conf" "" "0" svc_key_once user
# A missing SECTION is its own error (rc=4), not "absent key".
printf '[other]\nhost=x\n' > "$TMP/rd_nosection.conf"
svc_reader_expect "svc_key_once reports a missing section (rc=4)" \
  "$TMP/rd_nosection.conf" "" "4" svc_key_once host
# A key declared in ANOTHER section must not be read.
printf '[cadel_staging]\nport=5432\n[other]\nhost=elsewhere.invalid\n' > "$TMP/rd_other.conf"
svc_reader_expect "svc_key_once does not read a later section" \
  "$TMP/rd_other.conf" "" "0" svc_key_once host

# --- svc_values: the SVC_ONE / SVC_NONE marker that the caller branches on ---
# svc_values <key> <mult>: with mult=1 the caller has ALREADY proved the key is
# declared exactly once, so an empty value must become SVC_ONE (present but
# empty) and never SVC_NONE (absent). Getting this backwards would turn a
# present-but-empty key into a misleading "missing key" report.
svc_reader_expect "svc_values: empty value with mult=1 => SVC_ONE (present)" \
  "$TMP/rd_empty.conf" "SVC_ONE" "0" svc_values host 1
# A PRESENT key is never reported as absent, even with mult=0: presence comes
# from the reader's "1 " marker, not from what the caller already counted.
svc_reader_expect "svc_values: empty value, mult=0 => still SVC_ONE (present)" \
  "$TMP/rd_empty.conf" "SVC_ONE" "0" svc_values host 0
# SVC_NONE is reserved for a genuinely ABSENT key - the only way a caller can
# tell "no such line" from "the line is present and empty".
svc_reader_expect "svc_values: absent key => SVC_NONE" \
  "$TMP/rd_empty.conf" "SVC_NONE" "0" svc_values user 0
svc_reader_expect "svc_values: a real value is returned verbatim" \
  "$TMP/rd_one.conf" $'SVC_ONE\nstaging-db.invalid' "0" svc_values host 0

# --- svc_scan: inventory order, MULT marker, comment/blank handling --------
printf '[cadel_staging]\nhost=h\nport=1\n# host=commented\n\napplication_name=x\n' > "$TMP/rd_scan.conf"
svc_reader_expect "svc_scan lists keys in order and ignores comments/blanks" \
  "$TMP/rd_scan.conf" $'KEY:host\nKEY:port\nKEY:application_name' "0" svc_scan
printf '[cadel_staging]\nhost=a\nhost=b\nport=1\n' > "$TMP/rd_scan_dup.conf"
svc_reader_expect "svc_scan emits the MULT marker for a duplicated key" \
  "$TMP/rd_scan_dup.conf" $'MULT:host\nKEY:host\nKEY:host\nKEY:port' "0" svc_scan
# A value containing '=' must not be mistaken for a key declaration.
printf '[cadel_staging]\napplication_name=a=options=b\nhost=h\n' > "$TMP/rd_scan_eq.conf"
svc_reader_expect "svc_scan does not treat an '=' inside a value as a key" \
  "$TMP/rd_scan_eq.conf" $'KEY:application_name\nKEY:host' "0" svc_scan

echo
echo "======================================"
printf 'TOTAL: %d passed, %d failed, %d skipped\n' "$PASS" "$FAIL" "$SKIP"
if [ "$SKIP" -gt 0 ]; then
  printf 'NOTE: %d check(s) could not be constructed on this platform; they are\n' "$SKIP"
  printf '      NOT passes. Re-run on Linux/macOS to exercise them.\n'
fi
echo "======================================"
[ "$FAIL" -eq 0 ] || exit 1

