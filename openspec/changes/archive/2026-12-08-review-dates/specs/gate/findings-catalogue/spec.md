## ADDED Requirements

### Requirement: A derogation in the catalogue carries its review date
Each row of the Derogations table of `SECURITY_REVIEW.md` and of every `SECURITY_REVIEW_<round>.md` SHALL have a `Review by` cell that starts with a day that exists, at most a year ahead, or with `Closed` for a derogation kept as history; rows inside an HTML comment or a code block are examples. A date past SHALL be a note.
Enforced by: DD-1 (`scripts/guards.d/13-derogation-dates.sh`); `test/install.test.mjs` "DD-1, GA-3, ED-4…".

#### Scenario: a derogation with no date
- **WHEN** a Derogations row says "next quarter" in its `Review by` cell
- **THEN** DD-1 fails

#### Scenario: a closed derogation
- **WHEN** a Derogations row says "Closed 2026-12-06: fixed" in its `Review by` cell
- **THEN** DD-1 does not check it
