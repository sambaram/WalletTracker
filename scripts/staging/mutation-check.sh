#!/usr/bin/env bash
# ===========================================================================
# mutation-check.sh — prove the stub tests can actually FAIL
# ===========================================================================
# A passing test suite proves nothing if its assertions cannot fail. This script
# builds a DISPOSABLE MINI-REPO per case (scripts/staging + drizzle/migrations),
# breaks exactly one guard in the COPY, and runs the copy's own tests.sh. If
# breaking a guard leaves the suite green, that guard is untested.
#
# SAFETY: copies only, in a mktemp directory that is removed on exit. The
# repository's own files are NEVER modified. No database is contacted and no
# psql/pg_dump/pg_restore is executed: every case uses tests.sh's stubs.
#
# Run:  bash scripts/staging/mutation-check.sh
# Exit: 0 = every mutation was detected, 1 = at least one guard is untested.
# ===========================================================================
set -uo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"
SRC="$REPO_ROOT/scripts/staging"
BASE="$(mktemp -d)"
trap 'rm -rf "$BASE"' EXIT

UNDETECTED=0
REDUNDANT=0   # guards removed without changing behaviour, as pre-measured
BROKEN=0      # mutations that failed to apply or broke the file's syntax

# run_mutation <name> <file> <sed-expr> [fast]
#
# The optional third word `fast` runs ONLY lib/reader-tests.sh instead of the
# whole suite. That harness sources the library and calls the readers directly,
# so it finishes in ~3s; the full suite takes minutes on this platform because it
# spawns a stub client per assertion. Reader-layer mutations are checked in fast
# mode for a reason: at minutes-per-mutation they were too slow to run, which is
# how a clause ends up unverified. Where a layer is ALSO covered end to end the
# mutation uses the full suite, so nothing loses its end-to-end coverage.
run_mutation() {
  local name="$1" file="$2" sedexpr="$3" mode="${4:-full}"
  local d="$BASE/$name"
  mkdir -p "$d/scripts" "$d/drizzle"
  cp -r "$SRC" "$d/scripts/staging"
  cp -r "$REPO_ROOT/drizzle/migrations" "$d/drizzle/migrations"
  sed -i "$sedexpr" "$d/scripts/staging/$file"

  if diff -q "$SRC/$file" "$d/scripts/staging/$file" >/dev/null 2>&1; then
    printf '[%s] INCONCLUSIVE: mutation did not apply\n' "$name"
    UNDETECTED=$((UNDETECTED+1))
    return
  fi

  # `redundant` marks a guard that is shadowed by an independent check, so
  # removing it cannot change any verdict. For those the EXPECTED result is a
  # GREEN harness; a red one would mean the guard was NOT redundant after all and
  # the classification in this file is stale - which is itself worth knowing, so
  # it is reported loudly rather than silently accepted.
  local suite="full"
  if [ "$mode" = "fast" ] || [ "$mode" = "redundant" ]; then suite="fast"; fi
  local target
  if [ "$suite" = "fast" ]; then
    target="$d/scripts/staging/lib/reader-tests.sh"
  else
    target="$d/scripts/staging/tests.sh"
  fi

  # A mutation that breaks the syntax must never be read as a detection.
  if ! bash -n "$d/scripts/staging/$file" 2>/dev/null; then
    printf '[%s] BROKEN: mutation produced a syntax error\n' "$name"
    BROKEN=$((BROKEN+1))
    return
  fi

  out="$(bash "$target" 2>&1)"; rc=$?
  fails="$(printf '%s' "$out" | grep -c 'FAIL' || true)"

  if [ "$mode" = "redundant" ]; then
    if [ "$rc" -eq 0 ]; then
      printf '[%s] EXPECTED-REDUNDANT: guard removed and still green, as predicted (%s suite)\n' "$name" "$suite"
      REDUNDANT=$((REDUNDANT+1))
    else
      printf '[%s] *** CLASSIFICATION STALE: removing this guard DID change behaviour (%s failing) - reclassify it (%s suite) ***\n' "$name" "$fails" "$suite"
      UNDETECTED=$((UNDETECTED+1))
    fi
    return
  fi

  if [ "$rc" -ne 0 ] && [ "$fails" -gt 0 ]; then
    printf '[%s] DETECTED (%s failing assertion(s), %s suite)\n' "$name" "$fails" "$suite"
  else
    printf '[%s] *** NOT DETECTED - this guard is untested (%s suite) ***\n' "$name" "$suite"
    UNDETECTED=$((UNDETECTED+1))
  fi
}

