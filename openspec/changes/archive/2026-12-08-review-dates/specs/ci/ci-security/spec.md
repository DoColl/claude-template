## ADDED Requirements

### Requirement: Every zizmor triage decision is dated
Each item of an `ignore:` list, and each `disable: true`, of the zizmor config SHALL end its line with a comment ending `review by YYYY-MM-DD`, a day at most a year ahead; an `ignore:` flow list SHALL fail. A date past SHALL be a note.
Enforced by: GA-3; `test/install.test.mjs` "DD-1, GA-3, ED-4…".

#### Scenario: an ignore with its reason above and no date
- **WHEN** an `ignore:` item has no review date on its line
- **THEN** GA-3 fails
