## ADDED Requirements

### Requirement: A derogation names its follow-up issue
Each derogation in `scripts/dependabot-majors.json` SHALL name its follow-up, `issue`, the number of an issue of the repository; PL-7 SHALL fail a derogation without a positive whole number there.
Enforced by: PL-7 (self-test "PL-7: the derogations file is read whole…"); `test/install.test.mjs` "pr-lifecycle: broken copies of its workflows…".

#### Scenario: a derogation with no follow-up
- **WHEN** a derogation has no `issue` number
- **THEN** PL-7 fails
