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
