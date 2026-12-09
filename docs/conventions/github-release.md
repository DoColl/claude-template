# GitHub Release of a tag

**Rule:** the GitHub Release of each `v*` tag is published by `.github/workflows/github-release.yml`, with the notes GitHub generates; the rollback commit is added to them by hand. A project whose own tag workflow publishes the release does not install this module, or removes it.

## Status

**Not run live in a project.** The workflow's step is tested with a stand-in GitHub CLI in the kit's suite (`test/install.test.mjs`). Its twin in the kit's own release workflow, which publishes the release with the changelog entry instead of GitHub's notes, published the kit's v1.2.0 release live.

## Why

Publishing the release of a tag is mechanical, and a step left to memory is skipped. A separate module because a project that builds and signs from its tags often publishes the release itself, with its files attached: two workflows publishing the same release race for it, and nothing orders separate workflows.

## Details

- **One job, the least it needs.** The workflow starts on the push of a `v*` tag and creates the release of that tag with the notes GitHub generates, then stops: no checkout, no action, no secret, and `contents: write` only for that job. It reads no secret, so the release environment of `docs/conventions/release.md` is not needed for it.
- **Once.** A published release of the tag is left as it is (a draft is not seen), so a run again changes nothing; a tag deleted since gets no release, since creating one would put the tag back on the default branch's head.
- **Versions only.** A tag that is not `v<x.y.z>` (an optional `-suffix` or `+suffix` after it) fails and publishes nothing. A `-suffix` publishes a pre-release, and "Latest" goes to the highest version (`make_latest=legacy`), not to the last tag pushed.
- **A tag pushed with the job token of another workflow starts no workflow**, this one included: the workflow that creates such a tag publishes the release itself.
- **Assets and extra notes.** A job of the project's that attaches files or edits the notes cannot count on the release being there: it runs in another workflow, which nothing orders after this one. A project that needs that removes this module (`node bin/harness.mjs remove <dir> --modules github-release`) and publishes the release from its own tag workflow, in one job that the jobs attaching files, adding notes (the rollback commit, a line per platform) or marking a pre-release follow with `needs:`. That workflow is a tag job like any other: RL-2 and RL-3 judge it.
- **`pr-lifecycle`.** Where it is installed, a row of `postMergeSkip` names the workflow: no merge starts a tag push. It goes with the module.

## Checks

Nothing of its own. RL-2 and RL-3 (`release`) judge the workflow as a tag job, and zizmor (GA-2, where `ci-security` is installed) reads it.

## History

- Split from `release`, so that a project that publishes its own release can leave it out.
