#!/usr/bin/env bash
# ===========================================================================
# classify-staticcheck.sh — STATIC structural lint for lib/classify.sql
# ===========================================================================
# This does NOT and CANNOT prove anything about PostgreSQL syntax or catalog
# behaviour. It catches the class of defect that a no-database environment can
# actually detect: unbalanced parentheses, more than one statement, DDL/DML that
# would break the read-only contract, an unreferenced/typo'd CTE name, and a
# missing single output column.
#
# Run:  bash scripts/staging/lib/classify-staticcheck.sh
# Exit: 0 = all static checks passed, 1 = at least one failed.
# ===========================================================================
set -uo pipefail

HERE="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
SQL="${1:-$HERE/classify.sql}"

PASS=0; FAIL=0
ok()  { PASS=$((PASS+1)); printf '  PASS  %s\n' "$1"; }
bad() { FAIL=$((FAIL+1)); printf '  FAIL  %s\n' "$1"; }

if [ ! -f "$SQL" ]; then
  printf 'classify-staticcheck: no such file: %s\n' "$SQL" >&2
  exit 1
fi

# --- strip comments and string literals ------------------------------------
# Comments: classify.sql contains no `--` inside a string literal, so a plain
# "first -- to end of line" strip is correct and quote-agnostic.
# Literals: removed in a SINGLE pass with a pattern that understands SQL's
# doubled-quote escape ('') - a two-pass strip would leave a stray quote behind
# for literals such as '%current_setting(''role''%'.
STRIPPED="$(sed -e 's/--.*$//' "$SQL")"
CODE="$(printf '%s\n' "$STRIPPED" | sed "s/'\([^']\|''\)*'//g")"

# --- 1. exactly one statement ---------------------------------------------
SEMIS="$(printf '%s' "$CODE" | tr -cd ';' | wc -c | tr -d ' ')"
if [ "$SEMIS" = "1" ]; then
  ok "exactly one statement terminator"
else
  bad "expected exactly 1 ';' outside literals, found $SEMIS"
fi
printf '%s' "$CODE" | grep -qE ';[[:space:]]*$' \
  && ok "statement ends with ';'" || bad "statement does not end with ';'"

# --- 2. balanced parentheses ----------------------------------------------
BAL="$(printf '%s' "$CODE" | tr -cd '()' | awk '
  { for (i = 1; i <= length($0); i++) {
      c = substr($0, i, 1)
      if (c == "(") d++
      else { d--; if (d < 0) { print "NEGATIVE"; exit } }
    }
    print d }')"
if [ "$BAL" = "0" ]; then ok "parentheses balanced"; else bad "unbalanced parentheses ($BAL)"; fi

# --- 3. read-only contract ------------------------------------------------
FORBIDDEN="$(printf '%s' "$CODE" \
  | grep -oiE '\b(insert|update|delete|drop|alter|create|grant|revoke|truncate|copy|vacuum|notify|call|do|execute|commit|rollback|set|reset|lock)\b' \
  | sort -u | tr '\n' ' ')"
if [ -z "${FORBIDDEN// /}" ]; then
  ok "no write/DDL keywords outside string literals"
else
  bad "forbidden keyword(s) found in code: $FORBIDDEN"
fi

# --- 4. CTE definitions vs references -------------------------------------
DEFS="$(printf '%s\n' "$CODE" | grep -oE '^[a-z_][a-z0-9_]*(\([^)]*\))? as \(' \
  | sed -E 's/\(.*$//; s/ as \($//' ; printf '%s\n' "$CODE" \
  | grep -oE '^[a-z_][a-z0-9_]* as \(' | sed 's/ as ($//')"
DEFS="$(printf '%s\n' "$DEFS" | sed '/^$/d' | sort -u)"

KNOWN="$(printf '%s\n' "$DEFS" | tr '\n' ' ')"
# Catalog relations and functions deliberately referenced from the FROM/JOIN
# clause but not defined as CTEs. Anything not listed here and not a CTE is a
# typo - which is exactly the bug class we cannot otherwise see.
CATALOG="pg_class pg_namespace pg_attribute pg_attrdef pg_proc pg_roles pg_language pg_constraint pg_index pg_policy pg_trigger pg_depend pg_event_trigger pg_extension values unnest"
UNKNOWN=""
REFS="$(printf '%s\n' "$CODE" | awk '
  {
    line = tolower($0)
    n = split(line, parts, /from |join /)
    for (i = 2; i <= n; i++) {
      grp = parts[i]
      # the FROM list ends at the next clause keyword
      sub(/ on .*$/,    "", grp)
      sub(/ using .*$/, "", grp)
      sub(/ where .*$/, "", grp)
      sub(/ group .*$/, "", grp)
      sub(/ order .*$/, "", grp)
      sub(/ limit .*$/, "", grp)
      m = split(grp, groups, /,/)
      for (j = 1; j <= m; j++) {
        s = groups[j]
        sub(/^[ \t]+/, "", s)
        split(s, toks, /[ \t]/)
        t = toks[1]
        gsub(/\(.*$/, "", t)
        gsub(/[^a-z0-9_]/, "", t)
        if (t ~ /^[a-z_][a-z0-9_]*$/) print t
      }
    }
  }' | sort -u)"
for ref in $REFS; do
  case " $KNOWN $CATALOG " in
    *" $ref "*) : ;;
    *) UNKNOWN="$UNKNOWN $ref" ;;
  esac
