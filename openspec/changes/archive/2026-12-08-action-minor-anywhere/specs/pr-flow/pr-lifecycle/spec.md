## MODIFIED Requirements

### Requirement: The unattended lane takes only what the project names
Once turned on, the lane SHALL merge with no approval a Dependabot pull request, or one whose every file matches `unattended.paths`, judged on the range from the default branch's tip, once a signal ran green and never with rebase; never a path the gate holds, `PROJECT_GATE_RE` names or an `action.yml`/`.yaml` anywhere, nor a CI Claude branch.
Enforced by: PL-3 (self-test "the lane: what it takes…", "decide: the lane merges…"); engine "the merge gate and the rework hold every file…".

#### Scenario: a documentation change that also edits CLAUDE.md
- **WHEN** every other file matches `unattended.paths`
- **THEN** nothing merges without an approval

#### Scenario: an action.yml under unattended.paths
- **WHEN** a pull request changes `docs/action.yml` and `unattended.paths` names `docs/**`
- **THEN** nothing merges without an approval

### Requirement: A Dependabot bump merges unattended only on its versions
The lane SHALL take a Dependabot patch or minor, commits signed by GitHub, each trailer entry paired with its versions; a major, direct or indirect, only where a dated derogation releases it. A pre-release, a bad version, an unpaired entry or an Action's minor, wherever its `action.yml`/`.yaml` sits or on a `github_actions` branch, SHALL hold. With the lane on, `dependabot.yml` SHALL set no `allow` (PL-6).
Enforced by: PL-3 (self-test "Dependabot: patch and minor merge…", "bumpLevel…"); PL-6.

#### Scenario: a direct major
- **WHEN** Dependabot bumps a direct dependency from 17.4.2 to 18.0.9 and no derogation names it
- **THEN** it waits for an approval

#### Scenario: an indirect major, default settings
- **WHEN** Dependabot bumps an indirect dependency across a major and `scripts/dependabot-majors.json` is as shipped
- **THEN** it waits for an approval

#### Scenario: an Action's minor outside .github/
- **WHEN** Dependabot bumps an Action by a minor in `tools/deploy/action.yml`
- **THEN** it waits for an approval
