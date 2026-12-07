# Ready on green — a draft is lifted when every check signs off

**Rule:** `.github/workflows/ready-on-green.yml` marks a draft pull request ready for review once the `__HARNESS_CI_WORKFLOW__` workflow is green on its head commit and every other check on that commit has ended green. Where the installation asks for it (`MERGE_ON_APPROVAL`), it then turns on GitHub's own auto-merge, so that GitHub merges the pull request once a person approves it and its required checks pass — and only where the default branch's rules require that approval (§ Merge on approval). It never approves, comments or pushes, and merges itself in one case only: a pull request already approved when its draft comes off, which GitHub's auto-merge refuses (§ Approved while a draft). A pull request labelled `session-active` keeps its draft: a session is still at work on it.

Files: `.github/workflows/ready-on-green.yml`, `scripts/guards.d/41-ready-on-green.sh`.

## Status

**Run live on the kit's own repository: refused twice, then drafts lifted once the fix was on the default branch.** On the first draft pull request after the workflow reached a default branch, the job took the green run and skipped the cancelled one, found the pull request and its head — and GitHub refused the call: `markPullRequestReadyForReview` is not accessible to a job token that holds `pull-requests: write` alone. `auto-merge.yml`, which lifts drafts, holds `contents: write` as well; the job now holds both. The call was refused a second time on the commit that added it: a `workflow_run` workflow runs as the default branch has it, and the change was not there yet. Once it was, on 2026-11-13, the runs that green CI runs started lifted the drafts of several pull requests, each at the head CI had validated; they left pull requests that were not drafts alone, and skipped a commit whose pull request had been merged before its CI ended. On 2026-11-14 the `session-active` label held a draft: CI ended green on a labelled draft, and the run left it a draft, with its notice. The same day, with the kit's own CI, which holds its jobs while the label is on (§ A CI workflow that holds its jobs): a push to a labelled draft ran no job and its run ended `skipped`, which this workflow left alone; taking the label off ran CI once, in full, and when it ended green this workflow lifted the draft, which started no other run. Not exercised: a head that moved after CI, a branch written by a CI Claude session, two open pull requests on one commit, a held draft lifted by hand.

