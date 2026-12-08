## Why

The kit's release workflow created the tag and left the GitHub Release to be made by hand, and the `release` module's runbook asked projects for the same manual step. Publishing a release from a tag is mechanical, and a step left to memory is skipped.

## What Changes

- The kit's `.github/workflows/release.yml` publishes the GitHub Release of the tag it creates (or finds on the same commit), with the version's entry of `CHANGELOG.md` as its notes; an existing release is left as it is, a tag on another commit gets no release, a version with no changelog entry fails the job.
- The `release` module ships `.github/workflows/github-release.yml`: on the push of a `v*` tag, one job with `contents: write` only, no checkout, no action and no secret, creates the release of that tag with the notes GitHub generates; an existing release is left as it is, a tag that is not `v<x.y.z>` (optional `-` or `+` suffix) fails. New placeholder `LIGHT_RUNNER` (shared spec). With `pr-lifecycle`, a fragment lists the workflow in `postMergeSkip` at a new slot `pr-lifecycle-skip` (no merge starts a tag push).
- The module's runbook and convention page, the kit's runbook and `README.md` say the release is published by a workflow.

## Capabilities

### Modified Capabilities

- `release/release-cut`: the merged release is tagged once and its GitHub Release published.
- `ci/release-tags`: the module publishes the GitHub Release of each `v*` tag.

## Impact

`.github/workflows/release.yml`, `modules/release` (new workflow, `module.json`, docs), `modules/pr-lifecycle` (the slot), `test/engine.test.mjs`, `test/install.test.mjs`, `docs/runbook/release.md`, `README.md`, the kit's root installation.
