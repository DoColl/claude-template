#!/usr/bin/env bash
# DD-1 — every derogation in the security review catalogue carries a review
# date (docs/conventions/local-gate.md § Dated derogations).
#   DD-1  each row of the `## Derogations` table of SECURITY_REVIEW.md and of
#         every SECURITY_REVIEW_<round>.md at the root has, in its last cell
#         (`Review by`), a YYYY-MM-DD day that exists, at most a year ahead,
#         first in the cell (a note may follow), or `Closed` first for a
#         derogation kept as history.
#         A finding left open with no date to look at it again stays open by
#         default. A date already past is a note, never a failure: the gate
#         does not turn red on a calendar date. Rows inside an HTML comment
#         are examples, not records.
# Offline: it reads files of the repository. It prints IDs and dates only,
# reduced to plain characters.
. "$(dirname "$0")/_lib.sh"

rows=0 past=0 closed=0 problems="" seen=0
US=$(printf '\037') # a separator that is not whitespace: an empty cell stays a field
for f in SECURITY_REVIEW.md SECURITY_REVIEW_*.md; do
  [ -f "$f" ] || continue
  seen=$((seen + 1))
  fs=$(printf '%s' "$f" | tr -c 'A-Za-z0-9_.-' '?')
  # Markdown also breaks lines on a lone CR, which this reader would take
  # for a space: such a file is not read.
  if LC_ALL=C grep -q "$(printf '\r.')" "$f"; then
    problems="$problems; $fs: a line break other than LF or CRLF (a lone CR)"
    continue
  fi
  # The rows of the table under the Derogations heading (any level, `#`
  # or underlined, any case), up to the next heading of the same or a
  # higher level: line number, then the ID cell and the last cell. A row is
  # a line holding a `|` after a separator line (`|---|`), up to the line
  # that ends the table. An HTML comment opened at the start of a line and
  # a fenced code block hide their lines; one left open at the end of the
  # file is reported, never read as no row. A reader that fails fails the
  # check, never reads as no row.
  if ! out=$(tr '\r\f\v' '   ' < "$f" | awk -v us="$US" '
    function title(t) {
      sub(/^[ \t]*#+/, "", t); sub(/[ \t]+#+[ \t]*$/, "", t)
      gsub(/^[ \t]+|[ \t]+$/, "", t); return tolower(t)
    }
    function open_section(t, lvl) {
      if (s && lvl > lv) return
      s = (title(t) == "derogations"); lv = lvl; t_on = 0
    }
    fence != "" { if (index($0, fence) && $0 ~ /^ ? ? ?(```|~~~)[`~]*[ \t]*$/) fence = ""; next }
    /^ ? ? ?(```|~~~)/ { fence = substr($0, match($0, /[`~]/), 3); prev = ""; t_on = 0; next }
    c { if ((i = index($0, "-->")) == 0) next; c = 0; $0 = substr($0, i + 3) }
    /^[ \t]*<!--/ {
      i = index($0, "-->")
      if (i == 0) { c = 1; prev = ""; next }
      $0 = substr($0, i + 3)
    }
    /^[ \t]*$/ { prev = ""; t_on = 0; next }
    /^ ? ? ?#+([ \t]|$)/ {
      l = $0; sub(/^ */, "", l); lvl = match(l, /[^#]/) ? RSTART - 1 : length(l)
      if (lvl <= 6) { open_section($0, lvl); prev = ""; t_on = 0; next }
    }
    /^ ? ? ?(=+|-+)[ \t]*$/ && prev != "" && prev !~ /\|/ {
      open_section(prev, ($0 ~ /=/) ? 1 : 2); prev = ""; next
    }
    { prev = $0 }
    $0 !~ /\|/ { t_on = 0; next }
    $0 ~ /^[ \t|:-]+$/ && $0 ~ /-/ { t_on = 1; next }  # the separator: rows follow
    !s || !t_on { next }
    {
      line = $0; sub(/^[ \t]*\|/, "", line); sub(/\|[ \t]*$/, "", line)
      n = split(line, cell, "|")
      id = cell[1]; last = cell[n]
      gsub(/^[ \t]+|[ \t]+$/, "", id); gsub(/^[ \t]+|[ \t]+$/, "", last)
      print NR us id us last
    }
    END { if (c || fence != "") print "open" }'); then
    problems="$problems; $fs could not be read"
    continue
  fi
  while IFS="$US" read -r nr id date; do
    [ -n "$nr" ] || continue
    if [ "$nr" = open ]; then problems="$problems; $fs: an HTML comment or a code block is never closed, and hides what follows"; continue; fi
    # A closed derogation stays as history: `Closed` first, whatever follows.
    case $date in [Cc]losed|[Cc]losed[!A-Za-z0-9]*) closed=$((closed + 1)); continue ;; esac
    # The day first; a note may follow it.
    [[ $date =~ ^([0-9]{4}-[0-9]{2}-[0-9]{2})([^0-9]|$) ]] && date=${BASH_REMATCH[1]}
    rows=$((rows + 1))
    shown=$(printf '%s' "$id" | tr -c 'A-Za-z0-9_.-' '?' | cut -c1-20)
    case "$(review_date "$date")" in
      ok) ;;
      past) past=$((past + 1)); note "DD-1: $fs line $nr, derogation ${shown:-?}: review date $date is past — look at it again, then move the date or close the finding" ;;
      far) problems="$problems; $fs line $nr (${shown:-?}): the review date is more than a year ahead" ;;
      *) problems="$problems; $fs line $nr (${shown:-?}): the Review by cell is not a YYYY-MM-DD day that exists" ;;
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
  ok "DD-1: $rows open derogation(s) in the security review catalogue, each with a review date within a year ($closed closed)"
fi
finish
