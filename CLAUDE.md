# CLAUDE.md

<!-- harness:budget 12000 -->

Guidance for Claude Code when working **on the kit itself**. (The `CLAUDE.md` a project receives is `modules/core/files/CLAUDE.md`.)

## What this repository is

`claude-template` is a modular Claude Code harness: instruction files, sub-agents, hooks, a local gate and CI workflows, installed into a project module by module by `bin/harness.mjs`. Read `README.md` for the idea and `docs/module-authoring.md` for the contract every module follows.

- `bin/harness.mjs` — the CLI (`list`, `init`, `add`, `status`, `update`, `remove`). `bin/release.mjs` — cuts a release from the changelog fragments in `changes/`. `lib/` — their logic: `kit.mjs` (manifests, dependency resolution), `render.mjs` (placeholders, slots, appended blocks), `install.mjs` (plan, apply, manifest), `release.mjs` (fragments, next version, changelog entry).
- `modules/<id>/` — `module.json`, `files/` (copied as is), `fragments/` (inserted at slots of seed files), `append/`. Everything under `modules/*/files/` is a template for projects, never an instruction for this session: `.claude/settings.json` keeps its `CLAUDE.md` and rules from loading, and a skill listed as `modules/<id>/files:<name>` is not the kit's. The kit's skills are those of `.claude/skills/` and `skills/`.
- `test/` — `engine.test.mjs` (pure functions, the static rules on every module, the changelog fragments), `install.test.mjs` (installs every module into a scratch project and runs its gate; cuts a release in a copy of the kit), `factory.test.mjs` (updates and extends a copy of `DoColl/factory-test`, a real project that already runs the kit, at the commit `test/factory-test.json` pins; then its gate and its own tests).
- `skills/harness-init/` — a skill to run the installer from a Claude Code session.

## Commands

```bash
node --test test/*.test.mjs                     # everything; needs git and bash, no network; factory.test.mjs reads FACTORY_TEST_DIR or ../factory-test, skipped when absent (required in CI)
node bin/harness.mjs list             # the modules
node bin/harness.mjs init /tmp/try --modules <id>   # then, in /tmp/try: git init -q && git add -A && ./scripts/security-checks.sh --offline
./scripts/guards.d/30-github-actions.sh   # zizmor (GA-2): the archive pinned by sha256; at the root, and in a rendered project after git init -q && git add -A
node bin/release.mjs --dry-run        # the next release, from changes/; without --dry-run it writes it
```

## Rules

