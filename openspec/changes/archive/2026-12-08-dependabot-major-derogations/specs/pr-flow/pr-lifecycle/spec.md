## MODIFIED Requirements

### Requirement: A Dependabot bump merges unattended only on its versions
The lane SHALL take a Dependabot patch or minor, commits signed by GitHub, each trailer entry paired with its versions; a major, direct or indirect, only where a dated derogation releases it. A pre-release, a bad version, an Action's minor or an unpaired entry SHALL hold. With the lane on, `dependabot.yml` SHALL set no `allow` (PL-6).
Enforced by: PL-3 (self-test "Dependabot: patch and minor merge…", "bumpLevel…"); PL-6.

#### Scenario: a direct major
- **WHEN** Dependabot bumps a direct dependency from 17.4.2 to 18.0.9 and no derogation names it
- **THEN** it waits for an approval

#### Scenario: an indirect major, default settings
- **WHEN** Dependabot bumps an indirect dependency across a major and `scripts/dependabot-majors.json` is as shipped
- **THEN** it waits for an approval

## ADDED Requirements

### Requirement: A dated derogation releases a Dependabot major
A derogation in `scripts/dependabot-majors.json` SHALL release its package's majors in its ecosystem when every changed path is under its directory, none under `.github/`, until its `review_by` day, at most a year ahead; past it, nothing, noted only. A malformed file SHALL fail PL-7 and release nothing. The merge gate SHALL hold the file.
Enforced by: PL-3 (self-test "a derogation releases…", "PL-7: the derogations…"); PL-7; engine "the merge gate and the rework hold…".

#### Scenario: a lapsed derogation
- **WHEN** a derogation names the package and its `review_by` day has passed
- **THEN** the major waits for an approval, PL-7 notes it and the gate stays green

#### Scenario: a path outside the derogation's directory
- **WHEN** the derogation is for `/api` and the bump also changes `web/package.json`
- **THEN** the major waits for an approval

#### Scenario: a pull request that adds a derogation
- **WHEN** a pull request changes `scripts/dependabot-majors.json`
- **THEN** the lane never merges it without an approval
