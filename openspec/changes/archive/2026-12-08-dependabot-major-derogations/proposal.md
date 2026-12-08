## Why

The unattended lane held a Dependabot major for an approval, except an indirect one whose changed paths matched neither `.github/` nor `MAJOR_HOLD_RE`. A project released indirect majors by narrowing one regular expression in the workflow: one value for every package, with no reason and no date, and no way to release a direct major it had judged safe.

## What Changes

- `MAJOR_HOLD_RE` is retired. Every Dependabot major, direct or indirect, holds unless `scripts/dependabot-majors.json` (a seed, empty as shipped) names its package and its ecosystem: an optional directory every changed path must be under, a reason, and a `review_by` date at most a year ahead. A path under `.github/` is never released.
- The day after `review_by`, the derogation releases nothing; PL-7 notes it and the weekly digest lists it. The gate never turns red on a calendar date.
- PL-7 refuses a malformed file; a pass that cannot read the file releases no major.
- The file joins the merge gate's held paths (`GATE_RE` and its copies): a derogation is never added by a pull request the lane merges itself.

## Impact

`modules/pr-lifecycle` (script, self-test, guard 39, workflow, module.json, page, the new seed), `modules/weekly-digest` (gate pattern copy, digest section), `modules/claude-rework` (hold pattern copy and its digest). A project that narrowed `MAJOR_HOLD_RE` writes the equivalent derogations by hand.
