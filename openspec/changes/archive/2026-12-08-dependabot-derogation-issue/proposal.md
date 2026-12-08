## Why

A derogation for a Dependabot major carries a review date, and past it the derogation releases nothing; but nothing reminds anyone before or on that day other than a line of the weekly digest's own section. The kit's dated follow-ups are issues labelled `deadline` with a `Due:` line, which the digest already lists: a derogation should be one of them, so that the review shows where every other deadline does and someone owns it.

## What Changes

- `pr-lifecycle`: each derogation of `scripts/dependabot-majors.json` names its follow-up, `issue`, the number of an issue of the repository; PL-7 refuses a derogation without a positive whole number there. What a derogation releases does not change.
- `weekly-digest`: the Dependabot major derogations section also lists a derogation whose follow-up is not an open issue labelled `deadline` due on its `review_by`.

## Impact

`modules/pr-lifecycle` (script, page, self-test), `modules/weekly-digest` (script, page, self-test), `test/install.test.mjs`. A project with derogations adds an `issue` to each, or PL-7 turns red after `update`.
