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
#         a `Derogation:` line with its reason: one such line per pass. Which
#         passes a tier asks for is the project's chain, not something a
#         guard can read; what it can see is a skipped pass that names
#         neither. Skipping a required pass is a derogation, and only the
#         owner grants one: the guard cannot tell who wrote the line.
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
# carriage returns removed (a description edited on the web has CRLF). Fenced
# code is not special-cased: a heading shown inside a fence ends the section.
section=$(printf '%s\n' "$body" | tr -d '\r' | awk '
  /^##[[:space:]]+[Rr]eview [Rr]ecord[[:space:]]*$/ { on = 1; next }
  on && /^##?[[:space:]]/ { exit }
  on { print }')
found=$(printf '%s\n' "$body" | tr -d '\r' | grep -c -E '^##[[:space:]]+[Rr]eview [Rr]ecord[[:space:]]*$' || true)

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
if [ "$found" -gt 0 ]; then
  lc=$(printf '%s\n' "$section" | tr 'A-Z' 'a-z')
  # A derogation line: a plain line, a bullet, a numbered item or a table
  # cell, with a reason that is not a placeholder (none, n/a, -).
  dero='^[[:space:]]*([-*+][[:space:]]+|[0-9]+\.[[:space:]]+|\|[[:space:]]*)?(\*\*)?derogation(\*\*)?:(\*\*)?[[:space:]]*[^[:space:]]'
  placeholder='derogation(\*\*)?:(\*\*)?[[:space:]]*(none|n/?a|-+|no|nil)[[:space:].|]*$'
  skip='(^|[^a-z])(not[ -]run|skipped|not performed|omitted|did ?n.t run)([^a-z]|$)'
  skipped=$(printf '%s\n' "$lc" | grep -v -E "$dero" | grep -E "$skip" | grep -v -c -E '(not[ -]run|skipped|not performed|omitted|did ?n.t run)([^a-z].*)?not required' || true)
  derogations=$(printf '%s\n' "$lc" | grep -E "$dero" | grep -v -c -E "$placeholder" || true)
  if [ "$skipped" -eq 0 ]; then
    ok "RR-2: no pass marked not run without a reason the tier gives"
  elif [ "$derogations" -ge "$skipped" ]; then
    ok "RR-2: $skipped pass(es) not run, each with a Derogation: line"
  else
    report RR-2 "$skipped pass(es) marked not run, $derogations \`Derogation:\` line(s): a pass the tier asks for is skipped only with the owner's derogation; one the tier does not ask for says \"not required\" on its line"
  fi
fi

finish
