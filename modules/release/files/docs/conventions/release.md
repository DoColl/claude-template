# Release: tags as a privileged trigger

**Rule (CLAUDE.md § Key conventions):** deploy is not release. The default branch deploys continuously; a `v*` tag only freezes a version, starts the signed builds and publishes the GitHub Release. A tag names a commit that is already deployed and green, follows one preparation pull request, and only the repository owner pushes one. Every job a tag starts reads its secrets in a release environment and never reaches production (RL-2..3).

## Status

**Never run live as a module.** The scheme comes from a project that runs it, where it has held up across its releases; the guard and its reader are tested in the kit's suite (`scripts/guards.d/32-release/release-tags.test.mjs`, run by RL-4, and `test/install.test.mjs`): the triggers a tag can start, the secrets a job reads, the environments, the shapes the reader refuses. RL-5 has been read against no live ruleset yet.

## Why

A tag is a privileged trigger. A workflow it starts signs, publishes or deploys the commit the tag names, and whoever can push a tag picks that commit — one no review saw included. A hosted build service signs whatever the tag gives it. So the tag is restricted to the owner, and the job it starts holds no more than the release step needs: a tag job that held the production deploy key would let a tag deploy what the default branch's gates never judged.

## Details

- **Deploy is not release.** A merge to the default branch deploys; the tag freezes a version that is already running. No release bot: a tool that opens a release pull request fights unattended merges.
- **Tag only a deployed green commit.** Never a commit that has not run. The release records the commit deployed before it, for rollback.
- **One preparation pull request** bumps every version manifest together (root, each workspace, the app manifest, the version the service reports) and regenerates what derives from them.
- **Tags are owner-only.** `.github/rulesets/release-tags.json`, a seed to import by hand (Settings → Rules → Rulesets → Import), restricts the creation, update and deletion of `refs/tags/v*`, with the repository admin role as the only bypass. `actor_id` 5 is the admin role in the rulesets GitHub exports; GitHub's documentation does not list the role IDs, so check after the import that the bypass reads "Repository admin". A project whose tags a workflow creates (on the merge of a release pull request) keeps `update` and `deletion` and drops `creation`, or adds that workflow's app as a bypass: the token of GitHub Actions is not a documented bypass actor.
- **The tag job holds the least it needs.** It runs in a dedicated environment, limited to `v*` tags in the environment's own settings, whose secret can do the release step and nothing else. It never runs in the production environment and never reads a production secret: OIDC tokens name the environment, so a cloud role trusted for production is reached through the environment alone, without any secret.
- **A merge made by a bot starts no push workflow.** A release that relies on one needs a hand merge or an explicit dispatch (`pr-lifecycle`'s `MANUAL_MERGE_RE`, where it is installed).
- Stack-specific steps (a mobile build service, a store submission) stay in `docs/runbook/release.md`.

## Checks

`scripts/guards.d/32-release.sh`, run by the gate. It reads every file of `.github/workflows/` with `scripts/guards.d/32-release/release-tags.mjs`, which knows the block-style shapes of `on:`, `jobs:` and `environment:` that GitHub documents and refuses the rest: a flow mapping, an anchor, an alias, a merge key or a YAML tag (`!!str`), a block indicator alone on its line, a tab, a second document, a line break other than LF or CRLF, a backslash escape in a double-quoted scalar, a quoted scalar that goes on to the next line, and a value of `on:`, `environment:`, `uses:` or `secrets:` that goes on to the next line. A workflow it refuses fails RL-2: rewrite the line in a plain form (a block scalar for a long text).

- **RL-1** — `docs/runbook/release.md` exists.
- **RL-2** — every job a tag can start that reads a secret runs in an environment named literally and matched by `RELEASE_ENVIRONMENT_RE` (default `^release$`, case ignored, as GitHub ignores it in environment names). A tag starts a workflow on `push` with no branch filter, with a tag filter, or with only a path filter (GitHub does not evaluate path filters for a tag); on `create`, `delete` and `release`. A secret is any `secrets.<name>`, `secrets['<name>']` or `secrets` in an expression of the job or of the workflow's top level (a workflow `env:`), including one in a shell comment of a `run:` block, which GitHub evaluates too; `secrets: inherit` and `toJSON(secrets)` read them all; the context name ignores case, an expression may span lines, a `}}` inside one of its quoted strings does not close it, and one left open is refused. An empty branch filter counts as none. `GITHUB_TOKEN` is not counted: its reach is the job's `permissions:`. A job that calls a reusable workflow of this repository is followed: each called job is judged as a tag job, with the secrets the caller hands it. A workflow file the reader refuses, or a called one that is missing, fails: it could start on a tag unseen.
- **RL-3** — no job a tag can start runs in `PRODUCTION_ENVIRONMENT` (default `production`, case ignored) or in an environment named by an expression, and none reads a secret `PRODUCTION_SECRETS_RE` matches (case ignored; default `^$`, none declared, a note), nor every secret once one is declared. A tag job that calls a workflow of another repository fails too: its jobs cannot be read, and they could run in production.
- **RL-4** — `node --test scripts/guards.d/32-release/release-tags.test.mjs`, the reader and its refusals.
- **RL-5** — advisory, online: an active tag ruleset whose conditions include `refs/tags/v*` (or every tag) and do not exclude it again restricts the update and deletion of `v*` tags; a second note when their creation is left open, which is right only where a workflow creates the tags. Read with the GitHub CLI and the repository of `GITHUB_REPOSITORY` or `origin`; a note, never a failure, when it is missing, offline, or the token cannot read rulesets.
- **Not checked.** A `workflow_run` chained after a tag workflow, a dispatch run on a tag, the environment's own protection (its tag policy, its reviewers), what a secret can actually do, and who pushed a tag. A job guarded by an `if:` that excludes tags is still judged: a branch filter on the trigger is the way to keep tags out.

## Limits

- The guard reads the workflow files, not GitHub's settings: an environment named `release` whose secrets reach production passes. The environment's content is the owner's to keep narrow.
- The tag ruleset lives in GitHub, not in the repository: the seed is a copy to import, and RL-5 only reports.
- Offering the kit's own changelog-fragment release to projects is a separate decision; this module does not ship it.
