# changelog-fragments Specification

## Purpose
How a pull request records what it changes for the kit's next release, without touching the version: one fragment under `changes/`, which the release turns into a CHANGELOG.md entry and `update` turns into the steps a project must do by hand.

## Requirements

### Requirement: A fragment has one strict shape
A fragment SHALL be `changes/<slug>.md` (slug in a-z, 0-9 and -), starting with `bump: patch|minor|major`, a blank line, the lines of the entry, and a last paragraph starting `By hand: ` and a sentence (`By hand: nothing.` when there is nothing to do); it SHALL hold no heading outside a code fence, no `## <digit>` line even inside one, and only one line starting with `By hand`.
Enforced by: `test/engine.test.mjs` "parseFragment refuses…", "parseFragment reads…", "readFragments…".

#### Scenario: no By hand part
- **WHEN** a fragment ends without a paragraph starting `By hand:`
- **THEN** reading it fails and says what the last paragraph must be

#### Scenario: a heading in a fragment
- **WHEN** a fragment holds a `## ` line outside a code fence
- **THEN** reading it fails; a `#` line inside a fence is accepted, a `## 1` line inside a fence is not

#### Scenario: a stray file
- **WHEN** `changes/` holds `Notes.txt` or a sub-directory
- **THEN** reading the fragments fails and lists every problem, one line each

### Requirement: Waiting fragments always make a valid next entry
Every fragment waiting on the default branch SHALL parse, and together they SHALL make an entry that can go on top of CHANGELOG.md for the next version.
Enforced by: `test/engine.test.mjs` "every changelog fragment waiting in changes/ is well formed, and together they make the next entry".

#### Scenario: malformed fragment in a pull request
- **WHEN** a pull request adds a fragment without its bump line
- **THEN** the kit's tests fail on that pull request

### Requirement: A change to the kit's code carries a fragment
CI SHALL fail a pull request that changes `modules/`, `lib/` or `bin/` and adds no new file under `changes/`; editing a fragment already waiting SHALL NOT count, and CI SHALL refuse to judge anything but the merge commit of a pull request.
Enforced by: `test/install.test.mjs` "CI: a pull request that changes modules/, lib/ or bin/ adds a changelog fragment under changes/" (the `Changelog fragment` step of `.github/workflows/ci.yml`).

#### Scenario: lib/ without a fragment
- **WHEN** a pull request changes `lib/a.mjs` and adds no fragment
- **THEN** the step fails with "This pull request changes modules/, lib/ or bin/ and adds no changelog fragment"

#### Scenario: documentation only
- **WHEN** a pull request changes only `docs/`
- **THEN** the step passes without a fragment

#### Scenario: main gains a fragment meanwhile
- **WHEN** the pull request changes `lib/` and only the default branch added a fragment
- **THEN** the step fails

### Requirement: The version is never edited by hand in a pull request
A pull request other than a release SHALL leave `kit.json`, `package.json`, the version in `.claude/harness.json` and CHANGELOG.md alone; that the three agree is `engine/install`'s.
Enforced by: convention — a rule of `CLAUDE.md`, read in review; at the kit's root `pr-lifecycle` leaves a pull request that changes `kit.json` to a merge by hand (`MANUAL_MERGE_RE`).

#### Scenario: a version bumped in a feature pull request
- **WHEN** a pull request other than a release changes `kit.json`
- **THEN** the review asks for a changelog fragment instead
