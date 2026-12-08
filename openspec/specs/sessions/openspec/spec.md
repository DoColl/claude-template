# openspec Specification

## Purpose
Current behaviour lives in `openspec/specs/`, work in flight in `openspec/changes/`, and the gate validates both with a pinned CLI. Module `openspec`; the kit uses it on itself.

## Requirements

### Requirement: The OpenSpec files validate
OS-1 SHALL run `openspec validate --all --strict --no-interactive` with telemetry off, and skip when there is no spec and no change.
Enforced by: OS-1 (`scripts/guards.d/46-openspec.sh`); the tests use a stand-in CLI; the real CLI ran green on a hosted runner in the kit's own CI.

#### Scenario: a scaffolded change
- **WHEN** a change was created but holds no delta and no `skip_specs: true`
- **THEN** OS-1 fails

### Requirement: CI installs the pinned CLI and never skips
Without the CLI on the `PATH`, OS-1 SHALL skip on a laptop and, with `CI` set, install the version its lockfile pins with `npm ci --ignore-scripts` outside the project, validate with it, and fail when the pin is missing, npm is missing or the install fails; with `--offline` it SHALL skip.
Enforced by: OS-1; `test/install.test.mjs` "openspec: on a runner OS-1 installs the pinned CLI, and fails where a laptop skips".

#### Scenario: runner without npm
- **WHEN** OS-1 runs with `CI` set and npm is missing
- **THEN** it fails instead of skipping

### Requirement: Generated files are never hand-edited
The skills under `.agents/skills/openspec*` and their links in `.claude/skills/` SHALL be written only by `openspec init` or `openspec update` at the pinned version, and a recording of that output SHALL keep the gate green next to every module but `headroom`.
Enforced by: `test/install.test.mjs` "<id>: what <run> writes at the pin keeps the gate green…" (`openspec init`) and the `headroom` incompatibility (HR-1 red).

#### Scenario: installed with headroom
- **WHEN** the recorded output is replayed next to `headroom`
- **THEN** HR-1 fails, as both modules declare

### Requirement: A change to what the kit guarantees carries its archived change
The kit's CI SHALL fail a pull request that changes a script, hook or workflow a module ships, `lib/`, `bin/harness.mjs` or `bin/release.mjs`, or adds or removes a module, and archives no OpenSpec change; tests and pins (an npm lockfile, dependency versions, `uses:` pins of the same actions) SHALL NOT count. A change left in flight SHALL fail.
Enforced by: `test/install.test.mjs` "CI: a pull request that changes what the kit guarantees archives its OpenSpec change, synced".

#### Scenario: a guard changed without a change
- **WHEN** a pull request changes `modules/x/files/scripts/guards.d/10-x.sh` and archives no change
- **THEN** the step fails with "This pull request changes what the kit guarantees and archives no OpenSpec change"

#### Scenario: a pin bump
- **WHEN** the only changed lines of a shipped workflow are `uses:` lines naming the same actions
- **THEN** no change is required

#### Scenario: an action swapped behind a pin
- **WHEN** a `uses:` line names another action
- **THEN** a change is required

### Requirement: An archived change is complete and synced
For every change a pull request archives, CI SHALL fail when its directory is not `YYYY-MM-DD-<id>`, its id is not the slug of a fragment the pull request adds (when it adds any), a task is unchecked, or a spec it carries a delta for is not changed in `openspec/specs/`; an archived change SHALL never be edited.
Enforced by: `test/install.test.mjs` "CI: a pull request that changes what the kit guarantees archives its OpenSpec change, synced".

#### Scenario: archived with --skip-specs
- **WHEN** an archived change carries a delta and the spec it names is unchanged
- **THEN** the step fails

#### Scenario: an unchecked task
- **WHEN** the archived `tasks.md` holds `- [ ]`
- **THEN** the step fails
