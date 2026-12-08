# eco-design Specification

## Purpose
Every pull request is audited against the green-claude eco-design rules at a pinned commit; a finding is a candidate, fixed or recorded as a decision. Module `eco-design`.

## Requirements

### Requirement: The audit is pinned and configured strictly
`scripts/eco-design.config.json` SHALL name a repository `owner/name`, a full 40-character commit and a `fail_on` among none, low, medium and high (ED-1); the audit script's tests SHALL pass (ED-2).
Enforced by: ED-1, ED-2 (`node --test scripts/eco-design-audit.test.mjs`); the guard code rejects a bad config, no test breaks it.

#### Scenario: a branch name as pin
- **WHEN** the config names `main` instead of a commit
- **THEN** ED-1 fails

### Requirement: The workflow cannot reach secrets
`eco-design.yml` SHALL keep `pull_request` and `workflow_dispatch` as its only triggers, `contents: read` as its one permission under `permissions: {}`, name no `secrets.` context and keep no credential in its checkout (ED-3).
Enforced by: ED-3; the guard code rejects a broken workflow, no test breaks it; `github.token` is not looked for.

#### Scenario: a pull_request_target trigger
- **WHEN** the workflow gains `pull_request_target`
- **THEN** ED-3 fails

### Requirement: Findings are reported, not silently dropped
The audit SHALL report the findings a pull request adds as annotations and a job summary, with outside text unable to forge annotations, and fail only past the `fail_on` level; a finding SHALL be fixed or recorded in `.green-claude/decisions.md` with its reason.
Enforced by: ED-2 (`scripts/eco-design-audit.test.mjs`: `fail_on`, new versus old findings, what a file holds cannot become a workflow command); the decision file is read in review, not checked.

#### Scenario: fail_on none
- **WHEN** findings are found and `fail_on` is none
- **THEN** they are annotated and the check stays green

### Requirement: A draft a session works on is audited once
A draft labelled `session-active` SHALL NOT be audited on each push, and a held run SHALL take a concurrency group of its own; the audit SHALL run once when that label comes off or the draft is marked ready. Only drafts SHALL be held: any other event on a ready pull request SHALL audit.
Enforced by: `test/install.test.mjs` "CI contract: a held run skips every job in a group of its own…"; ED-3 pins the triggers and permissions.

#### Scenario: push to a held draft
- **WHEN** a session pushes to a draft labelled `session-active`
- **THEN** the audit job is skipped

#### Scenario: another label off a ready pull request
- **WHEN** a label is taken off a pull request that is not a draft
- **THEN** the audit runs

### Requirement: Every eco-design decision is dated
Each line of `.green-claude/decisions.md` that the audit reads as ACCEPTED SHALL end with `review by YYYY-MM-DD`, a day at most a year ahead; a date past SHALL be a note.
Enforced by: ED-4; `test/install.test.mjs` "DD-1, GA-3, ED-4…".

#### Scenario: an undated decision
- **WHEN** a decision is ACCEPTED with no review date
- **THEN** ED-4 fails

### Requirement: An audit killed by SIGPIPE runs once more
When `eco-audit.sh` exits 141 (SIGPIPE), the audit SHALL run the same files once more and log it; a second 141, or any other non-zero status, SHALL fail the check as an audit that did not run.
Enforced by: ED-2 (`scripts/eco-design-audit.test.mjs`: "an audit killed by SIGPIPE runs once more…").

#### Scenario: a single SIGPIPE
- **WHEN** `eco-audit.sh` exits 141 once, then succeeds
- **THEN** the check reports the findings of the second run

#### Scenario: SIGPIPE twice
- **WHEN** `eco-audit.sh` exits 141 twice on the same files
- **THEN** the check fails, with no third run

### Requirement: A finding keeps its file whatever form the audit gives it
When the audit gives a finding's file as `path:line` and `path` is a file it audited, the script SHALL take `path` as the file and `line` as its line, so that a finding the file already had is not reported as new because lines moved.
Enforced by: ED-2 (`scripts/eco-design-audit.test.mjs`: "a file given as path:line is that file at that line…").

#### Scenario: a finding moved down the file
- **WHEN** a change moves a finding the file had to another line, and the audit gives the file as `path:line`
- **THEN** the finding is not reported as new
