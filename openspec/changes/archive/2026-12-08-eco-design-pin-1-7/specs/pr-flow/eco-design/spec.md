## ADDED Requirements

### Requirement: A finding keeps its file whatever form the audit gives it
When the audit gives a finding's file as `path:line` and `path` is a file it audited, the script SHALL take `path` as the file and `line` as its line, so that a finding the file already had is not reported as new because lines moved.
Enforced by: ED-2 (`scripts/eco-design-audit.test.mjs`: "a file given as path:line is that file at that line…").

#### Scenario: a finding moved down the file
- **WHEN** a change moves a finding the file had to another line, and the audit gives the file as `path:line`
- **THEN** the finding is not reported as new
