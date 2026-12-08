## ADDED Requirements

### Requirement: A review pass that only says no is a skipped pass
A list item that names a review pass as a slash command and whose status only says no (`no`, `n/a`, `pending`, `not done`, `skip`, `todo`, `-`) SHALL count as a skipped pass of that name, which a derogation for it covers (RR-2).
Enforced by: RR-2; `test/install.test.mjs` "RR-1..2: a pull request description without a current review record…".

#### Scenario: a status that only says no
- **WHEN** a line reads `- /security-review: no` and no derogation names the pass
- **THEN** RR-2 reports a skipped pass

### Requirement: The record is given to another guard only as the owner sees it
With `--print-section`, the guard SHALL print the lines after the record's heading and exit 0 only when the description shows one `## Review record` heading, nothing is left open above it and the record is plain text; otherwise it SHALL print nothing and exit non-zero.
Enforced by: RR-1, RR-2; `test/install.test.mjs` "RR-1..2: a pull request description without a current review record…", "AV-1..2: a change to the client app needs a current device run…".

#### Scenario: a comment in the record
- **WHEN** the record holds an HTML comment
- **THEN** nothing is printed and the exit status is non-zero
