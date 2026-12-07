## Why

Two modules lifted drafts, one merged through GitHub's auto-merge, and none owned what follows a merge. A cancelled run was read as red, a skipped check counted as passed, branches stayed after merges by the workflow token, issues the pull request closed stayed open, and nothing ran on the default branch after such a merge. One module now owns the lifecycle and reads everything again on each pass.

## What Changes

- New module `pr-lifecycle` (replaces `ready-on-green`): a workflow on `workflow_run` and `workflow_dispatch` runs `scripts/pr-lifecycle.mjs` from the default branch. It lifts a draft once the last run of every signal on its head is green, and merges it on the approval of a repository admin on that head who wrote none of it.
- After a merge it deletes the branch, closes the issues the pull request names and starts the push workflows again; a red run of those on the default branch opens one issue, the next green one closes it.
- An approval relay (`pr-lifecycle-approval.yml`, no permission) starts a pass when a review is submitted.
- Guard PL-1..5; settings in `scripts/pr-lifecycle.config.mjs`, where `eco-design` and `claude-review` add their signals.
- The merge gate's pattern and its copies hold the new scripts.

## Capabilities

### New Capabilities

- `pr-flow/pr-lifecycle`: the lifecycle of a pull request from its last push to its merge.

## Impact

`modules/pr-lifecycle` (new), fragments in `eco-design` and `claude-review`, the gate pattern in `auto-merge`, `claude-rework` and `weekly-digest`, prompts of two `ready-on-green` values, the kit's tests. The kit's root installs `pr-lifecycle` in place of `ready-on-green`.
