## Why

`pr-lifecycle` merges only on an admin's approval. The unattended merge of the `auto-merge` module — Dependabot patches and minors, judged on what the merge brings in, then checked after it — stayed in a module that `pr-lifecycle` refuses beside it, so a project had to choose between the two.

## What Changes

- An unattended lane in `pr-lifecycle`, off until `scripts/pr-lifecycle.config.mjs` turns it on: Dependabot bumps under the `auto-merge` module's rules, ported to the script with their test table, and pull requests whose every file matches `unattended.paths`.
- Never in the lane: the kit's gate pattern (the same list as `auto-merge`'s, held equal by a kit test), `PROJECT_GATE_RE`, this workflow, `CODEOWNERS`, `dependabot.yml`, `openspec/`. An admin's request for changes holds it.
- The lane is judged on the range from the default branch's tip to the head, again just before the merge call; what the merge wrote is judged after it, and a breach turns the run red with a comment on the pull request.
- PL-6: with the Dependabot lane on, `dependabot.yml` keeps version updates on direct dependencies.
- `pr-lifecycle` replaces `auto-merge`: `--all` leaves it out, and adding `pr-lifecycle` takes it out of a project, with the lane off.

## Capabilities

### Modified Capabilities

- `pr-flow/pr-lifecycle`: a merge with no approval, once turned on.

## Impact

`modules/pr-lifecycle` (script, self-test, config seed, workflow env, guard, page, manifest). Two more reads per pass when the lane is on (the tip and the compare), two after a merge by the lane.
