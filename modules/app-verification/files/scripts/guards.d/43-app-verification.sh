#!/usr/bin/env bash
# AV-1..2 — a pull request that changes the client app records a device run
# in its review record (docs/conventions/app-verification.md § Checks).
#   AV-1  when the pull request's range changes a path that APP_PATHS_RE
#         matches, the `## Review record` section of its description has a
#         `Device run:` line. A missing line is a run that may not have
#         happened; the line is where the run, or why it did not happen, is
#         said. APP_PATHS_RE left at ^$ declares no client app: a note, and
#         nothing else is checked.
#   AV-2  each `Device run:` line is a run: it names a commit (seven
#         hexadecimal characters or more, SHA-1 or SHA-256) that this clone knows, that is the
#         head or one of its ancestors, and after which no path of the client
#         app changed up to the head. A run on an earlier commit stays good
#         while what came later leaves the app alone. A line that is not a
#         run — an open point (the session had no device), not run, skipped —
#         is covered by a line of the section in the kit's dated form,
#         `Derogation: device run — <reason> — review by YYYY-MM-DD`, one per
#         line, with a reason that is not a placeholder and a day that exists
#         at most a year ahead. A date already past still covers the line,
#         with a note: the gate does not turn red on a calendar date. A
#         derogation with no date, or one further ahead, covers nothing. A line that
#         says the run is pending, or that it failed (fail, red, KO), is not
#         a run either, whatever commit it names. The record is read as RR-1
#         and RR-2 read it, and only when it reads as the owner sees it: one
#         `## Review record` heading, nothing left open above it, plain text
#         to the end of the description. Otherwise AV-1 fails: a line a
#         comment or a folded block hides is never a run. A derogation for the device run may not
#         be the one that balances RR-2's count of skipped review passes.
#         Only the owner grants one: until the owner runs the app or writes
#         it, the pull request stays red. An open point that passed would be
#         the way round the rule for every session without a device.
#         Not checked: that the run happened, that every platform was run,
#         that the result is true, or who wrote the derogation. The guard
#         sees a line that names nothing it can hold, and a run older than
#         the app it claims.
# The description is untrusted input: it is read from a file or an
# environment variable, never put on a command line or in a workflow `run:`,
# and the guard never prints any of it, the tokens it reads included. A token
# reaches git only once it is a run of hexadecimal characters.
# Inputs, those of RR-1 (none set: the check is skipped, so a run on a laptop
# stays green):
#   PR_BODY_FILE  a file that holds the description, or
#   PR_BODY       the description itself (set from `env:` in a workflow);
#   PR_HEAD_SHA   the head of the pull request. Defaults to `git rev-parse HEAD`;
#   PR_BASE_SHA   the base branch's commit the range starts from. When unset:
#                 on GitHub's merge commit (first parent the base, second the
#                 head), its first parent; otherwise origin/HEAD. The range is
#                 from the merge base of that commit and the head.
# The range needs the history: a shallow checkout that lacks the merge base
# is reported, not passed.
# Enforcing as soon as APP_PATHS_RE declares a client app: a finding fails
# the gate. Not switched by REVIEW_RECORD: a rule a session could leave
# advisory would not hold a session that skips the run.
. "$(dirname "$0")/_lib.sh"

APP_PATHS_RE='__HARNESS_APP_PATHS_RE__'

if [ "$APP_PATHS_RE" = '^$' ]; then
  note "AV-1: APP_PATHS_RE is ^\$, no client app is declared: set it with \`update <dir> --set APP_PATHS_RE=<pattern>\`"
  finish
fi
# grep exits 2 on a pattern it cannot compile, 1 on no match.
grep -q -E -- "$APP_PATHS_RE" <<< 'x' 2>/dev/null
[ $? -le 1 ] || { fail "AV-1: APP_PATHS_RE is not an extended regular expression grep reads"; finish; }

if [ -n "${PR_BODY_FILE:-}" ]; then
  [ -f "$PR_BODY_FILE" ] || { fail "AV-1: PR_BODY_FILE does not name a file"; finish; }
  body=$(cat "$PR_BODY_FILE")
elif [ -n "${PR_HEAD_SHA:-}" ]; then
  body=${PR_BODY:-}
else
  skip "AV-1: not a pull request run (no PR_BODY_FILE, no PR_HEAD_SHA)"
fi

in_git || skip "AV-1: not a git work tree"

