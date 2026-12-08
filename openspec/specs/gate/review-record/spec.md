# review-record Specification

## Purpose
A pull request says, in its description, which review passes ran on which head, and a required pass is skipped only by the owner. Module `core`; advisory until `REVIEW_RECORD=enforce`.

## Requirements

### Requirement: The description names the head it reviewed
The guard SHALL note (under `REVIEW_RECORD=enforce`, fail) a description without exactly one visible `## Review record` heading, or whose record does not name a prefix of seven or more hexadecimal characters of the current head (RR-1); it SHALL skip outside a pull request run (neither `PR_BODY_FILE` nor `PR_HEAD_SHA` set).
Enforced by: RR-1; `test/install.test.mjs` "RR-1..2: a pull request description…".

#### Scenario: head moved
- **WHEN** the record names an earlier commit than the pull request's head
- **THEN** RR-1 reports it

#### Scenario: look-alike heading
- **WHEN** a second heading reads `## Review  record` or hides behind markup
- **THEN** RR-1 reports it

### Requirement: Broken inputs always fail
The guard SHALL fail, whatever `REVIEW_RECORD` says, when `PR_BODY_FILE` names a missing file or `PR_HEAD_SHA` is not hexadecimal.
Enforced by: RR-1; same test.

#### Scenario: head that is not a commit
- **WHEN** `PR_HEAD_SHA` holds a non-hexadecimal value
- **THEN** the gate fails, advisory mode or not

### Requirement: A skipped required pass needs the owner's dated derogation
The record SHALL be the last section, in plain ASCII text with no markup (the em and en dashes allowed); a pass written `- <pass>: not run` SHALL be covered by `Derogation: <pass> — <reason> — review by YYYY-MM-DD` naming the same pass, unless written `- <pass>: not run — not required: <why>`; any other skip wording, or skip words above the record, SHALL be reported (RR-2). A past review date SHALL be a note only.
Enforced by: RR-2; same test.

#### Scenario: derogation for another pass
- **WHEN** `/security-review` is marked not run and the only derogation names the device run
- **THEN** RR-2 reports an uncovered skip

#### Scenario: not required
- **WHEN** a line reads `- /code-review: not run — not required: no script logic`
- **THEN** RR-2 accepts it

### Requirement: A clone that cannot start the security review is noted
Outside GitHub Actions, the guard SHALL note a clone with an `origin` remote whose `origin/HEAD` does not resolve to a commit (RR-3), and never fail on it.
Enforced by: RR-3; `test/install.test.mjs` "RR-3: a clone without origin/HEAD is noted outside GitHub Actions, never failed".

#### Scenario: fresh container clone
- **WHEN** a clone has `origin` but no `origin/HEAD`
- **THEN** the gate prints a note and stays green, under `enforce` too

### Requirement: A review pass a module adds names its tiers
A review pass a module inserts into "Before pushing" SHALL name the tiers it applies to, and the slot SHALL keep the list of passes whole.
Enforced by: `test/engine.test.mjs` "a review pass added to…".

#### Scenario: a pass with no tier
- **WHEN** a module's fragment adds a pass without naming its tiers
- **THEN** the engine test fails

### Requirement: The record is given to another guard only as the owner sees it
With `--print-section`, the guard SHALL print the lines after the record's heading and exit 0 only when the description shows one `## Review record` heading, nothing is left open above it and the record is plain text; otherwise it SHALL print nothing and exit non-zero.
Enforced by: RR-1, RR-2; `test/install.test.mjs` "RR-1..2: a pull request description without a current review record…", "AV-1..2: a change to the client app needs a current device run…".

#### Scenario: a comment in the record
- **WHEN** the record holds an HTML comment
- **THEN** nothing is printed and the exit status is non-zero

### Requirement: A review pass that only says no is a skipped pass
A list item that names a review pass as a slash command and whose status only says no (`no`, `n/a`, `pending`, `not done`, `skip`, `todo`, `-`) SHALL count as a skipped pass of that name, which a derogation for it covers (RR-2).
Enforced by: RR-2; `test/install.test.mjs` "RR-1..2: a pull request description without a current review record…".

#### Scenario: a status that only says no
- **WHEN** a line reads `- /security-review: no` and no derogation names the pass
- **THEN** RR-2 reports a skipped pass
