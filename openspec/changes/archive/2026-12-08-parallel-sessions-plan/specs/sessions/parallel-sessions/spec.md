## ADDED Requirements

### Requirement: A plan is compared before the first change
With `--plan <path>`, repeated, the report SHALL name for each other branch it compares every one of its files under those paths (files or directories) that this branch does not change yet, past the first ten pushed branches too, evaluate no path, and refuse `--plan` with `--check`.
Enforced by: `test/install.test.mjs` "parallel-sessions: --plan names the other branches' files this branch is about to change, before it holds any".

#### Scenario: a fresh branch and a pushed one
- **WHEN** a branch that changes nothing yet plans a directory another pushed branch changes
- **THEN** the report names that branch's files under the directory

### Requirement: Overlaps are raised at the start, the catch-up comes last
A session SHALL run the report with the paths it will change before its first change and tell the user which branches hold them; and, as the last step before its pull request, after the reviews, catch up with the default branch, rerun the checks and review again what catching up moved.
Enforced by: convention — the `parallel-sessions` skill § 1 and § 3, read in review.

#### Scenario: a branch reviewed while the default branch moved
- **WHEN** the default branch moved after the reviews and before the pull request
- **THEN** the session catches up, reruns the checks, then opens the pull request
