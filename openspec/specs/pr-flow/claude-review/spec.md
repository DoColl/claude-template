# claude-review Specification

## Purpose
Every code pull request is reviewed by Claude against `CLAUDE.md` once its CI is green, read-only, from the default branch's tree; anything but a pass holds it for a human. Module `claude-review`.

## Requirements

### Requirement: The review runs after CI and holds on anything but a pass
`claude-review.yml` SHALL start from the end of CI (`workflow_run`), never from a pull request, review read-only from the default branch's tree, and fail the run on any verdict other than a pass; fork and Dependabot pull requests SHALL be skipped.
Enforced by: CR-1 (the file is the reviewed one), CR-3 (broken copies: started by the pull request, Bash allowed, forks let in…); `test/engine.test.mjs` "CI runs on every pull request…" (the `workflow_run` trigger).

#### Scenario: review blocks
- **WHEN** the review returns blocking findings
- **THEN** the run fails and the pull request waits for a human

### Requirement: The workflow is the reviewed file
`claude-review.yml` SHALL be byte for byte the reviewed file, pins and the CI workflow's name aside; a deliberate change SHALL update the digest in the guard in the same pull request (CR-1).
Enforced by: CR-1; CR-3 (a pin bump and another CI name stay green).

#### Scenario: Bash made available
- **WHEN** the workflow gains `Bash` in its allowed tools
- **THEN** CR-1 fails

### Requirement: Only the review workflows reach Claude
`claude-review.yml` SHALL be the only workflow that names a Claude secret or action (with `claude.yml` or `claude-rework.yml` only when their guard is present), no workflow SHALL read all the secrets, and it SHALL have a top-level `permissions: {}` (CR-2).
Enforced by: CR-2; CR-3.

#### Scenario: a third Claude workflow
- **WHEN** a `claude-triage.yml` names a Claude action
- **THEN** CR-2 fails

#### Scenario: a name that globs to the review file
- **WHEN** a workflow named `claud[e].yml` names the Claude token secret
- **THEN** CR-2 fails

### Requirement: A review of any length is posted
The review job SHALL read the verdict from the action's execution file, never through an environment variable, and bound it to 56 kB before passing it on: long fields cut, then the last findings dropped, which the comment counts. The verdict SHALL never change, and one the job cannot read SHALL be a hold.
Enforced by: `test/install.test.mjs` "claude-review bounds a verdict of any length, keeps the verdict, posts it and holds on anything but a pass"; CR-1.

#### Scenario: a review of 300 KB
- **WHEN** the review returns a hold with 300 KB of findings
- **THEN** the comment posts the hold with the first findings and the number of the others, and the run fails

#### Scenario: no result in the execution file
- **WHEN** the execution file holds no result message
- **THEN** the review job fails and the pull request is held
