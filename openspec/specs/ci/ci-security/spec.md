# ci-security Specification

## Purpose
Every change is scanned in CI by one workflow, `.github/workflows/security.yml`, in two tiers, with scanners and actions pinned so that what runs is what was reviewed. Module `ci-security`.

## Requirements

### Requirement: An enforcing tier blocks merges
`security.yml` SHALL run, on every call, gitleaks over the full history with `.gitleaks.toml`, then `./scripts/security-checks.sh` without `--offline`; it SHALL have no `push` trigger of its own, CI calling it.
Enforced by: `test/engine.test.mjs` "every gitleaks scan…" (the config named) and "CI runs on every pull request…" (no push trigger); the rest is the workflow's structure, not tested.

#### Scenario: a secret in an old commit
- **WHEN** a commit anywhere in the history holds a secret gitleaks detects
- **THEN** the enforcing job fails

### Requirement: An advisory tier only logs
Semgrep, Trivy and a Syft SBOM SHALL run only when the workflow runs on its own (weekly schedule, manual dispatch), never when CI calls it; a scan's finding or error SHALL never fail the check (the scanner's status kept, Trivy's `--exit-code 0`, the SBOM job `continue-on-error`).
Enforced by: `test/engine.test.mjs` "security.yml: the advisory tier runs only on its own, and a finding never fails it".

#### Scenario: a Semgrep finding
- **WHEN** the advisory run finds an issue
- **THEN** it is in the log and the run stays green

#### Scenario: called from CI
- **WHEN** CI calls `security.yml`
- **THEN** the advisory jobs are skipped and the enforcing one runs

### Requirement: Every action is pinned to a commit
Every non-local `uses:` under `.github/` SHALL name a 40-character SHA or a sha256 digest (GA-1).
Enforced by: GA-1 (`scripts/guards.d/30-github-actions.sh`, grep only).

#### Scenario: a tag
- **WHEN** a workflow uses `actions/checkout@v4`
- **THEN** GA-1 fails

### Requirement: zizmor reports nothing on the workflows
zizmor at the pinned version SHALL report nothing on `.github/workflows/` at any severity (GA-2); it SHALL run only from an archive matching its pinned sha256, and SHALL fail in CI when it cannot run.
Enforced by: GA-2; `test/install.test.mjs` "ci-security: GA-2 runs zizmor only from an archive that matches its pinned sha256"; `test/engine.test.mjs` "ci-security: zizmor is pinned by sha256…", "ci-security: zizmor is installed and pinned nowhere but the GA-2 guard".

#### Scenario: tampered archive
- **WHEN** the downloaded zizmor archive does not match its sha256
- **THEN** GA-2 fails, on any machine

#### Scenario: offline laptop without a cached archive
- **WHEN** GA-2 runs with `--offline` and no cached archive
- **THEN** it skips; with `CI` set, it fails

### Requirement: Outside text cannot forge annotations
A workflow step that prints text it does not control SHALL turn workflow commands off around it with a random token, and back on before its own annotation, on the failure path too.
Enforced by: `test/engine.test.mjs` "steps that print outside text turn workflow commands off…".

#### Scenario: a report holding `::error::`
- **WHEN** a scanner report contains a line that looks like a workflow command
- **THEN** the runner prints it as text

### Requirement: Every ignored dependency has a dated freeze
Each `ignore` entry of `.github/dependabot.yml` SHALL have a freeze in `scripts/dependency-freezes.json` with a reason and a review date within the bound, and each freeze an ignore entry (DF-2); the register's reader SHALL refuse shapes it does not read (DF-1); a lapsed review date SHALL be a note.
Enforced by: DF-1 (`node --test scripts/dependency-freezes.test.mjs`), DF-2 (`scripts/guards.d/30-dependency-freezes.sh`).

#### Scenario: an ignore without a freeze
- **WHEN** `dependabot.yml` ignores a dependency that has no freeze
- **THEN** DF-2 fails

#### Scenario: a freeze past its date
- **WHEN** a freeze's review date has passed
- **THEN** the gate prints a note and stays green

### Requirement: Scanners run only from a pinned archive
gitleaks, Trivy and Syft SHALL be installed by `scripts/fetch-pinned-release.sh` from a release archive checked against a sha256 written in the step's `env:`, and the script SHALL refuse an archive that does not match.
Enforced by: the script's refusal, with zizmor (`test/install.test.mjs` "ci-security: GA-2 runs zizmor only from an archive…"); the three steps are the workflow's structure, not tested.

#### Scenario: a replaced archive
- **WHEN** the downloaded archive does not match its pinned sha256
- **THEN** the script fails and the scanner does not run

### Requirement: The Dependabot file it ships keeps the Actions pins current
The seed `.github/dependabot.yml` SHALL watch `github-actions` at `/` weekly with a cooldown, patch and minor in separate groups, no `allow:`, and the modules' groups first; each module's group SHALL name its actions, no wildcard. What the project adds to its seed is its own.
Enforced by: `test/engine.test.mjs` "the dependabot.yml the kit ships watches the Actions pins…".

#### Scenario: one group for patch and minor
- **WHEN** the shipped file puts patch and minor updates in one group
- **THEN** the engine test fails

### Requirement: Every zizmor triage decision is dated
Each item of an `ignore:` list, and each `disable: true`, of the zizmor config SHALL end its line with a comment ending `review by YYYY-MM-DD`, a day at most a year ahead; an `ignore:` flow list SHALL fail. A date past SHALL be a note.
Enforced by: GA-3; `test/install.test.mjs` "DD-1, GA-3, ED-4…".

#### Scenario: an ignore with its reason above and no date
- **WHEN** an `ignore:` item has no review date on its line
- **THEN** GA-3 fails
