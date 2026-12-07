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
`eco-design.yml` SHALL keep `pull_request` and `workflow_dispatch` as its only triggers, `contents: read` as its one permission under `permissions: {}`, read no secret and keep no credential in its checkout (ED-3).
Enforced by: ED-3; the guard code rejects a broken workflow, no test breaks it.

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
A draft labelled `session-active` SHALL NOT be audited on each push; the audit SHALL run once when that label comes off or the draft is marked ready, and taking another label off SHALL run nothing.
Enforced by: ED-3 pins the triggers and permissions only; the skip condition is neither pinned nor tested.

#### Scenario: push to a held draft
- **WHEN** a session pushes to a draft labelled `session-active`
- **THEN** the audit job is skipped