# The harness is only meaningful if the UNMUTATED mini-repo is fully green.
mkdir -p "$BASE/baseline/scripts" "$BASE/baseline/drizzle"
cp -r "$SRC" "$BASE/baseline/scripts/staging"
cp -r "$REPO_ROOT/drizzle/migrations" "$BASE/baseline/drizzle/migrations"
baseline="$(bash "$BASE/baseline/scripts/staging/tests.sh" 2>&1)"
if printf '%s' "$baseline" | grep -q 'TOTAL: .* 0 failed'; then
  printf 'BASELINE green: %s\n' "$(printf '%s' "$baseline" | grep '^TOTAL')"
else
  printf 'BASELINE IS NOT GREEN - fix that first; every verdict below is void.\n\n'
  exit 1
fi
# The FAST harness needs its own baseline: a reader mutation is judged only by
# lib/reader-tests.sh, so if that harness were red (or absent) on the unmutated
# copy, every reader verdict would be a false DETECTED.
fastbase="$(bash "$BASE/baseline/scripts/staging/lib/reader-tests.sh" 2>&1)"; frc=$?
if [ "$frc" -eq 0 ] && printf '%s' "$fastbase" | grep -q 'reader-tests: .* 0 failed'; then
  printf 'BASELINE green (fast harness): %s\n\n' "$(printf '%s' "$fastbase" | grep '^reader-tests:')"
else
  printf 'FAST HARNESS IS NOT GREEN (rc=%s) - reader verdicts would be void.\n\n' "$frc"
  exit 1
fi

