bump: minor

- `core`: on a tier-2 diff that adds or changes a script's logic (a parser, a reader of a config file, a lockfile or the network, a report), `/code-review` is required too (`review-tiers.md`, the `CLAUDE.md` template's pass list). A tier-2 diff limited to configuration, a pattern or a guard's check line still skips it; in doubt, the diff has logic.
- `core`: `/retro` lists as an incident every pass the session itself wrote "not run" or "not required" in its review record, and checks it against the tier rules.

By hand: `CLAUDE.md` is a seed. In § Before pushing of an installed project, change the `/code-review` line to read `(tier 3; tier 2 when the diff adds or changes a script's logic)`.
