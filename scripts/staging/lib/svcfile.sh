#!/usr/bin/env bash
# ===========================================================================
# lib/svcfile.sh — FAIL-CLOSED validator for the PostgreSQL service file
# ===========================================================================
# SOURCED by migrate.sh and cleanup_rehearsal.sh (only after `fail()` exists,
# because every refusal goes through the caller's fail-closed exit). It has NO
# top-level side effects: function definitions only.
#
# WHY THIS FILE EXISTS
# --------------------
# A pg service file is an INPUT TO THE CONNECTION, not a settings file. Every
# key in the selected section is a connection parameter (that is libpq's own
# definition of the format). Some of them can change the target, the
# authentication, the TLS verification, or the session WITHOUT any `PG*`
# variable being set. The environment boundary (`PG*` purge) therefore cannot
# be the whole boundary: it says nothing about what the service FILE injects.
#
# KEYS ARE CLASSIFIED, NOT COUNTED
# --------------------------------
#   REQUIRED  present, single-valued, passing a charset/value check.
#   TOLERATED explicitly named as inert FOR THIS USE (a psql migration run).
#   REFUSED   refused for a NAMED reason. `options` is refused outright.
#   UNKNOWN   DENY BY DEFAULT: an unrecognised key is refused BY NAME and is
#             never "assumed harmless". This is what stops a libpq variable
#             added by a future release from silently becoming accepted.
#
# WHAT IS REFUSED, AND WHY (different keys attack different properties)
# --------------------------------------------------------------------
# options        Session-parameter injection. libpq forwards this string to the
#                server as session command-line options, so it can set GUCs
#                such as `-c role=service_role`. Migrations 0004/0005 bind
#                their trust boundary to `session_user`, so a service-file
#                `options` key is a direct route around the migrations' own
#                boundary. There is NO validated need for it here: the client
#                argv already states every parameter that must be pinned, and
#                `options` is not required in order to connect. REFUSED, with
#                no environment override.
# passfile       Redirects the credential file to a path this script cannot
#                validate. REFUSED.
# sslkey sslcert sslcrl sslcrldir sslpassword requirepeer gssencmode
#                TLS/authentication material or a transport mode injected by a
#                file this script cannot validate, bypassing the transport
#                policy the target gate just pinned. REFUSED.
# hostaddr       Can bypass host resolution, so the allow-listed host would no
#                longer be the address actually contacted. REFUSED.
# target_session_attrs, load_balance_hosts
#                Can select/redirect to a server in the cluster other than the
#                allow-listed one. REFUSED.
# service, servicefile
#                Re-enters service-file resolution with a file this script
#                never read. REFUSED.
# replication    Selects a different server subsystem than the documented
#                psql 1.0 connection. REFUSED.
#
# EXPLICITLY TOLERATED (each with its reason, because silence is not tolerance)
# ----------------------------------------------------------------------------
# application_name
#                Visible in pg_stat_activity; cannot alter the target, the
#                authentication, TLS verification or the session. Tolerating it
#                costs nothing security-wise.
# connect_timeout, tcp_user_timeout, keepalives, keepalives_idle,
# keepalives_interval, keepalives_count
#                Pure client-side timing. They cannot change the target, the
#                authentication, TLS verification or the session. Refusing them
#                would force edits to an operator's service file for no
#                security benefit. EVERY other non-required key is refused.
#
# TOLERATED =/= USED. Tolerating a key means "this file is not refused because
# of it", NOT "the client will rely on it": argv states the target explicitly.
# ===========================================================================


# ---------------------------------------------------------------------------
# svc_path
#   The service file to read. Prefers the path the CALLER resolved and validated
#   (SVCFILE_ABS, then SERVICE_FILE_ABS), falling back to PGSERVICEFILE. Every
#   expansion is ${var:-} so this never trips `set -u` - important because
#   svc_reject_unknown() is also exercised directly, with no caller globals set.
# ---------------------------------------------------------------------------
svc_path() {
  printf '%s' "${SVCFILE_ABS:-${SERVICE_FILE_ABS:-${PGSERVICEFILE:-}}}"
}

