# parallel-sessions Specification

## Purpose
Several sessions work on one repository without undoing each other's work: each sees how far its branch is behind and which files other branches share, and a pull request still being worked on is marked. Module `parallel-sessions`.

## Requirements

### Requirement: Session worktrees are never committed
`.claude/worktrees/` SHALL be ignored by git and nothing under it tracked (PS-1).
Enforced by: PS-1 (`scripts/guards.d/18-parallel-sessions.sh`); `test/install.test.mjs` "parallel-sessions: PS-1 goes red when session worktrees are no longer ignored…".

#### Scenario: worktree staged
- **WHEN** a `git add -A` in the main checkout stages a worktree
- **THEN** PS-1 fails

### Requirement: A stale base is noted, never failed
The gate SHALL note when the branch is behind the default branch as last fetched, first when that branch changed files this one changes, with how to catch up (PS-2); it SHALL never fail on it and SHALL print nothing on a runner.
Enforced by: PS-2; same test file.

#### Scenario: main changed a shared file
- **WHEN** the default branch changed a file this branch also changes
- **THEN** the gate prints a note naming it and stays green

### Requirement: The report shows the other branches
`./scripts/parallel-sessions.sh` SHALL fetch, write no file or branch of its own, and report how far the branch is behind, the files it shares with the branches of other worktrees and with branches pushed from elsewhere (newest first, deleted ones forgotten), and a merge that would conflict; without a remote, a commit or a repository it SHALL say so.
Enforced by: `test/install.test.mjs` "parallel-sessions: the report…" (two), "parallel-sessions: without a remote…".

#### Scenario: two branches share a file
- **WHEN** a pushed branch from another session changes a file this branch changes
- **THEN** the report names the branch and the file

### Requirement: A draft still being worked on is held
Where CI follows the CI contract of `ci/ci-workflow` (the kit's own CI does), every job SHALL be held while a draft carries the `session-active` label, and SHALL run once the label comes off; the label is removed only when the session's work ends.
Enforced by: `test/install.test.mjs` "CI: every job is held while a draft is labelled session-active…" and `test/install.test.mjs` "CI contract: a held run skips every job in a group of its own…"; in a project, CW-4 of `ci-workflow`.

#### Scenario: label removed
- **WHEN** a session removes `session-active` from its draft
- **THEN** CI runs once on the head

### Requirement: A plan is compared before the first change
With `--plan <path>`, repeated, the report SHALL name for each other branch it compares every one of its files under those paths (files or directories) that this branch does not change yet, past the first ten pushed branches too, evaluate no path, and refuse `--plan` with `--check`.
Enforced by: `test/install.test.mjs` "parallel-sessions: --plan names the other branches' files this branch is about to change, before it holds any".

#### Scenario: a fresh branch and a pushed one
- **WHEN** a branch that changes nothing yet plans a directory another pushed branch changes
- **THEN** the report names that branch's files under the directory

### Requirement: Overlaps are raised at the start, the catch-up comes last
A session SHALL run the report with the paths it will change before its first change and tell the user which branches hold them; and, as the last step before its pull request, after the reviews, catch up with the default branch, rerun the checks and review again what catching up moved.
Enforced by: convention — the `parallel-sessions` skill § 1 and § 3, read in review.

#### Scenario: a branch reviewed while the default branch moved
- **WHEN** the default branch moved after the reviews and before the pull request
- **THEN** the session catches up, reruns the checks, then opens the pull request
