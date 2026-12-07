# Dependabot

**Rule (`.claude/rules/dependabot.md`, loaded when a session reads or edits `.github/dependabot.yml`):** patch and minor updates stay in separate groups, behind a `cooldown`; `ignore` holds the deliberate pins only, each with its reason and a dated freeze in `scripts/dependency-freezes.json`. Dependabot does not see lockfile overrides, vendored code, patches or the scanner pins of `security.yml`: the periodic audit stays the net.

## Why

Dependabot is the cheapest way to keep dependencies and action pins current, and the easiest to misread as coverage. It proposes; it does not audit. The configuration below makes its pull requests small enough to trust in batches, slow enough to dodge a freshly compromised release, and honest about what it never looks at.

## Details

Config: `.github/dependabot.yml`, weekly. The kit ships the `github-actions` ecosystem — it keeps the 40-character SHA pins current, which GA-1 enforces — and a commented block showing the shape for the project's own ecosystems.

- **Grouped patch and minor, deliberately split.** Each ecosystem declares a `*-patch` and a `*-minor` group rather than one mixed group. A minor group whose CI goes red must not hold the patches, and where merges are unattended the two do not deserve the same trust. Majors stay ungrouped: each is a decision.
- **A dependency joins the first group it matches.** A group that must not hold the others — actions pinned in a workflow that is always merged by hand, for instance — is declared first.
- **`cooldown`** keeps a freshly published version out of the merge path: a compromised release is usually withdrawn within days. Use a shorter delay for a patch than for a minor where the ecosystem supports per-semver days, a flat delay otherwise. It does not apply to **security updates**, which are proposed at once.
- **`ignore` = the deliberate pins.** A major that is a migration to schedule, a set of packages that must move together through their own tool, a version coupled to something no pull-request check exercises. Each entry carries its reason as a comment, and a freeze in `scripts/dependency-freezes.json` with a date to look again (§ Freezes, DF-2). A pin without a reason is drift waiting to be rediscovered.
- **`open-pull-requests-limit`**: past the limit Dependabot opens nothing, groups included. Set it above the number of groups the ecosystem can open in one week.
- **Pull requests on `.github/workflows/**` may need a hand merge.** A merge made with `GITHUB_TOKEN` can be refused for workflow files unless the token has `workflows: write`, which nothing automated should hold. When an automated merge fails with a 403 while CI is green, merge by eye; nothing is broken.
- **If merges are unattended** (the unattended lane of the pr-lifecycle module), the lane reads the update metadata of these pull requests. Read that module's convention page before adding a group, and never add an `allow:` key without it: widening what version updates cover changes what the gate believes about a pull request.

### Freezes

An `ignore` entry removes the only signal that a dependency is falling behind. With a reason and no date, nothing says when to look again: majors ship, and the gap is found the day an advisory hits a package only the old line still uses, with no fix on that line — the audit gate goes red on every pull request, and the ways out are a derogation or the migration that was postponed.

`scripts/dependency-freezes.json` (yours: the kit never overwrites it) holds one freeze per `ignore` entry:

```json
{
  "freezes": [
    {
      "ecosystem": "npm",
      "directory": "/",
      "dependency": "framework-*",
      "reason": "the framework's packages move together through its CLI and need device testing",
      "review_by": "2027-03-01",
      "track": { "package": "framework", "max_majors_behind": 1 }
    }
  ]
}
```

- **`ecosystem`, `directory`, `dependency`** spell the `package-ecosystem`, the `directory` and the `dependency-name` of the ignore entry (`/app/` and `/app` are the same directory). One freeze per ecosystem, directory and dependency: the same ignore in two blocks of that directory (another `target-branch`) shares one freeze, with one reason and one date.
- **`reason`** — why it is frozen, and what would lift it.
- **`review_by`** — `YYYY-MM-DD`, at most 366 days ahead: an edit cannot push the review out of sight. Past that date the freeze still holds; it is reported, not enforced (below).
- **`track`** (optional, npm only) — one package whose lag the freeze bounds, `max_majors_behind` from 0 to 3. A scheduled report can compare the major in the lockfile with the latest published one.

**DF-2** fails when an ignore entry has no freeze, a freeze matches no ignore entry, or a freeze is malformed (a missing field, an unknown key, a date that is not one or is too far ahead). A review date that has passed is a note on every run, never a failure: the gate must not turn red on a calendar date.

**The reader of `dependabot.yml` fails closed.** It reads the block style Dependabot documents for `ignore` — a list of mappings with `dependency-name`, `versions` and `update-types`, each value a scalar, a one-line `[…]` list or a block list — and refuses anything else with the line: a flow-style `ignore`, an anchor, an alias or a merge key, an unknown key, an entry with no single `dependency-name`, an `ignore` in a block with `directories` (give each directory its own block), a key written twice in a block, a quoted value holding ` #`, a second YAML document. An entry it could not read would be an ignore with no freeze.

### Blind spots

Dependabot neither updates nor warns about:

- **lockfile overrides or resolutions** — including when an override is itself pinned to a vulnerable version, which is exactly where forced fixes accumulate;
- **vendored code and patches** applied at install time;
- **tool pins held in a workflow's `env:`** — the scanner versions and checksums of `security.yml`, bumped by hand (`docs/conventions/security-workflow.md` § Pinned scanners);
- **image references outside a Dockerfile** — `services.<id>.image` in a workflow, and compose files unless their ecosystem is enabled.

Dependabot does not replace the periodic audit; it complements it.

### Couplings semver cannot express

When two versions must move together — a test runner and the container image that ships its browsers, a runtime and its type definitions — Dependabot will bump one side alone and a green check may prove nothing. Give each such coupling a guard in `scripts/guards.d/50-project.sh` that names both sides and says which one to bump.

### Remediating a transitive advisory

Prefer a targeted update of the one package, then read the lockfile diff and refuse any change outside the advisory's package. A blanket "fix everything" command resolves an advisory by whatever change satisfies the resolver, including downgrades of unrelated packages.

## Checks

- **GA-1** keeps the action pins in the form Dependabot maintains (`@<sha> # vX.Y.Z`).
- **DF-1** — `node --test scripts/dependency-freezes.test.mjs`: the reader refuses the shapes it does not read, the register refuses a freeze with no reason, no date or a date past the bound (`scripts/guards.d/30-dependency-freezes.sh`).
- **DF-2** — each `ignore` entry has its freeze in `scripts/dependency-freezes.json`, and each freeze an ignore entry; a lapsed review date is a note (§ Freezes). Needs Node: skipped without it on a laptop, failed in CI.
- Beyond `ignore`, nothing checks the shape of `dependabot.yml` itself in this module. The pr-lifecycle module adds its own guard on it (PL-6).

## History

- Installed with the kit.
- Freezes and DF-1/DF-2 added: a project had frozen a framework through `ignore`, with its reason and no date. Four majors later, high advisories hit a package only the old framework used, with no fix on its line, and the audit gate went red on every pull request. Unit-tested only (the reader's shapes, the register's bounds, a lapsed date); not yet run on a project with a real freeze.
