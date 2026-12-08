# weekly-digest Specification

## Purpose
Once a week, when something waits, one issue assigned to the repository owner lists what waits on a human, from titles only. Module `weekly-digest`.

## Requirements

### Requirement: One digest issue a week
`weekly-digest.yml` SHALL, once a week, open one `weekly-digest` issue when something waits (none otherwise), assigned to the owner (unassigned, with a warning, when the owner cannot be assigned) and closing the previous digest.
Enforced by: WD-1 (self-test "publish: one issue a week…", "publish: nothing waiting…", "publish: an owner that cannot be assigned…", against a stand-in API); the schedule itself was exercised live only.

#### Scenario: nothing waits
- **WHEN** the week leaves nothing for a human
- **THEN** no issue is opened

#### Scenario: the owner is an organisation
- **WHEN** the assignment is refused
- **THEN** the digest is opened unassigned and the run prints a warning

### Requirement: What the digest lists
The digest SHALL list pull requests to merge by hand, conflicts, red or missing CI, failed or skipped scheduled workflows (every `schedule:` workflow watched automatically), Dependabot alert issues untriaged for 7 days, and `deadline` issues that are overdue or have no readable `Due: YYYY-MM-DD` line.
Enforced by: WD-1 (`node --test scripts/weekly-digest.test.mjs`, run by the gate).

#### Scenario: a scheduled workflow failed
- **WHEN** a workflow with a `schedule:` failed during the week
- **THEN** the digest lists it

### Requirement: Titles only
The digest SHALL copy titles only, mention-proofed, on one line and truncated, never the body of a pull request or an issue; a `deadline` body is read for its date only.
Enforced by: WD-1 (the `safeText` test); body exclusion holds by construction, not asserted by a test.

#### Scenario: a body with instructions
- **WHEN** an issue body holds text meant for a reader
- **THEN** the digest shows its title only, with no mention left live

### Requirement: A red test never silences a digest
The digest workflow SHALL NOT run WD-1 itself, so that a failing test never stops the weekly issue.
Enforced by: `test/engine.test.mjs` "weekly-digest.yml does not run WD-1, so a red test never silences the digest".

#### Scenario: WD-1 red
- **WHEN** the digest's tests fail on the default branch
- **THEN** the weekly issue is still opened

### Requirement: What the pull request lifecycle leaves to a person is listed
With `pr-lifecycle.yml`, the digest SHALL list a pull request green for 48 hours as a held draft or a ready one awaiting an admin's approval, pointing at that workflow's last run, and each open `main-red` issue. Without it, it SHALL list such a pull request as waiting for a merge, pointing at no workflow. It SHALL list every run still queued or running 30 minutes after its creation.
Enforced by: WD-1 (self-test "PR reasons", "PR reasons with pr-lifecycle…", "runs not finished…").

#### Scenario: a run that never ends
- **WHEN** a workflow run is still queued 40 minutes after it was created
- **THEN** the digest lists it with the call that force-cancels it

#### Scenario: a green draft held for two days
- **WHEN** pr-lifecycle is installed and a green pull request is still a draft after 48 hours
- **THEN** the digest lists it and points at the last pr-lifecycle run

#### Scenario: nothing merges on its own
- **WHEN** pr-lifecycle is not installed and a pull request has been green for 48 hours
- **THEN** the digest lists it as waiting for a merge, naming no workflow

### Requirement: The digest's gate pattern is pr-lifecycle's
`DEFAULT_GATE_RE` SHALL be the same pattern as `pr-lifecycle`'s `GATE_RE`, so that the digest calls held what the lane holds.
Enforced by: `test/engine.test.mjs` "the weekly digest's built-in gate pattern is the one pr-lifecycle ships".

#### Scenario: the gate pattern grows
- **WHEN** `GATE_RE` gains a path and `DEFAULT_GATE_RE` does not
- **THEN** the engine test fails

### Requirement: Lapsed Dependabot major derogations are listed
Where the project keeps `scripts/dependabot-majors.json`, the digest SHALL list each derogation whose `review_by` is past, within 30 days, or unreadable, or whose follow-up `issue` is not an open `deadline` issue due on its `review_by`, and a file it cannot read as one line, never a failed digest.
Enforced by: WD-1 (self-test "Dependabot major derogations: due, overdue, unreadable").

#### Scenario: a derogation past its review date
- **WHEN** a derogation's `review_by` day has passed
- **THEN** the digest lists it, saying its majors wait for an approval

#### Scenario: a follow-up due another day
- **WHEN** a derogation's follow-up issue says `Due:` a day other than its `review_by`
- **THEN** the digest lists it

#### Scenario: a follow-up closed
- **WHEN** a derogation's follow-up issue is closed or not labelled `deadline`
- **THEN** the digest lists it
