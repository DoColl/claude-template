## Why

The kit releases itself with changelog fragments, but ships nothing about tags and releases to projects, and says nowhere that a tag is a privileged trigger: a workflow a tag starts can sign, publish or deploy the commit the tag names, and whoever can push a tag picks that commit.

## What Changes

- New module `release` (`requires: core`): a seed runbook `docs/runbook/release.md` (preparation pull request, a deployed green commit, the tag, the release with its rollback commit), a convention page, and a seed `.github/rulesets/release-tags.json` restricting the creation, update and deletion of `v*` tags to the repository admin role, to import by hand.
- Guard `32-release.sh`, RL-1..5: the runbook exists; every job a tag can start that reads a secret runs in a release environment; none runs in the production environment or reads a production secret; the workflow reader's self-test; an advisory online check of the tag ruleset.
- The reader lives in the guard's directory (`scripts/guards.d/32-release/`), which the merge gate's patterns already hold.
- The kit's root installs the module.

## Capabilities

### New Capabilities

- `ci/release-tags`: tags as a privileged trigger, and the least a tag job holds.

## Impact

`modules/release` (new), `test/engine.test.mjs`, `test/install.test.mjs`, `README.md`, `docs/module-authoring.md` (guard number 32), the kit's root installation.
