bump: minor

- `core`: RR-2, in the review-record guard: a pass the pull request's `## Review record` marks "not run" says "not required" on its line or is covered by a `Derogation:` line; a required pass skipped on the session's own judgement is noted, refused under `REVIEW_RECORD=enforce`. The review-tiers page says that proportion is not a reason to skip a required pass.

By hand: a project whose review records write "not run" (or "skipped") for a pass its tier does not require adds "not required" after it on that line, or RR-2 notes it. Where `REVIEW_RECORD=enforce` is set for RR-1, it applies to RR-2 too: such a record then fails the gate until it is written that way.
