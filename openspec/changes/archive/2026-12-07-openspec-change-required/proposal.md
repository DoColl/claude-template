## Why

`openspec/config.yaml` says when a pull request needs an OpenSpec change, but nothing applies it: a guard's behaviour can change with no change proposal and every check stays green. Archiving can also drop a change's deltas (`--skip-specs`) or leave tasks unchecked without a word.

## What Changes

- A step of the kit's CI test job, after the changelog fragment step: a pull request that changes what the kit guarantees — a script, hook or workflow a module ships, `lib/`, `bin/harness.mjs`, `bin/release.mjs`, a module added or removed; not tests, nor pins Dependabot can bump — archives an OpenSpec change in the same pull request. A change with no effect on behaviour (a refactor, a pin bumped by hand) archives one with `skip_specs: true`.
- For every change a pull request archives: the directory is `YYYY-MM-DD-<id>`, the id is the slug of a fragment the pull request adds (when it adds any), no task is left unchecked, and every spec it carries a delta for changes in `openspec/specs/`. An archived change is never edited; a change left in flight under `openspec/changes/` fails, on the default branch too.
- The `changes` job counts `openspec/` as read by the tests, so a pull request that only touches specs runs them.
- `openspec/config.yaml` states the 500-character limit of a requirement body and how to change what a scenario means.

## Capabilities

### Modified Capabilities

- `sessions/openspec`: two requirements on the kit's own CI.

## Impact

`.github/workflows/ci.yml`, `test/install.test.mjs`, `openspec/config.yaml`. Nothing a project receives changes: no module, no fragment.
