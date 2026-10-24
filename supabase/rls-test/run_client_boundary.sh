#!/bin/sh
# ===========================================================================
# run_client_boundary.sh — the ONLY trustworthy way to test the service_role
# trust boundary.
# ===========================================================================
# A superuser session cannot demonstrate what a CLIENT can do: it can SET ROLE
# anywhere. This script therefore opens a SEPARATE connection as the real
# PostgREST login role (`authenticator`, rolsuper = false) over TCP loopback and
# runs 41_test_service_role_boundary_client.sql there.
#
# Usage (from the repo root, container already running):
#   sh supabase/rls-test/run_client_boundary.sh
#
# Requires that the image's pg_hba.conf permits a non-superuser TCP login
# (`host all all 127.0.0.1/32 trust` on supabase/postgres 15.19.0.004).
# If it does not, the case is reported UNVERIFIED — never PASS.
#
# Exit codes: 0 PASS, 1 FAIL, 2 UNVERIFIED, 3 runner error.
# ===========================================================================

CONTAINER=cadelyt-rls-test
SCRIPT_DIR=$(dirname "$0")
FILE="$SCRIPT_DIR/41_test_service_role_boundary_client.sql"

# Resolve a working docker CLI. Under Git-Bash/MSYS the bare `docker` may point
# at a shim that cannot be executed; prefer docker.exe when present.
DOCKER=docker
if ! docker version >/dev/null 2>&1; then
  if command -v docker.exe >/dev/null 2>&1; then
    DOCKER=docker.exe
  elif [ -x "/c/Program Files/Docker/Docker/resources/bin/docker.exe" ]; then
    DOCKER="/c/Program Files/Docker/Docker/resources/bin/docker.exe"
  fi
fi

# NOTE ON SHELLS: this works under POSIX sh and Git-Bash. `docker ps --format`
# output can carry a trailing CR under Git-Bash, so the check strips CR rather
# than matching the bare name.
RUNNING=$("$DOCKER" ps --filter "name=$CONTAINER" --format '{{.Names}}' 2>/dev/null | tr -d '\r' | grep -x "$CONTAINER")
if [ -z "$RUNNING" ]; then
  echo "RUNNER ERROR: container $CONTAINER is not running"
  exit 3
fi

OUT=$("$DOCKER" cp "$FILE" "$CONTAINER":/tmp/41_client.sql >/dev/null 2>&1 \
      && "$DOCKER" exec "$CONTAINER" \
           psql -h 127.0.0.1 -U authenticator -d postgres \
                --set ON_ERROR_STOP=0 -f /tmp/41_client.sql 2>&1)
CODE=$?

if [ "$CODE" -ne 0 ] && echo "$OUT" | grep -q 'Peer authentication failed\|no pg_hba.conf entry\|FATAL:'; then
  echo "UNVERIFIED: this image does not permit a non-superuser TCP login."
  echo "            The trust boundary was NOT tested end-to-end here."
  echo "            A superuser session cannot substitute for this test."
  exit 2
fi

RESULT=$(echo "$OUT" | grep -o 'BOUNDARY_RESULT.*')

if [ -z "$RESULT" ]; then
  echo "$OUT"
  echo "RUNNER ERROR: probe produced no BOUNDARY_RESULT line"
  exit 3
fi

echo "$RESULT"

SUPER=$(echo "$RESULT" | sed -n 's/.*super=\([a-z]*\).*/\1/p')
FORGED=$(echo "$RESULT" | sed -n 's/.*forged=\([a-z]*\).*/\1/p')
BLOCKED=$(echo "$RESULT" | sed -n 's/.*blocked=\([a-z]*\).*/\1/p')
LEAKED=$(echo "$RESULT" | sed -n 's/.*leaked=\(-\?[0-9]*\).*/\1/p')
STATE=$(echo "$RESULT" | sed -n 's/.*state=\([A-Za-z0-9]*\).*/\1/p')
OWNER_OK=$(echo "$RESULT" | sed -n 's/.*owner_ok=\([a-z]*\).*/\1/p')
FIXTURES_OK=$(echo "$RESULT" | sed -n 's/.*fixtures_ok=\([a-z]*\).*/\1/p')
KIND=$(echo "$RESULT" | sed -n 's/.*kind=\([a-z_]*\).*/\1/p')

if [ "$SUPER" != "f" ]; then
  echo "UNVERIFIED: probe session is a SUPERUSER (super=$SUPER); cannot prove client behaviour."
  exit 2
fi

# PASS requires: a genuine non-superuser session, the forgery attempt actually
# reaching service_role (so the test is meaningful), the write blocked, and no
# row leaked.
record() {
  "$DOCKER" exec "$CONTAINER" psql -U supabase_admin -d postgres -q -c \
    "insert into test.env_facts(key,value) values ('client_boundary_verdict','$1')
     on conflict (key) do update set value = excluded.value;" >/dev/null 2>&1
  "$DOCKER" exec "$CONTAINER" psql -U supabase_admin -d postgres -q -c \
    "insert into test.env_facts(key,value) values ('client_boundary_evidence','$RESULT')
     on conflict (key) do update set value = excluded.value;" >/dev/null 2>&1
}

# A missing fixture is an ENVIRONMENT problem, not a security verdict. Report it
# as such and refuse to emit PASS or FAIL, because P0002 WALLET_NOT_FOUND would
# otherwise look like "the write was blocked" (a false pass).
if [ "$FIXTURES_OK" != "t" ]; then
  echo "UNVERIFIED: required fixtures are missing (fixtures_ok=$FIXTURES_OK)."
  echo "            Re-seed first: select test.begin_file('seed');"
  echo "            result: $RESULT"
  exit 2
fi

# The positive control must hold. If a legitimate OWNER write fails, the
# deployment is broken (for example the trigger cannot EXECUTE its helper), and
# a "blocked" cross-user write proves nothing. This guard prevents a missing
# EXECUTE grant from being misreported as an enforced trust boundary.
if [ "$OWNER_OK" != "t" ]; then
  record FAIL
  echo "BROKEN DEPLOY: legitimate owner write FAILED (owner_ok=$OWNER_OK)."
  echo "      A blocked cross-user write here is NOT proof of a working boundary."
  echo "      result: $RESULT"
  exit 1
fi

# PASS requires ALL of:
#   * genuine non-superuser session (checked above)
#   * the forgery actually reached service_role, so the test is meaningful
#   * the write was rejected by the OWNER CHECK (P0003) - NOT by a privilege error
#   * no row leaked
#   * the legitimate owner write succeeded (positive control)
if [ "$BLOCKED" = "t" ] && [ "$LEAKED" = "0" ] && [ "$STATE" = "P0003" ] \
   && [ "$KIND" = "owner_check" ] && [ "$OWNER_OK" = "t" ]; then
  record PASS
  echo "PASS: non-superuser client (super=$SUPER) reached service_role (forged=$FORGED)"
  echo "      cross-user write BLOCKED by owner check ($STATE, kind=$KIND), leaked=$LEAKED."
  echo "      positive control: legitimate owner write SUCCEEDED (owner_ok=$OWNER_OK)."
  exit 0
fi

# 42501 is deliberately NOT accepted: that is what a missing EXECUTE grant or a
# pure RLS rejection looks like, and neither demonstrates the trust boundary.
record FAIL
echo "FAIL: forged=$FORGED blocked=$BLOCKED leaked=$LEAKED owner_ok=$OWNER_OK kind=$KIND state=$STATE"
echo "      The trust boundary is NOT demonstrated (P0003 / owner_check required)."
exit 1
