#!/usr/bin/env bash
# RL-1..5 — a tag is a privileged trigger (docs/conventions/release.md § Checks).
#   RL-1  docs/runbook/release.md exists: the order of a release (preparation
#         pull request, a deployed green commit, the tag, the release with its
#         rollback commit) is written where the person who tags reads it.
#   RL-2  every job a tag can start that reads a secret runs in an environment
#         named literally and matched by RELEASE_ENVIRONMENT_RE. A tag can
#         start a workflow on `push` with no branch filter or with a tag
#         filter, `create`, `delete` or `release`. A secret outside an
#         environment is one any tag reaches; an environment is where its
#         reach is limited (to `v*` tags, to reviewers). GITHUB_TOKEN is not
#         counted: its reach is the job's `permissions:`. A workflow file the
#         reader cannot read fails: it could start on a tag unseen.
#   RL-3  no job a tag can start runs in PRODUCTION_ENVIRONMENT (or in an
#         environment named by an expression), nor reads a secret
#         PRODUCTION_SECRETS_RE matches (nor every secret, with `secrets:
#         inherit` or `toJSON(secrets)`, once production secrets are
#         declared). A tag job that reaches production deploys what the
#         default branch's gates never judged.
#   RL-4  node --test scripts/guards.d/32-release/release-tags.test.mjs — the reader behind RL-2..3
#         and its refusals.
#   RL-5  advisory, online: an active tag ruleset restricts the update and
#         deletion of `refs/tags/v*` (an exclude that names it takes it back
#         out), and a note when creation is left open, which is right only
#         where a workflow creates the tags. Read with the GitHub CLI when
#         it is signed in; never fails the gate (a token that cannot read
#         rulesets, an offline run, a fork).
# A job that calls a reusable workflow of this repository is followed: the
# called jobs are judged as tag jobs, with the secrets the caller hands them.
# One of another repository cannot be read: RL-3 fails on it.
# Not checked: a `workflow_run` chained after a tag workflow, a dispatch run
# on a tag, the environment's own protection rules (its tag policy, its
# reviewers), or what a secret can do.
. "$(dirname "$0")/_lib.sh"
cd "$(dirname "$0")/../.." || exit 1

RELEASE_ENVIRONMENT_RE='__HARNESS_RELEASE_ENVIRONMENT_RE__'
PRODUCTION_ENVIRONMENT='__HARNESS_PRODUCTION_ENVIRONMENT__'
PRODUCTION_SECRETS_RE='__HARNESS_PRODUCTION_SECRETS_RE__'

if [ -f docs/runbook/release.md ]; then
  ok "RL-1: docs/runbook/release.md is there"
else
  fail "RL-1: docs/runbook/release.md is missing — the release module installs it; put it back or remove the module"
fi

if ! command -v node >/dev/null 2>&1; then
  if [ -n "${CI:-}" ]; then
    fail "RL-2: node is not available, the workflows cannot be read"
    finish
  fi
  # A failure already reported must not turn into a skip.
  [ "$failures" -eq 0 ] || { note "RL-2: node not found, the workflows are not read"; finish; }
  skip "RL-2: node not found"
fi

if out=$(node --test scripts/guards.d/32-release/release-tags.test.mjs 2>&1); then
  ok "RL-4: the workflow reader and its refusals"
else
  printf '%s\n' "$out" | grep -E '^(✖|not ok)|AssertionError|Error:' | head -n 20 >&2
  fail "RL-4: release-tags self-test failed — run: node --test scripts/guards.d/32-release/release-tags.test.mjs"
fi

# One line per result, `level<TAB>text`; the text is the script's, sanitised.
res=$(node scripts/guards.d/32-release/release-tags.mjs --release-env "$RELEASE_ENVIRONMENT_RE" \
  --production-env "$PRODUCTION_ENVIRONMENT" --production-secrets "$PRODUCTION_SECRETS_RE" 2>&1)
rc=$?
saw=0
while IFS=$'\t' read -r level text; do
  case "$level" in
    ok) ok "$text"; saw=1 ;;
    fail) fail "$text"; saw=1 ;;
    note) note "$text" ;;
  esac
done <<EOF
$res
EOF
if [ "$saw" -eq 0 ] || { [ "$rc" -ne 0 ] && [ "$failures" -eq 0 ]; }; then
  fail "RL-2: scripts/guards.d/32-release/release-tags.mjs did not run (exit $rc)"
fi

# RL-5, advisory. The repository: GITHUB_REPOSITORY in CI, else origin's URL.
# A network that hangs must not hang the gate: each call gets 20 seconds where `timeout` exists.
gh_api() { if command -v timeout >/dev/null 2>&1; then timeout 20 gh api "$@"; else gh api "$@"; fi; }
rl5() {
  offline && { note "RL-5: offline, the tag ruleset is not checked"; return; }
  command -v gh >/dev/null 2>&1 || { note "RL-5: no GitHub CLI, the tag ruleset is not checked"; return; }
  local repo=${GITHUB_REPOSITORY:-} url ids id covered
  if [ -z "$repo" ]; then
    url=$(git remote get-url origin 2>/dev/null) || url=""
    repo=$(printf '%s\n' "$url" | sed -nE 's#^(https://github\.com/|git@github\.com:|ssh://git@github\.com/)([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)$#\2#p' | sed -E 's/\.git$//')
  fi
  [[ "$repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || { note "RL-5: no GitHub repository found (origin), the tag ruleset is not checked"; return; }
  ids=$(gh_api "repos/$repo/rulesets?includes_parents=true&per_page=100" \
    --jq '.[] | select(.target == "tag" and .enforcement == "active") | .id' 2>/dev/null) \
    || { note "RL-5: the rulesets of $repo cannot be read with this token, the tag ruleset is not checked"; return; }
  # Each active tag ruleset that covers v* (an include that names it or every tag, and no
  # exclude that takes it back out) gives the restrictions it holds.
  covered=""
  for id in $ids; do
    [[ "$id" =~ ^[0-9]+$ ]] || continue
    covered="$covered $(gh_api "repos/$repo/rulesets/$id" --jq '
      def v: . == "~ALL" or . == "refs/tags/v*" or . == "refs/tags/*";
      select(any(.conditions.ref_name.include[]?; v) and (any(.conditions.ref_name.exclude[]?; v) | not))
      | [.rules[]?.type | select(. == "creation" or . == "update" or . == "deletion")] | join(" ")' 2>/dev/null || true)"
  done
  has() { case " $covered " in *" $1 "*) return 0 ;; esac; return 1; }
  if has update && has deletion; then
    if has creation; then
      ok "RL-5: an active tag ruleset restricts the creation, update and deletion of v* tags"
    else
      ok "RL-5: an active tag ruleset restricts the update and deletion of v* tags"
      note "RL-5: the creation of v* tags is not restricted: right only where a workflow creates them (docs/conventions/release.md)"
    fi
  else
    note "RL-5: no active tag ruleset restricts the update and deletion of v* tags — import .github/rulesets/release-tags.json (docs/conventions/release.md)"
  fi
}
rl5

finish
