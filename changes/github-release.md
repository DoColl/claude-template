bump: minor

- **release**: `.github/workflows/github-release.yml` publishes the GitHub Release of each `v*` tag with the notes GitHub generates: one job, `contents: write` only, no action, no checkout, no secret; an existing release is left as it is, a tag that is not `v<x.y.z>` fails. New placeholder `LIGHT_RUNNER`. The runbook's release step now only adds the rollback commit to the notes.
- **Kit**: `release.yml` also publishes the GitHub Release of the tag it creates, with the version's `CHANGELOG.md` entry as its notes.

By hand: with `pr-lifecycle` installed, PL-4 asks for `github-release.yml` to be placed: if `update` reports the slot `pr-lifecycle-skip` missing from `scripts/pr-lifecycle.config.mjs`, add `// harness:rows pr-lifecycle-skip` as the last line of `postMergeSkip` and run `update` again, or add the row yourself. A project whose tags a workflow creates with its job token gets no run of `github-release.yml` from them (a tag pushed that way starts no workflow): publish the release in that workflow, as the kit's `release.yml` does.
