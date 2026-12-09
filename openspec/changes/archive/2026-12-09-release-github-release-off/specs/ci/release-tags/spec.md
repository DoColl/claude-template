## ADDED Requirements

### Requirement: A project that publishes its own release turns the workflow off
With `GITHUB_RELEASE=off`, the module SHALL install neither `github-release.yml` nor its `postMergeSkip` row, and SHALL take out an untouched one installed earlier; `on` SHALL bring both back.
Enforced by: `test/install.test.mjs` "release: GITHUB_RELEASE=off keeps github-release.yml and its postMergeSkip row out, and on brings them back".

#### Scenario: the project's tag workflow publishes the release
- **WHEN** a project runs `update --set GITHUB_RELEASE=off`
- **THEN** `github-release.yml` and its `postMergeSkip` row are gone, the gate stays green, and later updates keep them out
