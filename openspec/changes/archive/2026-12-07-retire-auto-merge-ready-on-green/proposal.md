## Why

`pr-lifecycle` lifts drafts on the last run of every signal, merges on a repository admin's approval and, once turned on, carries the unattended merge of Dependabot bumps and named paths. The release before this one shipped it as the replacement of `auto-merge` and `ready-on-green`, while both were still shipped, so that a project's `update` could take their sections out. Two modules that lift or merge beside the one that does both are now only a way to install a conflict.

## What Changes

- **BREAKING** `auto-merge` and `ready-on-green` are retired: their directories are gone, `kit.json` keeps a tombstone for each (`since`, `reason`, `replacedBy: pr-lifecycle`), and a project's next `update` swaps them for `pr-lifecycle`, with the unattended lane off. Their guard numbers (40, 41) are not reused.
- The kit's tests read the gate pattern from `pr-lifecycle` instead of `auto-merge`; the weekly digest no longer reads a gate, a test hold or Dependabot reasons from `auto-merge.yml`, and keeps its own patterns.
- The README quickstart and the `harness-init` skill install `pr-lifecycle` with the CI skeleton.

## Capabilities

### Modified Capabilities

- `pr-flow/auto-merge`: removed.
- `pr-flow/ready-on-green`: removed.
- `pr-flow/weekly-digest`: without `pr-lifecycle`, a green pull request waits for a merge, naming no workflow.
- `sessions/claude-ci`: the scenario names `pr-lifecycle` instead of `auto-merge`.

## Impact

`modules/auto-merge`, `modules/ready-on-green` (deleted), `kit.json`, `modules/weekly-digest` (script, self-test, guard comment, page), comments and pages of `ci-security`, `ci-workflow`, `claude-ci`, `claude-review`, `pr-lifecycle`, the kit's tests, README, `skills/harness-init`. A major release.
