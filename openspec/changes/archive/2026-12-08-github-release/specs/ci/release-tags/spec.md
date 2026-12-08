## ADDED Requirements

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
