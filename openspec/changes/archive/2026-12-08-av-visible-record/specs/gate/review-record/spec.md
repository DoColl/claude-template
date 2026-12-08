## MODIFIED Requirements

### Requirement: A skipped required pass needs the owner's dated derogation
The record SHALL be the last section, in plain ASCII text with no markup (the em and en dashes allowed); a pass written `- <pass>: not run` SHALL be covered by `Derogation: <pass> — <reason> — review by YYYY-MM-DD` naming the same pass, unless written `- <pass>: not run — not required: <why>`; any other skip wording, a list item whose status only says no, or skip words above the record, SHALL be reported (RR-2). A past review date SHALL be a note only.
Enforced by: RR-2; same test.

#### Scenario: derogation for another pass
- **WHEN** `/security-review` is marked not run and the only derogation names the device run
- **THEN** RR-2 reports an uncovered skip

#### Scenario: not required
- **WHEN** a line reads `- /code-review: not run — not required: no script logic`
- **THEN** RR-2 accepts it

#### Scenario: a status that only says no
- **WHEN** a line reads `- /security-review: no`
- **THEN** RR-2 reports a skipped pass

## ADDED Requirements

### Requirement: The record is given to another guard only as the owner sees it
With `RR_SECTION=print`, the guard SHALL print the lines after the record's heading and exit 0 only when the description shows one `## Review record` heading, nothing is left open above it, no skip words stand above it and the record is plain text; otherwise it SHALL print nothing and exit non-zero.
Enforced by: RR-1, RR-2; `test/install.test.mjs` "RR-1..2: a pull request description without a current review record…", "AV-1..2: a change to the client app needs a current device run…".

#### Scenario: a comment in the record
- **WHEN** the record holds an HTML comment
- **THEN** nothing is printed and the exit status is non-zero
