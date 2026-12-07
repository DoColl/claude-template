# retro Specification

## Purpose
A session that changed files, hit a red gate or was corrected ends with a retrospective that turns what went wrong into a check, a pointer or an issue for the kit. Module `core`.

## Requirements

### Requirement: The retrospective proposes, the person decides
The `/retro` skill SHALL list the session's incidents and give each one destination, cheapest to enforce first, stopping at five candidates in its closing form; a fault in a kit-owned file SHALL become an issue drafted for the kit's repository in general terms, posted only once the user has read it and said yes.
Enforced by: no test; the rule that starts it is a sentence of `CLAUDE.md`, not a check.

#### Scenario: a fault in a kit guard
- **WHEN** the session found a bug in a kit-owned guard
- **THEN** the skill drafts an issue for the kit with no name, code or path of the project, and posts nothing without the user's yes

#### Scenario: unattended session
- **WHEN** no person is in the session
- **THEN** no retrospective runs and nothing is posted
