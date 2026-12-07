#!/usr/bin/env bash
# RG-1..8 — the workflow that lifts a draft on green CI
# (docs/conventions/ready-on-green.md). It runs with a write token on an
# event a pull request causes, so what it can do is pinned here:
#   RG-1  its only trigger is workflow_run. A pull_request trigger would run
#         the file as the pull request writes it, with the same token.
#   RG-2  it never checks the repository out, never approves, comments or
#         pushes, and holds the two permissions lifting a draft needs with
#         the job token: pull-requests: write and contents: write, and
#         checks: read to read the checks on the head.
#         contents: write would let a step push: the same check refuses any
#         call but `gh pr list`, `gh pr view`, `gh pr ready`, reads
#         (`gh api --method GET`), one branch deletion (RG-8) and two GraphQL
#         mutations: enablePullRequestAutoMerge, which leaves the merge to
#         GitHub's rules, and mergePullRequest, the one merge of RG-7.
#   RG-3  every job refuses a run that is not a green pull_request run of
#         this repository, and a branch a CI Claude session wrote; the draft
#         is lifted only after the head is read again and compared.
#   RG-4  a pull request labelled session-active keeps its draft: the label
#         is read with the pull request, and checked before the pull request
#         is named to the step that lifts it. A session still at work on its
#         pull request says so with the label; green CI is not its work done.
#   RG-5  a CI workflow (the one named at install) that holds a job while a
#         draft is labelled session-active holds every job, with the
#         condition as the page writes it, alone or followed by `&&`, and
#         lists `unlabeled` and `ready_for_review` among its pull_request
#         types. A run where one job ran and the others were held ends
#         `success`: if the label comes off before this workflow reads the
#         pull request, the draft is lifted on checks that never ran. A CI
#         workflow without the condition is not concerned.
#   RG-6  the draft is lifted only once every check on the head commit has
#         ended green: the step that lifts it runs on the wait step's
#         `done`, which is written after the failed and the pending checks
#         are read. Code owners are asked for a review when the draft comes
#         off; a check still running then is a review asked too early.
#   RG-7  auto-merge is turned on only after the draft was lifted, at the
#         validated head (expectedHeadOid), and only after the default
#         branch's rules were read to require an approval of every pull
#         request, dismissed on push, status checks, and no bypass, and
#         no path of MANUAL_MERGE_RE is touched: without those rules
#         GitHub's auto-merge merges on green alone, unread. It merges
#         itself only where GitHub refused auto-merge because the pull
#         request already meets those rules (approved while a draft), at
#         the validated head.
#   RG-8  a branch is deleted only where the repository deletes merged
#         branches, merged by github-actions (GitHub deletes the others), from
#         this repository, with a plain name that is not the default branch,
#         used by no open pull request as its head or its base, not
#         protected, and still at the commit merged.
. "$(dirname "$0")/_lib.sh"

W=.github/workflows/ready-on-green.yml
[ -f "$W" ] || skip "RG-1: $W is not there — nothing to check"

# ─── RG-1 ───────────────────────────────────────────────────────────────
triggers=$(awk '/^on:/{f=1;next} f&&/^[^ #]/{f=0} f&&/^  [a-z_]+:/{sub(/:.*/,"");gsub(/ /,"");print}' "$W" | sort | tr '\n' ' ')
if [ "$triggers" = "workflow_run " ]; then
  ok "RG-1: the only trigger is workflow_run"
else
  fail "RG-1: $W must be triggered by workflow_run alone — found: ${triggers:-none}"
fi

