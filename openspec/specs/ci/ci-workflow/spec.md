# ci-workflow Specification

## Purpose
A seed `.github/workflows/ci.yml` that runs on every change and always scans it, and skips the project's costly jobs only when nothing but documentation changed. Module `ci-workflow`.

## Requirements

### Requirement: CI runs on every change, with no path filter
`ci.yml` SHALL trigger on `pull_request` and `push` with no `paths` or `paths-ignore` filter (CW-1).
Enforced by: CW-1 (`scripts/guards.d/31-ci-workflow.sh`); `test/install.test.mjs` "ci-workflow: broken copies of ci.yml turn CW-1, CW-2 or CW-3 red…"; `test/engine.test.mjs` "CI runs on every pull request with no path filter…".

#### Scenario: a path filter added
- **WHEN** a project adds `paths-ignore: ['docs/**']` to `pull_request`
- **THEN** CW-1 fails

### Requirement: The security scan always runs
A job SHALL call this repository's `security.yml`, need no other job and carry no `if:` (CW-2).
Enforced by: CW-2; same test.

#### Scenario: scan made conditional
- **WHEN** the job that calls `security.yml` gets an `if:`
- **THEN** CW-2 fails

### Requirement: Costly jobs are skipped only for documentation
When there is a `changes` job, its verdict SHALL be `'false'` only for a pull request, or a single-commit push, that touches only the documentation set, and `'true'` for anything else, including what it cannot tell; the job SHALL be pinned so that it can be neither skipped, nor allowed to fail into an empty verdict, nor run under another shell (CW-3).
Enforced by: CW-3; same test (the script run with `bash -e` on sixteen changes built in scratch repositories).

#### Scenario: docs and code
- **WHEN** a pull request edits `docs/` and `src/`
- **THEN** the verdict is `'true'`

#### Scenario: a push of several commits
- **WHEN** a push carries more than one commit
- **THEN** the verdict is `'true'`
