## Why

The findings policy asks for a review date on every derogation, and the review record's derogations carry one (RR-2). Four other derogations had none, or nothing read it: the device run's derogation (AV-2, whose own spec said the guard checked no date), the triage entries of the zizmor config, the ACCEPTED lines of the eco-design decisions, and the Derogations table of `SECURITY_REVIEW.md`. A derogation with no date to look at it again stays for good.

## What Changes

- One form everywhere: `review by YYYY-MM-DD`, a day that exists, at most a year ahead to the day; a date past is a note, never a failure. One check, `review_date` in `core`'s `_lib.sh`.
- `core`: new guard `13-derogation-dates.sh`, DD-1, on the `Review by` cell of each Derogations row of `SECURITY_REVIEW.md` and `SECURITY_REVIEW_<round>.md`.
- `app-verification`: AV-2 counts a device-run derogation only in the dated form RR-2 also reads.
- `ci-security`: GA-3, each `ignore:` item and `disable: true` of the zizmor config ends its line with its review date; a flow list fails.
- `eco-design`: ED-4, each line the audit reads as ACCEPTED ends with its review date.

## Impact

`modules/core` (`_lib.sh`, new guard, page, `SECURITY_REVIEW.md` text), `modules/app-verification`, `modules/ci-security`, `modules/eco-design`, `test/install.test.mjs`. A project with an undated derogation of these kinds goes red until it dates it.