# ─── RG-2 ───────────────────────────────────────────────────────────────
bad=""
code=$(grep -vE '^\s*#' "$W")
grep -nE '^\s*-?\s*uses:' "$W" >/dev/null && bad="$bad an action (uses:);"
grep -nE 'gh pr (merge|review|comment|close|edit)|gh (issue|label|workflow|release|repo|secret|variable|run|gist) |--undo|curl |wget |/merge|git push|PullRequestReview|createCommit|Ref\(' <<< "$code" >/dev/null && bad="$bad a call other than \`gh pr list\`, \`gh pr view\`, \`gh pr ready\`, a read, the two merge mutations and the branch deletion;"
# One `gh api` per line, each a read or the GraphQL call; a read names no
# other method and sends no body.
grep -E 'gh api' <<< "$code" | grep -vE 'gh api (--method GET |graphql \\$)' | grep -vxF '            gh api --method DELETE "repos/${GH_REPO}/git/refs/heads/${REF}" >/dev/null \' >/dev/null && bad="$bad a \`gh api\` call that is neither \`--method GET\`, \`graphql\` nor the one branch deletion;"
[ "$(grep -cF 'gh api --method DELETE' <<< "$code" || true)" -le 1 ] || bad="$bad more than one deletion;"
grep -E 'gh api.*gh api' <<< "$code" >/dev/null && bad="$bad two \`gh api\` calls on one line;"
grep -oE '(^|[^A-Za-z0-9_-])gh [a-z-]+( [a-z-]+)?' <<< "$code" | sed -E 's/^[^g]*//' | grep -vE '^gh (pr (list|view|ready)|api( |$))' >/dev/null && bad="$bad a \`gh\` command outside \`gh pr list\`, \`gh pr view\`, \`gh pr ready\` and \`gh api\`;"
grep -E 'gh api --method GET ' <<< "$code" | grep -E -- '--method [^G]|--method GET .*--method| -X|--input| -[fF]|--(raw-)?field|\\$' >/dev/null && bad="$bad a \`gh api\` read that names another method or sends a body;"
[ "$(grep -o 'mutation' <<< "$code" | wc -l)" -le 2 ] || bad="$bad more than two GraphQL mutations;"
muts=$(grep -oE 'mutation[^{]*\{ *[A-Za-z]+' <<< "$code" | sed -E 's/.*\{ *//' | sort | tr '\n' ' ')
[ "$(grep -cE 'gh api graphql' <<< "$code" || true)" -le 2 ] || bad="$bad more than two GraphQL calls;"
case "$muts" in ""|"enablePullRequestAutoMerge "|"enablePullRequestAutoMerge mergePullRequest ") ;; *) bad="$bad a GraphQL mutation other than enablePullRequestAutoMerge and mergePullRequest ($muts);" ;; esac
grep -E 'gh api graphql' <<< "$code" >/dev/null && [ -z "$muts" ] && bad="$bad a GraphQL call that is not one of the two merge mutations;"
perms=$(grep -E '^\s+(actions|attestations|checks|contents|deployments|discussions|id-token|issues|models|packages|pages|pull-requests|repository-projects|security-events|statuses): ' "$W" | sed -E 's/ *#.*//; s/^ +//' | sort | tr '\n' ' ')
[ "$perms" = "checks: read contents: write pull-requests: write " ] || bad="$bad permissions other than pull-requests: write, contents: write and checks: read (${perms:-none});"
grep -qxF 'permissions: {}' "$W" || bad="$bad no \`permissions: {}\` at workflow level;"
if [ -z "$bad" ]; then
  ok "RG-2: no checkout, no action, no push; reads, gh pr ready, the auto-merge and merge mutations and one branch deletion only; three permissions, pull-requests: write, contents: write and checks: read"
else
  fail "RG-2: $W holds$bad"
fi

# ─── RG-3 ───────────────────────────────────────────────────────────────
jobs=$(grep -cE '^  [a-z][a-z0-9_-]*:$' <(awk '/^jobs:/{f=1;next} f' "$W") || true)
missing=""
for cond in \
  "github.event.workflow_run.conclusion == 'success'" \
  "github.event.workflow_run.event == 'pull_request'" \
  "github.event.workflow_run.head_repository.full_name == github.repository" \
  "!startsWith(github.event.workflow_run.head_branch, 'claude/issue-')" \
  "!startsWith(github.event.workflow_run.head_branch, 'claude/rework-')"; do
  n=$(grep -cF "$cond" "$W" || true)
  [ "$n" = "$jobs" ] || missing="$missing [$cond]"
done
ready=$(grep -cE '^\s+((el)?if )?gh pr ready ' "$W" || true)
compared=$(grep -cF 'if [ "$HEAD" != "$HEAD_SHA" ]; then' "$W" || true)
if [ "$jobs" -ge 1 ] && [ -z "$missing" ] && [ "$ready" -ge 1 ] && [ "$ready" = "$compared" ]; then
  ok "RG-3: the $jobs job(s) take green pull_request runs of this repository only, and lift a draft only on the validated head"
else
  fail "RG-3: $jobs job(s), $ready \`gh pr ready\`, $compared head comparison(s); conditions not on every job:${missing:- none}"
fi

# ─── RG-4 ───────────────────────────────────────────────────────────────
read_label=$(grep -cF 'any(.labels[]?; .name == "session-active")' "$W" || true)
held_at=$(grep -nF 'if [ "$HELD" = "true" ]; then' "$W" | head -n 1 | cut -d: -f1)
named_at=$(grep -nF 'echo "pr=$PR" >> "$GITHUB_OUTPUT"' "$W" | head -n 1 | cut -d: -f1)
if [ "$read_label" -ge 1 ] && [ -n "$held_at" ] && [ -n "$named_at" ] && [ "$held_at" -lt "$named_at" ]; then
  ok "RG-4: a pull request labelled session-active keeps its draft"
else
  fail "RG-4: $W must read the session-active label and stop on it before it names the pull request to lift"
