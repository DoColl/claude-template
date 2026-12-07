# ready-on-green Specification

## Purpose
A draft pull request is lifted once CI and every other check on its head are green, which asks the code owners for a review; optionally GitHub's auto-merge is then turned on, so a person's approval merges it. Module `ready-on-green`.

## Requirements

### Requirement: A pull request cannot change what runs
`ready-on-green.yml` SHALL be triggered by `workflow_run` alone (RG-1), run no action (RG-2 refuses any `uses:`, a checkout among them), and make only the calls of a closed list (`gh pr list`, `view`, `ready`, GET reads, one branch deletion, the auto-merge and merge mutations), under `pull-requests: write`, `contents: write` and `checks: read` (RG-2).
Enforced by: RG-1 (guard code, no negative test); RG-2; `test/install.test.mjs` "ready-on-green: broken copies of the workflow…".

#### Scenario: a comment added
- **WHEN** the workflow gains a `gh api -X POST` on the issue comments
- **THEN** RG-2 fails

### Requirement: Only the validated head of a pull request of this repository
The job SHALL take green `pull_request` runs of this repository only, refuse branches a CI Claude session wrote (`claude/issue-*`, `claude/rework-*`), act on the one open pull request into the default branch whose head is the commit CI ran on, and read the head again just before lifting (RG-3).
Enforced by: RG-3 (conditions, head comparison; broken copies test); the selection by "ready-on-green: which draft green CI lifts…".

#### Scenario: the head comparison removed
- **WHEN** a copy of the workflow lifts the draft without comparing the head with the validated commit
- **THEN** RG-3 fails

### Requirement: A session still at work keeps its draft
A pull request labelled `session-active` SHALL keep its draft whatever CI says, the label being read with the pull request before it is named to the lifting step (RG-4).
Enforced by: RG-4 (guard code); "ready-on-green: which draft green CI lifts, and which keep theirs — session-active among them".

#### Scenario: labelled draft, green CI
- **WHEN** CI ends green on a draft labelled `session-active`
- **THEN** the draft stays, with a notice

### Requirement: Every check on the head, not only CI
The draft SHALL be lifted only once every check run on the head has ended `success`, `skipped` or `neutral`; a check still running SHALL be waited for at most ten minutes; any other conclusion, a cancelled run or none included, and more than 100 checks SHALL keep the draft, with a notice (RG-6).
Enforced by: RG-6; "ready-on-green: the draft waits for every check on the head, and keeps its draft on a red or a late one"; the broken copies test.

#### Scenario: a cancelled run on the head
- **WHEN** a run on the head ended `cancelled`
- **THEN** the draft stays, with a notice naming it

### Requirement: A CI that holds its jobs holds all of them
When the CI workflow named at install holds a job for `session-active`, every job SHALL carry the hold and its `pull_request` types SHALL list `unlabeled` and `ready_for_review`, so that a held run ends `skipped`, never `success` (RG-5).
Enforced by: RG-5; `test/install.test.mjs` "RG-5: a CI workflow that holds a job for session-active holds every job…".

#### Scenario: one job unheld
- **WHEN** a CI workflow holds its tests but not its lint job
- **THEN** RG-5 fails

### Requirement: Merge on approval only where a person must approve
With `MERGE_ON_APPROVAL` on, auto-merge SHALL be turned on after the lift, or for a ready pull request with every check green, pinned to the validated head, only where the rules require an approval of every pull request (a count, or a code owner on every path), dismissed by a push, required checks and no bypass; a `MANUAL_MERGE_RE` path, over 100 files or an unreadable pattern holds it (RG-7).
Enforced by: RG-7; "ready-on-green: auto-merge is turned on at the validated head…"; broken copies.

#### Scenario: rules without an approval
- **WHEN** the default branch requires checks but no approval
- **THEN** auto-merge stays off, with a notice

### Requirement: Already approved when auto-merge is asked
The job SHALL merge a pull request itself only on GitHub's `clean status` refusal of auto-merge (one approved while still a draft, typically), after the same reads, pinned to the validated head (RG-7).
Enforced by: RG-7; the broken copies test.

#### Scenario: another refusal
- **WHEN** GitHub refuses auto-merge for another reason
- **THEN** the run warns and merges nothing

### Requirement: Branches merged on approval are deleted, and only those
Where the repository deletes merged branches and `MERGE_ON_APPROVAL` is on, the job SHALL delete the head branches, among the 30 pull requests into the default branch last closed, of those merged by `github-actions[bot]` from this repository, plain-named, not default, not protected, not used by an open pull request and not moved since the merge (RG-8).
Enforced by: RG-8; "ready-on-green: branches merged on approval are deleted, and only those"; the broken copies test.

#### Scenario: a branch pushed to after the merge
- **WHEN** the branch no longer points at the merged commit
- **THEN** it is kept, with a notice
