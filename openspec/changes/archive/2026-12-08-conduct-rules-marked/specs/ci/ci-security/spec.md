## MODIFIED Requirements

### Requirement: An advisory tier only logs
Semgrep, Trivy and a Syft SBOM SHALL run only when the workflow runs on its own (weekly schedule, manual dispatch), never when CI calls it; a scan's finding or error SHALL never fail the check (the scanner's status kept, Trivy's `--exit-code 0`, the SBOM job `continue-on-error`).
Enforced by: `test/engine.test.mjs` "security.yml: the advisory tier runs only on its own, and a finding never fails it".

#### Scenario: a Semgrep finding
- **WHEN** the advisory run finds an issue
- **THEN** it is in the log and the run stays green

#### Scenario: called from CI
- **WHEN** CI calls `security.yml`
- **THEN** the advisory jobs are skipped and the enforcing one runs
