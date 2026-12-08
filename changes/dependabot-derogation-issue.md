bump: minor

- `pr-lifecycle`: each derogation of `scripts/dependabot-majors.json` names its follow-up, `issue`: the number of an issue of the repository labelled `deadline` whose `Due:` line is the derogation's `review_by`. PL-7 refuses a derogation without one. What a derogation releases is unchanged.
- `weekly-digest`: the Dependabot major derogations section also lists a derogation whose follow-up is not an open `deadline` issue due on its `review_by` (closed, unlabelled, another day or no day).

By hand: for each derogation in `scripts/dependabot-majors.json`, open an issue labelled `deadline` with a `Due: <its review_by>` line and add its number as `"issue": <n>`, or PL-7 turns red after `update`. A project with no derogation has nothing to do.