# The selected service name. ${var:-} for the same reason as svc_path(): the
# policy function is unit-tested directly, with no caller globals in scope, and
# an unset variable must not abort the library under `set -u`.
svc_name() {
  printf '%s' "${CADELYT_STAGING_PG_SERVICE:-}"
}

# ---------------------------------------------------------------------------
# svc_reject_unknown <label> <keys-newline-separated>
#   DENY BY DEFAULT. Every key must appear on one of the explicitly named
#   allow-lists below, or the file is refused BY NAME. There is no
#   fall-through "otherwise ignore it". Kept deliberately simple (one `case`,
#   no stateful loops) so a mutation to it is easy to see and easy to test.
# ---------------------------------------------------------------------------
svc_reject_unknown() {
  local label="$1" keys="$2" k
  for k in $keys; do
    case "$k" in
      # required, read by value
      host|port|dbname|user|sslmode) : ;;
      # tolerated, genuinely inert for this use
      application_name) : ;;
      connect_timeout|tcp_user_timeout|keepalives) : ;;
      keepalives_idle|keepalives_interval|keepalives_count) : ;;
      # refused, by name, for a reason that names the property it breaks
      options)
        fail "$label: service 'options' is REFUSED: libpq forwards it to the server as session command-line options, so it can set session parameters (for example -c role=service_role) with NO PG* variable involved. No validated need for it exists here: the client argv already states every parameter that must be pinned, and 'options' is not required in order to connect." ;;
      service|servicefile)
        fail "$label: service '$k' is REFUSED: it re-enters service-file resolution with a file this script never read, so the validated file would no longer be the file the client uses." ;;
      hostaddr)
        fail "$label: service 'hostaddr' is REFUSED: it can bypass host resolution, so the allow-listed host would no longer be the address actually contacted." ;;
      target_session_attrs)
        fail "$label: service 'target_session_attrs' is REFUSED: it can select a different server in the cluster than the one that was allow-listed." ;;
      load_balance_hosts)
        fail "$label: service 'load_balance_hosts' is REFUSED: it can send the connection to a host that was not allow-listed." ;;
      replication)
        fail "$label: service 'replication' is REFUSED: it selects a different server subsystem than the documented psql 1.0 connection." ;;
      sslkey|sslcert|sslrootcert|sslcrl|sslcrldir|sslsni)
        fail "$label: service '$k' is REFUSED: TLS material must not be injected by a file this script cannot validate. The target gate pins sslmode; the trust anchor and client key/cert are operator-controlled inputs and are not accepted from the service file." ;;
      sslpassword|requirepeer|requiressl|sslcertmode)
        fail "$label: service '$k' is REFUSED: it changes the transport or authentication requirements libpq will enforce." ;;
      passfile|pgpassfile)
        fail "$label: service '$k' is REFUSED: it redirects the credential file to a path this script cannot validate. Keep the password in PGPASSWORD/PGPASSFILE (operator-controlled)." ;;
      gssencmode)
        fail "$label: service '$k' is REFUSED: it changes the transport mode for the connection." ;;
      *)
        fail "$label: service file $(svc_path) declares '$k' in '[$(svc_name)]', which is NOT explicitly tolerated. Unknown security-sensitive keys are refused, never assumed harmless. Tolerated: host port dbname user sslmode application_name connect_timeout tcp_user_timeout keepalives keepalives_idle keepalives_interval keepalives_count." ;;
    esac
  done
}


