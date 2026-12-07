## Why

A run that does nothing could cancel the run testing a pull request's head: a draft labelled `session-active` starts held runs whose jobs all skip, yet they joined the same concurrency group as working runs, and a run waiting in a group is cancelled by any newer run of it. The hold was also described in three specs and guaranteed in a project by none, and `ci-workflow` refused the very condition the hold needs. Taking another label off a ready pull request skipped the eco-design audit, leaving a skipped check, which a required check counts as passed, on the head.

## What Changes

- One CI contract, owned by `ci-workflow`: every job holds a draft labelled `session-active` (drafts only), the label coming off runs them, only a pull request's working runs share a concurrency group; a held run and any run on a branch take one of their own (`ci-run-<run id>`). `security.yml` does the same on the default branch.
- The `ci-workflow` skeleton ships it, with `workflow_dispatch`; CW-2 and CW-3 accept the hold as written; CW-4 checks the contract once a workflow holds a job. A workflow without a `concurrency` block stays green.
- The kit's own CI and the eco-design audit follow it; eco-design no longer skips a ready pull request.
- A test evaluates the conditions and groups of the three workflows on a table of events.

## Capabilities

### Modified Capabilities

- `ci/ci-workflow`: the contract, CW-2 and CW-3 accept the hold, CW-4.
- `pr-flow/eco-design`: its hold follows the contract.
- `sessions/parallel-sessions`: the hold requirement points to the contract.

## Impact

`modules/ci-workflow` (seed, guard, page), `modules/eco-design` (workflow, page), `modules/ci-security` (the concurrency group of `security.yml`), the kit's `.github/workflows/ci.yml`, `test/install.test.mjs`. A project's `ci.yml` is a seed: it keeps its shape until the project takes the contract by hand (fragment's By hand).