**Run live once on the kit's own repository, on 2026-12-07**, with `MERGE_ON_APPROVAL=merge`: on a draft pull request opened by a session, the run that CI's end started found every check on the head green, lifted the draft — which asked the code owner for a review —, read the default branch's ruleset (an approval of a code owner with a `*` line in `CODEOWNERS`, dismissed on push, two required checks, no bypass) and turned GitHub's auto-merge on with the job token. The owner approved, and GitHub merged the pull request the same second, as `github-actions[bot]`; no workflow ran on the push to the default branch, as § Merge on approval says. Not exercised live: a check still running when CI ended (the wait loop), a red check, a pull request opened ready (a dependency bot's), a path of `MANUAL_MERGE_RE`, rules that leave auto-merge off. The kit's tests run both steps as the runner would, with `gh` answering from tables — checks green, skipped, red, still running, past the wait; rules that require an approval or not, CODEOWNERS that cover every path or not — and broken copies of the workflow turn RG-2, RG-3, RG-6 and RG-7 red.

## Why

A session opens its pull requests as drafts, so that nothing takes one for mergeable before the checks have run. Once CI is green the draft says nothing any more, and it costs whoever merges a click per pull request. `auto-merge` lifts the draft itself, as a step before its merge; a repository that cannot install `auto-merge` — it needs an enforced ruleset on the default branch — had nothing.

## Details

- **What a draft means here.** With this workflow, a draft means "CI has not signed off" — or, with the `session-active` label, "a session is still at work on it" (§ A session still at work). Without the label, an author who wants to hold a pull request says so in its title or a comment; the draft will not hold it.
- **Never unattended beyond that.** Lifting a draft merges nothing. Where the repository requires a review before a merge, it still does.
- **Only the validated head.** The pull request is the open one, into the default branch, whose head is exactly the commit CI ran on; with two such pull requests, none is touched. The head is read again just before the call: a commit pushed since has its own run.
- **Forks are out of scope.** The job takes runs whose head repository is this repository.
- **A branch a CI Claude session wrote keeps its draft** (`claude/issue-*`, `claude/rework-*`): opening its pull request is not reading it.
- **Documentation-only pull requests keep their draft where the CI workflow skips documentation.** No run ends then, and nothing starts this workflow. The kit's CI skeleton runs on every pull request, so there they are lifted like any other. The alternative is a `pull_request` trigger, which runs the workflow file as the pull request writes it, with a write token: RG-1 refuses it.
- **Not with `auto-merge`.** Both would lift the same draft; install one.

### Every check, not only CI

The draft coming off is what asks the code owners for a review: GitHub requests it from them when a pull request leaves its draft. CI is one workflow among those a pull request runs — an audit, a scan of another app — and its end does not mean theirs. So the job reads every check run on the head commit, whatever workflow or app made it, and lifts the draft only when all of them have ended `success`, `skipped` or `neutral`. A check that ended otherwise keeps the draft, with a notice naming it. One still running is waited for, read again every 20 seconds for at most ten minutes; past that, the draft stays and the notice says so — lift it by hand once the checks are green. More than 100 checks on one commit cannot all be listed in one read: the draft stays.

The job reads them with `checks: read`, a third permission. Check names are written by whoever made the check: the notice prints each on one line, without colons, so that none carries a workflow command into the log. A check whose run does not exist yet when the job reads — a workflow still being queued — is not seen. Only check runs are read. A commit status (the older API some external services still use) is not, nor a workflow started by another workflow's end (`workflow_run`): its runs belong to the default branch's commit, not to the pull request's head.

### Merge on approval

`MERGE_ON_APPROVAL` is an installation value, `off` as shipped: `update <dir> --set MERGE_ON_APPROVAL=merge` (or `squash`, `rebase`) turns it on. Then, once the job has lifted a draft — or, for a pull request opened ready, such as a dependency bot's, once every check on its head is green —, it turns on GitHub's auto-merge for the pull request, with that method and pinned to the head CI validated (`expectedHeadOid`: GitHub refuses it if the head moved). From there GitHub merges, not the workflow: when the default branch's rules are met — the approval and the required checks.

That is only safe where those rules require a person to approve. Without them, GitHub's auto-merge merges on green alone, which is `auto-merge`'s policy without its gate. So the job reads the rules that apply to the default branch (`GET /repos/…/rules/branches/<branch>`) and turns auto-merge on only where all three hold:

- **An approval of every pull request**: a required approving review count of one or more, or a code owner's review required where the default branch's `CODEOWNERS` (the first of `.github/`, the root and `docs/`, as GitHub reads them) has a `*` line with an owner and no later line that leaves a path without one. A code owner's review with owners for some paths only would let the others merge unread.
- **An approval that a push dismisses** (`dismiss_stale_reviews_on_push`, or `require_last_push_approval`): otherwise a commit pushed after the approval would merge unread.
- **Required status checks**, one at least: otherwise a red CI on a later commit would not hold the merge.
- **No bypass for the job token**: each ruleset that applies to the default branch is read, and its `current_user_can_bypass` must be `never`. Whoever may bypass a ruleset may merge without its approval.

The rules read do not say who may approve. Where the repository lets GitHub Actions approve pull requests (Settings › Actions › General), a workflow could give the approval this relies on: leave that off. A required status check that names no app can be satisfied by any job of that name, the pull request's own workflows included: pin required checks to GitHub Actions in the ruleset.

A `CODEOWNERS` read that fails otherwise than "not found" stops the search there, unreviewed: the next file is not the one GitHub reads. The check reads the file's lines, not the owners' rights: an owner on the `*` line who cannot write to the repository leaves the paths without a review GitHub requires. Name owners who can.

Anywhere else the step leaves a notice and does nothing; so it does where the rules come from classic branch protection, which this read does not return. The repository's setting **Allow auto-merge** must be checked (Settings › General › Pull Requests): until it is, GitHub refuses the call and the run leaves a warning.

### Branches merged on approval

GitHub's setting **Automatically delete head branches** does not apply to a merge made by `github-actions`, which every merge above is. Where that setting is on, the job deletes those branches itself, on each of its runs: among the 30 pull requests into the default branch most recently closed, each one merged by `github-actions[bot]` from this repository whose branch has a plain name (letters, digits, `.`, `_`, `/`, `-`, no `..`), is not the default branch, is not protected, is neither the head nor the base of an open pull request, and still points at the commit merged. A branch pushed to since is kept, with a notice. Any merge by `github-actions[bot]` counts, this job's or another workflow's. GitHub has no conditional deletion of a branch: a push or a pull request in the second between the reads and the deletion is not seen. Where the setting is off, nothing is deleted. A ruleset that forbids deleting a branch is obeyed: the run leaves a warning.

### Approved while a draft

GitHub refuses auto-merge on a pull request whose requirements are already met (`Pull request is in clean status`): approved while it was still a draft, its checks green, it has nothing left to wait for. Then, and only on that answer, the job merges it itself (`mergePullRequest`), with the same method and pinned to the head CI validated. It does so after the same reads as for auto-merge — the rules, the bypass, `MANUAL_MERGE_RE` — and GitHub judges the merge call by the same rules: it is refused without the approval or the required checks. Any other refusal leaves a warning with GitHub's answer, and nothing else.

What follows:

- **The person who approves merges.** Approving is the act; there is no button left to press. Read the diff before, not after.
- **A merge GitHub makes this way starts no push workflow.** Auto-merge was turned on by the job token, and GitHub runs no workflow for events that token causes: whatever runs on a push to the default branch (a deploy, a release tag, the CI of `main`) does not run after it. Name the paths whose pull requests need it in `MANUAL_MERGE_RE` (`update <dir> --set MANUAL_MERGE_RE=<pattern>`, an extended regular expression matched without case on each changed path, old and new): the job leaves auto-merge off on a pull request that touches one, and a person merges it — `'^kit\.json$'` for a release that writes its version there. As shipped it is `^$`, which holds none. A pull request of more than 100 files, or a pattern grep cannot use, is held the same way. The paths are read when the draft is lifted, not after: a commit that adds a held path to a pull request whose auto-merge is already on does not turn it off — turn it off by hand, or open the release as its own pull request, which is how a release is usually cut. Where every merge must start push workflows, keep `MERGE_ON_APPROVAL` off.
- **A later push keeps auto-merge on**, and dismisses the approval: the pull request merges once it is approved again and its checks are green.
- **Turn it off for one pull request** with its "Disable auto-merge" button.
- **The base branch is not watched after.** A pull request retargeted, once auto-merge is on, onto a branch without these rules is merged by that branch's rules. Whoever can retarget it can already push there.

### A session still at work

A session runs its reviews before it opens its pull request: every push to an open pull request runs the workflows again, and costs. The label marks the pull requests a session is at work on, so that sessions working in parallel do not undo each other's changes; a pull request opened before the work is done — a container that may end first, a branch other sessions must see — carries it, and may still have work to come: a review running, a commit to come. Green CI on its first commit is not that work done, and a lifted draft reads as mergeable. A pull request was once merged while the session that wrote it was still reviewing it.

Such a session labels its pull request `session-active` when it opens it, and the workflow leaves the draft alone whatever CI says, with a notice in its log. When its work is done — its last commit pushed, its own checks over —, the session removes the label. What follows depends on the CI workflow:

- **CI that runs in full on every push**, as it comes: removing the label runs nothing. If CI is still running on the head, the workflow lifts the draft when the run ends green; if it has already ended green, the session lifts the draft itself (`gh pr ready`). Never before CI is green on the head: that is the one thing a draft still says here.
- **CI that holds its jobs while the label is on** (below): removing the label runs CI once, in full, and the workflow lifts the draft when that run ends green. The session does nothing more, and never lifts the draft by hand.

A session that ends without removing the label — its context spent, a crash — leaves the pull request a draft, which GitHub does not merge: the safe side. Whoever finds it removes the label, and the draft comes off once CI is green on the head: lifted by the workflow if CI runs again, by hand if it does not. A person can use the label the same way.

Create the label once: `gh label create session-active --description "A session is still at work on this pull request"`. The label is read when the run ends, with the pull request; one added in the seconds between that read and the call does not hold the draft.

### A CI workflow that holds its jobs

While a session works, each of its pushes runs CI in full on a commit nobody will merge as it is. The CI workflow can hold its jobs instead, and run them once, when the label comes off:

```yaml
on:
  pull_request:
    # The types the workflow already lists (`edited`, say), plus the last two.
    types: [opened, synchronize, reopened, unlabeled, ready_for_review]

jobs:
  test: # and every other job, with the same line
    if: ${{ !(github.event.pull_request.draft && contains(github.event.pull_request.labels.*.name, 'session-active')) }}
```

- **Every job carries the condition** — RG-5 checks it, and the two types. A run whose jobs are all skipped ends `skipped`, and this workflow, like any other that acts on a green CI run, acts on `success` only. A run where one job ran and the others were skipped ends `success`: if the label came off between the end of that run and this workflow's read of the pull request, the draft would be lifted on checks that never ran.
- **Drafts only.** GitHub does not merge a draft, but it counts a skipped job as passed for a required check: a held pull request that could be merged would go through untested. A pull request that is not a draft runs CI in full, label or not, and `ready_for_review` runs it when a held draft is lifted by hand. A draft this workflow lifts starts no run (§ Limits).
- **`unlabeled` fires for any label.** Another label taken off a held draft runs nothing; taken off a pull request that is not held, it runs CI again, in full.
- **The price.** What CI runs first — a secret scan, the gate — no longer runs on each push while the label is on, only once at the end, before the draft is lifted. A secret pushed in between is found then, not at once: the gate run before each push stays the first line.

### Why `workflow_run`

GitHub reads a `workflow_run` workflow from the default branch, whatever the pull request contains: a pull request cannot change what runs here. The price is a token with write permissions on an event anyone who can open a pull request causes. The workflow therefore checks nothing out, runs no action, takes one value from the event — the head commit, checked to be 40 hexadecimal characters — and holds the permissions its calls need, `pull-requests: write`, `contents: write` and `checks: read`. zizmor reports the trigger (`dangerous-triggers`); the finding is silenced on that line, for these reasons.

## Limits

- `contents: write` lets a job token push commits, tags and branches wherever no ruleset forbids it, and `pull-requests: write` also allows editing, closing and commenting on pull requests. Lifting a draft and turning auto-merge on need both; nothing here uses the rest. The workflow does none of it, and RG-2 fails if another call appears — a guard on the text of the file, which a pull request that edits both the file and the guard defeats. Review of the workflow is what covers that.
- A draft lifted by the job token starts no other workflow: GitHub does not run workflows for events its own token causes.
- If the call fails, the run shows a warning and the pull request stays a draft.

## Guards

`scripts/guards.d/41-ready-on-green.sh`:

- **RG-1** — the only trigger is `workflow_run`.
- **RG-2** — no checkout, no action, no merge, review, comment or push: calls are `gh pr list`, `gh pr view`, `gh pr ready`, reads (`gh api --method GET`, one per line, with no other method and no body), one branch deletion (`gh api --method DELETE` on `git/refs/heads/${REF}`) and two GraphQL calls, `enablePullRequestAutoMerge` and `mergePullRequest`; no `curl`, `wget`, and no `gh` command but those (a closed list); `permissions: {}` at the top and three permissions in the job, `pull-requests: write`, `contents: write` and `checks: read`.
- **RG-3** — every job takes green `pull_request` runs of this repository only and refuses the branches a CI Claude session wrote; each `gh pr ready` follows a comparison of the head with the validated commit.
- **RG-4** — the `session-active` label is read with the pull request and checked before the pull request is named to the step that lifts the draft.
- **RG-6** — the draft is lifted only on the wait step's `done`, written after the failed and the pending checks on the head are read (`check-runs?filter=latest`).
- **RG-8** — a branch is deleted only after the checks of § Branches merged on approval: the repository's setting, the merger, the repository, the name, the open pull requests (heads and bases, every page), protection, the commit.
- **RG-7** — auto-merge, when the file turns it on, is turned on in a step whose `if:` is exactly the lift and the installation value, after the rules check (bypass included), after the `MANUAL_MERGE_RE` hold, with `expectedHeadOid` set to the validated head; the job's own merge comes after GitHub's refusal of auto-merge as `clean status`, pinned the same way.
- **RG-5** — the CI workflow named at install (`name:` as the weekly digest reads it), when one of its jobs carries the `session-active` hold: every job carries it, in exactly one `if:` at four spaces, either alone or followed by `&&` and with no `||` on the line. Its `pull_request` types, on one line, list `unlabeled` and `ready_for_review`. A CI workflow without the hold, or no workflow by that name, passes. It reads jobs at two spaces of indentation: a workflow indented otherwise fails until it is.

## History

- Written for the kit from the draft-lifting steps of `auto-merge.yml`, for repositories that do not install that module.
- First live run: the call was refused with `pull-requests: write` alone. `contents: write` added, RG-2 changed with it.
- Refused again on the commit that added `contents: write`: a `workflow_run` workflow runs as the default branch has it. Once the change was there, drafts were lifted, each at its validated head.
- A pull request labelled `session-active` keeps its draft (RG-4): a pull request had been merged once its CI was green and its draft lifted, while the session that wrote it was still reviewing it.
- What follows when the label comes off, and a CI workflow that holds its jobs while it is on: each push of a session at work ran CI in full, on commits nobody would merge as they were. Every job holds, so that a held run ends `skipped`, never `success` on checks that never ran. Run live with the kit's own CI (§ Status).
- Its job runs on the runner the installation value `LIGHT_RUNNER` names, `ubuntu-slim` by default (`README.md` of the kit, § Actions minutes): every job is billed rounded up to the minute, and that one-CPU runner costs less. Not run live on that runner.
- RG-5: a CI workflow that holds some of its jobs and not others passed every check, and only this page said otherwise; a project had the page alone, the kit a test of its own CI. Tested in the kit's suite and on the kit's own CI; not run in an installed project.
- The review was asked too early: code owners are asked when the draft comes off, and it came off at CI's end while another workflow of the pull request was still running. The draft now waits for every check on the head (RG-6). Then, at the owner's request, an option to merge on approval through GitHub's own auto-merge, where the rules require that approval (RG-7), and `MANUAL_MERGE_RE` for the pull requests a person must merge, since such a merge starts no push workflow and a release would not be tagged. Unit-tested only.
- A dependency bot's pull request was approved and stayed open: it is opened ready, not as a draft, and auto-merge was turned on only when a draft was lifted. With `MERGE_ON_APPROVAL` on, a ready pull request is now taken on too, under the same rules; a `session-active` label leaves it alone. Unit-tested only.
- A pull request approved while it was still a draft did not merge: when its draft came off it already met every rule, and GitHub refuses auto-merge on such a pull request. The job now merges it itself on that answer alone, at the validated head; the warning it left blamed the repository's setting, and now quotes GitHub. Unit-tested only.
