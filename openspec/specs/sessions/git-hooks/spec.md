# git-hooks Specification

## Purpose
Two opt-in local checks catch what CI would refuse before it leaves the machine. Module `git-hooks`.

## Requirements

### Requirement: Pre-push runs the gate offline
With `core.hooksPath` set to `.githooks`, `pre-push` SHALL run the gate with `--offline` and block the push when it fails; a push that only deletes refs SHALL skip the gate.
Enforced by: `test/install.test.mjs` "git-hooks: pre-push blocks on a red gate and lets a deletion through".

#### Scenario: red gate
- **WHEN** a guard fails and the user pushes
- **THEN** the push is refused with "pre-push: the gate failed"

#### Scenario: deleting a branch
- **WHEN** the push only deletes a remote branch
- **THEN** the gate does not run and the push goes through

### Requirement: Pre-commit scans the staged changes for secrets
`pre-commit` SHALL scan the staged changes with gitleaks, with the repository's `.gitleaks.toml` and redacted output, and refuse the commit on a finding; without gitleaks it SHALL refuse the commit and say how to install it or turn the hooks off.
Enforced by: `test/install.test.mjs` "git-hooks: pre-commit scans the staged changes with the repository's gitleaks config, and refuses on a finding" (a stand-in gitleaks).

#### Scenario: a key staged
- **WHEN** a staged file holds a secret gitleaks detects
- **THEN** the commit is refused

#### Scenario: gitleaks missing
- **WHEN** gitleaks is not on PATH
- **THEN** the commit is refused with "pre-commit: gitleaks not found"

### Requirement: The hooks act on their own repository
`pre-push` SHALL run the gate, which drops an inherited `GIT_DIR` and git's other local variables (`gate/local-gate`), so that a push from a linked worktree writes to no other repository.
Enforced by: `test/install.test.mjs` "git-hooks, core: the gate never writes to the repository through an inherited GIT_DIR".

#### Scenario: push from a linked worktree
- **WHEN** `pre-push` runs from a linked worktree, where git exports `GIT_DIR`
- **THEN** the guards' scratch repositories leave the real one unchanged
