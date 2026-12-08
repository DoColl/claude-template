## MODIFIED Requirements

### Requirement: The merged release is tagged once
When `kit.json` changes on the default branch, `.github/workflows/release.yml` SHALL create the tag `v<version>` on that commit if it does not exist, leave an existing tag where it is, and fail on a version that is not `x.y.z`.
Enforced by: `test/install.test.mjs` "release.yml tags the version of kit.json once, leaves an existing tag where it is, and refuses a version that is not semver" (its step, run with a stand-in `gh`).

#### Scenario: tag already there
- **WHEN** the tag of the version already exists
- **THEN** the workflow leaves it and succeeds

#### Scenario: not a semantic version
- **WHEN** `kit.json` at the pushed commit carries `1.2`
- **THEN** the job fails and creates no tag
