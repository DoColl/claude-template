## Why

Several requirements were written with SHALL although nothing checks them, and some rules the kit relies on were not specified at all. A reader could not tell what the kit guarantees from what it asks a session or a person to do.

## What Changes

- An `Enforced by:` line now names a guard ID or a test, or says `convention — <where the rule lives>` (asked of a session or a person, read in review) or `untested — <why>` (machinery no test reaches). An engine test refuses any other line.
- Real checks where they are cheap: each shipped agent declares its model, the `agents` module none on opus; the `pre-commit` hook against a stand-in gitleaks; `release.yml`'s step against a stand-in `gh`; the advisory tier of `security.yml` read statically; the weekly digest's `publish()` against a stand-in API, and its workflow not running WD-1; `bin/` and `lib/` importing only Node; no issue number in a tracked file outside the tests; the pages with a § Sources and README's credits naming each other.
- Marked `convention`: verified delegation, the `security-reviewer` pass, `/retro`, the version left alone outside a release, the findings catalogue's rules, the kit's writing rules.
- New specs: `gate/findings-catalogue` (core's `SECURITY_REVIEW.md` and `50-project.sh`) and `kit/repository-rules`.

## Impact

`modules/weekly-digest` (`publish` exported, three self-tests) and its root copy, `test/engine.test.mjs`, `test/install.test.mjs`, the specs named above.
