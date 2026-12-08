## MODIFIED Requirements

### Requirement: Pre-commit scans the staged changes for secrets
`pre-commit` SHALL scan the staged changes with gitleaks, with the repository's `.gitleaks.toml` and redacted output, and refuse the commit on a finding; without gitleaks it SHALL refuse the commit and say how to install it or turn the hooks off.
Enforced by: `test/install.test.mjs` "git-hooks: pre-commit scans the staged changes with the repository's gitleaks config, and refuses on a finding" (a stand-in gitleaks).

#### Scenario: a key staged
- **WHEN** a staged file holds a secret gitleaks detects
- **THEN** the commit is refused

#### Scenario: gitleaks missing
- **WHEN** gitleaks is not on PATH
- **THEN** the commit is refused with "pre-commit: gitleaks not found"
