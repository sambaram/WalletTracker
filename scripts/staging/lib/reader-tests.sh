#!/usr/bin/env bash
# ===========================================================================
# lib/reader-tests.sh — FAST unit tests for the service-file READERS
# ===========================================================================
# Covers svc_path, svc_name, svc_scan, svc_key_once, svc_values and
# svc_key_declared — the layer that turns bytes into a key inventory and a
# value. There is no client and no stub client: it sources the library and calls
# the functions. It takes a few seconds rather than the minutes a full suite run
# costs, which is the whole reason it exists.
#
# WHY IT IS SEPARATE FROM tests.sh
# --------------------------------
# The same assertions also live in tests.sh section 19h, because that suite must
# be self-contained. But duplicating the reader layer end to end made the
# mutation checker pay ~5 minutes PER MUTATION on this platform, so a mutation
# to a single reader clause was too slow to be run at all - which is exactly how
# a guard ends up untested. mutation-check.sh runs THIS file for reader-layer
# mutations instead, so each one costs about a second.
#
# WHY IT TESTS LAYERS SEPARATELY
# ------------------------------
# Duplication is detected twice by design: svc_scan() emits a MULT: marker, and
# svc_key_once() refuses in its END rule. End to end, either layer alone is
# enough to make a run fail, so removing just one leaves tests.sh green and the
# other layer looks unbreakable. These tests pin each layer by itself.
#
# Run:  bash scripts/staging/lib/reader-tests.sh
# Exit: 0 = all passed, 1 = at least one failed.
# ===========================================================================
set -uo pipefail

HERE="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

PASS=0; FAIL=0
ok()  { PASS=$((PASS+1)); printf '  PASS  %s\n' "$1"; }
bad() { FAIL=$((FAIL+1)); printf '  FAIL  %s\n' "$1"; }

# Confirm the library loads and exposes what this file intends to test. A missing
# function must be a hard failure, never a silently skipped assertion.
# shellcheck source=lib/svcfile.sh
source "$HERE/svcfile.sh" || { printf 'reader-tests: cannot source svcfile.sh\n' >&2; exit 1; }
for f in svc_path svc_name svc_scan svc_key_once svc_values svc_key_declared \
         svc_reject_unknown svcfile_validate svcfile_guard_path; do
  declare -F "$f" >/dev/null 2>&1 || { printf 'reader-tests: svcfile.sh does not define %s()\n' "$f" >&2; exit 1; }
done

# Run one reader in a SUBSHELL so its exits and globals cannot leak, and report
# stdout plus the exit status on one frame. `set -u` is inherited deliberately:
# a reader that trips it on an unset caller variable is a real defect, because
# the readers are also called directly by these tests.
rd() {   # rd <file> <fn> [args...]
  local file="$1" fn="$2"; shift 2
  (
    set -uo pipefail
    CADELYT_STAGING_PG_SERVICE="${RD_SERVICE:-cadel_staging}"
    PGSERVICEFILE="$file"; export PGSERVICEFILE
    out="$("$fn" "$@" 2>/dev/null)"; rc=$?
    printf '%s\nRC=%s\n' "$out" "$rc"
  )
}
expect() {   # expect <label> <expected-out> <expected-rc> <file> <fn> [args...]
  local label="$1" want_out="$2" want_rc="$3"; shift 3
  local got out rc
  got="$(rd "$@")"
  out="${got%$'\n'RC=*}"
  rc="${got##*RC=}"
  if [ "$rc" != "$want_rc" ]; then
    bad "$label (want rc=$want_rc, got rc=$rc; out='$out')"; return
  fi
  if [ "$out" != "$want_out" ]; then
    bad "$label (want out '$want_out', got '$out')"; return
  fi
  ok "$label"
}

echo "=== svc_path / svc_name ==="
# svc_path must prefer the path the caller already resolved, then the legacy
# caller global, then PGSERVICEFILE - and must never trip `set -u`.
( set -uo pipefail
  SVCFILE_ABS=/abs/a SERVICE_FILE_ABS=/legacy/b PGSERVICEFILE=/env/c
  v="$(svc_path)"; [ "$v" = "/abs/a" ] )
