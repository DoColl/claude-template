# local-gate Specification

## Purpose
One command, `./scripts/security-checks.sh`, runs every check of a project the same way on a laptop and in CI. Module `core`. The drift note (HD-1) is specified with the update, in `engine/update`.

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
OS-1 SHALL skip on a laptop and fail when `CI` is set when it cannot get its tool, as `docs/module-authoring.md` asks of every guard; with `--offline` a guard that needs the network SHALL skip. Not every guard does: HD-1 skips without `sha256sum` or `shasum`, in CI too.
Enforced by: tested for OS-1 only (`test/install.test.mjs` "openspec: on a runner OS-1…"); no general test.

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

### Requirement: Every derogation the kit reads is dated
A derogation a guard reads SHALL carry `review by YYYY-MM-DD`, a day that exists at most a year ahead to the day, checked by one helper; a date past SHALL be a note, never a failure. The forms: the review record (RR-2), the findings catalogue (DD-1), the device run (AV-2), the zizmor config (GA-3), the eco-design decisions (ED-4), the dependency freezes (DF-2).
Enforced by: DD-1, RR-2, AV-2, GA-3, ED-4, DF-2; `test/install.test.mjs` "DD-1, GA-3, ED-4: a derogation without…".

#### Scenario: a derogation past its date
- **WHEN** a derogation's review date has passed
- **THEN** its guard notes it and the gate stays green
