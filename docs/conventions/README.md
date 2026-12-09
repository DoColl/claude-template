# docs/conventions — the detail behind CLAUDE.md

`CLAUDE.md` is loaded into every Claude Code session, so it carries operative rules only and stays under a byte budget. Each file here holds what would otherwise be a long bullet of `CLAUDE.md`: the full rule, the reasons behind it and its history (incidents, pull requests, dates). `CLAUDE.md` points at the file; read it when you work in that area.

Decisions that outlive their context (a technology, a pattern, a trade-off) go to `docs/adr/`. Procedures someone will follow under pressure go to `docs/runbook/`.

## Adding a convention

1. Copy `_template.md` to `<slug>.md` and fill it in.
2. Add a bullet of at most 400 bytes under "Key conventions" in `CLAUDE.md`, ending with `→ docs/conventions/<slug>.md`. A rule that only concerns some files goes to `.claude/rules/<slug>.md` with a `paths:` list instead (`claude-md.md` § Path-scoped rules).
3. Add a row to the index below.
4. If the rule can be checked mechanically, add the guard and name its ID in the file.

## Index

| File | Topic | Source |
|---|---|---|
| `claude-md.md` | CLAUDE.md as a budgeted index: byte budget, pointers, what goes where | CM-1, CM-2 |
| `local-gate.md` | The gate, the guards directory, IDs for findings, kit files and their hashes | HD-1 |
| `review-tiers.md` | Which review a diff gets before a push: three tiers by what the change can do | — |
| `session-cost.md` | What a session spends on sub-agents: light models for bulk work, an estimate first, one pass, a stop rule | — |
| `security-workflow.md` | `security.yml`: enforcing and advisory tiers, wiring into CI, pinned scanners and how to bump them | ci-security |
| `github-actions-rules.md` | Workflow rules: zizmor at zero, SHA pins, token scope, artifact retention | GA-1, GA-2 |
| `dependabot.md` | Dependabot: separate patch and minor groups, cooldown, deliberate pins, blind spots | ci-security |
| `weekly-digest.md` | Weekly digest of what waits on a human: sections, thresholds, titles-only rule, `deadline` issues | WD-1 |
| `parallel-sessions.md` | Several sessions on one repository: what a worktree shares, the report of stale bases and shared files, messages between sessions | PS-1, PS-2 |
| `fresh-review.md` | The kit's own: a change to the allowlist, `pr-lifecycle`, `claude-ci` or `claude-review` is read in a fresh context before the push | — |
| `eco-design.md` | The green-claude audit of every pull request: what counts as new, blocking, decisions, the pin, the detector left out, the plugin in sessions | ED-1..3 |
| `openspec-workflow.md` | Specs versus changes, the propose → apply → sync → archive loop, generated files | OS-1 |
| `pr-lifecycle.md` | From the last push to the merge: drafts lifted on green signals, merged on an admin's approval of the head, branches deleted, push workflows started again | PL-1..5 |
| `release.md` | Deploy is not release; a tag names a deployed green commit, only the owner pushes one, and the jobs it starts hold the least they need | RL-1..5 |
| `github-release.md` | The GitHub Release of each `v*` tag, published by a workflow with the notes GitHub generates; when to leave it out | — |
<!-- harness:rows conventions-index -->
<!-- TODO(harness): one row per convention of your own. -->