# ---------------------------------------------------------------------------
# svc_scan <file>
#   Print, for the SELECTED section only, the multi-valued keys and the complete
#   set of key names in file order.
#     MULT:<key>   key is declared more than once IN the section
#     KEY:<key>    every key name in the section, in order, duplicates kept
#   ONE read yields BOTH the duplicate proof and the unknown-key proof, so the
#   key set that is checked is the same key set the duplicates came from.
# ---------------------------------------------------------------------------
svc_scan() {
  awk -v s="[$(svc_name)]" '
    function keyof(line,   k) { k = line; sub(/[[:space:]]*=.*$/, "", k); return k }
    # ORDER MATTERS: the section header and end-of-section markers are decided
    # FIRST. If a "not key-shaped" filter ran first, the `[name]` header line
    # would be discarded and the section would never be entered at all, making
    # every key look absent.
    $0 == s                                 { f = 1; next }
    substr($0, 1, 1) == "["                 { f = 0; next }
    !f                                      { next }
    /^[[:space:]]*$/                        { next }   # blank line
    /^[[:space:]]*[#|]/                     { next }   # comment line
    !/^[A-Za-z_][A-Za-z0-9_]*[[:space:]]*=/ { next }   # not key-shaped
    { k = keyof($0); cnt[k]++; order[++n] = k }
    END {
      for (i = 1; i <= n; i++) if (cnt[order[i]] > 1) { print "MULT:" order[i]; cnt[order[i]] = 0 }
      for (i = 1; i <= n; i++) print "KEY:" order[i]
    }
  ' "${1:-$(svc_path)}"
}

# ---------------------------------------------------------------------------
# svc_path
#   The service file to read. Prefers the path the CALLER resolved and
#   validated (SVCFILE_ABS, then SERVICE_FILE_ABS), falling back to
#   PGSERVICEFILE. Every expansion is ${var:-} so this never trips `set -u`.
# ---------------------------------------------------------------------------
# svc_key_once <key> [<file>]
#   Print the value of <key>, or refuse.
#     empty output  => the key is present with an EMPTY value (the MULTIPLIER
#                      marker; comma is a safe separator because every accepted
#                      charset excludes it).
#     "1 <value>"   => present exactly once.
#     non-zero exit => duplicate (3), missing section (4), invalid shape (5).
#   The FAILURE DECISION lives in the AWK process, whose status the command
#   substitution reports. An early `exit` would skip the END rule and could
#   otherwise mask either a duplicate or an empty value, so END decides.
# ---------------------------------------------------------------------------
svc_key_once() {
  awk -v s="[$(svc_name)]" -v k="$1" '
    $0 == s                                 { f = 1; seen = 1; next }
    substr($0, 1, 1) == "["                 { f = 0; next }
    !f                                      { next }
    /^[[:space:]]*$/                        { next }
    /^[[:space:]]*[#|]/                     { next }
    /^[[:space:]]+[A-Za-z_]/                { badws = 1; next }
    /^[A-Za-z_][A-Za-z0-9_]*[[:space:]]*=/  { if ($0 ~ /^[^a-z_]/) badcase = 1 }
    index($0, k "=") == 1                   { n++; if (n == 1) v = substr($0, length(k) + 2) }
    END {
      if (badws)   { print "svcfile: an indented service-file line is not valid libpq syntax; refusing" > "/dev/stderr"; exit 5 }
      if (badcase) { print "svcfile: a service-file key is not lower-case; refusing" > "/dev/stderr"; exit 5 }
      if (!seen)   { print "svcfile: the service section is missing; refusing" > "/dev/stderr"; exit 4 }
      if (n > 1)   { print "svcfile: the key appears more than once; refusing" > "/dev/stderr"; exit 3 }
      if (n == 0)  { exit 0 }
      print "1 " v
    }
  ' "${2:-$(svc_path)}"
}

# ---------------------------------------------------------------------------
# svc_values <key> <mult>
#   Apply the EMPTY marker. With mult=1 the caller has ALREADY proved the key is
#   declared exactly once, so an empty value is a present-but-empty key and
#   therefore a refusal, not an absence.
# ---------------------------------------------------------------------------
svc_values() {
  local k="$1" mult="$2" raw
  raw="$(svc_key_once "$k")" || return $?
  # svc_key_once prints "1 <value>" for a PRESENT key - including a present key
  # whose value is EMPTY ("1 "). It prints nothing only for an ABSENT key. So
  # presence is decided by whether it printed at all, and `mult` cannot change
  # that: a key that exists is never reported as absent, whatever the caller
  # already knew about it.
  #
  # `mult` is therefore honoured only for the ABSENT case, where it exists to
  # record what the caller proved: mult=1 means "the caller counted exactly one
  # declaration", so an empty read is an inconsistency and must not be silently
  # downgraded to "absent". It reports SVC_ONE (present-but-empty) instead, which
  # svcfile_validate() turns into an explicit EMPTY refusal.
  if [ -n "$raw" ]; then
    printf 'SVC_ONE\n%s\n' "${raw#1 }"
    return 0
  fi
  if [ "$mult" -eq 1 ]; then printf 'SVC_ONE\n'; else printf 'SVC_NONE\n'; fi
  return 0
}

# ---------------------------------------------------------------------------
# svc_key_declared <key>
#   How many times the file DECLARES <key> anywhere (not just in the section)?
#   A second declaration OUTSIDE the scanned section must not be assumed inert:
#   libpq's behaviour for a repeated key, or for a key that appears after the
#   section ends, is NOT established here (no libpq source or manual was read
#   for this decision). Ambiguity is refused rather than guessed at.
#   Commented or indented lines are not declarations: they are not valid libpq
#   syntax either, so only column-1 `key=` lines count.
# ---------------------------------------------------------------------------
svc_key_declared() {
  awk -v k="$1" 'index($0, k "=") == 1 { c++ } END { print c + 0 }' \
    "${2:-$(svc_path)}"
}

# ---------------------------------------------------------------------------
# svcfile_validate <label>
#   The whole service-file validation, in a FIXED order. Sets (as the caller's
#   globals) SVCFILE_HOST / _PORT / _DBNAME / _USER / _SSLMODE from ONE read of
#   the file, so the values that were validated ARE the values interpolated
#   into the connection string. Refuses (via the caller's fail()) on: a missing
#   or unreadable section, a duplicate key, an unknown key, a refused key, an
#   absent or EMPTY required key, a bad charset, and a weak sslmode.
#   `label` shapes messages only.
# ---------------------------------------------------------------------------
svcfile_validate() {
  local label="$1" keys out dup k rv optcnt decl
  # The file this validation reads. svc_path() prefers whatever the caller
  # resolved, so this function behaves identically whether it is called by a
  # script (SERVICE_FILE_ABS set) or directly by a test (only PGSERVICEFILE).
  local sf; sf="$(svc_path)"
  [ -n "$sf" ] || fail "$label: no service file configured (PGSERVICEFILE/SVCFILE_ABS unset); refusing."
  # (1) THE DENYLIST IS CHECKED FIRST, BEFORE anything else including the
  #     header/shape checks, so that an injected `options` key can never be
  #     masked by an unrelated complaint about the file's shape.
  #
  #     This is defence-in-depth for ONE hazard only: `options` can set session
  #     parameters (for example `-c role=service_role`) with no PG* variable
  #     involved, so it is refused even when the line is INDENTED and would
  #     therefore never be parsed as a key (svc_scan treats an indented line as
  #     non-key-shaped, so the policy would not see it).
  #
  #     A COMMENTED line (`# options=...`) is deliberately NOT matched: `#` is
  #     not [[:space:]], and a comment is not a libpq key, so it cannot reach the
  #     client. Refusing it would be a false positive that breaks a service file
  #     merely documenting the option. Measured: optcnt is 1 for an indented
  #     line and 0 for a commented one.
  #
  #     Every other refused key is handled by svc_reject_unknown() alone; that
  #     function is unit-tested directly (tests.sh 19f), so neither layer is
  #     untested by being shadowed by the other.
  optcnt="$(grep -cE '^[[:space:]]*=?[Oo][Pp][Tt][Ii][Oo][Nn][Ss][[:space:]]*=' "$sf" 2>/dev/null || true)"

  if [ "${optcnt:-0}" -gt 1 ]; then
    fail "$label: 'options' appears ${optcnt} times in $sf. Ambiguity is refused."
  fi
  if [ "${optcnt:-0}" -eq 1 ]; then
    fail "$label: $sf declares an 'options' key. REFUSED unconditionally: libpq forwards it to the server as session command-line options, so it can set session parameters (for example -c role=service_role) with NO PG* variable involved. No validated need for it exists here: the client argv already states every parameter that must be pinned, and 'options' is not required in order to connect."
  fi
  decl="$(svc_key_declared options)"
  [ "${decl:-0}" -eq 0 ] || {
    if [ "${decl:-0}" -gt 1 ]; then
      fail "$label: 'options' is declared $decl times in $sf. Only the selected section was read, so the effect of the other declaration(s) is NOT established. Refusing."
    fi
    fail "$label: 'options' is declared in $sf but not in the selected section. Its effect on this connection is NOT established. Refusing."
  }

  # (3) One read of the section: the key inventory (deny-by-default input) and
  #     the in-section duplicate proof.
  out="$(svc_scan "$sf")" \
    || fail "$label: cannot read the service file $sf; refusing."
  keys="$(printf '%s\n' "$out" | sed -n 's/^KEY://p')"
  [ -n "$keys" ] || fail "$label: service '[$(svc_name)]' has no keys in $sf (the section is missing, or every line is a comment/indented). Refusing."

  dup="$(printf '%s\n' "$out" | sed -n 's/^MULT://p' | head -1)"
  if [ -n "$dup" ]; then
    fail "$label: service '[$(svc_name)]' defines '$dup' more than once in $sf. An ambiguous section is refused: this script would validate one occurrence while the client might use another, and duplicate-key precedence is NOT established here."
  fi

  # (4) The SMALL, EXPLICIT allow-list, refusal by name for everything else.
  svc_reject_unknown "$label" "$keys"

  # (5) Required keys must be present and non-empty. Present-but-empty is a
  #     refusal, not an absence: (4) would catch an empty `host` only by
  #     accident via the charset check, which is not a reason.
  for k in host port dbname user sslmode; do
    rv="$(svc_values "$k" 1)" || fail "$label: cannot read key '$k' from $sf."
    case "$rv" in
      SVC_ONE) fail "$label: service '[$(svc_name)]' has an EMPTY '$k' in $sf. A present-but-empty key is refused: an empty value is not a validated value." ;;
      SVC_NONE) fail "$label: service '[$(svc_name)]' has no '$k' in $sf." ;;
    esac
  done

  SVCFILE_HOST="$(svc_values host 0 | sed -n '2p')"
  SVCFILE_PORT="$(svc_values port 0 | sed -n '2p')"
  SVCFILE_DBNAME="$(svc_values dbname 0 | sed -n '2p')"
  SVCFILE_USER="$(svc_values user 0 | sed -n '2p')"
  SVCFILE_SSLMODE="$(svc_values sslmode 0 | sed -n '2p')"

  # (6) Charsets: these values are interpolated into a connection string.
  case "$SVCFILE_HOST"   in ''|*[!A-Za-z0-9.:_-]*) fail "$label: service 'host' has characters outside [A-Za-z0-9.:_-]; refusing." ;; esac
  case "$SVCFILE_PORT"   in ''|*[!0-9]*)           fail "$label: service 'port' is not numeric; refusing." ;; esac
  case "$SVCFILE_DBNAME" in ''|*[!A-Za-z0-9_]*)    fail "$label: service 'dbname' has characters outside [A-Za-z0-9_]; refusing." ;; esac
  case "$SVCFILE_USER"   in ''|*[!A-Za-z0-9_.-]*)  fail "$label: service 'user' has characters outside [A-Za-z0-9_.-]; refusing." ;; esac
  case "$SVCFILE_SSLMODE" in
    require|verify-ca|verify-full) : ;;
    *) fail "$label: service 'sslmode' must be require, verify-ca or verify-full (got '${SVCFILE_SSLMODE}'); refusing to run with a weaker or unrecognised transport policy." ;;
  esac
}