[ $? -eq 0 ] && ok "svc_path prefers SVCFILE_ABS (the validated path)" || bad "svc_path does not prefer SVCFILE_ABS"
( set -uo pipefail; SVCFILE_ABS='' SERVICE_FILE_ABS=/legacy/b PGSERVICEFILE=/env/c; [ "$(svc_path)" = "/legacy/b" ] )
[ $? -eq 0 ] && ok "svc_path falls back to SERVICE_FILE_ABS" || bad "svc_path does not fall back to SERVICE_FILE_ABS"
( set -uo pipefail; SVCFILE_ABS='' SERVICE_FILE_ABS='' PGSERVICEFILE=/env/c; [ "$(svc_path)" = "/env/c" ] )
[ $? -eq 0 ] && ok "svc_path falls back to PGSERVICEFILE" || bad "svc_path does not fall back to PGSERVICEFILE"
# The critical property: NOTHING set at all must not abort under set -u.
( set -uo pipefail; unset SVCFILE_ABS SERVICE_FILE_ABS PGSERVICEFILE; [ -z "$(svc_path)" ] )
[ $? -eq 0 ] && ok "svc_path is safe with every path variable unset (set -u)" || bad "svc_path aborts when unset under set -u"
( set -uo pipefail; CADELYT_STAGING_PG_SERVICE=cadel_staging; [ "$(svc_name)" = "cadel_staging" ] )
[ $? -eq 0 ] && ok "svc_name returns the selected service" || bad "svc_name returns the wrong service"
( set -uo pipefail; unset CADELYT_STAGING_PG_SERVICE; [ -z "$(svc_name)" ] )

echo "=== svc_key_once: one value, absent, EMPTY, duplicate, bad section ==="
printf '[cadel_staging]\nhost=staging-db.invalid\nport=5432\n' > "$TMP/one.conf"
expect "returns the single value with the '1 ' present-marker" \
  "1 staging-db.invalid" 0 "$TMP/one.conf" svc_key_once host
expect "an ABSENT key prints nothing (rc=0)" \
  "" 0 "$TMP/one.conf" svc_key_once user

# A present-but-EMPTY key must stay distinguishable from an absent one: "1 "
# means present, empty output means absent. svc_values() turns that into
# SVC_ONE vs SVC_NONE, which is what lets svcfile_validate() report "EMPTY"
# instead of "missing", so the marker is load-bearing.
printf '[cadel_staging]\nhost=\nport=5432\n' > "$TMP/empty.conf"
expect "a present-but-EMPTY key keeps the '1 ' marker" \
  "1 " 0 "$TMP/empty.conf" svc_key_once host
expect "  ...so an empty key is NOT reported as absent" \
  "" 0 "$TMP/empty.conf" svc_key_once user

# THE LAYER THIS FILE EXISTS FOR. rc=3 is svc_key_once's own duplicate refusal
# (the END rule). End to end svc_scan's MULT: marker also catches this, so a
# mutation to the END rule alone is invisible to tests.sh; only this assertion
# goes red.
printf '[cadel_staging]\nhost=a.invalid\nhost=b.invalid\nport=5432\n' > "$TMP/dup.conf"
expect "a duplicated key is REFUSED by the reader itself (rc=3)" \
  "" 3 "$TMP/dup.conf" svc_key_once host
expect "  ...and a NON-duplicated key in the same file still reads" \
  "1 5432" 0 "$TMP/dup.conf" svc_key_once port

# A missing section is its own error (rc=4), never "absent key".
printf '[other]\nhost=x\n' > "$TMP/nosection.conf"
expect "a missing section is rc=4" "" 4 "$TMP/nosection.conf" svc_key_once host
# A key in a LATER section must not be read.
printf '[cadel_staging]\nport=5432\n[other]\nhost=elsewhere.invalid\n' > "$TMP/other.conf"
expect "a key in a later section is not read" "" 0 "$TMP/other.conf" svc_key_once host
# A key must be the FIRST '='-delimited field: a value containing '=options='
# must not be mistaken for an options key.
printf '[cadel_staging]\napplication_name=a=options=b\nhost=h\n' > "$TMP/eqval.conf"
expect "an '=' inside a value is not a key boundary" "" 0 "$TMP/eqval.conf" svc_key_once options

echo "=== svc_values: the SVC_ONE / SVC_NONE distinction ==="
# mult=1 means the caller already proved the key is declared exactly once, so an
# empty value MUST become SVC_ONE. Inverting this would turn a present-but-empty
# key into a misleading "missing key" report.
expect "empty value, mult=1 => SVC_ONE (present but empty)" \
  "SVC_ONE" 0 "$TMP/empty.conf" svc_values host 1