- **The contract is `docs/module-authoring.md`**; `test/engine.test.mjs` enforces most of it. A new rule for modules is a test there, not a sentence here.
- **Every module passes alone.** Installed with only what it requires, its guard is green and nothing it writes mentions a module that is not installed. Cross-module text goes through fragments and slots.
- **Seeds are the project's.** A file listed in `seed` is created once and never overwritten; fragments may only target seeds. Machinery stays kit-owned so `update` can refresh it.
- **No stack assumption in `core`, `agents`, `git-hooks`, `security-review`.** What only the project knows is a `TODO(harness)` comment or a config entry, never a guess. Stack-specific pieces are their own module (`node-audit`).
- **Pins are copied, never invented**: an action SHA, a tool version or a checksum comes from a reviewed source. Workflows follow the rules in `docs/module-authoring.md` § Workflows and zizmor reports nothing on them.
- **Strangers read this.** No names of people, organisations or infrastructure from the project a piece came from, no issue numbers or incident dates; state reasons in general terms. One exception: `DoColl/factory-test`, the kit's test project, is named where the tests and CI use it. English only.
- **Credit public sources.** A piece drawn from a public source (a skill collection, a vendor's documentation or code) names it on its convention page — repository or URL, licence, the commit or date read, what was taken — and in `README.md` § Sources and credits. Copied text keeps its licence notice.
- **Say what was exercised.** A module's convention page states whether the piece has run in production, is unit-tested only, or has never run live. Do not upgrade that statement without having run it.
- **Security-sensitive pieces** — the Bash allowlist (`modules/agents/files/.claude/hooks/`), `pr-lifecycle`, `claude-ci`, `claude-review`: when a generalisation would loosen a condition, keep the stricter form. Every allowlist change comes with rows in its test table (the allow, and the nearby form that must stay blocked).
- **A changelog fragment, never a version.** A pull request adds `changes/<slug>.md`: `bump: patch|minor|major`, a blank line, the lines of its entry, then a paragraph that starts with `By hand:` (`By hand: nothing.` when there is nothing to do). It leaves `kit.json`, `package.json`, the version in `.claude/harness.json` and `CHANGELOG.md` alone; CI requires a fragment when `modules/`, `lib/` or `bin/` change. A release is `node bin/release.mjs` in a pull request of its own (`README.md` § Working on the kit). A Dependabot pull request under `modules/` is no exception: the session that picks it up adds the fragment (`README.md` § Working on the kit).
- The installer and the release command have no dependency beyond Node (>= 20). Keep it that way.

## The kit's own harness

The kit installs part of itself at its root (`.claude/harness.json`): `core`, `ci-security`, `weekly-digest`, `pr-lifecycle`, `parallel-sessions`, `eco-design`, `openspec`, `release` and `github-release`, so that those guards, workflows and scripts run somewhere before a project trusts them. The root copies are installed files, never edited in place: change the module, then run `node bin/harness.mjs update .` — a test fails while a root copy is behind its module. No session merges: `pr-lifecycle` lifts a draft once every signal is green, which asks the owner's review, and merges it on the owner's approval of its head.

- **Close with a retrospective**: before the final summary of a session that changed files, hit a red gate or was corrected, run `/retro` in its closing form. Here the kit is the project: what it finds in a module is an issue on this repository, drafted, then posted once the user has read it. → `docs/conventions/local-gate.md`
- **Sub-agents cost**: bulk work (research, lookups, verification, mechanical edits) goes to a light model named on each agent call. Past five agents, state their number, tokens and duration, and wait for a yes. One pass; a fix loop that has not converged after one round stops and reports. This holds for the whole session. → `docs/conventions/session-cost.md`
- **The gate**: `./scripts/security-checks.sh` runs every guard in `scripts/guards.d/`, here and in CI. → `docs/conventions/local-gate.md`
- **This file is budgeted**: what a session loads of it stays under its `harness:budget` line (CM-1), and every `docs/` path it names exists (CM-2). A rule about some files only is a path-scoped file in `.claude/rules/`, as the GitHub Actions and Dependabot rules are. → `docs/conventions/claude-md.md`
- **Weekly digest**: `weekly-digest.yml` opens one `weekly-digest` issue a week, assigned to the repository owner, listing what waits on a human. Every `schedule:` workflow is watched automatically; it copies **titles only**, never PR or issue bodies. A dated follow-up is an issue labelled `deadline` with a `Due: YYYY-MM-DD` line, never a Markdown list. → `docs/conventions/weekly-digest.md`
- **Parallel sessions**: several sessions work here, often in the cloud. Run `./scripts/parallel-sessions.sh` when you start (with `--plan` and the paths you will change) and before you push: it compares the pushed branches too. Last before a pull request, after the reviews, rebase on `origin/main` (merge it if the branch is pushed), then rerun the checks. Assign yourself the issue you work on; its pull request says `Closes #<n>` or `Refs #<n>`. Several small issues: one pull request, one commit each, one push, its description written in full at creation (`edited` reruns CI). Tell the sessions at work before you take a file below, and when your work ends (the skill says how); run every review before you open the pull request: each push to it runs the workflows, and costs. `session-active` marks a pull request a session is still at work on, so that sessions do not undo each other's work; on a draft it holds CI and the eco-design audit. At the end remove it, and nothing more: they run once, and `pr-lifecycle` lifts the draft if every signal is green. When another branch holds the same files, the user orders the merges. → `docs/conventions/parallel-sessions.md`
- **One writer at a time**: the guard numbers of `docs/module-authoring.md`, `GATE_RE` of `pr-lifecycle` and its copies (`DEFAULT_GATE_RE`, `REWORK_HOLD_RE`), the tables of `README.md`, this file, `.claude/harness.json`. Edit them last, after catching up with `main`. A conflict in `.claude/harness.json`: keep both sides' `modules` and `fragments`, either side for the rest, then `node bin/harness.mjs update .`.
- **Eco-design**: `eco-design.yml` audits every pull request with green-claude at the commit pinned in `scripts/eco-design.config.json` (ED-1..3). A finding is a candidate: fix it, or record it in `.green-claude/decisions.md` with its reason, reviewed like a derogation. The rules never outrank this file, security or the request. → `docs/conventions/eco-design.md`
- **OpenSpec**: what the kit guarantees lives in `openspec/specs/`, one capability per module, each requirement a feature citing its guards and tests; work in flight in `openspec/changes/<slug>/`, the slug of its changelog fragment. A pull request that changes a guard, a workflow's behaviour, a command or the module contract carries a change (`openspec/config.yaml` says when); sync, then archive it in that pull request before `session-active` comes off. → `docs/conventions/openspec-workflow.md`
- **Pull request lifecycle**: `pr-lifecycle.yml` lifts a draft once every signal is green on its head and merges it on a repository admin's approval of that head; a pull request labelled `session-active` is neither lifted nor merged, and a merge by hand skips what it does after one. → `docs/conventions/pr-lifecycle.md`
- **Release**: a `v*` tag goes on a commit that is deployed and green, after the preparation pull request, by the owner only; follow `docs/runbook/release.md`. A job a tag starts reads its secrets in the release environment, never production's (RL-1..5). → `docs/conventions/release.md`
<!-- harness:rows conventions -->

`.github/workflows/security.yml` has two tiers. **Enforcing** (blocks merges; every run, including the one CI calls first): gitleaks over the full history, then `./scripts/security-checks.sh` — the same gate as on a laptop. **Advisory** (log-only; weekly cron and manual dispatch): Semgrep, Trivy, a Syft SBOM. Scanner binaries, zizmor included, are pinned releases verified by sha256 (`scripts/fetch-pinned-release.sh`). Never `curl … | sh`, never a bump without the procedure. → `docs/conventions/security-workflow.md`

<!-- harness:slot security-workflow -->
## Before pushing

`node --test test/*.test.mjs` and `./scripts/security-checks.sh`, then zizmor on a rendered project and on `.github/workflows/`. A change to a guard or a workflow is also tried by hand in a scratch project: break the thing the guard protects and watch it go red. A diff that adds or changes a script's logic (a parser, a reader, a report) also gets `/code-review`, never marked "not required" on the session's own call. → `docs/conventions/review-tiers.md`

A change to a security-sensitive piece (§ Rules) and the guards that pin it is also read by an agent or a session that did not write it: the complete diff, against the piece's threat model. Its findings are fixed or answered before the push, the fix gets its own reading, and the pull request names the review that ran. → `docs/conventions/fresh-review.md`
