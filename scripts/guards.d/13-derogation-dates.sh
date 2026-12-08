#!/usr/bin/env bash
# DD-1 — every derogation in the security review catalogue carries a review
# date (docs/conventions/local-gate.md § Dated derogations).
#   DD-1  each row of the `## Derogations` table of SECURITY_REVIEW.md and of
#         every SECURITY_REVIEW_<round>.md at the root has, in its last cell
#         (`Review by`), a YYYY-MM-DD day that exists, at most a year ahead.
#         A finding left open with no date to look at it again stays open by
#         default. A date already past is a note, never a failure: the gate
#         does not turn red on a calendar date. Rows inside an HTML comment
#         are examples, not records.
# Offline: it reads files of the repository. It prints IDs and dates only,
# reduced to plain characters.
. "$(dirname "$0")/_lib.sh"

rows=0 past=0 problems="" seen=0
US=$(printf '\037') # a separator that is not whitespace: an empty cell stays a field
for f in SECURITY_REVIEW.md SECURITY_REVIEW_*.md; do
  [ -f "$f" ] || continue
  seen=$((seen + 1))
  # The rows of the table under `## Derogations`, up to the next heading:
  # line number, then the ID cell and the last cell, comments left out.
  # A reader that fails fails the check, never reads as no row.
  if ! out=$(tr -d '\r' < "$f" | awk -v us="$US" '
    /<!--/ { c = 1 }
    c { if (/-->/) c = 0; next }
    /^##[ \t]/ { s = ($0 ~ /^##[ \t]+Derogations[ \t]*$/); h = 0; next }
    !s || $0 !~ /^[ \t]*\|/ { next }
    { h++ }
    h <= 2 { next }  # the header and its separator
    {
      line = $0; sub(/^[ \t]*\|/, "", line); sub(/\|[ \t]*$/, "", line)
      n = split(line, cell, "|")
      id = cell[1]; last = cell[n]
      gsub(/^[ \t]+|[ \t]+$/, "", id); gsub(/^[ \t]+|[ \t]+$/, "", last)
      print NR us id us last
    }'); then
    problems="$problems; $f could not be read"
    continue
  fi
  while IFS="$US" read -r nr id date; do
    [ -n "$nr" ] || continue
    rows=$((rows + 1))
    shown=$(printf '%s' "$id" | tr -c 'A-Za-z0-9_.-' '?' | cut -c1-20)
    case "$(review_date "$date")" in
      ok) ;;
      past) past=$((past + 1)); note "DD-1: $f line $nr, derogation ${shown:-?}: review date $date is past — look at it again, then move the date or close the finding" ;;
      far) problems="$problems; $f line $nr (${shown:-?}): the review date is more than a year ahead" ;;
      *) problems="$problems; $f line $nr (${shown:-?}): the Review by cell is not a YYYY-MM-DD day that exists" ;;
    esac
  done <<ROWS
$out
ROWS
done

if [ "$seen" -eq 0 ]; then
  ok "DD-1: no SECURITY_REVIEW.md, no derogation to date"
elif [ -n "$problems" ]; then
  fail "DD-1: ${problems#; }"
else
  ok "DD-1: $rows derogation(s) in the security review catalogue, each with a review date within a year"
fi
finish