fi

# ─── RG-5 ───────────────────────────────────────────────────────────────
ci_name='__HARNESS_CI_WORKFLOW__'
ci=""
for f in .github/workflows/*.yml .github/workflows/*.yaml; do
  [ -f "$f" ] || continue
  # The `name:` as the weekly digest reads it: quoted, or up to a comment.
  n=$(sed -nE 's/^name:[[:space:]]*//p' "$f" | head -n 1)
  case "$n" in
    \"*) n=${n#\"}; n=${n%%\"*} ;;
    \'*) n=${n#\'}; n=${n%%\'*} ;;
    *) n=$(printf '%s' "$n" | sed -E 's/[[:space:]]+#.*$//; s/[[:space:]]+$//') ;;
  esac
  if [ "$n" = "$ci_name" ]; then ci=$f; break; fi
done
held="!(github.event.pull_request.draft && contains(github.event.pull_request.labels.*.name, 'session-active'))"
if [ -z "$ci" ]; then
  ok "RG-5: no workflow named $ci_name here — no CI job to hold"
elif ! grep -qF "'session-active'" "$ci"; then
  ok "RG-5: $ci does not hold its jobs for session-active"
else
  # One line per job: its name, then `ok` when it has exactly one `if:` that
  # is the hold alone or the hold followed by `&&` (no `||`, which could undo
  # it). Jobs are read at two spaces of indentation, their keys at four.
  verdicts=$(awk -v held="$held" '
    function close_job() { if (name != "") print name, (ifs == 1 && good ? "ok" : "bad") }
    /^jobs:[[:space:]]*$/ { j = 1; next }
    j && /^[^[:space:]#]/ { j = 0 }
    !j { next }
    /^  [A-Za-z0-9_-]+:[[:space:]]*$/ { close_job(); name = $1; sub(/:$/, "", name); ifs = 0; good = 0; next }
    /^    if:/ {
      ifs++; c = $0; sub(/^    if:[[:space:]]*/, "", c); sub(/[[:space:]]+$/, "", c)
      alone = "${{ " held " }}"; first = "${{ " held " && "
      if (c == alone || (index(c, first) == 1 && substr(c, length(c) - 2) == " }}" && index(c, "||") == 0)) good = 1
    }
    END { close_job() }
  ' "$ci")
  total=$(printf '%s\n' "$verdicts" | grep -c . || true)
  unheld=$(printf '%s\n' "$verdicts" | awk '$2 == "bad" { printf " %s", $1 }')
  types=$(awk '/^on:/{o=1;next} o&&/^[^[:space:]#]/{o=0} o&&/^  pull_request:/{p=1;next} p&&/^  [^[:space:]]/{p=0} p&&/^    types:/{print;exit}' "$ci")
  missing=""
  for t in unlabeled ready_for_review; do
    printf '%s' "$types" | grep -qE "[[ ,]$t[] ,]" || missing="$missing $t"
  done
  if [ "$total" -eq 0 ]; then
    fail "RG-5: $ci holds jobs for session-active, and no job could be read (jobs at two spaces of indentation)"
  elif [ -n "$unheld" ] || [ -n "$missing" ]; then
    [ -n "$unheld" ] && fail "RG-5: $ci holds jobs for session-active, and these do not carry the hold as written, alone or followed by &&:$unheld"
    [ -n "$missing" ] && fail "RG-5: $ci holds jobs for session-active, and its pull_request types (one line, [ … ]) lack:$missing"
  else
    ok "RG-5: $ci holds all its $total job(s) for session-active, and runs them once the label comes off"
  fi
fi

# ─── RG-6 ───────────────────────────────────────────────────────────────
lift_if=$(awk '/^      - name: /{n=$0} /^        if: /&&n~/Mark ready/{print; exit}' "$W" | sed -E 's/^ +//')
done_at=$(grep -nF 'echo "done=true" >> "$GITHUB_OUTPUT"' "$W" | head -n 1 | cut -d: -f1)
failed_at=$(grep -nF 'if [ -n "$FAILED" ]; then' "$W" | head -n 1 | cut -d: -f1)
pending_at=$(grep -nF 'if [ -z "$PENDING" ]; then' "$W" | head -n 1 | cut -d: -f1)
if [ "$lift_if" = "if: steps.checks.outputs.done == 'true'" ] && [ -n "$done_at" ] && [ -n "$failed_at" ] && [ -n "$pending_at" ] \
   && [ "$failed_at" -lt "$done_at" ] && [ "$pending_at" -lt "$done_at" ] \
   && [ "$(grep -cF 'echo "done=true"' "$W")" = 1 ] && grep -qF '/check-runs?filter=latest&per_page=100' "$W"; then
  ok "RG-6: the draft is lifted only once every check on the head has ended green"
else
  fail "RG-6: $W must lift the draft on the wait step's done alone (if: steps.checks.outputs.done == 'true'), written after the failed and the pending checks are read"
fi

# ─── RG-7 ───────────────────────────────────────────────────────────────
# Line numbers and counts read on code only: a commented copy proves nothing.
at() { grep -nvE '^\s*#' "$W" | grep -F -- "$1" | head -n 1 | cut -d: -f1; }
cnt() { grep -vE '^\s*#' "$W" | grep -cE -- "$1" || true; }
mut_at=$(at 'enablePullRequestAutoMerge(')
if [ -z "$mut_at" ]; then
  ok "RG-7: auto-merge is never turned on"
else
  merge_at=$(at 'mergePullRequest(')
  clean_at=$(at "if ! grep -qF 'is in clean status' <<< \"\$OUT\"; then")
  exit_at=""
  # The exit that ends the clean-status check: within its first three lines.
  [ -n "$clean_at" ] && exit_at=$(grep -nvE '^\s*#' "$W" | awk -F: -v from="$clean_at" '$1 > from && $1 <= from + 3 && $0 ~ /^[0-9]+:[[:space:]]+exit 0[[:space:]]*$/ { print $1; exit }')
  held_path_at=$(at 'if [ "$rc" -gt 1 ] || [ -n "$HELD" ]; then')
  merge_if=$(awk '/^      - name: /{n=$0} /^        if: /&&n~/Merge on approval/{print; exit}' "$W" | sed -E 's/^ +//')
  rules_at=$(at 'if [ "$REVIEWED" != "true" ] || [ "$STALE" != "true" ] || [ "$CHECKS" -lt 1 ] || [ "$BYPASS" != "false" ]; then')
  calls=$(cnt 'PullRequestAutoMerge\(|mergePullRequest\(')
  if [[ "$merge_if" =~ ^if:\ steps\.ready\.outputs\.ready\ ==\ \'true\'\ \&\&\ \'(off|merge|squash|rebase)\'\ !=\ \'off\'$ ]] && [ -n "$rules_at" ] && [ "$rules_at" -lt "$mut_at" ] \
     && [ "$(cnt 'expectedHeadOid: \$oid')" = "$calls" ] && [ "$(cnt '-f oid="\$HEAD_SHA"')" = "$calls" ] \
     && { [ -z "$merge_at" ] || { [ -n "$clean_at" ] && [ -n "$exit_at" ] && [ "$mut_at" -lt "$clean_at" ] && [ "$exit_at" -lt "$merge_at" ]; }; } \
     && [ -n "$held_path_at" ] && [ "$held_path_at" -lt "$mut_at" ]; then
    ok "RG-7: auto-merge is turned on after the draft is lifted, at the validated head, where the rules require an approval; the job merges only on GitHub's clean-status refusal"
  else
    fail "RG-7: $W must turn auto-merge on only in a step run once the draft is lifted, after the rules check and the MANUAL_MERGE_RE hold, with expectedHeadOid set to the validated head, and merge itself only after the clean-status check and its exit"
  fi
fi

# ─── RG-8 ───────────────────────────────────────────────────────────────
del_at=$(at 'gh api --method DELETE')
if [ -z "$del_at" ]; then
  ok "RG-8: no branch is deleted"
else
  missing=""
  for m in 'if [ "$(gh api --method GET "repos/${GH_REPO}" --jq .delete_branch_on_merge)" != "true" ]; then' \
           '[ "$BY" = "github-actions[bot]" ] && [ "$REPO" = "$GH_REPO" ] || continue' \
           '[[ "$REF" =~ ^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$ && "$REF" != *..* && "$REF" != "$DEFAULT_BRANCH" ]] || continue' \
           "OPEN=\$(gh api --method GET --paginate \"repos/\${GH_REPO}/pulls?state=open&per_page=100\" --jq '.[] | .head.ref, .base.ref')" \
           'grep -qxF -- "$REF" <<< "$OPEN" && continue' \
           '[ "$(gh api --method GET "repos/${GH_REPO}/branches/${REF}" --jq .protected 2>/dev/null)" = "false" ] || continue' \
           '[ "$NOW" = "$SHA" ] || { echo "::notice::${REF} moved since PR #${N} was merged — kept."; continue; }'; do
    l=$(at "$m"); { [ -n "$l" ] && [ "$l" -lt "$del_at" ]; } || missing="$missing [$m]"
  done
  if [ -z "$missing" ]; then
    ok "RG-8: a branch is deleted only where the repository deletes merged branches, merged by github-actions, plain, unused and unmoved"
  else
    fail "RG-8: $W deletes a branch without, before it:$missing"
  fi
fi
finish