report() { fail "$1: $2"; } # report <id> <problem>
# SHA-1 (40) or SHA-256 (64) object names, or a prefix of seven or more.
is_hash() { case "$1" in *[!0-9a-f]* | "") return 1 ;; esac; [ ${#1} -ge 7 ] && [ ${#1} -le 64 ]; }
commit_of() { git rev-parse -q --verify "$1^{commit}" 2>/dev/null; }

head=${PR_HEAD_SHA:-}
[ -n "$head" ] || head=$(git rev-parse HEAD 2>/dev/null) || { fail "AV-1: no head commit"; finish; }
head=$(printf '%s' "$head" | tr 'A-F' 'a-f')
is_hash "$head" || { fail "AV-1: PR_HEAD_SHA is not a commit hash"; finish; }
head_c=$(commit_of "$head") || { report AV-1 "the head ${head:0:12} is not in this clone: fetch the history"; finish; }

# The base: given, or the first parent of GitHub's merge commit whose second
# parent is the head, or origin/HEAD.
base=""
if [ -n "${PR_BASE_SHA:-}" ]; then
  b=$(printf '%s' "$PR_BASE_SHA" | tr 'A-F' 'a-f')
  is_hash "$b" || { fail "AV-1: PR_BASE_SHA is not a commit hash"; finish; }
  base=$(commit_of "$b") || { report AV-1 "the base ${b:0:12} is not in this clone: fetch the history"; finish; }
elif [ "$(commit_of HEAD^2 || true)" = "$head_c" ]; then
  base=$(commit_of HEAD^1) || true
else
  base=$(commit_of refs/remotes/origin/HEAD) || true
fi
[ -n "$base" ] || { report AV-1 "no base to compare the head with: set PR_BASE_SHA, or origin/HEAD"; finish; }
mb=$(git merge-base "$base" "$head_c" 2>/dev/null) || { report AV-1 "the base and the head share no history in this clone: fetch it (a shallow checkout lacks it)"; finish; }

# app_changes <from> <to>: how many paths of the app changed, unquoted (a
# non-ASCII name is matched as written). A diff git cannot produce (objects
# missing from a partial clone) fails the guard: it never reads as "nothing
# changed".
app_changes() {
  local names
  names=$(git -c core.quotePath=false diff --no-renames --name-only "$1" "$2" -- 2>/dev/null) || {
    fail "AV-1: git cannot list what changed between ${1:0:12} and ${2:0:12} in this clone: fetch the history"; finish; }
  printf '%s\n' "$names" | grep -c -E -- "$APP_PATHS_RE" || true
}
touched=$(app_changes "$mb" "$head_c") || exit 1
if [ "$touched" -eq 0 ]; then
  ok "AV-1: the pull request changes no path of the client app"
  finish
fi

# The record as RR-1 and RR-2 read it (12-review-record.sh --print-section):
# only a record the owner sees as written, one heading with nothing left open
# above it and plain text to the end of the description. A line hidden from
# the owner (a comment, a folded block, a heading in a comment above the
# visible one) is never read as a run.
# The description goes through a file: an environment string is capped
# (128 KiB on Linux), a description is not.
body_file=$(mktemp) || { fail "AV-1: no temporary file for the description"; finish; }
trap 'rm -f "$body_file"' EXIT
printf '%s\n' "$body" > "$body_file" || { fail "AV-1: the description could not be written to a temporary file"; finish; }
if ! section=$(PR_BODY_FILE="$body_file" PR_BODY= PR_HEAD_SHA="$head" bash "$(dirname "$0")/12-review-record.sh" --print-section 2>/dev/null); then
  report AV-1 "the pull request changes $touched path(s) of the client app and its review record is not one the owner sees as written: one \`## Review record\` heading, nothing left open above it, the record in plain text to the end of the description (RR-1, RR-2)"
  finish
fi
section=$(printf '%s\n' "$section" | tr 'A-Z' 'a-z')
# A line, a bullet or a numbered item: the record is plain text.
lead='^[[:space:]]*([-*+][[:space:]]+|[0-9]+\.[[:space:]]+)?'
runs=$(printf '%s\n' "$section" | grep -E "${lead}device run:" || true)
if [ -z "$runs" ]; then
  report AV-1 "the pull request changes $touched path(s) of the client app and its review record has no \`Device run:\` line"
  finish
fi
n=$(printf '%s\n' "$runs" | grep -c . || true)
ok "AV-1: the review record has $n \`Device run:\` line(s) for $touched changed path(s) of the client app"

# A derogation for the device run: `Derogation:` then `device run`, then
# ` — <reason> — review by YYYY-MM-DD`, the reason not a placeholder (RR-2's,
# and a TODO left in), the date one review_date reads as ok or past.
placeholder='^[^a-z0-9]*(none|n/?a|no|nil|tbd|todo(\(harness\))?)?[^a-z0-9]*$'
dero_re="${lead}derogation:[[:space:]]*device run"
dated_re='^[[:space:]]+—[[:space:]]+(.*[^[:space:]])[[:space:]]+—[[:space:]]+review by ([0-9]{4}-[0-9]{2}-[0-9]{2})[[:space:]]*$'
derogations=0 undated=0 lapsed=0
while IFS= read -r d; do
  [ -n "$d" ] || continue
  # After the first `device run` (the section is lower case): the reason may
  # name it again.
  rest=${d#*device run}
  if [[ $rest =~ $dated_re ]] && ! grep -q -E "$placeholder" <<< "${BASH_REMATCH[1]}"; then
    case "$(review_date "${BASH_REMATCH[2]}")" in
      ok) derogations=$((derogations + 1)) ;;
      past) derogations=$((derogations + 1)); lapsed=$((lapsed + 1)) ;;
      *) undated=$((undated + 1)) ;;
    esac
  else
    undated=$((undated + 1))
  fi
