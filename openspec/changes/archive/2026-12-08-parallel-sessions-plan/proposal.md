## Why

Sessions working in parallel found their overlaps at the merge. A branch cut a minute ago changes nothing, so the report saw no file in common with any other branch until both had committed; and work reviewed before its pull request opened could wait for hours while the default branch moved under it, with no setting left that required an up-to-date branch.

## What Changes

- `./scripts/parallel-sessions.sh --plan <path>` (repeatable; a path ending in `/` is a directory) names, for each other branch compared, its files under those paths that this branch does not change yet. `--plan` with `--check` is a usage error: the gate has no plan.
- The skill's first step runs the report with the paths the task will change and tells the user which branches hold them, before the first change.
- The step before a pull request is the last one, after the reviews: catch up with the default branch, rerun the checks, and review again what catching up moved.

## Impact

`modules/parallel-sessions` (script, skill, convention page) and their root copies, `CLAUDE.md`, `test/install.test.mjs`, the `sessions/parallel-sessions` spec.
