#!/usr/bin/env bash
# PL-1..7 — pr-lifecycle, which lifts drafts and merges with a write token on
# runs a pull request started (docs/conventions/pr-lifecycle.md). What it can
# do is pinned here; what scripts/pr-lifecycle.mjs decides is pinned by its
# self-test.
#   PL-1  pr-lifecycle.yml is triggered by workflow_run and workflow_dispatch
#         alone, holds `permissions: {}` at workflow level and these per job:
#         pass — contents, pull-requests and issues write, actions read;
#         dispatch — contents read, actions write; main — contents read,
#         issues write, actions read. Its only action is actions/checkout,
#         each with `ref:` the default branch, no `repository:` or `path:`,
#         and persist-credentials: false; its only commands are
#         `node scripts/pr-lifecycle.mjs pass|dispatch|main`; the pass job
#         refuses a run from another repository and a pass started by hand
#         on another branch (which would run that branch's code); the
#         dispatch job runs after any merge, even if the pass then failed.
#   PL-2  pr-lifecycle-approval.yml, the relay, runs on pull_request_review
#         alone, holds no permission, no action, no secret and no expression.
#   PL-3  the self-test, scripts/pr-lifecycle.test.mjs: the decisions,
#         the settings, and the list of every write the script can make.
#   PL-4  node scripts/pr-lifecycle.mjs check: every signal and every
#         workflow started after a merge exists and is listened to, each of
#         the latter has workflow_dispatch, and every workflow that runs on
#         push is started after a merge or skipped with a reason.
#   PL-5  neither auto-merge.yml nor ready-on-green.yml is here: two
#         workflows lifting or merging the same pull requests.
#   PL-6  with the Dependabot lane on (unattended.dependabot), version
#         updates stay on direct dependencies: .github/dependabot.yml sets
#         no `allow`, and no .github/dependabot.yaml stands beside it: the
#         lane would otherwise reach every indirect dependency.
#   PL-7  scripts/dependabot-majors.json, the derogations that let a
#         Dependabot major merge with no approval, is well formed: a reason
#         and a review date at most a year ahead for each package. A date
#         past is a note: that derogation releases nothing any more, and the
#         gate does not turn red on a calendar date.
. "$(dirname "$0")/_lib.sh"

W=.github/workflows/pr-lifecycle.yml
R=.github/workflows/pr-lifecycle-approval.yml
[ -f "$W" ] || skip "PL-1: $W is not there — nothing to check"

