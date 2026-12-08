# security-review Specification

## Purpose
A diff that changes what runs is read for security by an agent that did not write it, and Claude Code plugins are used only at a reviewed commit. Module `security-review`.

## Requirements

### Requirement: A fresh-context security pass for tier 2 and 3
A diff of tier 2 or 3 SHALL get a `security-reviewer` pass (Opus, read-only, its Bash held by the allowlist) before the built-in passes, and a tier-3 diff also `/project-security-review`; kit files identical to their recorded hash SHALL be out of scope.
Enforced by: AG-1 for the agent's hook; the pass itself is a convention (`CLAUDE.md` § Before pushing), recorded in the review record (RR-2), not tested.

#### Scenario: a workflow change
- **WHEN** a diff changes a workflow
- **THEN** the record names the `security-reviewer` pass, or the owner's derogation for it

### Requirement: Plugins are used only at a reviewed commit
Every plugin marked `retained` in `scripts/reviewed-plugins.json` SHALL be installed at the commit recorded as installed and no `rejected` plugin installed (PL-1, local only); a record without a commit SHALL count as a mismatch; without Claude Code's plugin registry PL-1 skips.
Enforced by: PL-1 (`scripts/guards.d/25-plugin-pins.sh`); `node --test scripts/plugin-pins.test.mjs`.

#### Scenario: plugin updated past its review
- **WHEN** a retained plugin is installed at another commit than the one recorded
- **THEN** PL-1 fails
