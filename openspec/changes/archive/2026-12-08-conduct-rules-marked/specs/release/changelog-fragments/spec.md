## MODIFIED Requirements

### Requirement: The version is never edited by hand in a pull request
A pull request other than a release SHALL leave `kit.json`, `package.json`, the version in `.claude/harness.json` and CHANGELOG.md alone; that the three agree is `engine/install`'s.
Enforced by: convention — a rule of `CLAUDE.md`, read in review; at the kit's root `pr-lifecycle` leaves a pull request that changes `kit.json` to a merge by hand (`MANUAL_MERGE_RE`).

#### Scenario: a version bumped in a feature pull request
- **WHEN** a pull request other than a release changes `kit.json`
- **THEN** the review asks for a changelog fragment instead
