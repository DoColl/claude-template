bump: minor

- `core`: RR-2 matches each `Derogation:` line of a review record to the pass it names, instead of comparing counts. A derogation written for one thing (a device run, say) no longer covers a review pass marked not run that it does not name. The format is `Derogation: <pass> — <reason> — review by YYYY-MM-DD`.
- `core`: every derogation carries a review date. RR-2 requires one on a derogation for a skipped pass (a day that exists, at most a year ahead); a date already past is a note, never a failure. The findings policy of a new project's `CLAUDE.md` says so of the Derogations table and of a review record.

By hand: under `REVIEW_RECORD=enforce`, an open pull request whose review record skips a pass now needs a derogation that names that pass and has a `review by YYYY-MM-DD` date; renew its record before its next run. `CLAUDE.md` is the project's (a seed) and is not updated: add the sentence on review dates to its § Findings policy if you want it there.
