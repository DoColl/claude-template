## Why

The `release` module's `github-release.yml` is kit-owned: a project whose own tag workflow already publishes the GitHub Release (with assets, extra notes, a pre-release decided by a later job) got it back at every `update`, and the two raced for the same release. The module's documentation also asked for a tags-only release environment where a build secret is needed by branch builds too, and did not say that RL-3 matches secrets by name.

## What Changes

- `module.json` takes an `optional` key: an on/off placeholder of the module names the kit-owned files and fragments installed only while it is `on`. Turned off, an untouched file is removed and an edited one listed, as for a file the kit no longer ships, and a fragment is taken out of its seed as `remove` would; the value is kept in the manifest.
- The `release` module declares `GITHUB_RELEASE` (default `on`), which covers `github-release.yml` and its `postMergeSkip` row.
- The convention page: a project that publishes its own release turns the kit's off and orders its jobs with `needs:`; a build environment open to the default branch and `v*` tags beside the tags-only publication environment; RL-3's limit (names only) and its way round. Status lines record the kit's own live release.

A more flexible workflow (notes added by the project, a pre-release decided by another job, an order for jobs that attach files) is not done: with the workflow off, the project's own workflow does all three in one place, ordered by `needs:`.

## Capabilities

### Modified Capabilities

- `engine/module-contract`: optional pieces behind an on/off placeholder.
- `ci/release-tags`: the GitHub Release workflow can be turned off.

## Impact

`lib/kit.mjs`, `lib/install.mjs`, `bin/harness.mjs` (report lines), `docs/module-authoring.md`, `modules/release` (`module.json`, convention page, runbook seed), `README.md`, `test/engine.test.mjs`, `test/install.test.mjs`, the kit's root installation.
