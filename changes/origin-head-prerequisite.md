bump: patch

- core: `docs/conventions/review-tiers.md` now holds the `origin/HEAD` step that `/security-review` needs, and the rule for a required pass that cannot start: fix the prerequisite, or ask the owner; never run another pass in its place. It was only in the `security-review` module's page, which a project installed without that module never had.
- core: RR-3 in `12-review-record.sh`, a note outside GitHub Actions when a clone with an `origin` remote has no `origin/HEAD`, or one left on a pruned branch. Never a failure, even under `REVIEW_RECORD=enforce`.
- security-review: its page points to the step in `review-tiers.md`.

By hand: nothing. A clone the gate notes under RR-3 runs `git remote set-head origin --auto` once.