# Each mutation must remove or neutralize exactly one guard.
run_mutation "dbname-allow-list"        migrate.sh            's|db_matched=0|db_matched=1|'
run_mutation "classifier-error-guard"   migrate.sh            's# || out=""# || :#g'
run_mutation "production-host-guard"    migrate.sh            's|"\$prod_host" = "\$svc_host"|"allowed"|'
run_mutation "single-transaction"       migrate.sh            's|-v ON_ERROR_STOP=1 --single-transaction -f|-v ON_ERROR_STOP=1 -f|'
run_mutation "dry-run-short-circuit"    migrate.sh            's|--dry-run) DRY_RUN=1 ;;|--dry-run) DRY_RUN=0 ;;|'
run_mutation "cleanup-dbname-guard"     cleanup_rehearsal.sh  's|db_matched=0|db_matched=1|'
# The duplicate-key reader moved into lib/svcfile.sh (shared by both scripts).
# Duplication is detected in TWO independent layers - svc_scan() (MULT:) and
# svc_key_once() (the END rule) - so a mutation to only one leaves the other
# firing end to end and the full suite green. Each layer is therefore pinned by
# lib/reader-tests.sh and checked in FAST mode: that harness is the only place
# either layer is observed in isolation, and it runs in seconds rather than
# minutes, so the check is cheap enough to actually run on every change.
run_mutation "duplicate-service-key-scan" lib/svcfile.sh     's,print "MULT:" order\[i\],print "MULTNONE:" order[i],' fast
run_mutation "duplicate-service-key-once" lib/svcfile.sh     's#if (n > 1)   { print "svcfile: the key appears more than once; refusing" > "/dev/stderr"; exit 3 }##' fast
# svc_values' SVC_ONE/SVC_NONE distinction decides whether a present-but-EMPTY
# key is reported as EMPTY or as missing. Inverting it must be detected.
run_mutation "svc-values-presence"        lib/svcfile.sh     's#if \[ -n "\$raw" \]; then#if [ -z "$raw" ]; then#' fast
# The TOCTOU re-check must actually be called before each client invocation.
run_mutation "svc-toctou-recheck-on"    lib/svcfile.sh        's#\[ "\$now" = "\$SVCFILE_FP" \]#[ "$now" = "$now" ]#'
run_mutation "svc-toctou-recheck-call"  migrate.sh            's#^  svcfile_recheck "migrate"#  :#'
# --- classifier verification gate + static lint -----------------------------
run_mutation "classifier-gate-removed"  migrate.sh            's#^    gate_classifier_verified$#    :#'
run_mutation "classifier-hash-ignored"  migrate.sh            's#^  if \[ "\$expect" != "\$actual" \]; then#  if false; then#'
run_mutation "classifier-error-as-S1"   migrate.sh            's# || out=""# || out="S1"#g'
run_mutation "lint-flagcheck-off"       lib/classify-staticcheck.sh 's#BADFIELDS="\$BADFIELDS \$ref"#BADFIELDS=""#'
run_mutation "cleanup-production-host"  cleanup_rehearsal.sh  's|"\$prod_host" = "\$svc_host"|"allowed"|'
# --- service-file key policy + path identity --------------------------------
# Each mutation removes or neuters exactly one guard added for the service file.
#
# `options` has TWO refusal layers: an early whole-file grep (which also catches
# a commented or indented spelling) and the clause inside svc_reject_unknown().
# BOTH are mutated, because the early layer is what fires for a parsed key; the
# clause is covered independently by the section-19f unit tests, so a mutation to
# either layer must go red.
#
# MUTATION DESIGN NOTE (corrected). Renaming a clause - e.g. `hostaddr)` to
# `hostaddr_off)` - does NOT disable the guard: the renamed key still falls
# through to the `*)` catch-all and is still refused, so the harness correctly
# stays green. A clause is genuinely disabled by making it ACCEPT (`: ;;`).
# Each expression below does that, and the runner separately rejects any
# mutation that fails to apply or that breaks the file's syntax.
run_mutation "svc-unknown-denied"        lib/svcfile.sh        's#^        fail "\$label: service file .*#        : ;;#'          fast
run_mutation "svc-tls-keys-refused"      lib/svcfile.sh        's#^        fail "\$label: service .\$k. is REFUSED: TLS material.*#        : ;;#' fast
run_mutation "svc-hostaddr-refused"      lib/svcfile.sh        's#^        fail "\$label: service .hostaddr. is REFUSED.*#        : ;;#'    fast
run_mutation "svc-absolute-path-guard"   lib/svcfile.sh        's#^    \*)  fail "\[\$ctx\] PGSERVICEFILE must be an absolute path.*#    *)  : ;;#' fast
#
# DEFENCE-IN-DEPTH: NOT BEHAVIOURALLY OBSERVABLE, AND DELIBERATELY SO.
# The three guards below are each shadowed by an independent check, so removing
# one does NOT change whether any input is accepted or refused. That was
# measured, not assumed:
#   * svc-empty-key-refused  - an empty value is also rejected by the charset
#                              check (`*[!A-Za-z0-9.:_-]*` matches ""), so the
#                              file is refused either way.
#   * svc-options-early-grep - for every shape of `options=` (plain, indented,
#                              tab-indented) another layer already refuses: the
#                              policy clause for a parsed key, svc_key_once's
#                              indented-line refusal for an indented one.
#   * svc-options-clause     - UNREACHABLE as a decider: any key named
#                              `options`/`OPTIONS`/`OpTiOnS` is caught by the
#                              whole-file optcnt grep, which runs before
#                              svc_scan, so the clause can never fire first.
# A mutation test can only observe a guard that decides an outcome. These cannot,
# so they are recorded as EXPECTED-REDUNDANT rather than counted as detected or
# as a coverage gap. They are kept because independent layers are the point.
run_mutation "svc-empty-key-refused"     lib/svcfile.sh        's#^      SVC_ONE) fail .*#      SVC_ONE) : ;;#'        redundant
run_mutation "svc-options-early-grep"    lib/svcfile.sh        's#^  if \[ "\${optcnt:-0}" -eq 1 \]; then$#  if [ "${optcnt:-0}" -eq 99 ]; then#' redundant
run_mutation "svc-options-clause"        lib/svcfile.sh        's#^        fail "\$label: service .options. is REFUSED.*#        : ;;#'    redundant
# The library must not be silently optional: neutering the load-or-fail in
# migrate.sh must turn the suite red.
run_mutation "svc-lib-load-fails-closed" migrate.sh            's#^source "\$SCRIPT_DIR/lib/svcfile.sh" \\$#true \\#'

echo
printf 'SUMMARY: %d redundant guard(s); %d broken mutation(s).\n' "$REDUNDANT" "$BROKEN"
if [ "$UNDETECTED" -eq 0 ] && [ "$BROKEN" -eq 0 ]; then
  echo "OK: every guard that DECIDES an outcome was detected by a failing test."
  echo "    Redundant guards are listed as EXPECTED-REDUNDANT, not as coverage."
  exit 0
fi
printf 'FAIL: %d guard(s) are not covered by any failing test; %d mutation(s) were broken.\n' \
  "$UNDETECTED" "$BROKEN"
exit 1