triggers() { awk '/^on:/{f=1;next} f&&/^[^ #]/{f=0} f&&/^  [a-z_]+:/{sub(/:.*/,"");gsub(/ /,"");print}' "$1" | sort | tr '\n' ' '; }
code() { grep -vE '^\s*#' "$1"; }
# found <file> <grep options> <pattern>: true unless grep counts no match in the
# file's code. grep -c reads to the end (no early exit, no SIGPIPE), and any
# count but 0, an empty one included, is a match: the check fails closed.
found() { local f=$1; shift; [ "$(code "$f" | grep -c "$@" || true)" != 0 ]; }
# The permissions of one job, sorted, comments dropped.
perms_of() {
  awk -v job="$2" '
    /^jobs:/ { j = 1; next }
    j && /^  [A-Za-z0-9_-]+:[[:space:]]*$/ { cur = $1; sub(/:$/, "", cur); p = 0; next }
    j && cur == job && /^    permissions:/ { p = 1; next }
    j && cur == job && p && /^      [a-z-]+:/ { line = $0; sub(/[[:space:]]+#.*$/, "", line); sub(/^ +/, "", line); print line; next }
    j && cur == job && p && /^    [^ ]/ { p = 0 }
  ' "$1" | sort | tr '\n' ' '
}

# ─── PL-1 ───────────────────────────────────────────────────────────────
bad=""
[ "$(triggers "$W")" = "workflow_dispatch workflow_run " ] || bad="$bad triggers other than workflow_run and workflow_dispatch ($(triggers "$W"));"
grep -qxF 'permissions: {}' "$W" || bad="$bad no \`permissions: {}\` at workflow level;"
jobs=$(awk '/^jobs:/{j=1;next} j&&/^  [A-Za-z0-9_-]+:[[:space:]]*$/{sub(/:.*/,"");gsub(/ /,"");print}' "$W" | sort | tr '\n' ' ')
[ "$jobs" = "dispatch main pass " ] || bad="$bad jobs other than pass, dispatch and main ($jobs);"
[ "$(perms_of "$W" pass)" = "actions: read contents: write issues: write pull-requests: write " ] || bad="$bad pass permissions ($(perms_of "$W" pass));"
[ "$(perms_of "$W" dispatch)" = "actions: write contents: read " ] || bad="$bad dispatch permissions ($(perms_of "$W" dispatch));"
[ "$(perms_of "$W" main)" = "actions: read contents: read issues: write " ] || bad="$bad main permissions ($(perms_of "$W" main));"
uses=$(code "$W" | grep -E '^\s*-?\s*uses:' | sed -E 's/^.*uses:[[:space:]]*//; s/@.*//' | sort -u | tr '\n' ' ')
[ "$uses" = "actions/checkout " ] || bad="$bad an action other than actions/checkout ($uses);"
checkouts=$(code "$W" | grep -cE 'uses: actions/checkout@' || true)
[ "$(code "$W" | grep -cE '^\s+persist-credentials: false$' || true)" = "$checkouts" ] || bad="$bad a checkout without persist-credentials: false;"
found "$W" -E '^\s+(repository|path):' && bad="$bad a checkout of another repository or into another path;"
[ "$(code "$W" | grep -cxE '          ref: \$\{\{ github\.event\.repository\.default_branch \}\}' || true)" = "$checkouts" ] \
  && [ "$(code "$W" | grep -cE '^\s+ref:' || true)" = "$checkouts" ] || bad="$bad a checkout of a ref other than the default branch;"
grep -qF "if: \${{ !cancelled() && needs.pass.outputs.merged_sha != '' }}" "$W" || bad="$bad a dispatch job that a failure after the merge would skip;"
grep -qF "(github.event_name == 'workflow_dispatch' && github.ref == format('refs/heads/{0}', github.event.repository.default_branch)) ||" "$W" || bad="$bad a pass started by hand not limited to the default branch;"
runs=$(code "$W" | grep -E '^\s+(- )?run:' | sed -E 's/^\s+(- )?run:[[:space:]]*//' | sort | tr '\n' '|')
[ "$runs" = "node scripts/pr-lifecycle.mjs dispatch|node scripts/pr-lifecycle.mjs main|node scripts/pr-lifecycle.mjs pass|" ] || bad="$bad commands other than node scripts/pr-lifecycle.mjs pass|dispatch|main ($runs);"
grep -qF 'github.event.workflow_run.head_repository.full_name == github.repository &&' "$W" || bad="$bad the pass job does not refuse a run from another repository;"
found "$W" -E 'secrets\.' && bad="$bad a secret;"
if [ -z "$bad" ]; then
  ok "PL-1: $W runs on workflow_run and workflow_dispatch only, checks out the default branch only, runs the script only, with the permissions each job needs"
else
  fail "PL-1: $W holds$bad"
fi

# ─── PL-2 ───────────────────────────────────────────────────────────────
if [ ! -f "$R" ]; then
  fail "PL-2: $R is missing: a review would start no pass, and an approval would merge nothing until the next signal"
else
  bad=""
  [ "$(triggers "$R")" = "pull_request_review " ] || bad="$bad triggers other than pull_request_review ($(triggers "$R"));"
  grep -qxF 'permissions: {}' "$R" || bad="$bad no \`permissions: {}\` at workflow level;"
  [ "$(code "$R" | grep -cE '^\s+permissions:' || true)" = 0 ] || bad="$bad a job-level permissions block;"
  found "$R" -E '^\s*-?\s*uses:' && bad="$bad an action;"
  found "$R" -F '${{' && bad="$bad an expression;"
  found "$R" -E 'secrets|token' && bad="$bad a secret or a token;"
  if [ -z "$bad" ]; then
    ok "PL-2: $R relays a review with no permission, action, secret or expression"
  else
    fail "PL-2: $R holds$bad"
  fi
fi

if ! command -v node >/dev/null 2>&1; then
  if [ -n "${CI:-}" ]; then
    fail "PL-3: node is not available, the pr-lifecycle self-test cannot run"
    finish
  fi
  skip "PL-3: node not found"
fi

# ─── PL-3 ───────────────────────────────────────────────────────────────
if out=$(node --test scripts/pr-lifecycle.test.mjs 2>&1); then
  ok "PL-3: decisions, settings and the list of writes of scripts/pr-lifecycle.mjs"
else
  printf '%s\n' "$out" | grep -E '^(✖|not ok)|AssertionError|Error:' | head -n 20 >&2
  fail "PL-3: pr-lifecycle self-test failed — run: node --test scripts/pr-lifecycle.test.mjs"
fi

# ─── PL-4 ───────────────────────────────────────────────────────────────
if out=$(node scripts/pr-lifecycle.mjs check 2>&1); then
  ok "PL-4: every signal and post-merge workflow is listened to, every push workflow is started after a merge or skipped"
else
  printf '%s\n' "$out" | sed 's/^/        /' >&2
  fail "PL-4: scripts/pr-lifecycle.config.mjs and the workflows disagree"
fi

# ─── PL-5 ───────────────────────────────────────────────────────────────
others=""
for f in .github/workflows/auto-merge.yml .github/workflows/ready-on-green.yml; do [ -e "$f" ] && others="$others $f"; done
if [ -z "$others" ]; then
  ok "PL-5: no other workflow lifts or merges pull requests"
else
  fail "PL-5: pr-lifecycle and$others would both lift or merge the same pull requests: delete it (a copy left by a retired module, or another module)"
fi

# ─── PL-6 ───────────────────────────────────────────────────────────────
lane=$(node --input-type=module -e "const { default: c } = await import('./scripts/pr-lifecycle.config.mjs'); process.stdout.write(String(c?.unattended?.dependabot === true))" 2>/dev/null || echo error)
if [ "$lane" = error ]; then
  fail "PL-6: scripts/pr-lifecycle.config.mjs could not be read"
elif [ "$lane" != true ]; then
  ok "PL-6: the Dependabot lane is off"
else
  bad=""
  # Comments stripped: an `allow` key in any spelling (quoted, flow, `? allow`), or an escape that could spell one.
  if [ -f .github/dependabot.yml ]; then
    config=$(sed 's/#.*$//' .github/dependabot.yml)
    grep -qiE "(^|[^A-Za-z0-9_-])[\"']?allow[\"']?[[:space:]]*:|\?[[:space:]]*[\"']?allow([^A-Za-z0-9_-]|$)" <<< "$config" && bad="$bad .github/dependabot.yml sets 'allow', which lets version updates, and the lane with them, reach indirect dependencies;"
    grep -qE '\\[xuUN0-9]' <<< "$config" && bad="$bad .github/dependabot.yml holds an escape (\\x, \\u…), which could spell a key this check does not see;"
    updates=$(grep -cE '^[[:space:]]*(-[[:space:]]*)?package-ecosystem:' <<< "$config" || true)
    cooldowns=$(grep -cE '^[[:space:]]*cooldown:' <<< "$config" || true)
    [ "$updates" = "$cooldowns" ] || note "PL-6: .github/dependabot.yml has $updates update entr(ies) and $cooldowns cooldown block(s) — without a cooldown, a version published minutes ago merges with no approval"
  fi
  [ -e .github/dependabot.yaml ] && bad="$bad a .github/dependabot.yaml, which PL-6 does not read;"
  if [ -z "$bad" ]; then
    ok "PL-6: the Dependabot lane is on, and version updates stay on direct dependencies"
  else
    fail "PL-6:$bad"
  fi
fi

# ─── PL-7 ───────────────────────────────────────────────────────────────
# Each line is `level<TAB>text`; the script prints the file's values only
# once they match its patterns.
results=$(node --no-warnings scripts/pr-lifecycle.mjs majors 2>&1) || true
[ -n "$results" ] || { fail "PL-7: node scripts/pr-lifecycle.mjs majors printed nothing"; finish; }
while IFS="$(printf '\t')" read -r level text; do
  case "$level" in
    ok)   ok "$text" ;;
    note) note "$text" ;;
    fail) fail "$text" ;;
    *)    fail "PL-7: node scripts/pr-lifecycle.mjs majors printed a line it should not: run it by hand" ;;
  esac
done <<RESULTS
$results
RESULTS

finish
