bump: minor

- **github-release** (new module, requires `release`): `.github/workflows/github-release.yml` and its `postMergeSkip` row leave `release` for a module of their own, with a convention page. A project whose own tag workflow publishes the GitHub Release leaves it out.
- **release**: the convention page describes a build environment open to the default branch and `v*` tags beside the tags-only publication environment, and says that RL-3 knows production secrets by name only. The runbook seed no longer names the workflow.

By hand: a project that has `release` and keeps the kit's GitHub Release workflow runs `node bin/harness.mjs add <dir> --modules github-release` with this version (the `update` alone removes `github-release.yml`). With `pr-lifecycle`, the old `postMergeSkip` row of `github-release.yml` stays in `scripts/pr-lifecycle.config.mjs`: delete it, the one ending `(release)'` (`add` puts in a new one ending `(github-release)'`; without the module, PL-4 reports the row as naming no workflow). A project whose own tag workflow publishes the release does nothing more than delete that row.
