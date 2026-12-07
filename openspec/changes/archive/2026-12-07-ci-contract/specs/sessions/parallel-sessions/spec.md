## MODIFIED Requirements

### Requirement: A draft still being worked on is held
Where CI follows the CI contract of `ci/ci-workflow` (the kit's own CI does), every job SHALL be held while a draft carries the `session-active` label, and SHALL run once the label comes off; the label is removed only when the session's work ends.
Enforced by: `test/install.test.mjs` "CI: every job is held while a draft is labelled session-active…" and `test/install.test.mjs` "CI contract: a held run skips every job in a group of its own…"; in a project, CW-4 of `ci-workflow`.

#### Scenario: label removed
- **WHEN** a session removes `session-active` from its draft
- **THEN** CI runs once on the head
