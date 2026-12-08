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

## 2. The tag and the GitHub Release

`.github/workflows/release.yml` runs on the push of that merge, puts `v<version>` on it, once (an existing tag is never moved), then publishes the GitHub Release of that tag with the version's entry of `CHANGELOG.md` as its notes. A published release of the tag is left as it is (a draft is not seen); a tag already on another commit gets no release from that run, and an annotated tag is followed to its commit. Check that both are there:

```bash
git fetch --tags origin && git rev-parse "v$(node -p 'require("./kit.json").version')^{commit}"
gh api "repos/{owner}/{repo}/releases/tags/v$(node -p 'require("./kit.json").version')" --jq '.html_url'
```

The tag names the merge commit of the release pull request. A tag created by this workflow starts no other workflow, so the module's `github-release.yml`, also installed here, does not run for it; it publishes the release of a tag pushed by hand. If the run failed after the tag on an API error, run it again from the Actions tab: the tag stays, and the release is published. A run again reads `CHANGELOG.md` at the same commit, so a missing entry fails again: publish that release by hand, with `gh release create v<version> --verify-tag --title v<version> --notes-file <the entry>`.

## Going back

The version before this one is the previous release on the repository's releases page: a project goes back to it with `update` from a checkout of that tag.

## Done

The tag names the merge of the release pull request, CI on `main` is green at that commit, and the GitHub Release of the tag is published with its changelog entry.
