# ci-workflow Specification

## Purpose
A seed `.github/workflows/ci.yml` that runs on every change and always scans it, and skips the project's costly jobs only when nothing but documentation changed. Module `ci-workflow`.

## Requirements

### Requirement: CI runs on every change, with no path filter
`ci.yml` SHALL trigger on `pull_request` and `push` with no `paths` or `paths-ignore` filter (CW-1).
Enforced by: CW-1 (`scripts/guards.d/31-ci-workflow.sh`); `test/install.test.mjs` "ci-workflow: broken copies of ci.yml turn CW-1, CW-2, CW-3 or CW-4 red…"; `test/engine.test.mjs` "CI runs on every pull request with no path filter…".

#### Scenario: a path filter added
- **WHEN** a project adds `paths-ignore: ['docs/**']` to `pull_request`
- **THEN** CW-1 fails

### Requirement: The security scan always runs
A job SHALL call this repository's `security.yml`, need no other job and carry no `if:` but the hold of the CI contract, as written (CW-2).
Enforced by: CW-2; `test/install.test.mjs` "ci-workflow: broken copies of ci.yml turn CW-1, CW-2, CW-3 or CW-4 red…".

#### Scenario: scan made conditional
- **WHEN** the job that calls `security.yml` gets an `if:` other than the hold
- **THEN** CW-2 fails

### Requirement: Costly jobs are skipped only for documentation
When there is a `changes` job, its verdict SHALL be `'false'` only for a pull request, or a single-commit push, that touches only the documentation set, and `'true'` for anything else, including what it cannot tell; the job SHALL be pinned so that it can be neither skipped but by the hold, nor allowed to fail into an empty verdict, nor run under another shell (CW-3).
Enforced by: CW-3; same test (the script run with `bash -e` on sixteen changes built in scratch repositories).

#### Scenario: docs and code
- **WHEN** a pull request edits `docs/` and `src/`
- **THEN** the verdict is `'true'`

#### Scenario: a push of several commits
- **WHEN** a push carries more than one commit
- **THEN** the verdict is `'true'`

### Requirement: A held run never touches a run that works
Once `ci.yml` holds a job for a draft labelled `session-active`, every job SHALL hold, alone or followed by `&&`; `unlabeled` and `ready_for_review` SHALL run them; a held run SHALL take a group of its own and the default branch SHALL cancel nothing (CW-4). Only drafts SHALL be held.
Enforced by: CW-4; `test/install.test.mjs` "CI contract: a held run skips every job in a group of its own…"; `test/install.test.mjs` "ci-workflow: broken copies…".

#### Scenario: a push to a held draft
- **WHEN** a session pushes to a draft labelled `session-active`
- **THEN** every job is skipped, in the group `ci-noop-<run id>`, and no other run is cancelled

#### Scenario: another label off a ready pull request
- **WHEN** a label is taken off a pull request that is not a draft
- **THEN** every job runs

#### Scenario: held runs in the working group
- **WHEN** a workflow that holds its jobs puts every run in `ci-${{ github.ref }}`
- **THEN** CW-4 fails
