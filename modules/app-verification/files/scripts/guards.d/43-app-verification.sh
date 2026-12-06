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
#         hexadecimal characters or more) that this clone knows, that is the
#         head or one of its ancestors, and after which no path of the client
#         app changed up to the head. A run on an earlier commit stays good
#         while what came later leaves the app alone. A line that is not a
#         run — an open point (the session had no device), not run, skipped —
#         is covered by a `Derogation:` line of the section that names the
#         device run, one per line, with a reason that is not a placeholder.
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
printf 'x\n' | grep -q -E -- "$APP_PATHS_RE" 2>/dev/null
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
is_hash() { case "$1" in *[!0-9a-f]* | "") return 1 ;; esac; [ ${#1} -ge 7 ] && [ ${#1} -le 40 ]; }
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

app_changes() { # app_changes <from> <to>: how many paths of the app changed, unquoted (a non-ASCII name is matched as written)
  git -c core.quotePath=false diff --no-renames --name-only "$1" "$2" -- 2>/dev/null | grep -c -E -- "$APP_PATHS_RE" || true
}
touched=$(app_changes "$mb" "$head_c")
if [ "$touched" -eq 0 ]; then
  ok "AV-1: the pull request changes no path of the client app"
  finish
fi

# The section, as RR-1 reads it.
section=$(printf '%s\n' "$body" | tr -d '\r' | awk '
  /^##[[:space:]]+[Rr]eview [Rr]ecord[[:space:]]*$/ { on = 1; next }
  on && /^##?[[:space:]]/ { exit }
  on { print }' | tr 'A-Z' 'a-z')
# A line, a bullet, a numbered item or a table cell; bold allowed.
lead='^[[:space:]]*([-*+][[:space:]]+|[0-9]+\.[[:space:]]+|\|[[:space:]]*)?(\*\*)?'
runs=$(printf '%s\n' "$section" | grep -E "${lead}device run(\*\*)?:" || true)
if [ -z "$runs" ]; then
  report AV-1 "the pull request changes $touched path(s) of the client app and its review record has no \`Device run:\` line"
  finish
fi
n=$(printf '%s\n' "$runs" | grep -c . || true)
ok "AV-1: the review record has $n \`Device run:\` line(s) for $touched changed path(s) of the client app"

placeholder='^[^a-z0-9]*(none|n/?a|no|nil|tbd|todo)?[^a-z0-9]*$'
derogations=$(printf '%s\n' "$section" | grep -E "${lead}derogation(\*\*)?:" | grep -E 'device run' \
  | sed -E 's/.*device run//' | grep -v -c -E "$placeholder" || true)

notrun=0 stale=0 current=0
while IFS= read -r line; do
  rest=$(printf '%s\n' "$line" | sed -E 's/.*device run(\*\*)?:(\*\*)?//')
  found=""
  case "$rest" in
    *"open point"* | *"not run"* | *"not-run"* | *skipped* | *"not performed"* | *omitted* | *"did not run"* | *"didn't run"* | *"didnt run"*) ;;
    *)
      for tok in $(printf '%s\n' "$rest" | grep -o -E '[0-9a-f]{7,40}' || true); do
        c=$(commit_of "$tok") || continue
        git merge-base --is-ancestor "$c" "$head_c" 2>/dev/null || continue
        found=$c; break
      done ;;
  esac
  if [ -z "$found" ]; then
    notrun=$((notrun + 1))
  elif [ "$(app_changes "$found" "$head_c")" -gt 0 ]; then
    stale=$((stale + 1))
  else
    current=$((current + 1))
  fi
done <<EOF
$runs
EOF

problems=""
[ "$notrun" -le "$derogations" ] || problems="$problems; $notrun line(s) that are no run of a commit of the head's history (an open point, not run, no commit named), $derogations \`Derogation:\` line(s) naming the device run: the owner runs the app and the line names the commit, or the owner grants a derogation"
[ "$stale" -eq 0 ] || problems="$problems; $stale run(s) on a commit after which the client app changed again: run it again on the head"
if [ -z "$problems" ]; then
  ok "AV-2: $current current run(s), $notrun line(s) covered by a derogation"
else
  report AV-2 "${problems#; }"
fi

finish