done <<EOF
$(printf '%s\n' "$section" | grep -E "$dero_re" || true)
EOF
# A line that says the run did not happen, or did not pass: never a run,
# whatever commit it names. RR-2's words (a curly apostrophe too), and those
# of a run left for later or a result that failed.
notrun_re='(^|[^a-z])(open point|not[ -]run|skipped|not performed|not executed|omitted|did ?n[^ ]{1,3}t run|didnt run|pending|to do|todo|later|fail|failed|failing|failure|red|ko)([^a-z]|$)'

notrun=0 stale=0 current=0
while IFS= read -r line; do
  rest=$(printf '%s\n' "$line" | sed -E 's/.*device run://')
  found=""
  if ! grep -q -E "$notrun_re" <<< "$rest"; then
    for tok in $(printf '%s\n' "$rest" | grep -o -E '[0-9a-f]{7,64}' || true); do
      c=$(commit_of "$tok") || continue
      git merge-base --is-ancestor "$c" "$head_c" 2>/dev/null || continue
      found=$c; break
    done
  fi
  if [ -z "$found" ]; then
    notrun=$((notrun + 1))
  elif ! later=$(app_changes "$found" "$head_c"); then
    exit 1
  elif [ "$later" -gt 0 ]; then
    stale=$((stale + 1))
  else
    current=$((current + 1))
  fi
done <<EOF
$runs
EOF

# RR-2 counts every `Derogation:` line of the section against the passes
# marked not run. One written for the device run must not also balance a
# review pass skipped without its own (RR-2 would pass): count the other passes RR-2 sees
# skipped (not the device run lines, not "not required") against the other
# derogations.
rr2_skip='(^|[^a-z])(not[ -]run|skipped|not performed|omitted|did ?n.t run)([^a-z]|$)'
rr2_dero="${lead}derogation:[[:space:]]*[^[:space:]]"
others=$(printf '%s\n' "$section" | grep -v -E "$rr2_dero" | grep -v -E "${lead}device run:" \
  | grep -E "$rr2_skip" | grep -v -c -E '(not[ -]run|skipped|not performed|omitted|did ?n.t run)([^a-z].*)?not required' || true)
all_dero=$(printf '%s\n' "$section" | grep -E "$rr2_dero" | grep -c -E "$dero_re" -v || true)
total_dero=$(printf '%s\n' "$section" | grep -c -E "$rr2_dero" || true)

problems=""
# Only the case where the device run's derogations make up RR-2's count: a
# skipped pass with no derogation at all is RR-2's to report, at its level.
[ "$others" -le "$all_dero" ] || [ "$others" -gt "$total_dero" ] || problems="$problems; $others review pass(es) marked not run and $all_dero \`Derogation:\` line(s) for anything but the device run: a derogation for the device run does not cover a skipped pass"
[ "$notrun" -le "$derogations" ] || problems="$problems; $notrun line(s) that are no run of a commit of the head's history (an open point, not run, pending, failed, no commit named), $derogations \`Derogation:\` line(s) naming the device run: the owner runs the app and the line names the commit, or the owner grants a derogation"
[ "$stale" -eq 0 ] || problems="$problems; $stale run(s) on a commit after which the client app changed again: run it again on the head"
[ "$undated" -eq 0 ] || [ "$notrun" -le "$derogations" ] || problems="$problems; $undated \`Derogation: device run\` line(s) not in the dated form, which cover nothing: write \`Derogation: device run — <reason> — review by YYYY-MM-DD\` with em dashes (—), a day at most a year ahead"
if [ -z "$problems" ]; then
  ok "AV-2: $current current run(s), $notrun line(s) covered by a derogation"
  [ "$lapsed" -eq 0 ] || note "AV-2: $lapsed derogation(s) for the device run with a review date already past: look at the device run again"
else
  report AV-2 "${problems#; }"
fi

finish
