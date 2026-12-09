bump: minor

- **Installer**: a module may declare `optional` pieces, kit-owned files or fragments behind an on/off placeholder of its own. Turned off with `update --set <KEY>=off`, an untouched file is removed (an edited one listed) and a fragment taken out of its seed; the value stays in the manifest, so later updates keep them out (`docs/module-authoring.md`).
- **release**: `GITHUB_RELEASE` (default `on`): `off` keeps out `github-release.yml` and its `postMergeSkip` row, for a project whose own tag workflow publishes the release. The convention page describes a build environment open to the default branch and `v*` tags beside the tags-only publication environment, and says that RL-3 knows production secrets by name only.

By hand: a project whose own tag workflow publishes the GitHub Release runs `node bin/harness.mjs update <dir> --set GITHUB_RELEASE=off`; if it had edited `github-release.yml` or its `postMergeSkip` row, the update lists them, to remove by hand. Nothing for the others.
