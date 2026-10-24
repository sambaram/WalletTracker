#!/usr/bin/env bash
# DISPOSABLE diagnosis of the 3 failing assertions. Connects to NOTHING.
set -uo pipefail
MIGRATE="scripts/staging/migrate.sh"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT

echo "--- (1) what does the run_psql-level PATH need? ---"
echo "commands used after the hash step:"
grep -oE '(command -v [a-z0-9]+|compgen|run_psql|\benv\b|^\s*local )' "$MIGRATE" | sort -u | head -20

echo
echo "--- (2) reproduce rc=127 with a minimal PATH ---"
mkdir -p "$T/minbin"
for t in head tr wc grep awk sed dirname cut basename pwd; do
  p="$(command -v "$t" 2>/dev/null)" && ln -sf "$p" "$T/minbin/$t"
done
echo "minbin contents: $(ls "$T/minbin" | tr '\n' ' ')"
ls -l "$T/minbin/bash" 2>&1 | head -1

echo
echo "--- (3) does the connect string count match expectation? ---"
printf '[cadel_staging]\nhost=staging-db.invalid\nport=5432\ndbname=postgres\nuser=r\nsslmode=require\n' > "$T/svc"
cat > "$T/psql" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$STUB_LOG"
for a in "$@"; do case "$a" in *classify*) echo "${STUB_STATE:-S4}"; exit 0 ;; esac; done
exit 0
STUB
chmod +x "$T/psql"
PATH="$PATH" CADELYT_PSQL="$T/psql" CADELYT_CLASSIFY="$T/psql" CADELYT_SOURCE_ONLY=0 \
  CADELYT_STAGING_PG_SERVICE=cadel_staging \
  CADELYT_STAGING_ALLOWED_HOSTS="staging-db.invalid:5432" \
  CADELYT_STAGING_ALLOWED_DBNAMS="postgres" CADELYT_STAGING_ALLOWED_USERS="r" \
  PGSERVICEFILE="$T/svc" STUB_LOG="$T/argv" STUB_STATE=S1 \
  bash "$MIGRATE" --dry-run >/dev/null 2>&1
echo "rc=$?"
echo "argv lines: $(wc -l < "$T/argv" | tr -d ' ')"
echo "lines mentioning host=staging-db.invalid (substring count): $(grep -o 'host=staging-db.invalid' "$T/argv" | wc -l | tr -d ' ')"
echo "grep -c per line: $(grep -c 'host=staging-db.invalid' "$T/argv" | tr -d ' ')"
cat -A "$T/argv" | head -3
