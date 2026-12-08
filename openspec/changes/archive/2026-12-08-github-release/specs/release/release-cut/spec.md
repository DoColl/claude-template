## MODIFIED Requirements

### Requirement: The merged release is tagged once
When `kit.json` changes on the default branch, `.github/workflows/release.yml` SHALL create the tag `v<version>` on that commit if it does not exist, leave an existing tag where it is, and fail on a version that is not `x.y.z`.
Enforced by: `test/install.test.mjs` "release.yml tags the version of kit.json once, publishes its release with its changelog entry, and moves nothing" (its step, run with a stand-in `gh`).

#### Scenario: tag already there
- **WHEN** the tag of the version already exists
- **THEN** the workflow leaves it and succeeds

#### Scenario: not a semantic version
- **WHEN** `kit.json` at the pushed commit carries `1.2`
- **THEN** the job fails and creates no tag

## ADDED Requirements

### Requirement: The tagged release is published once
After the tag, `.github/workflows/release.yml` SHALL publish the GitHub Release of `v<version>` with the version's entry of `CHANGELOG.md` as its notes. It SHALL leave an existing release as it is, publish nothing when the tag names another commit, and fail when the changelog has no entry for the version.
Enforced by: `test/install.test.mjs` "release.yml tags the version of kit.json once, publishes its release with its changelog entry, and moves nothing".

#### Scenario: a release merged
- **WHEN** the release pull request of 1.2.0 is merged
- **THEN** `v1.2.0` names its merge commit and its GitHub Release carries the 1.2.0 entry of `CHANGELOG.md`

#### Scenario: a tag on another commit
- **WHEN** `v1.2.0` already names another commit
- **THEN** the run publishes no release

#### Scenario: no changelog entry
- **WHEN** `CHANGELOG.md` has no `## 1.2.0` entry
- **THEN** the job fails after the tag and publishes nothing