# A PRESENT key is never reported as absent, even with mult=0: presence comes
# from the reader ("1 " marker), not from what the caller already counted.
expect "empty value, mult=0 => still SVC_ONE (present), never SVC_NONE" \
  "SVC_ONE" 0 "$TMP/empty.conf" svc_values host 0
# SVC_NONE is reserved for a genuinely ABSENT key, which is the only way the
# caller can tell "there is no such line" from "the line is there and empty".
expect "absent key, mult=0 => SVC_NONE" \
  "SVC_NONE" 0 "$TMP/empty.conf" svc_values user 0
expect "a real value is returned verbatim" \
  $'SVC_ONE\nstaging-db.invalid' 0 "$TMP/one.conf" svc_values host 0
expect "a duplicate is propagated, not swallowed" \
  "" 3 "$TMP/dup.conf" svc_values host 1

echo "=== svc_scan: inventory, MULT: marker, comments, blanks ==="
printf '[cadel_staging]\nhost=h\nport=1\n# host=commented\n\napplication_name=x\n' > "$TMP/scan.conf"
expect "keys are listed in file order; comments and blanks ignored" \
  $'KEY:host\nKEY:port\nKEY:application_name' 0 "$TMP/scan.conf" svc_scan
printf '[cadel_staging]\nhost=a\nhost=b\nport=1\n' > "$TMP/scandup.conf"
# The MULT: marker is the OTHER duplicate layer. Pinning it separately keeps it
# from being shadowed by the svc_key_once assertion above (and vice versa).
expect "the MULT: marker is emitted, and the duplicate key stays in the inventory" \
  $'MULT:host\nKEY:host\nKEY:host\nKEY:port' 0 "$TMP/scandup.conf" svc_scan
expect "an '=' inside a value does not create a phantom key" \
  $'KEY:application_name\nKEY:host' 0 "$TMP/eqval.conf" svc_scan
printf '[other]\nhost=x\nport=1\n' > "$TMP/scanother.conf"
expect "a file without the selected section yields no keys" "" 0 "$TMP/scanother.conf" svc_scan

echo "=== svc_key_declared: whole-file count (outside the section too) ==="
printf '[cadel_staging]\noptions=a\n[other]\noptions=b\n' > "$TMP/decl.conf"
expect "counts declarations in EVERY section" "2" 0 "$TMP/decl.conf" svc_key_declared options
printf '[cadel_staging]\nhost=h\n' > "$TMP/declnone.conf"
expect "reports 0 when the key is absent" "0" 0 "$TMP/declnone.conf" svc_key_declared options
printf '[cadel_staging]\n# options=commented\nhost=h\n' > "$TMP/declcomment.conf"
expect "a commented line is NOT a declaration" "0" 0 "$TMP/declcomment.conf" svc_key_declared options



# ===========================================================================
# GUARD LAYER: svc_reject_unknown, svcfile_validate, svcfile_guard_path
# ===========================================================================
# These functions REFUSE by calling the caller's fail() (which exits). So a test
# asks a yes/no question - "is this file/path accepted or refused?" - and never
# inspects message text. That matters for mutation detection: a mutation that
# removes a guard changes the VERDICT, so the test goes red no matter how the
# message was reworded.
#
# fail() is replaced by a function that exits with a marker status, which makes a
# refusal observable without a client, a stub, or a subprocess chain.

# accept <label> <file> <fn> [args...]  -> must RETURN normally.
accept() {
  local label="$1" file="$2" fn="$3"; shift 3
  local rc
  (
    set -uo pipefail
    CADELYT_STAGING_PG_SERVICE="${RD_SERVICE:-cadel_staging}"
    PGSERVICEFILE="$file"; export PGSERVICEFILE
    fail() { exit 9; }          # any refusal makes this subshell exit 9
    "$fn" "$@"
  ) >/dev/null 2>&1
  rc=$?
  case "$rc" in
    0) ok "$label" ;;
    9) bad "$label (REFUSED, but should have been accepted)" ;;
    *) bad "$label (unexpected failure rc=$rc)" ;;
  esac
}

# refuse <label> <file> <fn> [args...]  -> must ABORT via fail().
# A mutation that disables the guard makes the function return 0, so the test
# turns red. Any other non-zero status is reported as BROKEN rather than counted
# as a detection: a syntax error or missing dependency must never masquerade as
# coverage.
refuse() {
  local label="$1" file="$2" fn="$3"; shift 3
  local rc
  (
    set -uo pipefail
    CADELYT_STAGING_PG_SERVICE="${RD_SERVICE:-cadel_staging}"
    PGSERVICEFILE="$file"; export PGSERVICEFILE
    fail() { exit 9; }
    "$fn" "$@"
  ) >/dev/null 2>&1
  rc=$?
  case "$rc" in
    9) ok "$label" ;;
    0) bad "$label (ACCEPTED, but should have been refused)" ;;
    *) bad "$label (BROKEN: rc=$rc, not a fail() refusal - harness/syntax problem)" ;;
  esac
}

