## MODIFIED Requirements

### Requirement: One digest issue a week
`weekly-digest.yml` SHALL, once a week, open one `weekly-digest` issue when something waits (none otherwise), assigned to the owner (unassigned, with a warning, when the owner cannot be assigned) and closing the previous digest.
Enforced by: WD-1 (self-test "publish: one issue a week…", "publish: nothing waiting…", "publish: an owner that cannot be assigned…", against a stand-in API); the schedule itself was exercised live only.

#### Scenario: nothing waits
- **WHEN** the week leaves nothing for a human
- **THEN** no issue is opened

#### Scenario: the owner is an organisation
- **WHEN** the assignment is refused
- **THEN** the digest is opened unassigned and the run prints a warning

### Requirement: A red test never silences a digest
The digest workflow SHALL NOT run WD-1 itself, so that a failing test never stops the weekly issue.
Enforced by: `test/engine.test.mjs` "weekly-digest.yml does not run WD-1, so a red test never silences the digest".

#### Scenario: WD-1 red
- **WHEN** the digest's tests fail on the default branch
- **THEN** the weekly issue is still opened
