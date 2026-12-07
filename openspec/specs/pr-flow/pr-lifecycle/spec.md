# pr-flow/pr-lifecycle Specification

## Purpose

How a pull request goes from its last push to its merge: a draft is lifted once every signal is green on its head, merged on a repository admin's approval of that head, and followed by branch deletion, linked issue closing and the declared dispatches. Module `pr-lifecycle`.

## Requirements

### Requirement: A pull request cannot change what runs
`pr-lifecycle.yml` SHALL run on `workflow_run` and `workflow_dispatch` only, check out the default branch only, run `scripts/pr-lifecycle.mjs` only, refuse runs from another repository and passes by hand on another branch, and hold per job only the permissions it needs (PL-1). The approval relay SHALL hold no permission, action, secret or expression (PL-2).
Enforced by: PL-1, PL-2; `test/install.test.mjs` "pr-lifecycle: broken copies of its workflows…".

#### Scenario: a checkout of the head
- **WHEN** a copy of the workflow checks out the pull request's head
- **THEN** PL-1 fails

### Requirement: A draft is lifted on the last run of every signal
A draft SHALL be lifted only when the last run of every expected signal on its head ended `success`; skipped is red, cancelled without a successor blocks, a running one waits. A pull request labelled `session-active`, from a fork, or from a CI Claude branch SHALL keep its draft, and nothing SHALL be lifted or merged while no signal is declared.
Enforced by: PL-3 (self-test "a signal is judged on its last run…", "decide: the draft comes off…").

#### Scenario: a skipped signal
- **WHEN** the last run of a signal on the head ended `skipped`
- **THEN** the draft stays

### Requirement: Only an admin's approval of the head merges
With a merge method set, a pass SHALL merge, pinned to the head it read, only on a last approving review of a person with the admin role on that head who wrote none of it, none of an admin requesting changes, and no path of `MANUAL_MERGE_RE`; a refused merge SHALL be left to a person.
Enforced by: PL-3 (self-test "only an admin approval on the head…", "a pass does nothing on red…").

#### Scenario: an approval of an older head
- **WHEN** the admin approved a commit that is no longer the head
- **THEN** nothing merges

### Requirement: What follows a merge is done in the job that merged
After its merge call succeeded, the job SHALL delete the branch only where safe, close the issues the pull request names, and start every `postMergeDispatch` workflow, a failure of one never skipping the others; every workflow that runs on push SHALL be listed there or skipped with a reason (PL-4).
Enforced by: PL-3 (self-test "a pass lifts a green draft…", "the branch stays…", "a merge stands…", "after a merge…"); PL-4; "pr-lifecycle: broken copies…".

#### Scenario: a push workflow added
- **WHEN** a workflow that runs on push is neither dispatched nor skipped
- **THEN** PL-4 fails

### Requirement: A red default branch opens one issue
A failed run of a `postMergeDispatch` workflow on the default branch SHALL open one issue for it while none is open, assigned to the owner; the next green run SHALL close it.
Enforced by: PL-3 (self-test "the default branch: red opens one issue, green closes it").

#### Scenario: red twice
- **WHEN** the workflow fails again while its issue is open
- **THEN** no second issue is opened

### Requirement: One workflow lifts and merges
No other workflow that lifts drafts or merges (`auto-merge.yml`, `ready-on-green.yml`) SHALL stand beside it (PL-5).
Enforced by: PL-5; "pr-lifecycle: broken copies…".

#### Scenario: auto-merge installed too
- **WHEN** `auto-merge.yml` is in the repository
- **THEN** PL-5 fails