# A minimal valid section: everything svcfile_validate needs in order to ACCEPT.
svc_baseline() {   # svc_baseline <file>
  printf '[cadel_staging]\nhost=staging-db.invalid\nport=5432\ndbname=postgres\nuser=cadel_staging_runner\nsslmode=require\n' > "$1"
}

echo "=== svcfile_validate: ACCEPT boundary (the negative control is mandatory) ==="
# Without this, every refusal below could pass VACUOUSLY: a function that refused
# everything would satisfy every `refuse` assertion.
svc_baseline "$TMP/v_ok.conf"
accept "a minimal valid service file is ACCEPTED" "$TMP/v_ok.conf" svcfile_validate t
printf '[cadel_staging]\nhost=staging-db.invalid\nport=5432\ndbname=postgres\nuser=cadel_staging_runner\nsslmode=require\napplication_name=x\nconnect_timeout=10\n' > "$TMP/v_ok_extra.conf"
accept "tolerated inert keys do not cause a refusal" "$TMP/v_ok_extra.conf" svcfile_validate t

echo "=== svcfile_validate: EMPTY required key (mutation: svc-empty-key-refused) ==="
# Protects "a present-but-empty required key STOPS the run". The mutation makes
# the SVC_ONE refusal a no-op; the empty value would then be caught only
# incidentally by the charset check - the run still fails, but for the wrong
# reason, which is exactly the gap this test closes.
# The file is rewritten rather than appended to: appending a second `host` would
# trip the duplicate guard first and mask this one.
printf '[cadel_staging]\nhost=\nport=5432\ndbname=postgres\nuser=cadel_staging_runner\nsslmode=require\n' > "$TMP/v_empty_host.conf"
refuse "a present-but-EMPTY 'host' is REFUSED" "$TMP/v_empty_host.conf" svcfile_validate t
printf '[cadel_staging]\nhost=h\nport=5432\ndbname=postgres\nuser=cadel_staging_runner\nsslmode=\n' > "$TMP/v_empty_sslmode.conf"
refuse "a present-but-EMPTY 'sslmode' is REFUSED" "$TMP/v_empty_sslmode.conf" svcfile_validate t


echo "=== svcfile_validate: options refused early (mutation: svc-options-early-grep) ==="
# Protects the FIRST options layer: the whole-file grep. Its unique value over
# svc_reject_unknown is that it matches an INDENTED `options=` line, which
# svc_scan discards as non-key-shaped - so without this layer an indented
# `options=` would never be seen by the policy at all. That is the hazard the
# next assertion detects.
#
# A COMMENTED line is deliberately NOT refused, and is asserted as ACCEPTED
# below: `#` is not [[:space:]], so the grep does not match it, and `# options=`
# is not a libpq key. Refusing it would be a false positive that breaks any
# service file that documents the option. Measured, not assumed: optcnt is 1 for
# the indented form and 0 for the commented form.
printf '[cadel_staging]\nhost=h\nport=5432\ndbname=postgres\nuser=u\nsslmode=require\n   options=-c role=service_role\n' > "$TMP/v_opt_indented.conf"
refuse "an INDENTED 'options=' line is still REFUSED (early-grep layer)" "$TMP/v_opt_indented.conf" svcfile_validate t
# ...and the parsed-key form, which svc_reject_unknown also refuses.
printf '[cadel_staging]\nhost=h\nport=5432\ndbname=postgres\nuser=u\nsslmode=require\noptions=-c role=service_role\n' > "$TMP/v_opt_plain.conf"
refuse "a parsed 'options=' key is REFUSED" "$TMP/v_opt_plain.conf" svcfile_validate t
# A commented `options=` is NOT a key, so it must be ACCEPTED. This pins the
# boundary in both directions: the layer refuses the forms that could reach the
# client, and does not refuse a file that merely mentions the option in a
# comment. Without this case, a future "refuse any line containing options"
# change would look like a safety improvement while breaking valid files.
printf '[cadel_staging]\nhost=h\nport=5432\ndbname=postgres\nuser=u\nsslmode=require\n# options=-c role=service_role\n' > "$TMP/v_opt_commented.conf"
accept "a COMMENTED 'options=' line is ACCEPTED (it is not a key)" "$TMP/v_opt_commented.conf" svcfile_validate t

