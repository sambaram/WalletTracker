#!/usr/bin/env bash
# ===========================================================================
# cleanup_rehearsal.sh — guarded drop of the restore-rehearsal database
# ===========================================================================
# H2 fixes: strict error handling, required-variable checks, and a FRESH,
# explicit identity check immediately before the database-changing command.
#
# Fail-closed when the rehearsal name or allow-list is missing, empty,
# inconsistent, or not explicitly approved. Never invents hosts/ids/credentials.
#
# LF-only by policy. See .gitattributes and README.
# ===========================================================================
# --- H1: CRLF check MUST be the first executable line ----------------------
# bash parses the whole file before running it, so a CRLF copy can die before
# any later guard runs. Checking here means a contaminated copy stops with a
# clear message instead of a confusing parse error.
if [ "$(head -c 4096 "$0" | tr -cd '\r' | wc -c)" -gt 0 ]; then
  echo "STOP: CRLF line endings detected in $0. Re-save as LF." >&2
  exit 1
fi

set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

DRY_RUN=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    -h|--help) echo "Usage: cleanup_rehearsal.sh [--dry-run]"; exit 0 ;;
    *) echo "STOP: unknown argument '$arg'" >&2; exit 2 ;;
  esac
done

PSQL_BIN="${CADELYT_PSQL:-psql}"
fail() { printf 'STOP: %s\n' "$*" >&2; exit 1; }
note() { printf '%s\n' "$*"; }

# ---------------------------------------------------------------------------
# Service-file validator, SHARED with migrate.sh (see lib/svcfile.sh).
#
# This script is the DESTRUCTIVE path. It must never have a WEAKER service-file
# boundary than the migration driver: whichever keys and values migrate.sh
# refuses, this script must refuse for the same reason, from the same code. It
# is therefore sourced rather than reimplemented.
#
# A missing or unreadable validator is a HARD STOP, and the function it promises
# is confirmed to exist before anything relies on it.
# ---------------------------------------------------------------------------
# shellcheck source=lib/svcfile.sh
source "$SCRIPT_DIR/lib/svcfile.sh" \
  || fail "cannot load the service-file validator ($SCRIPT_DIR/lib/svcfile.sh). Refusing to run without it."
command -v svcfile_validate >/dev/null 2>&1 \
  || fail "the service-file validator loaded but does not define svcfile_validate(). Refusing to run without it."

# NOTE: the key parser is NOT duplicated here. All service-file reads go through
# lib/svcfile.sh's svcfile_validate(), so cleanup can never drift from migrate.

# ---------------------------------------------------------------------------
# CONNECTION BOUNDARY (identical to migrate.sh - the destructive script must not
# have a weaker boundary than the migration driver).
#
# run_psql()
#   1. PURGES every inherited `PG*` variable except PGPASSWORD/PGPASSFILE. The
#      rule is a NAMESPACE match, so it is deny-by-default;
#   2. re-exports PGSERVICEFILE as the ABSOLUTE path this script validated, so
#      the file used for validation is the file the client reads;
#   3. STATES the intended target explicitly (host/port/dbname/user/sslmode)
#      from the same validated values as `service=`, so the target does not
#      depend on knowing which source libpq prefers.
#
# NOT ESTABLISHED (runtime verification required; never assumed): libpq's
# internal precedence, a compiled-in system service file of the same name, and
# TLS material other than sslmode (declare it in the service file).
# ---------------------------------------------------------------------------
PG_ENV_KEEP="PGPASSWORD PGPASSFILE"

pg_env_is_kept() {
  local v="$1" k
  for k in $PG_ENV_KEEP; do
    [ "$v" = "$k" ] && return 0
  done
  return 1
}

pg_env_purge_names() {
  local v
  while IFS= read -r v; do
    case "$v" in
      PG*) pg_env_is_kept "$v" || printf '%s ' "$v" ;;
    esac
  done < <(compgen -e)
}

run_psql() {
  [ -n "${CONNINFO:-}" ] || fail "internal: connection not resolved. The identity check must run before any client invocation."
  [ -n "${SERVICE_FILE_ABS:-}" ] || fail "internal: service file not resolved. Refusing to invoke a client."
  # For a DROP, a service file swapped between validation and connect is the worst
  # case: the validated target would be allow-listed while the client drops on
  # another one. Re-check the fingerprint on every invocation.
  svcfile_recheck "cleanup"
  local -a purge=()
  local v
  for v in $(pg_env_purge_names); do purge+=(-u "$v"); done
  env "${purge[@]}" PGSERVICEFILE="$SERVICE_FILE_ABS" \
    "$PSQL_BIN" "$CONNINFO" "$@"
}

# --- H2.1 required variables (fail-closed, explicit) -----------------------

: "${CADELYT_REHEARSAL_DB:?STOP: CADELYT_REHEARSAL_DB must be set explicitly}"
: "${CADELYT_REHEARSAL_ALLOWED:?STOP: CADELYT_REHEARSAL_ALLOWED must be set}"
: "${CADELYT_STAGING_PG_SERVICE:?STOP: CADELYT_STAGING_PG_SERVICE must be set}"
: "${CADELYT_STAGING_ALLOWED_HOSTS:?STOP: CADELYT_STAGING_ALLOWED_HOSTS must be set}"
: "${CADELYT_STAGING_ALLOWED_DBNAMS:?STOP: CADELYT_STAGING_ALLOWED_DBNAMS must be set}"
: "${CADELYT_STAGING_ALLOWED_USERS:?STOP: CADELYT_STAGING_ALLOWED_USERS must be set}"
: "${PGSERVICEFILE:?STOP: PGSERVICEFILE must be set}"

