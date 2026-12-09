## Why

The `release` module shipped `github-release.yml` as a kit-owned file: a project whose own tag workflow already publishes the GitHub Release (with assets, extra notes, a pre-release decided by a later job) got it back at every `update`, and the two raced for the same release. The module's documentation also asked for a tags-only release environment where a build secret is needed by branch builds too, and did not say that RL-3 matches secrets by name.

## What Changes

- New module `github-release` (requires `release`): the workflow, its `postMergeSkip` fragment and a convention page move there. Leaving the module out is the opt-out, with no new installer mechanism.
- `release`: its convention page and runbook seed no longer name the workflow; the page describes a build environment open to the default branch and `v*` tags beside the tags-only publication environment, and RL-3's limit (names only) with its way round.
- The kit's root installs `github-release`.

A more flexible workflow (notes added by the project, a pre-release decided by another job, an order for jobs that attach files) is not done: without the module, the project's own workflow does all three in one place, ordered by `needs:`.

## Capabilities

### New Capabilities

- `ci/github-release`: the GitHub Release of a tag, published by the module's workflow.

### Modified Capabilities

- `ci/release-tags`: the GitHub Release requirement moves to `ci/github-release`.

## Impact

`modules/github-release` (new), `modules/release` (`module.json`, convention page, runbook seed), `README.md`, `CLAUDE.md`, `test/install.test.mjs`, the kit's root installation. Projects that keep the workflow add the module by hand (changelog).
