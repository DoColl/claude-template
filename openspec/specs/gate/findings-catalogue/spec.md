# findings-catalogue Specification

## Purpose
What went wrong once in a project, and the check that keeps it from coming back: the findings catalogue `SECURITY_REVIEW.md` and the project's own guard `50-project.sh`, both the project's. Module `core`.

## Requirements

### Requirement: The gate replays the project's own regression checks
`core` SHALL ship `SECURITY_REVIEW.md` and `scripts/guards.d/50-project.sh` as seeds, and the gate SHALL run `50-project.sh` with every other guard; as shipped it notes that no project check exists yet and stays green.
Enforced by: `test/install.test.mjs` "<id>: installs with what it requires…", "an existing file is never overwritten silently…", "the gate: a failing guard fails it…".

#### Scenario: a project check regresses
- **WHEN** a check the project added to `50-project.sh` fails
- **THEN** the gate fails

#### Scenario: an update of the kit
- **WHEN** the project's `SECURITY_REVIEW.md` holds rows and the kit is updated
- **THEN** the file is left as the project wrote it

### Requirement: The catalogue keeps every finding
A fixed finding SHALL get a stable ID, one row in `SECURITY_REVIEW.md` and a check with the same ID in `50-project.sh` (or a test named in its Guard column); a row SHALL never be deleted, and a finding left open on purpose SHALL be recorded in the catalogue's derogations table.
Enforced by: convention — `SECURITY_REVIEW.md` § How to use it, read in review.

#### Scenario: a finding fixed
- **WHEN** a review finding is fixed
- **THEN** its row and its check carry the same ID

### Requirement: A derogation in the catalogue carries its review date
Each row of the Derogations table of `SECURITY_REVIEW.md` and of every `SECURITY_REVIEW_<round>.md` SHALL have a `Review by` cell that starts with a day that exists, at most a year ahead, or with `Closed` for a derogation kept as history; rows inside an HTML comment or a code block are examples. A date past SHALL be a note.
Enforced by: DD-1 (`scripts/guards.d/13-derogation-dates.sh`); `test/install.test.mjs` "DD-1, GA-3, ED-4…".

#### Scenario: a derogation with no date
- **WHEN** a Derogations row says "next quarter" in its `Review by` cell
- **THEN** DD-1 fails

#### Scenario: a closed derogation
- **WHEN** a Derogations row says "Closed 2026-12-06: fixed" in its `Review by` cell
- **THEN** DD-1 does not check it
