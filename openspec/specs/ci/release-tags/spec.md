# release-tags Specification

## Purpose

A tag is a privileged trigger: the release order is written down, the jobs a tag can start read their secrets in a release environment and never reach production, and the tag ruleset is reported. Module `release`.

## Requirements

### Requirement: The release order is written down
A project with the module SHALL have `docs/runbook/release.md`, the order of a release: the preparation pull request, a deployed green commit, the tag, the release with its rollback commit (RL-1).
Enforced by: RL-1; `test/install.test.mjs` "release: a tag job reads its secrets in the release environment…".

#### Scenario: the runbook removed
- **WHEN** `docs/runbook/release.md` is deleted
- **THEN** RL-1 fails

### Requirement: A tag job reads its secrets in a release environment
Every job a tag can start (`push` without a branch-only filter, `create`, `delete`, `release`) that reads a secret other than `GITHUB_TOKEN` SHALL run in an environment named literally and matched by `RELEASE_ENVIRONMENT_RE`; a called reusable workflow of the repository SHALL be judged job by job with the secrets handed down, and a workflow the reader refuses SHALL fail (RL-2).
Enforced by: RL-2, RL-4; self-test "checkWorkflows: RL-2 and RL-3…", "readWorkflow: fails closed…".

#### Scenario: a signing key outside any environment
- **WHEN** a workflow on `push: tags` reads `secrets.SIGNING_KEY` in a job with no `environment:`
- **THEN** RL-2 fails

#### Scenario: a push filtered to branches
- **WHEN** a workflow runs on `push: branches: [main]` only
- **THEN** RL-2 does not judge it

### Requirement: A tag job never reaches production
No job a tag can start SHALL run in `PRODUCTION_ENVIRONMENT` or in an environment named by an expression, nor read a secret `PRODUCTION_SECRETS_RE` matches, nor every secret once one is declared, nor call a workflow of another repository (RL-3).
Enforced by: RL-3, RL-4; self-test "checkWorkflows: RL-2 and RL-3…"; `test/install.test.mjs` "release: a tag job reads its secrets in the release environment…".

#### Scenario: a tag job in production
- **WHEN** a tag job runs in the production environment, even without a secret
- **THEN** RL-3 fails

### Requirement: The tag ruleset is reported, never enforced
The guard SHALL report whether an active tag ruleset on `v*` restricts update and deletion, and whether creation is left open, and SHALL never fail the gate on it: offline, without the GitHub CLI or a token that reads rulesets, it notes that it did not check (RL-5).
Enforced by: RL-5; `test/install.test.mjs` "release: a tag job reads its secrets in the release environment…" (offline note).

#### Scenario: offline
- **WHEN** the gate runs with `--offline`
- **THEN** RL-5 is a note and the gate stays green

### Requirement: The GitHub Release of a tag is published by a workflow
On the push of a `v*` tag, `.github/workflows/github-release.yml` SHALL create the tag's GitHub Release with GitHub's generated notes, in one job with `contents: write` only and no action, checkout or secret. It SHALL leave an existing release, skip a deleted tag and fail on a tag not `v<x.y.z>`.
Enforced by: `test/install.test.mjs` "release: github-release.yml publishes the release of a v* tag once, with GitHub's notes, and nothing else"; RL-2 and RL-3 judge it as a tag job; GA-2 (zizmor).

#### Scenario: a tag pushed
- **WHEN** the owner pushes `v1.4.0`
- **THEN** the release of `v1.4.0` is published with GitHub's generated notes

#### Scenario: a tag that is not a version
- **WHEN** a tag `vnext` is pushed
- **THEN** the job fails and no release is published

#### Scenario: a pre-release tag
- **WHEN** the owner pushes `v2.0.0-rc.1`
- **THEN** it is published as a pre-release and "Latest" stays on the highest version

### Requirement: A project that publishes its own release turns the workflow off
With `GITHUB_RELEASE=off`, the module SHALL install neither `github-release.yml` nor its `postMergeSkip` row, and SHALL take out an untouched one installed earlier; `on` SHALL bring both back.
Enforced by: `test/install.test.mjs` "release: GITHUB_RELEASE=off keeps github-release.yml and its postMergeSkip row out, and on brings them back".

#### Scenario: the project's tag workflow publishes the release
- **WHEN** a project runs `update --set GITHUB_RELEASE=off`
- **THEN** `github-release.yml` and its `postMergeSkip` row are gone, the gate stays green, and later updates keep them out
