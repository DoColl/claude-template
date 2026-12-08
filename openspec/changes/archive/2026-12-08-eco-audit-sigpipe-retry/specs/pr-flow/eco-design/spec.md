## ADDED Requirements

### Requirement: An audit killed by SIGPIPE runs once more
When `eco-audit.sh` exits 141 (SIGPIPE), the audit SHALL run the same files once more and log it; a second 141, or any other non-zero status, SHALL fail the check as an audit that did not run.
Enforced by: ED-2 (`scripts/eco-design-audit.test.mjs`: "an audit killed by SIGPIPE runs once more…").

#### Scenario: a single SIGPIPE
- **WHEN** `eco-audit.sh` exits 141 once, then succeeds
- **THEN** the check reports the findings of the second run

#### Scenario: SIGPIPE twice
- **WHEN** `eco-audit.sh` exits 141 twice on the same files
- **THEN** the check fails, with no third run
