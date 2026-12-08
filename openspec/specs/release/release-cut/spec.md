# release-cut Specification

## Purpose
How a release of the kit is made: `node bin/release.mjs` turns the waiting fragments into the next version and its CHANGELOG.md entry, in a pull request of its own, and a workflow tags the merge.

## Requirements

### Requirement: The next version follows the highest level
The release SHALL compute the next semantic version from the highest level among the fragments (major over minor over patch) and SHALL refuse a current version that is not `x.y.z`.
Enforced by: `test/engine.test.mjs` "the next version is the highest level among the fragments".

#### Scenario: a patch and a minor
- **WHEN** the fragments are one patch and one minor and the kit is at 0.8.3
- **THEN** the next version is 0.9.0

### Requirement: One entry, one By hand part
The entry SHALL be `## <version>`, then the fragments' lines (highest level first, then by file name), then exactly one `By hand` part that gathers every fragment's step and keeps the remarks that follow `By hand: nothing.`; the result SHALL read back through `lib/changelog.mjs` as one more entry.
Enforced by: `test/engine.test.mjs` "composeEntry…", "insertEntry…"; `test/install.test.mjs` "release: two fragments…".

#### Scenario: two fragments, one with a step
- **WHEN** a minor fragment has a By hand step and a patch fragment says `By hand: nothing. A remark.`
- **THEN** the entry lists the minor's lines first, then the patch's, then one By hand part with the step and the remark

### Requirement: The release writes the version alone and follows the root manifest
Without `--dry-run`, the release SHALL change only the top-level version of `kit.json` and `package.json`, put the entry under CHANGELOG.md's header, remove the fragments and run `node bin/harness.mjs update .`, so that the root manifest names the new version.
Enforced by: `test/engine.test.mjs` "setVersion changes the version alone and keeps the file's layout"; `test/install.test.mjs` "release: two fragments become the next version and one entry…".

#### Scenario: a release in a clean checkout
- **WHEN** two committed fragments wait and the release runs
- **THEN** the changes are exactly the two fragments removed and `.claude/harness.json`, CHANGELOG.md, `kit.json`, `package.json` modified, and `update . --check` exits 0

### Requirement: The release refuses what would go into it unreviewed
The release SHALL exit 1 when no fragment waits, when the kit is a git checkout with uncommitted changes (outside git it only notes it), or when CHANGELOG.md's first entry is not the current version; `--dry-run` SHALL show the version and the entry and write nothing.
Enforced by: `test/install.test.mjs` "release: two fragments become the next version and one entry…"; `test/engine.test.mjs` "insertEntry puts the entry on top, under the header, and refuses a changelog out of step".

#### Scenario: a fragment never committed
- **WHEN** a fragment is written but not committed and the release runs
- **THEN** it exits 1 and says the checkout has uncommitted changes

#### Scenario: nothing to release
- **WHEN** `changes/` holds no fragment
- **THEN** the release exits 1 with "nothing to release"

### Requirement: The merged release is tagged once
When `kit.json` changes on the default branch, `.github/workflows/release.yml` SHALL create the tag `v<version>` on that commit if it does not exist, leave an existing tag where it is, and fail on a version that is not `x.y.z`.
Enforced by: `test/install.test.mjs` "release.yml tags the version of kit.json once, publishes its release with its changelog entry, and moves nothing" (its step, run with a stand-in `gh`).

#### Scenario: tag already there
- **WHEN** the tag of the version already exists
- **THEN** the workflow leaves it and succeeds

#### Scenario: not a semantic version
- **WHEN** `kit.json` at the pushed commit carries `1.2`
- **THEN** the job fails and creates no tag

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
