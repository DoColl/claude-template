bump: minor

- `ready-on-green`: the draft comes off only once every check run on the head commit has ended green, not at CI's end alone. Code owners are asked for a review when a draft comes off, and another workflow of the pull request could still be running then. A check still running is waited for, ten minutes at most; a red one keeps the draft. New check RG-6.
- `ready-on-green`: a new installation value, `MERGE_ON_APPROVAL` (`off` as shipped; `merge`, `squash` or `rebase`). Once it lifts a draft, the workflow turns on GitHub's own auto-merge, pinned to the validated head, so that the pull request merges when a person approves it and its required checks pass. Only where the default branch's ruleset requires an approval of every pull request, dismisses it on push, and requires status checks. New check RG-7; RG-2 allows reads, that one mutation and `checks: read`. Unit-tested only.

By hand: to merge on approval, `node bin/harness.mjs update . --set MERGE_ON_APPROVAL=merge` (or `squash`, `rebase`), and check "Allow auto-merge" in the repository's settings. A merge made this way starts no workflow on push to the default branch.
