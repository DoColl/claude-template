# Release

**Draft until it has been run as written** (`docs/runbook/README.md`); the command and the tag it describes have cut every release since 0.8.1. Followed by the repository owner (`docs/conventions/release.md`). The order is fixed: a step starts only once the one before it is done.

The kit deploys nothing: its "deployed green commit" is the merge of the release pull request on `main`, whose tree CI tested on the pull request (the ruleset of `main` requires the branch to be up to date, so the merge commit's tree is the one tested). Its tags are created by a workflow, not by hand: `.github/rulesets/release-tags.json` therefore restricts the update and deletion of `v*` tags, not their creation (the token of GitHub Actions is not a documented bypass actor).

## 1. Release pull request

From an up-to-date `main`, in a checkout without uncommitted changes:

```bash
node bin/release.mjs --dry-run   # the next version and its entry
node bin/release.mjs             # writes kit.json, package.json, CHANGELOG.md, .claude/harness.json; removes changes/*.md
```

Open it as a pull request of its own. `pr-lifecycle` leaves it alone (`MANUAL_MERGE_RE` holds `kit.json`): the owner reviews and merges it by hand once its CI is green.

## 2. The tag

`.github/workflows/release.yml` runs on the push of that merge and puts `v<version>` on it, once; an existing tag is never moved. Check that the tag is there:

```bash
git fetch --tags origin && git rev-parse "v$(node -p 'require("./kit.json").version')^{commit}"
```

It names the merge commit of the release pull request.

## 3. The GitHub Release

Create it from the tag with the notes GitHub generates at it, and name the previous tag in its text: the version a project goes back to with `update` from a checkout of that tag.

## Done

The tag names the merge of the release pull request, CI on `main` is green at that commit, and the GitHub Release is published with the previous version named.
