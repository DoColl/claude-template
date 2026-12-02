bump: minor

- `ci-security`: every `ignore` entry of `.github/dependabot.yml` has a freeze in `scripts/dependency-freezes.json` (a new seed), with a reason, a `review_by` date at most a year ahead and, optionally, one npm package whose lag in majors is bounded. DF-1 is the self-test. DF-2 fails on an ignore without a freeze, on a freeze without an ignore, on a malformed freeze or on a shape of `ignore` its reader does not read. A lapsed date is only a note.
- `weekly-digest`: where the register exists, a "Dependency freezes" section lists the freezes due for review within 30 days or overdue. It also lists the tracked packages behind their bound, read from the lockfile and the public npm registry; a failed read is one line, never a failed digest.
- `auto-merge`, `claude-rework`, `weekly-digest`: the register and its script are held like the other files the gate reads (`CLAUDE_GATE_RE`, `REWORK_HOLD_RE`, `DEFAULT_GATE_RE`, AM-1 rows).

By hand: with `ci-security`, a project whose `.github/dependabot.yml` has `ignore` entries writes a freeze for each in `scripts/dependency-freezes.json` (`docs/conventions/dependabot.md` § Freezes), or DF-2 fails after the update.
