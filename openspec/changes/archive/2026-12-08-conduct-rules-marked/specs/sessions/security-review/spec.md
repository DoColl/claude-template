## MODIFIED Requirements

### Requirement: A fresh-context security pass for tier 2 and 3
A diff of tier 2 or 3 SHALL get a `security-reviewer` pass (Opus, read-only, its Bash held by the allowlist) before the built-in passes, and a tier-3 diff also `/project-security-review`; kit files identical to their recorded hash SHALL be out of scope.
Enforced by: AG-1 for the agent's hook; the pass itself is a convention (`CLAUDE.md` § Before pushing), recorded in the review record (RR-2), not tested.

#### Scenario: a workflow change
- **WHEN** a diff changes a workflow
- **THEN** the record names the `security-reviewer` pass, or the owner's derogation for it
