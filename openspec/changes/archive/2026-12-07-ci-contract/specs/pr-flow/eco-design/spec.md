## MODIFIED Requirements

### Requirement: A draft a session works on is audited once
A draft labelled `session-active` SHALL NOT be audited on each push, and a held run SHALL take a concurrency group of its own; the audit SHALL run once when that label comes off or the draft is marked ready. Only drafts SHALL be held: any other event on a ready pull request SHALL audit.
Enforced by: `test/install.test.mjs` "CI contract: a held run skips every job in a group of its own…"; ED-3 pins the triggers and permissions.

#### Scenario: push to a held draft
- **WHEN** a session pushes to a draft labelled `session-active`
- **THEN** the audit job is skipped

#### Scenario: another label off a ready pull request
- **WHEN** a label is taken off a pull request that is not a draft
- **THEN** the audit runs
