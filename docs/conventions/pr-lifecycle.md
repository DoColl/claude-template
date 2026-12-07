# Pull request lifecycle — from the last push to the merge, one actor

**Rule:** `.github/workflows/pr-lifecycle.yml` owns everything that follows a push to a pull request. It lifts a draft once the last run of every signal on its head is green. It merges it once an account with the admin role on the repository has approved that head and wrote none of it. It then deletes the branch, closes the issues the pull request names, and starts again the workflows a merge by the workflow token does not start. When one of those workflows goes red on the default branch, it opens an issue. It never pushes, approves or comments on a pull request, and it never runs what a pull request carries. A pull request labelled `session-active` is left alone: a session is still at work on it.

Files: `.github/workflows/pr-lifecycle.yml`, `.github/workflows/pr-lifecycle-approval.yml`, `scripts/pr-lifecycle.mjs`, `scripts/pr-lifecycle.test.mjs`, `scripts/pr-lifecycle.config.mjs` (yours), `scripts/guards.d/39-pr-lifecycle.sh`.

## Status

**Unit-tested only; not run live as a module.** Its self-test (PL-3) runs every decision against a fake API: green, red, skipped, cancelled and pending signals, approvals by the right and the wrong accounts, a head that moves between the read and the call, a refused merge, the branch deletion and its refusals, the default branch's issue, the dispatch after a merge, the settings. What it relies on was tried by hand in the kit's test project (`DoColl/factory-test`): the workflow token merged pull requests that add, change or delete a workflow; a merge by that token started no push run and left the branch, which a job with `contents: write` then deleted; a `workflow_dispatch` with `actions: write` started the push workflow; the admin role of an approver was readable with the job token; two passes started together on one pull request merged it once. Not exercised: the module's own workflows on a repository, the approval relay, the queue, the issues it closes.

## Why

A draft lifted on green, a merge on approval, a branch deleted, a run started after a merge, a red default branch noticed: each was a step of a different workflow, and two of them could lift or merge the same pull request. GitHub's own auto-merge merges as `github-actions`, which starts no push workflow, deletes no branch and closes no issue; and a required check counts `skipped` as passed. One workflow now does all of it, reads everything again on each pass, and judges skipped runs red.

## Details

- **No state.** Each pass reads the pull request, the last run of each signal on its head, the reviews, and acts on what it reads; a pass that cannot read something whole does nothing and fails, naming it (more than 100 files, reviews or commits on one page, an answer it does not expect).
- **What a pass does.** Closed, into another branch, from a fork, or labelled `session-active`: nothing. A signal red (`skipped` included), cancelled with nothing after it, or not ended: nothing, the notice says which. All green: a draft is lifted — unless it comes from `claude/issue-*` or `claude/rework-*`, a branch a CI Claude session wrote, which a person lifts —; then, if an admin approved this head, it is merged. A draft approved before its signals ended is lifted and merged in the same pass: nothing else would start a pass after the lift.
- **Only the validated head.** The pull request is read again just before each call; a head that moved, or a label put on since, leaves it to its next pass. The merge call names the head (`sha`): GitHub refuses it if the head moved.
- **A refused merge** is a state, not an error: the notice says to merge it by hand. GitHub has refused merges of workflow changes to the workflow token before, even with the permissions that let it make others.
- **`MERGE_ON_APPROVAL`**, `off` as shipped, is the merge method (`merge`, `squash`, `rebase`); `off` lifts drafts and never merges. **`MANUAL_MERGE_RE`** names the paths whose pull requests a person merges, a release among them.

### Signals

`signals` in `scripts/pr-lifecycle.config.mjs` lists the workflows, by file, whose last run on the head must end `success`. With none, nothing is lifted or merged. `ci-workflow` adds its `ci.yml` here and to `postMergeDispatch`; a project with a CI workflow of its own adds it by hand. The last run is the one with the highest run number, then attempt. `skipped` is red: GitHub counts a skipped required check as passed, and the only run that should skip everything is a held one, on a draft labelled `session-active`, which a pass does not judge. `cancelled` with nothing after it blocks until someone runs it again.

A run is the head's when it ran on a `pull_request` event at that head, from this repository. A workflow started by another's end (`workflow_run`) runs on the default branch's commit: give it `by: 'title'`, and it counts when its run name holds the head's full commit, as the Claude review names its runs. `when: ['frontend/**']` expects a signal only when the pull request changes one of those paths: a workflow filtered by paths gets no run otherwise, and the draft would wait for it forever. `exceptAuthors: ['dependabot[bot]']` does not expect it on that bot's pull requests.

pr-lifecycle starts on the end of a workflow by its `name:`, which is how GitHub's `workflow_run` names them; PL-4 checks that each signal's name is one it listens to. It listens to the CI workflow, the kit's own (`Eco-design`, `Claude review`) and `EXTRA_SIGNAL_WORKFLOWS`.

### Who approves

The approval that merges is the last approving or blocking review of an account whose role on the repository is `admin` (read from the API, so a personal repository's owner, an organization's admins), a person and not a bot, given on the current head, by someone who is neither the pull request's author nor the author of one of its commits. A last `CHANGES_REQUESTED` of an admin holds the merge. A review on an older head does not count, even where GitHub keeps it because the diff did not change.

The rule is the workflow's. A merge by hand follows the ruleset: require a pull request and a code owner's review, with a `*` line in `CODEOWNERS`, so that clicking merge needs the same approval.

### Triggers

