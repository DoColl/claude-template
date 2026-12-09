## REMOVED Requirements

### Requirement: The GitHub Release of a tag is published by a workflow
**Reason**: The workflow moves to the `github-release` module, which a project that publishes its own release leaves out.
**Migration**: `node bin/harness.mjs add <dir> --modules github-release` keeps it; the requirement is now in `ci/github-release`.
