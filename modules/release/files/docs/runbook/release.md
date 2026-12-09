# Release

**Draft until it has been run** (`docs/runbook/README.md`). Followed by the repository owner, who alone pushes a `v*` tag (`docs/conventions/release.md`). The order is fixed: a step starts only once the one before it is done.

## 1. Preparation pull request

One pull request bumps every version manifest together, then regenerates what derives from them. It is reviewed and merged like any other.

<!-- TODO(harness): the manifests to bump (root, each workspace, the app manifest, the version string the running service reports) and the commands that regenerate what derives from them (an API description, a lockfile). -->

## 2. A deployed green commit

The default branch deploys that merge as usual. Wait until its CI is green and the deployment is done, then note the commit: it is the one the tag names, never a commit that has not run.

<!-- TODO(harness): where to read that the commit is deployed and green (the CI run, the deployment's page, the version the service reports), and the smoke test that proves it. -->

## 3. The tag

```bash
git fetch origin
git tag -a vX.Y.Z <commit> -m "vX.Y.Z"
git push origin vX.Y.Z
```

The tag starts the release workflows, which read their secrets in the release environment only.

<!-- TODO(harness): what the tag starts (signed builds, store submissions, the GitHub Release) and how long it takes. -->

## 4. The release and its rollback commit

`.github/workflows/github-release.yml` publishes the GitHub Release of the tag, with the notes GitHub generates (or the project's own tag workflow, where `GITHUB_RELEASE` is off). Check that its run is green, then edit the release to name the commit deployed before this one: the rollback target.

<!-- TODO(harness): how to roll back to that commit (a redeploy of it, a revert pull request) and what cannot be undone (a binary a store has published). -->

## Done

The tag names a deployed green commit, its workflows are green, the release is published with its rollback commit.
