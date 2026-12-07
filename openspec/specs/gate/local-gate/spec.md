# local-gate Specification

## Purpose
One command, `./scripts/security-checks.sh`, runs every check of a project the same way on a laptop and in CI. Module `core`.

## Requirements

### Requirement: The gate runs every guard and fails on any failure
The gate SHALL run every `scripts/guards.d/NN-<name>.sh` in order, exit non-zero when one fails, treat exit 77 as skipped, refuse an unknown flag as a usage error (exit 2), and fail when there is no guard to run.
Enforced by: `test/install.test.mjs` "the gate: a failing guard fails it, a skipped one does not, an empty one is an error".

#### Scenario: a skipped guard
- **WHEN** a guard exits 77
- **THEN** the gate passes and lists it as skipped

#### Scenario: no guard
- **WHEN** `scripts/guards.d/` holds no numbered guard
- **THEN** the gate fails with "checked nothing"

### Requirement: A missing tool skips locally and fails in CI
A guard whose mandatory tool is missing SHALL skip on a laptop and fail when `CI` is set; with `--offline` a guard that needs the network SHALL skip.
Enforced by: the guard contract in `docs/module-authoring.md` (no general test); tested for OS-1 only (`test/install.test.mjs` "openspec: on a runner OS-1…").

#### Scenario: runner without the tool
- **WHEN** OS-1 runs with `CI` set and cannot install the pinned CLI
- **THEN** it fails instead of skipping

### Requirement: The gate cannot be fooled by the process that started it
The gate SHALL clear `NODE_TEST_CONTEXT` so that a self-test reports its failures when a Node test run started the gate, SHALL drop git's local variables such as an inherited `GIT_DIR` so that no guard writes to another repository, SHALL refuse (exit 1) a `GIT_DIR` or `GIT_WORK_TREE` that points at another work tree, and SHALL refuse to start itself more than three levels deep.
Enforced by: `test/install.test.mjs` "the gate: a failing guard…", "git-hooks, core: the gate never writes…".

#### Scenario: started from a test run
- **WHEN** a red self-test runs inside a gate started by `node --test`
- **THEN** the gate fails

#### Scenario: inherited GIT_DIR
- **WHEN** a guard that builds a scratch repository runs under an inherited `GIT_DIR`
- **THEN** the real repository is unchanged

### Requirement: No conflict marker is committed
The gate SHALL fail when a tracked text file holds a line that starts with `<<<<<<<`, `|||||||` or `>>>>>>>` followed by a space or the end of the line (CF-1); an indented marker and `=======` SHALL pass.
Enforced by: CF-1; `test/install.test.mjs` "CF-1: a tracked file that holds a git conflict marker turns the gate red".

#### Scenario: a conflict committed as text
- **WHEN** a tracked file holds a line `<<<<<<< HEAD`
- **THEN** CF-1 fails

#### Scenario: a marker shown as an example
- **WHEN** the marker is indented in a code block
- **THEN** CF-1 passes

### Requirement: Kit files that drifted are listed
The gate SHALL list, as a note, the kit-owned files whose content no longer matches the hash in `.claude/harness.json` (HD-1), so that a review knows which kit files to read in the project. Specified with the update in `engine/update`.
Enforced by: HD-1.

#### Scenario: an edited guard
- **WHEN** a kit-owned guard was edited in the project
- **THEN** HD-1 names it and the gate stays green
