# github-release Specification

## Purpose

The GitHub Release of each `v*` tag is published by a workflow with the notes GitHub generates, in a module of its own that a project publishing its own release leaves out. Module `github-release`.

## Requirements

### Requirement: The GitHub Release of a tag is published by a workflow
On the push of a `v*` tag, `.github/workflows/github-release.yml` SHALL create the tag's GitHub Release with GitHub's generated notes, in one job with `contents: write` only and no action, checkout or secret. It SHALL leave an existing release, skip a deleted tag and fail on a tag not `v<x.y.z>`.
Enforced by: `test/install.test.mjs` "github-release: github-release.yml publishes the release of a v* tag once, with GitHub's notes, and nothing else"; RL-2 and RL-3 judge it as a tag job; GA-2 (zizmor).

#### Scenario: a tag pushed
- **WHEN** the owner pushes `v1.4.0`
- **THEN** the release of `v1.4.0` is published with GitHub's generated notes

#### Scenario: a tag that is not a version
- **WHEN** a tag `vnext` is pushed
- **THEN** the job fails and no release is published

#### Scenario: a pre-release tag
- **WHEN** the owner pushes `v2.0.0-rc.1`
- **THEN** it is published as a pre-release and "Latest" stays on the highest version

### Requirement: A project that publishes its own release leaves the module out
The workflow and its `postMergeSkip` row SHALL come with the `github-release` module only, so that a project without it gets neither and `update` does not bring them back.
Enforced by: `test/install.test.mjs` "release: a tag job reads its secrets in the release environment…", "github-release: github-release.yml publishes…".

#### Scenario: release installed alone
- **WHEN** a project installs `release` without `github-release`
- **THEN** it gets no `github-release.yml` and no `postMergeSkip` row for it, and its gate is green