# Same URL-shape rejection as migrate.sh: a connection URL in place of a service
# NAME defeats the whole point of reading host/port/dbname from the service file.
case "$CADELYT_STAGING_PG_SERVICE" in
  *://*) fail "CADELYT_STAGING_PG_SERVICE looks like a URL. Use a pg service NAME." ;;
esac

# --- H2.2 rehearsal name must be explicitly approved -----------------------
# (a) non-empty and sane
[ -n "$CADELYT_REHEARSAL_DB" ] || fail "CADELYT_REHEARSAL_DB is empty"
case "$CADELYT_REHEARSAL_DB" in
  *[!a-zA-Z0-9_]* ) fail "CADELYT_REHEARSAL_DB contains characters outside [A-Za-z0-9_]" ;;
esac
# (b) must not look like a real environment
case "$CADELYT_REHEARSAL_DB" in
  *staging*|*prod*|*production*|postgres|*live*)
    fail "CADELYT_REHEARSAL_DB looks like a non-disposable name: $CADELYT_REHEARSAL_DB" ;;
esac
# (c) must be an EXACT member of the approved allow-list
approved=0
entry=""
IFS=',' read -r -a _approved <<< "${CADELYT_REHEARSAL_ALLOWED}"
for entry in "${_approved[@]}"; do
  entry="$(printf '%s' "$entry" | tr -d '[:space:]')"
  [ -n "$entry" ] || continue
  [ "$entry" = "$CADELYT_REHEARSAL_DB" ] && { approved=1; break; }
done
[ "$approved" -eq 1 ] || fail "CADELYT_REHEARSAL_DB is not on CADELYT_REHEARSAL_ALLOWED"
note "OK: rehearsal name is explicitly approved"

# --- H2.3 FRESH identity check immediately before the drop -----------------
# Re-derive the staging target from the service file and re-verify ALL THREE
# allow-lists here, rather than trusting an earlier gate.
[ -f "$PGSERVICEFILE" ] || fail "PGSERVICEFILE does not exist: $PGSERVICEFILE"

# Resolve the file ONCE to an absolute, physically-resolved, symlink-free path
# owned by this user and not group/other writable. That same path is handed to
# the client, so validation and connection provably read the same file.
svcfile_guard_path "cleanup"
SERVICE_FILE_ABS="$SVCFILE_ABS"

# The FULL key policy is applied here too: an unknown or refused service key
# must stop the DROP exactly as it stops a migration. `cleanup` is the
# destructive path, so it must not have a weaker boundary.
svcfile_validate "cleanup"
svc_host="$SVCFILE_HOST"
svc_port="$SVCFILE_PORT"
svc_dbname="$SVCFILE_DBNAME"
svc_user="$SVCFILE_USER"
svc_sslmode="$SVCFILE_SSLMODE"

target="${svc_host}:${svc_port}"; matched=0
IFS=',' read -r -a _allowed <<< "${CADELYT_STAGING_ALLOWED_HOSTS}"
for entry in "${_allowed[@]}"; do
  entry="$(printf '%s' "$entry" | tr -d '[:space:]')"
  [ -n "$entry" ] || continue
  [ "$entry" = "$target" ] && { matched=1; break; }
done
[ "$matched" -eq 1 ] || fail "staging target is NOT allow-listed; refusing cleanup"

db_matched=0
IFS=',' read -r -a _allowed_db <<< "${CADELYT_STAGING_ALLOWED_DBNAMS}"
for entry in "${_allowed_db[@]}"; do
  entry="$(printf '%s' "$entry" | tr -d '[:space:]')"
  [ -n "$entry" ] || continue
  [ "$entry" = "$svc_dbname" ] && { db_matched=1; break; }
done
[ "$db_matched" -eq 1 ] || fail "service dbname is NOT allow-listed; refusing cleanup"

user_matched=0
IFS=',' read -r -a _allowed_user <<< "${CADELYT_STAGING_ALLOWED_USERS}"
for entry in "${_allowed_user[@]}"; do
  entry="$(printf '%s' "$entry" | tr -d '[:space:]')"
  [ -n "$entry" ] || continue
  [ "$entry" = "$svc_user" ] && { user_matched=1; break; }
done
[ "$user_matched" -eq 1 ] || fail "service user is NOT allow-listed; refusing cleanup"

CONNINFO="service=${CADELYT_STAGING_PG_SERVICE} host=${svc_host} port=${svc_port} dbname=${svc_dbname} user=${svc_user} sslmode=${svc_sslmode}"
note "OK: fresh identity check passed (allow-listed host:port, dbname and user; sslmode pinned; no credentials printed)"
purged="$(pg_env_purge_names)"
if [ -n "${purged// /}" ]; then
  note "NOTE: inherited PG* variables will be neutralised before connecting: ${purged% }  (names only; values never printed)"
fi

# --- H2.3b the target host must not BE the production backend --------------
# Same guard as migrate.sh. Dropping a database is destructive, so this script
# must not accept a WEAKER target check than the migration driver: without this,
# a staging service whose host is the production host would still emit the DROP
# while migrate.sh refused the same configuration.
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
note "OK: staging host is not the host of a production variable"

# --- H2.4 the drop ---------------------------------------------------------
if [ "$DRY_RUN" -eq 1 ]; then
  note "DRY-RUN would drop rehearsal database '$CADELYT_REHEARSAL_DB'"
  exit 0
fi

note "== dropping rehearsal database '$CADELYT_REHEARSAL_DB'"
run_psql -v ON_ERROR_STOP=1 -c "drop database \"${CADELYT_REHEARSAL_DB}\""
note "done."