# ---------------------------------------------------------------------------
# svcfile_guard_path
#   Fail closed on the three properties that make "the validated file" and "the
#   file the client opens" the same file. Sets SVCFILE_ABS (absolute, physically
#   resolved, symlink-free) and SVCFILE_FP (a fingerprint used to re-check just
#   before the client is invoked). Callers MUST use SVCFILE_ABS, never their own
#   recomputation, and MUST NOT accept a path this function rejected.
#
#   Each refusal below closes a DISTINCT failure:
#     * relative path  - would resolve against whatever CWD the client runs in,
#                        so the file validated need not be the file used;
#     * symlink        - an attacker who can retarget the link validates one
#                        file and connects with another;
#     * group/other-writable - the contents can change after validation;
#     * not owned by the invoking user - same, via a different route.
# ---------------------------------------------------------------------------
svcfile_guard_path() {
  local ctx="${1:-client}" mode owner

  case "${PGSERVICEFILE:-}" in
    /*) : ;;
    *)  fail "[$ctx] PGSERVICEFILE must be an absolute path (got '${PGSERVICEFILE:-<unset>}'). A relative path resolves against the client's CWD, so the file validated here need not be the file the client reads." ;;
  esac

  local dir
  dir="$(cd -- "$(dirname -- "$PGSERVICEFILE")" 2>/dev/null && pwd -P)" \
    || fail "[$ctx] cannot resolve the directory of PGSERVICEFILE; refusing."
  SVCFILE_ABS="$dir/$(basename -- "$PGSERVICEFILE")"

  [ -L "$SVCFILE_ABS" ] && fail "[$ctx] PGSERVICEFILE is a symbolic link; the validated file would not be provably the file the client opens."
  [ -f "$SVCFILE_ABS" ] || fail "[$ctx] PGSERVICEFILE is not a regular file: $SVCFILE_ABS"
  [ -r "$SVCFILE_ABS" ] || fail "[$ctx] PGSERVICEFILE is not readable by this user: $SVCFILE_ABS"

  if mode="$(stat -c '%a' "$SVCFILE_ABS" 2>/dev/null)"; then
    case "$mode" in
      *[2367]) fail "[$ctx] PGSERVICEFILE is group/other writable (mode $mode); its contents cannot be trusted after validation." ;;
    esac
    owner="$(stat -c '%u' "$SVCFILE_ABS" 2>/dev/null || printf '')"
    if [ -n "$owner" ] && [ "$owner" != "$(id -u)" ]; then
      fail "[$ctx] PGSERVICEFILE is not owned by the invoking user; its contents cannot be trusted."
    fi
  elif mode="$(stat -f '%Lp' "$SVCFILE_ABS" 2>/dev/null)"; then
    case "$mode" in
      *[2367]) fail "[$ctx] PGSERVICEFILE is group/other writable (mode $mode); its contents cannot be trusted after validation." ;;
    esac
  fi

  SVCFILE_FP="$(svcfile_fingerprint "$SVCFILE_ABS")"
  PGSERVICEFILE="$SVCFILE_ABS"
  export PGSERVICEFILE
  return 0
}

# A cheap identity fingerprint (inode:size:mtime). GNU stat first, BSD/macOS
# form second; empty output means "cannot tell", which the caller treats as a
# refusal rather than as "unchanged".
svcfile_fingerprint() {
  stat -c '%i:%s:%Y' "$1" 2>/dev/null || stat -f '%i:%z:%m' "$1" 2>/dev/null || printf ''
}

# Re-confirm the validated file is still the same file. Call immediately before
# the client is invoked. A change - or an inability to check - is fatal.
svcfile_recheck() {
  local ctx="${1:-client}" now
  now="$(svcfile_fingerprint "$SVCFILE_ABS")"
  [ -n "$now" ] || fail "[$ctx] cannot re-check the service file before connecting; refusing."
  [ "$now" = "$SVCFILE_FP" ] || fail "[$ctx] the service file changed after validation; refusing to connect."
  [ ! -L "$SVCFILE_ABS" ] || fail "[$ctx] the service file became a symbolic link after validation; refusing to connect."
}

# Confirm the validator actually loaded in THIS shell. A missing or renamed
# function must be a hard STOP in the caller, never a silently skipped check.
svcfile_lib_ready() { declare -F svcfile_validate >/dev/null 2>&1; }
