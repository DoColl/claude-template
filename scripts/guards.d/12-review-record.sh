#!/usr/bin/env bash
# RR-1..3 — the pull request description carries a current review record,
# a required pass skipped there carries a derogation, and the clone can start
# the passes (docs/conventions/review-tiers.md § Details and § Checks).
#   RR-1  the description has a `## Review record` section, and that section
#         names the head the pull request has now: a hexadecimal token of seven
#         characters or more that is a prefix of the head commit. A record
#         that is missing, or that names an earlier head, is a record to
#         write or to renew. It shows that a statement was made; it does not
#         prove the passes were good.
#   RR-2  in that section, a pass written as not run (or skipped, not
#         performed, omitted, did not run) is either one the tier
#         does not ask for, said on its line ("not required"), or covered by
#         a `Derogation:` line that names that pass, gives its reason and a
#         review date: `Derogation: <pass> — <reason> — review by
#         YYYY-MM-DD`, one line per pass. A derogation written for another
#         pass covers nothing here. The date is a day that exists, at most a
#         year ahead; one already past is a note, never a failure (a gate
#         does not turn red on a calendar date). Which passes a tier asks for
#         is the project's chain, not something a guard can read; what it can
#         see is a skipped pass that names neither. Skipping a required pass
#         is a derogation, and only the owner grants one: the guard cannot
#         tell who wrote the line.
#   RR-3  outside GitHub Actions, a clone with an `origin` remote has an
#         `origin/HEAD` that resolves to a commit: `/security-review` diffs
#         against it and does not start without it. A symref left pointing
#         at a pruned branch (a renamed default branch) counts as missing.
#         A note only, even under enforce: it is the state of this clone, not
#         of the change. A clone of a local path, a mirror or a container
#         often lacks it; `git remote set-head origin --auto` sets it. Only
#         GITHUB_ACTIONS turns it off: a session's container may set CI.
# The description is untrusted input: it is read from a file or an
# environment variable, never put on a command line or in a workflow `run:`,
# and the guard never prints any of it.
# Inputs (none set: the check is skipped, so a run on a laptop stays green):
#   PR_BODY_FILE  a file that holds the description, or
#   PR_BODY       the description itself (set from `env:` in a workflow);
#   PR_HEAD_SHA   the head of the pull request. A run on a pull request checks
#                 out a merge commit, not the head: set it there. Defaults to
#                 `git rev-parse HEAD`.
# A pull request is recognised by PR_BODY_FILE, or by PR_HEAD_SHA being set;
# a run on a push or on a schedule sets neither and is skipped.
# Advisory: a finding is a note and, on a runner, a warning annotation. Set
# REVIEW_RECORD=enforce to turn it into a failure.
. "$(dirname "$0")/_lib.sh"

# RR-3 runs first: on a laptop the rest is skipped.
if [ -z "${GITHUB_ACTIONS:-}" ] && in_git && git remote get-url origin >/dev/null 2>&1; then
  if git rev-parse -q --verify refs/remotes/origin/HEAD >/dev/null 2>&1; then
    ok "RR-3: origin/HEAD is set"
  else
    note "RR-3: origin/HEAD is unset or dangling, and /security-review diffs against it: run \`git remote set-head origin --auto\` (or name the default branch) before the review passes"
  fi
fi

if [ -n "${PR_BODY_FILE:-}" ]; then
  [ -f "$PR_BODY_FILE" ] || { fail "RR-1: PR_BODY_FILE does not name a file"; finish; }
  body=$(cat "$PR_BODY_FILE")
elif [ -n "${PR_HEAD_SHA:-}" ]; then
  body=${PR_BODY:-}
else
  skip "RR-1: not a pull request run (no PR_BODY_FILE, no PR_HEAD_SHA)"
fi

head=${PR_HEAD_SHA:-}
if [ -z "$head" ]; then
  in_git || skip "RR-1: no head commit to compare with"
  head=$(git rev-parse HEAD 2>/dev/null) || skip "RR-1: no head commit to compare with"
fi
head=$(printf '%s' "$head" | tr 'A-F' 'a-f')
case "$head" in *[!0-9a-f]* | "") fail "RR-1: PR_HEAD_SHA is not a commit hash"; finish ;; esac

