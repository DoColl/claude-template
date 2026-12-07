bump: patch

- `openspec/specs/pr-flow/ready-on-green/` describes what `ready-on-green` guarantees (RG-1..8): a `workflow_run` trigger and a closed list of calls, the validated head only, the `session-active` hold, every check on the head, a CI that holds all its jobs, auto-merge only where a person must approve, the merge on a `clean status` refusal, and the deletion of branches merged on approval. Nothing shipped to projects changes.

By hand: nothing.
