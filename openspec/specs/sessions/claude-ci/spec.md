# claude-ci Specification

## Purpose
A CI workflow answers `@claude` on a plain issue of a private repository, and on nothing else, with the job token as its only GitHub credential. Module `claude-ci`.

## Requirements

### Requirement: Workflows start with no permission
Every workflow SHALL have a top-level `permissions: {}` (CC-1).
Enforced by: CC-1 (`scripts/guards.d/44-claude-ci.sh`); CC-4 (its table of broken copies).

#### Scenario: permissions missing
- **WHEN** a workflow has no top-level `permissions`
- **THEN** CC-1 fails

### Requirement: Only the reviewed workflow reaches Claude
`claude.yml` SHALL be the only workflow that names a Claude secret or action (`claude-review.yml` and `claude-rework.yml` excepted when their guards are present), and no workflow SHALL read all the secrets (CC-2).
Enforced by: CC-2; CC-4.

#### Scenario: secrets inherited
- **WHEN** a workflow passes `secrets: inherit`
- **THEN** CC-2 fails

### Requirement: The workflow is the reviewed file
`claude.yml` SHALL be byte for byte the reviewed file, pins aside; a deliberate change SHALL update the digest in the guard in the same pull request (CC-3).
Enforced by: CC-3; CC-4 (a pin bump stays green).

#### Scenario: trigger widened
- **WHEN** `claude.yml` gains a `pull_request` trigger
- **THEN** CC-3 fails until the digest is updated in the guard (with `auto-merge`, both are held from an unattended merge)

### Requirement: The checks can fail
The guard SHALL run a table of broken copies that must all go red, a pin bump that must stay green, and check that the session's pre-push hook refuses every ref but `claude/issue-*` (CC-4).
Enforced by: CC-4.

#### Scenario: push to main from the CI session
- **WHEN** the CI session tries to push to `main`
- **THEN** its pre-push hook refuses it
