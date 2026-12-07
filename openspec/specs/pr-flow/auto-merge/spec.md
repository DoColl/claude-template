# auto-merge Specification

## Purpose
A pull request merges without a person once CI (and the automated review, when installed) is green on the commit that will be merged, and what can change how Claude or the gate behaves never merges unattended. Module `auto-merge`.

## Requirements

### Requirement: Merge a green pull request on the commit CI validated
The workflow SHALL squash-merge a pull request into the default branch only after every run of the CI workflow on its head commit is green, pinned to that commit, started only by `workflow_run` (AM-11); a pull request retargeted to the default branch SHALL wait for a CI run of its own (AM-9).
Enforced by: AM-6, AM-9, AM-11; `test/install.test.mjs` "auto-merge: broken copies of the workflow turn AM-1, AM-7, AM-8, AM-10 or AM-11 red…", "auto-merge: the merge steps, replayed on git histories…".

#### Scenario: head pushed after CI
- **WHEN** a commit is pushed between the CI run and the merge call
- **THEN** nothing is merged

#### Scenario: documentation only
- **WHEN** a pull request changes documentation only
- **THEN** it still waits for green CI

### Requirement: Wait for the automated review when it is installed
When `claude-review.yml` exists on the default branch, nothing SHALL merge before every review run of the commit is green, Dependabot excepted (AM-6).
Enforced by: AM-6.

#### Scenario: review held
- **WHEN** CI is green and the review run fails
- **THEN** nothing is merged

### Requirement: Never merge instruction files unattended
A pull request that touches a path of `CLAUDE_GATE_RE` or `PROJECT_GATE_RE`, or comes from a `claude/issue-*` or `claude/rework-*` branch, SHALL be held for a hand merge; every row of `scripts/auto-merge-paths.txt` SHALL get its stated outcome (AM-1).
Enforced by: AM-1.

#### Scenario: CLAUDE.md changed
- **WHEN** a green pull request modifies `CLAUDE.md`
- **THEN** it is held and handed over

### Requirement: Never merge a weakened test unattended
Once `TEST_HOLD_RE` names the tests, a pull request that deletes or rewrites lines of an existing test SHALL be held; adding tests SHALL NOT (AM-8).
Enforced by: AM-8.

#### Scenario: assertion removed
- **WHEN** a green pull request removes a line of an existing test
- **THEN** it is held

### Requirement: Hold Dependabot majors
A Dependabot pull request SHALL be held when it bumps a direct dependency by a major, or an indirect one by a major under a path `MAJOR_HOLD_RE` matches (`.github/` always held); a minor bump of an Action, a prerelease or unreadable version, a mismatch between the title pair and the commit trailer, and a commit not authored by Dependabot SHALL be held too; `dependabot.yml` SHALL set no `allow` (AM-5).
Enforced by: AM-5 (the workflow's own verdict run on commit-body shapes).

#### Scenario: indirect major outside the held paths
- **WHEN** a security update bumps an indirect dependency by a major under a path `MAJOR_HOLD_RE` does not match
- **THEN** it merges on green

### Requirement: Hand a held pull request to a person
A held pull request SHALL be marked ready for review and left for a hand merge; every merge call in the file SHALL be one of the gated ones (AM-4).
Enforced by: AM-4.

#### Scenario: held draft
- **WHEN** the gate holds a draft pull request
- **THEN** its draft is lifted and it is not merged

### Requirement: Judge the range that is merged
The gate SHALL list the changes from the base branch's tip, read again the pull request, the tip and the merge base before each merge call, and hold a listing of 300 files or one it cannot read (AM-7).
Enforced by: AM-7; the replay on git histories.

#### Scenario: base moved
- **WHEN** a branch the head merged lands on the default branch before the merge
- **THEN** the range is listed from the current tip, not `base.sha`

### Requirement: Check what the merge wrote
Right after a merge, the workflow SHALL list the merge commit against its first parent and turn red when a held path or a weakened test landed (AM-10).
Enforced by: AM-10; the replay on git histories.

#### Scenario: held path slipped through
- **WHEN** the merge commit changes a held path the gate did not list
- **THEN** the check after the merge fails and names the commit

### Requirement: AM-2 and AM-3 are reserved
AM-2 and AM-3 SHALL stay unused until a project adds a dispatch after the merge.
Enforced by: none (reserved IDs).

#### Scenario: no dispatch
- **WHEN** the workflow has no step after the merge check
- **THEN** no AM-2 or AM-3 check runs
