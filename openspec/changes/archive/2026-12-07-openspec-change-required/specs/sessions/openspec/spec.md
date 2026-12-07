## ADDED Requirements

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
