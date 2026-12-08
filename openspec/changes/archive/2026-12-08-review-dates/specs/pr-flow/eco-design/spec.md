## ADDED Requirements

### Requirement: Every eco-design decision is dated
Each line of `.green-claude/decisions.md` that the audit reads as ACCEPTED SHALL end with `review by YYYY-MM-DD`, a day at most a year ahead; a date past SHALL be a note.
Enforced by: ED-4; `test/install.test.mjs` "DD-1, GA-3, ED-4…".

#### Scenario: an undated decision
- **WHEN** a decision is ACCEPTED with no review date
- **THEN** ED-4 fails
