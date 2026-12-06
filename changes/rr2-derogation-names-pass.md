bump: minor

- `core`: RR-2 matches each derogation of a review record to the pass it names, instead of comparing counts: a derogation written for one thing (a device run, say) no longer covers a review pass marked not run that it does not name. It reads a strict form, refused rather than interpreted when written otherwise: `- <pass>: not run`, `- <pass>: not run — not required: <why>`, `Derogation: <pass> — <reason> — review by YYYY-MM-DD`, each a block of its own; a derogation or a "not required" counts only in a plain-text record with nothing left open above it.
- `app-verification`: the device-run derogation is written with its review date, in RR-2's form.
- `core`: every derogation carries a review date. RR-2 requires one on a derogation for a skipped pass (a day that exists, at most a year ahead); a date already past is a note, never a failure. The findings policy of a new project's `CLAUDE.md` says so of the Derogations table and of a review record.

By hand: under `REVIEW_RECORD=enforce`, an open pull request whose review record skips a pass, or writes "not required", must use the strict forms in a plain-text record (`docs/conventions/review-tiers.md` § Checks, RR-2); renew its record before its next run. `CLAUDE.md` is the project's (a seed) and is not updated: add the sentence on review dates to its § Findings policy if you want it there.