echo "=== svcfile_validate: deny-by-default key policy (mutations: unknown/hostaddr/TLS) ==="
# Each case protects a DIFFERENT named clause of svc_reject_unknown, so a
# mutation to any single clause is detected by its matching case alone. This is
# what the end-to-end suite could not do: there, one earlier layer often fired
# first and masked the clause under test.
for spec in \
  "hostaddr:hostaddr=10.0.0.9" \
  "sslkey:sslkey=/tmp/k" \
  "sslcert:sslcert=/tmp/c" \
  "sslrootcert:sslrootcert=/tmp/r" \
  "sslsni:sslsni=host" \
  "hostname2:hostname2=x" \
  "pg_future_opt:pg_future_opt=1"
do
  key="${spec%%:*}"; line="${spec#*:}"
  svc_baseline "$TMP/v_key_$key.conf"
  printf '%s\n' "$line" >> "$TMP/v_key_$key.conf"
  refuse "key '$key' is REFUSED through svcfile_validate" "$TMP/v_key_$key.conf" svcfile_validate t
done

echo "=== svcfile_guard_path: absolute-path boundary (mutation: svc-absolute-path-guard) ==="
# Protects "a relative PGSERVICEFILE is refused". A relative path resolves against
# the CLIENT's CWD, so the file validated here need not be the file the client
# reads. The ACCEPT case proves the guard is not simply refusing everything.
svc_baseline "$TMP/g_ok.conf"
accept "an ABSOLUTE path to a valid file is ACCEPTED" "$TMP/g_ok.conf" svcfile_guard_path t
# The relative path must genuinely EXIST: written into a subdirectory of the CWD
# so the file is present there. Otherwise the existence check - not the
# absolute-path guard - would fire, and the mutation would be masked.
mkdir -p "$TMP/relcwd"
svc_baseline "$TMP/relcwd/g_rel.conf"
guard_verdict() {   # guard_verdict <PGSERVICEFILE value, or __unset__>
  local val="$1"
  if [ "$val" = "__unset__" ]; then
    ( set -uo pipefail; unset PGSERVICEFILE; fail() { exit 9; }; svcfile_guard_path t ) >/dev/null 2>&1
  else
    ( set -uo pipefail; PGSERVICEFILE="$val"; export PGSERVICEFILE; fail() { exit 9; }; svcfile_guard_path t ) >/dev/null 2>&1
  fi
  printf '%s' "$?"
}
expect_verdict() {   # expect_verdict <label> <want: refused|accepted> <PGSERVICEFILE value>
  local label="$1" want="$2" val="$3" rc
  rc="$(guard_verdict "$val")"
  case "$want:$rc" in
    refused:9)  ok "$label" ;;
    accepted:0) ok "$label" ;;
    refused:0)  bad "$label (ACCEPTED, but should have been REFUSED)" ;;
    accepted:9) bad "$label (REFUSED, but should have been ACCEPTED)" ;;
    *)          bad "$label (BROKEN: rc=$rc, not a fail() refusal)" ;;
  esac
}
# Run the relative case from inside the directory holding the file, so the path
# resolves and only the absolute-path rule can be what refuses it.
rel_verdict() {
  ( cd "$TMP/relcwd" && guard_verdict "g_rel.conf" )
}
rc="$(rel_verdict)"
case "$rc" in
  9) ok "a RELATIVE PGSERVICEFILE is REFUSED (resolves, yet still refused)" ;;
  0) bad "a RELATIVE PGSERVICEFILE was ACCEPTED" ;;
  *) bad "relative-path case BROKEN (rc=$rc, not a fail() refusal)" ;;
esac
expect_verdict "a path to a MISSING file is REFUSED" refused "$TMP/g_missing.conf"
expect_verdict "an UNSET PGSERVICEFILE is REFUSED" refused "__unset__"
expect_verdict "  ...control: the absolute valid path is ACCEPTED" accepted "$TMP/g_ok.conf"


# The summary MUST be the last thing that runs. It previously sat above the guard
# block, so those assertions executed after the tally had already been printed
# and a failure could not affect the exit status or the reported counts - a
# silent way to lose coverage.
printf 'reader-tests: %d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ] || exit 1

[ $? -eq 0 ] && ok "svc_name is safe when the service is unset (set -u)" || bad "svc_name aborts when unset under set -u"
