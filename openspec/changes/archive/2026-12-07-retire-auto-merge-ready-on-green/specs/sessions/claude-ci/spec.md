## MODIFIED Requirements

### Requirement: The workflow is the reviewed file
`claude.yml` SHALL be byte for byte the reviewed file, pins aside; a deliberate change SHALL update the digest in the guard in the same pull request (CC-3).
Enforced by: CC-3; CC-4 (a pin bump stays green).

#### Scenario: trigger widened
- **WHEN** `claude.yml` gains a `pull_request` trigger
- **THEN** CC-3 fails until the digest is updated in the guard (with `pr-lifecycle`, neither merges without an approval)
