## Why

The unattended lane held a Dependabot minor of a GitHub Action only when a changed path was under `.github/`. A composite or local action kept elsewhere, which Dependabot's `github_actions` ecosystem updates too, went through with no approval, while its major already waited. An Action runs with the token of every workflow that calls it, wherever its `action.yml` sits.

## What Changes

- `pr-lifecycle`: a minor and a major share one test of what touches an Action: a path under `.github/`, an `action.yml` or `action.yaml` anywhere, or a `github_actions` branch.
- `pr-lifecycle`: `LANE_NEVER` names `action.yml` and `action.yaml` anywhere, so that neither the Dependabot lane nor `unattended.paths` writes one, and the check after a merge flags one.

## Impact

`modules/pr-lifecycle` (script, self-test, convention page). A project with the lane on sees such pull requests wait for an approval.