done
if [ -z "${UNKNOWN// /}" ]; then
  ok "every FROM/JOIN identifier is a defined CTE or a known catalog relation"
else
  bad "FROM/JOIN references undefined identifier(s):$UNKNOWN"
fi

# --- 5. single output column named `state` --------------------------------
if printf '%s\n' "$CODE" | grep -qE '^[[:space:]]*end as state;'; then
  ok "final projection is 'end as state;'"
else
  bad "final projection is not 'end as state;'"
fi

# --- 6. every CTE defined is referenced -----------------------------------
ORPHAN=""
for d in $DEFS; do
  n="$(printf '%s' "$CODE" | grep -ciE "\b$d\b" || true)"
  # 1 == only its own definition
  [ "$n" -le 1 ] && ORPHAN="$ORPHAN $d"
done
if [ -z "${ORPHAN// /}" ]; then
  ok "no unused CTE definitions"
else
  bad "unused CTE definition(s):$ORPHAN"
fi

# --- 7. every `<cte>.<flag>` reference resolves to a declared output name ---
# A misspelled flag name (e.g. `fx.svc_lookup_body_ok` -> `..._bod_ok`) is a
# runtime error that no database-free environment could otherwise catch. Only
# references whose PREFIX is a CTE name are checked, which avoids false
# positives from single-letter row aliases such as `b.t` or `a.cmd`.
FIELDS="$( { printf '%s\n' "$CODE" | grep -oE 'as [a-z_][a-z0-9_]*' | awk '{print $2}'
             printf '%s\n' "$CODE" | grep -oE '^[a-z_][a-z0-9_]*\(([a-z_][a-z0-9_]*[, ]*)+\) as \(' \
               | sed -E 's/^[a-z_][a-z0-9_]*\(//; s/\) as \($//' | tr ',' '\n'
             printf '%s\n' "$CODE" | grep -oE '\)[[:space:]]*[a-z_][a-z0-9_]*\(([a-z_][a-z0-9_]*[, ]*)+\)' \
               | sed -E 's/^\)[[:space:]]*[a-z_][a-z0-9_]*\(//; s/\)$//' | tr ',' '\n'
           } | tr -d ' ' | sed '/^$/d' | sort -u | tr '\n' ' ')"

BADFIELDS=""
for ref in $(printf '%s\n' "$CODE" | grep -oE '[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*' | sort -u); do
  pre="${ref%%.*}"; fld="${ref#*.}"
  case " $KNOWN " in
    *" $pre "*) : ;;
    *) continue ;;
  esac
  case " $FIELDS " in
    *" $fld "*) : ;;
    *) BADFIELDS="$BADFIELDS $ref" ;;
  esac
done
if [ -z "${BADFIELDS// /}" ]; then
  ok "every <cte>.<flag> reference resolves to a declared output name"
else
  bad "unresolved <cte>.<flag> reference(s):$BADFIELDS"
fi

# --- 8. CTE names must be unique and present -------------------------------
# A CTE defined twice is a hard error in PostgreSQL, but `sort -u` elsewhere in
# this script would hide the duplicate. A file with NO CTE at all would make
# checks 4/5/7 vacuously pass, so that is also refused.
CTENAMES="$(printf '%s\n' "$CODE" \
  | sed -n -E 's/^([a-z_][a-z0-9_]*)(\([^)]*\))?[[:space:]]+as[[:space:]]+\(.*/\1/p' \
  | sed '/^$/d')"
NCTE="$(printf '%s\n' "$CTENAMES" | sed '/^$/d' | wc -l | tr -d ' ')"
if [ "$NCTE" -gt 0 ]; then
  ok "CTE definitions found ($NCTE)"
else
  bad "no CTE definitions found - checks 4/5/7 would pass vacuously"
fi
DUPS="$(printf '%s\n' "$CTENAMES" | sed '/^$/d' | sort | uniq -d | tr '\n' ' ')"
if [ -z "${DUPS// /}" ]; then
  ok "CTE names are unique"
else
  bad "duplicate CTE definition(s):$DUPS"
fi

# --- 9. no dollar-quoting --------------------------------------------------
# The comment/literal stripper above is line-oriented and does not understand
# $$-quoting, so its counts (and therefore every other check) would be wrong.
if printf '%s' "$CODE" | grep -q '\$'; then
  bad "dollar-quoting (\$) present - this linter's stripping assumptions are invalid"
else
  ok "no dollar-quoting (stripping assumptions hold)"
fi

# --- 10. no block comments -------------------------------------------------
# Same reason: a /* ... */ containing ';' or parentheses would corrupt the
# statement count and the paren balance.
if printf '%s' "$CODE" | grep -q '/\*'; then
  bad "block comment present - this linter's assumptions are invalid"
else
  ok "no block comments (stripping assumptions hold)"
fi

# --- 11. quote characters must pair up (unterminated-literal canary) -------
# Counted on the RAW file, before stripping. An odd number of single quotes
# means an unterminated string literal, which no other check here would catch.
QUOTES="$(tr -cd "'" < "$SQL" | wc -c | tr -d ' ')"
if [ $((QUOTES % 2)) -eq 0 ]; then
  ok "single-quote characters pair up ($QUOTES)"
else
  bad "odd number of single-quote characters ($QUOTES) - unterminated literal?"
fi

printf 'static-checks: %d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ] || exit 1