# The section: from the heading to the next level-1 or level-2 heading, with
# carriage returns made line ends (a description edited on the web has CRLF;
# a lone CR ends a line for a Markdown reader too). Fenced
# code is not special-cased: a heading shown inside a fence ends the section.
section=$(printf '%s\n' "$body" | tr '\r' '\n' | awk '
  /^ ? ? ?##[ \t]+[Rr]eview [Rr]ecord[ \t]*$/ { on = 1; next }
  # A heading as GitHub reads one (a space, a tab or nothing after the #)
  # ends the section only when it shows a plain title: an empty one is a rule.
  on && /^ ? ? ?##?([ \t]|$)/ {
    h = $0; sub(/^ *##?/, "", h)
    while (match(h, /<!--/)) { r = substr(h, RSTART + 4); q = index(r, "-->"); if (!q) break; h = substr(h, 1, RSTART - 1) substr(r, q + 3) }
    sub(/[ \t]+#*[ \t]*$/, "", h); sub(/^#+$/, "", h)
    # Plain text only, with a letter or digit: an entity, a tag or a link
    # may show nothing, and then the lines below still read as the record.
    if (h ~ /[A-Za-z0-9]/ && h !~ /[^A-Za-z0-9 \t.,:;!?()\/*_+=%@-]/) exit
  }
  on { print }')
found=$(printf '%s\n' "$body" | tr '\r' '\n' | awk '/^ ? ? ?##[ \t]+[Rr]eview [Rr]ecord[ \t]*$/ { n++ } END { print n + 0 }')

report() { # report <id> <problem>: a note, or a failure under enforce
  if [ "${REVIEW_RECORD:-}" = enforce ]; then
    fail "$1: $2"
  else
    note "$1: $2 (advisory)"
    [ "${GITHUB_ACTIONS:-}" = true ] && printf '::warning::%s: %s\n' "$1" "$2"
  fi
}

problem=""
if [ "$found" -eq 0 ]; then
  problem="the description has no \`## Review record\` section"
else
  named=""
  for tok in $(printf '%s\n' "$section" | tr 'A-F' 'a-f' | grep -o -E '[0-9a-f]{7,40}' || true); do
    case "$head" in "$tok"*) named=$tok; break ;; esac
  done
  [ -n "$named" ] || problem="the \`## Review record\` section does not name the current head ${head:0:12}: renew it, or say that it is stale"
fi

if [ -z "$problem" ]; then
  ok "RR-1: the review record names the head ${head:0:12}"
else
  report RR-1 "$problem"
fi

# RR-2: only counts are printed, never the lines themselves (the description
# is untrusted). "not run" and "not-run", any case; "not running" is not one.
# A derogation covers the pass it names, once: `Derogation: <pass> — <reason>
# — review by YYYY-MM-DD`. The pass is the text before the separator (a dash
# with spaces, an en or em dash, a colon, a comma, a semicolon or a table
# bar), with "not run" and its like left off its end; a skipped line's pass is
# the text before its colon, its table bar, its dash or its "not run". Both
# are compared in lower case, without bold, backticks or a list marker. One
# pass per line: a line that says "not run" twice counts twice, and only its
# first pass has a name a derogation can cover; a line that starts with the
# words takes the pass after them ("not run: /x"). "not required" exempts a
# line only right after the words, with spaces, dashes and plain punctuation
# alone between them (no markup that could hide it); any
# other line with the words is a skipped pass ("passes skipped: none" too:
# write "every pass ran"; a count such as "2 skipped" is a skipped pass too).
# A derogation counts only where the guard is sure the owner reads it as
# plain text: above the first line of the section that holds a character
# outside letters, digits, spaces and plain punctuation (`<` HTML, `[` a
# link, `|` a table whose extra cells are dropped, `$` math, `~`, `\`...),
# an odd number of backticks or a run of two, a fence marker or an indented
# code line, that line included; or when the text above the heading holds
# any markup but a comment opened and closed on one line. It does not follow where any of
# them ends: past the first one, every derogation is held to be hidden or an
# example, so derogations go above anything but plain lines. A skipped line
# counts wherever it is. POSIX awk only, no character class: mawk 1.3.3 has none.
if [ "$found" -gt 0 ]; then
  today=$(date -u +%Y-%m-%d)
  # Markup above the heading may hide the whole section (a comment, a fence,
  # math, a folded block): one-way, as in the section, any of it there voids
  # every derogation. A comment opened and closed on one line is the only
  # markup allowed, since a pull request template often starts with one.
  before=$(printf '%s\n' "$body" | tr '\r' '\n' | awk '
    /^ ? ? ?##[ \t]+[Rr]eview [Rr]ecord[ \t]*$/ { exit }
    { l = $0
      while (match(l, /<!--/)) {
        r = substr(l, RSTART + 4); p = index(r, "-->")
        if (!p || index(substr(r, 1, p - 1), "<!--")) { bad = 1; break }
        l = substr(l, 1, RSTART - 1) substr(r, p + 3)
      }
      f = l; while (sub(/^([ \t]|>|[-*+][ \t]|[0-9]+[.)][ \t])+/, "", f)) ;
      t = l; n = gsub(/`/, "", t)
      if (index(l, "<") || index(l, "-->") || f ~ /^(```|~~~)/ || index(l, "$$") || n % 2 || index(l, "``")) bad = 1 }
    END { print bad ? 1 : 0 }')
  counts=$(printf '%s\n' "$section" | tr 'A-Z' 'a-z' | awk -v today="$today" -v before="$before" '
    function norm(s) {
      gsub(/\*\*|`/, "", s)
      gsub(/[ \t]+/, " ", s)
      sub(/^[ .:,;|*+#>-]+/, "", s); sub(/[ .:,;|*+-]+$/, "", s)
      while (sub(/ ?(—|–)$/, "", s)) sub(/[ .:,;|*+-]+$/, "", s)
      return s
    }
    function first(s, seps,   n, i, p, best) { # position of the earliest separator, and its length in SEPLEN
      best = 0; SEPLEN = 0; n = split(seps, sep, "\001")
      for (i = 1; i <= n; i++) {
        p = index(s, sep[i])
        if (p && (!best || p < best)) { best = p; SEPLEN = length(sep[i]) }
      }
      return best
    }
    function leap(y) { return (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 }
    function valid(d,   y, m, dd, last) { # a YYYY-MM-DD day that exists
      y = substr(d, 1, 4) + 0; m = substr(d, 6, 2) + 0; dd = substr(d, 9, 2) + 0
      if (y < 2000 || m < 1 || m > 12 || dd < 1) return 0
      last = (m == 2) ? 28 + leap(y) : (m == 4 || m == 6 || m == 9 || m == 11) ? 30 : 31
      return dd <= last
    }
    function skipline(t, named,   w, p, rest, n, e, name, tail, all) { # record the passes a line marks not run
      sub(lead, "", t)
      if (!match(t, skip)) return
      w = RSTART; e = RSTART + RLENGTH
      p = first(t, ":\001|\001 — \001 – \001 - ")
      if (!p || p > w) p = w
      name = norm(substr(t, 1, p - 1))
      # Words between the separator and "not run" may name another pass
      # ("/a: ran, then /b: skipped"): then the line names none for sure.
      if (p < w && substr(t, p, w - p + 1) ~ /[a-z0-9]/) name = "-"
      if (name == "") { # "not run: /x": the pass comes after the words
        name = substr(t, e - 1); sub(/^([ .:,;|*+>-]|—|–)+/, "", name)
        p = first(name, ":\001|\001,\001;\001 — \001 – \001 - \001 (")
        # Anything after the first pass ("not run: /a, /b") may be another.
        if (p) { if (substr(name, p) ~ /[a-z0-9]/) name = "-"; else name = substr(name, 1, p - 1) }
        name = norm(name)
      }
      n = 0; all = 0; rest = t
      while (match(rest, skip)) {
        e = RSTART + RLENGTH
        tail = substr(rest, RSTART)
        all++
        # "not required" right after the words, with punctuation alone between.
        if (!match(tail, "^" skipw "([ \t.,:;(-]|—|–)*not required")) n++
        rest = substr(rest, e)
      }
      if (n == 0) return
      # Two passes on one line: which one the name belongs to is not sure.
      if (all > 1) { named = ""; name = "" }
      # A line that goes on from the one above reads as one line with it: the
      # pass may be named above, so no derogation can cover it.
      if (CONT) { named = ""; name = "" }
      s++; sname[s] = named ? named : name
      while (--n > 0) { s++; sname[s] = "" }
    }
    BEGIN {
      lead = "^[ \t]*(>[ \t]*)*([-*+][ \t]+|[0-9]+[.)][ \t]+|\\|[ \t]*)?(\\[[ x]\\][ \t]+)?"
      dero = lead "(\\*\\*)?derogation(\\*\\*)?:(\\*\\*)?"
      words = "(not[ -]run|not (yet |been )+run|(did|does|was|were|has|have|had|is|are) ?n.?.?.?t (been |yet )*run|skipped|skipping|not performed|not executed|omitted)"
      skipw = "[^a-z]?" words
      skip = "(^|[^a-z])" words "([^a-z]|$)"
      day = "[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]"
      # One year ahead of today, as a string that compares with a date.
      ahead = (substr(today, 1, 4) + 1) substr(today, 5)
      s = 0; d = 0; seen = (before == 1)
    }
    {
      line = $0
      # A line that is no new block, right under a line of text, goes on
      # with it in the same paragraph.
      # Only a bullet, an item numbered 1, a fence or a real heading, indented
      # three spaces at most, starts a block for sure; a quoted line does not.
      CONT = (prev && line !~ /^ ? ? ?([-*+][ \t]|1[.)][ \t]|##?#?#?#?#?([ \t]|$)|```|~~~|[ \t]*$)/)
      prev = (line !~ /^[ \t]*$/)
      # From the first line that could hide or quote a derogation on, none
      # counts; that line included. A heading that does not end the section
      # still parts what is above it from what is below.
      if (line ~ /^ ? ? ?#/) seen = 1
      fl = line
      while (sub(/^([ \t]|>|[-*+][ \t]|[0-9]+[.)][ \t]|\[[ x]\][ \t])+/, "", fl)) ;
      bt = line; odd = gsub(/`/, "", bt) % 2 || index(line, "``")
      code = (line ~ /^ ? ? ?\t/ || line ~ /^    / || line ~ /^[ >]*>(     | *\t)/ || line ~ /^[ \t>]*([-*+]|[0-9]+[.)])(     | *\t)/)
      # Plain: letters, digits, spaces and punctuation that hides nothing.
      pl = line; gsub("\302\240", " ", pl); gsub(/—|–|‘|’|“|”/, "", pl)
      if (pl ~ /[^a-z0-9 \t.,:;!?\047"()\/*_#>+=%@`-]/ || odd || code || fl ~ /^(```|~~~)/) seen = 1
      hidden = seen
      gsub("\302\240|\342\200[\200-\212]|\342\200\257|\342\201\237|\343\200\200|\341\232\200", " ", line) # Unicode spaces
      gsub(/[ \t]+/, " ", line)
    }
    line ~ dero {
      r = line; sub(dero, "", r)
      p = first(r, " — \001—\001 – \001–\001 - \001:\001,\001;\001|")
      name = ""; reason = ""
      if (p) { name = substr(r, 1, p - 1); reason = substr(r, p + SEPLEN) }
      name = norm(name); sub("[ ]+" words "$", "", name); name = norm(name)
      date = ""
      reason2 = reason; gsub(/\*\*|`/, "", reason2)
      if (match(reason2, "review(ed)?( by| on| before)?:? ?" day)) {
        date = substr(reason2, RSTART + RLENGTH - 10, 10)
        reason2 = substr(reason2, 1, RSTART - 1) " " substr(reason2, RSTART + RLENGTH)
      }
      reason2 = norm(reason2)
      bare = reason2; gsub(/[^a-z0-9]+/, "", bare)
      if (hidden) { skipline(r, name); next }
      # No pass, no reason, or a "reason" that only says the pass did not run:
      # not a derogation. A line that says a pass did not run is one.
      if (name == "" || bare ~ /^(none|na|no|nil|tbd|todo|todoharness)?$/ || reason2 ~ "^" words "$") {
        skipline(r, name)
        next
      }
      d++; dname[d] = name; ddate[d] = date
      next
    }
    { skipline(line, "") }
    END {
      covered = 0; undated = 0; far = 0; lapsed = 0
      # A derogation that covers first; then one too far ahead; then undated.
      for (j = 1; j <= d; j++) kind[j] = (ddate[j] == "" || !valid(ddate[j])) ? 3 : (ddate[j] > ahead) ? 2 : 1
      for (i = 1; i <= s; i++) {
        for (k = 1; k <= 3 && !done[i]; k++) {
          for (j = 1; j <= d; j++) {
            if (used[j] || kind[j] != k || sname[i] == "" || dname[j] != sname[i]) continue
            used[j] = 1; done[i] = 1
            if (k == 3) undated++
            else if (k == 2) far++
            else { covered++; if (ddate[j] < today) lapsed++ }
            break
          }
        }
      }
      print s, covered, undated, far, lapsed
    }')
  set -- $counts
  skipped=$1 covered=$2 undated=$3 far=$4 lapsed=$5
  missing=$((skipped - covered - undated - far))
  if [ "$skipped" -eq 0 ]; then
    ok "RR-2: no pass marked not run without a reason the tier gives"
  elif [ "$covered" -eq "$skipped" ]; then
    ok "RR-2: $skipped pass(es) not run, each with a dated Derogation: line naming it"
    [ "$lapsed" -eq 0 ] || note "RR-2: $lapsed derogation(s) with a review date already past: look at the pass again"
  else
    problem=""
    [ "$missing" -eq 0 ] || problem="$missing of $skipped pass(es) marked not run with no \`Derogation:\` line naming the pass"
    [ "$undated" -eq 0 ] || problem="${problem:+$problem; }$undated derogation(s) with no review date, or one that is not a day (\`review by YYYY-MM-DD\`)"
    [ "$far" -eq 0 ] || problem="${problem:+$problem; }$far derogation(s) with a review date more than a year ahead"
    report RR-2 "$problem: a pass the tier asks for is skipped only with the owner's derogation, \`Derogation: <pass> — <reason> — review by YYYY-MM-DD\`; one the tier does not ask for says \"not required\" on its line"
  fi
fi

finish