`pr-lifecycle.yml` runs on `workflow_run` (the end of a signal, of the approval relay, or of a run on the default branch) and `workflow_dispatch` (a pass on one pull request, by hand). `workflow_run` runs the file as the default branch holds it; a pass by hand runs the copy of the branch it is started on, so the pass job refuses one started on any other branch; and every job checks out the default branch: a pull request cannot change what runs. A review does not start a workflow_run, so `pr-lifecycle-approval.yml`, a relay with no permission and one `echo`, runs on `pull_request_review` and its end starts a pass. It runs with the pull request's copy: a pull request may change it, which changes nothing, since pr-lifecycle uses only the pull request it names and reads it again.

One pass per head runs at a time: the second finds what the first did. A pass started by a run named after a head (`by: 'title'`) gets a group of its own: that run ran on the default branch's commit, shared by every pull request, and a group keeps one waiting run and cancels the one before.

### After the merge

In the job that merged, and only after the merge call succeeded. Just before it, the reviews are read again: a change request or a dismissal given since the first read holds the merge. Once merged, the merged commit is handed to the dispatch job at once, and a step below that fails is a warning to finish by hand, never an error that skips the others:

- **The branch** is deleted where the repository deletes merged branches, when its name is plain, it is not the default branch, no open pull request uses it as head or base, it is not protected, and it still points at the merged head.
- **The issues** the pull request closes (`Closes #n`) are closed, with a comment: a merge by the workflow token does not close them.
- **The push workflows.** A merge by the workflow token starts no push run. Each workflow of `postMergeDispatch` is started with `workflow_dispatch` on the default branch, with the merged commit in its `input` where it names one; that job alone holds `actions: write`. PL-4 makes every workflow that runs on push be listed there or in `postMergeSkip` with its reason: a push workflow added later turns the gate red until it is placed.
- **The queue**, with `queue: true`: one pull request ready at a time; the others stay drafts once green, and the oldest is lifted after a merge. Worth it where the default branch requires branches to be up to date.

### A red default branch

A run of a `postMergeDispatch` workflow on the default branch, from a push or a dispatch, that fails opens one issue, `<workflow> is red on <branch>`, labelled `main-red` and assigned to the repository owner, with the run's link and nothing else; the next green run closes it. Runs end out of order: only the newest completed run of that workflow on the default branch opens or closes it. GitHub emails a failure to whoever started the run, here the workflow token: nobody.

## Limits

- `contents: write` lets the job token push wherever no ruleset forbids it, and `pull-requests: write` and `issues: write` let it edit and comment. The script uses the calls of its `WRITES` list only, which its self-test holds; a pull request that edits the script, its test and the guard together defeats that, as for any guard on text. Review of those files covers it.
- A pass costs a runner minute in a private repository: one per signal's end, per review, per run on the default branch.
- **A title signal is as trustworthy as its run name.** A run counts for a head when its `run-name` holds that head's full commit. A workflow of your own given `by: 'title'` must put `github.event.workflow_run.head_sha` there and nothing a person writes (a branch name, a title), or it could name another pull request's head.
- **Who wrote a commit cannot approve it.** An admin who clicks GitHub's "Update branch" authors the merge commit it makes, and their approval of the new head does not count: another admin approves, or the branch is updated from a clone by its author.
- **A head shared by two open pull requests** (the same commit into two bases) is held: GitHub ties each run to both, so a run cannot say which it tested. A person lifts and merges them.
- **One page.** The files, commits and reviews of a pull request, and the runs of a title signal since its head commit, are read on one page of 100: past that, every pass fails, red and named in its log, and the pull request is lifted and merged by hand.
- `MANUAL_MERGE_RE` is read as the merge gates read theirs, `grep -iE`, case ignored; POSIX classes (`[[:digit:]]`) and word anchors are refused, since this script would read them otherwise.
- `auto-merge` merges too: PL-5 is red while both are installed, `init --all` included, until a later release gives this module the unattended merge.
- Not judged: commit statuses (the older API), checks of apps, a pull request opened ready while another is ready with the queue on (it stays ready).

## Guards

`scripts/guards.d/39-pr-lifecycle.sh`:

- **PL-1** — `pr-lifecycle.yml`: `workflow_run` and `workflow_dispatch` only; `permissions: {}` at the top; per job, pass — `contents`, `pull-requests`, `issues` write, `actions` read —, dispatch — `contents` read, `actions` write —, main — `contents` read, `issues` write, `actions` read; `actions/checkout` only, each with `ref:` the default branch and `persist-credentials: false`; `node scripts/pr-lifecycle.mjs pass|dispatch|main` only; the pass job refuses a run from another repository and a pass by hand on another branch; no secret.
- **PL-2** — `pr-lifecycle-approval.yml`: `pull_request_review` only, no permission, action, secret or expression.
- **PL-3** — the self-test: decisions, settings, and the list of every write the script can make.
- **PL-4** — the settings against the workflows: signals and `postMergeDispatch` exist and are listened to, the latter have `workflow_dispatch`, every push workflow is placed.
- **PL-5** — no `auto-merge.yml` or `ready-on-green.yml` beside it.

## History

- Written for the kit to replace two modules that each lifted drafts, and one of which merged through GitHub's auto-merge: a cancelled run read as red, a held run that cancelled a working one, a skipped check counted as passed, branches left after merges, issues left open, and no run on the default branch after a merge. It replaces `ready-on-green`; the unattended merge of `auto-merge` follows in a later release.
