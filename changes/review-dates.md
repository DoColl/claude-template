bump: minor

- Every derogation the kit reads carries the same review date, `review by YYYY-MM-DD`: a day that exists, at most a year ahead to the day. A date already past is a note, never a failure. The shell guards share one helper, `review_date` in `scripts/guards.d/_lib.sh` (`core`); RR-2 keeps its own awk with the same bounds.
- `core`: a new guard, `13-derogation-dates.sh` (DD-1), checks the `Review by` cell of each row of the Derogations table of `SECURITY_REVIEW.md` and of every `SECURITY_REVIEW_<round>.md`. Before, no guard read it.
- `app-verification`: AV-2 counts a device-run derogation only in the dated form, `Derogation: device run — <reason> — review by YYYY-MM-DD`, which RR-2 also requires. An undated one covers nothing.
- `ci-security`: GA-3 requires each `ignore:` item and each `disable: true` of the zizmor config to end its line with a comment ending `review by YYYY-MM-DD`. An `ignore:` written as a flow list fails.
- `eco-design`: ED-4 requires each line of `.green-claude/decisions.md` that the audit reads as `ACCEPTED` to end with `review by YYYY-MM-DD`.

By hand: date the derogations you already have, or the gate turns red after `update`. That means the Derogations rows of `SECURITY_REVIEW*.md`, each triage entry of `.github/zizmor.yml` (at the end of its line, `# … review by YYYY-MM-DD`), each `ACCEPTED` line of `.green-claude/decisions.md`, and the `Derogation: device run` lines in open pull requests' review records. A project with none has nothing to do.
