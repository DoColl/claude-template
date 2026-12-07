bump: patch

- `ready-on-green`: a pull request approved while it was still a draft is merged once its draft comes off. GitHub refuses auto-merge on a pull request that already meets every rule (`clean status`): the job then merges it itself, at the validated head, under the same reads (rules, bypass, `MANUAL_MERGE_RE`), and GitHub judges that call by the same rules. Any other refusal leaves a warning that quotes GitHub, instead of blaming the repository's setting. RG-2 allows `mergePullRequest`; RG-7 requires it after that refusal, pinned to the head.

By hand: nothing.
