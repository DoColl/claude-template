# kit/repository-rules Specification

## Purpose
Rules the kit's own repository keeps so that strangers can read it and run it with Node alone. Not a module: the kit's own repository.

## Requirements

### Requirement: The kit's commands need Node alone
`bin/` and `lib/` SHALL import only Node's own modules (`node:…`) and each other, and `package.json` SHALL declare no dependency and `engines.node` `>=20`.
Enforced by: `test/engine.test.mjs` "bin/ and lib/ import only Node's own modules and each other, and package.json declares no dependency".

#### Scenario: a third-party import
- **WHEN** `lib/install.mjs` imports `yaml`
- **THEN** the engine test fails

### Requirement: No issue or pull request number in what strangers read
No file the kit tracks, outside its tests, SHALL refer to an issue or a pull request by its number (`#<n>`); the findings catalogue's example row is the one exception.
Enforced by: `test/engine.test.mjs` "no tracked file of the kit outside the tests refers to an issue or pull request by its number".

#### Scenario: a reason given by number
- **WHEN** a convention page gives the number of the issue a rule came from as its reason
- **THEN** the engine test fails

### Requirement: A public source is credited in two places
A convention page that draws on a public source SHALL have a § Sources, and README.md § Sources and credits SHALL point to exactly those pages; what a row says (repository or URL, licence, the commit or date read, what was taken) is read in review.
Enforced by: `test/engine.test.mjs` "the convention pages with a § Sources are exactly those README.md § Sources and credits points to".

#### Scenario: a page credits a source README does not
- **WHEN** a page gains a § Sources and README.md is left as it was
- **THEN** the engine test fails

### Requirement: The kit's text is written for strangers
The kit SHALL be written in English, name no person, organisation or infrastructure from the project a piece came from (`DoColl/factory-test` excepted) and no incident date, and each convention page SHALL say whether its piece has run in production, is unit-tested only or has never run live, never upgraded without a run.
Enforced by: convention — `CLAUDE.md` § Rules, read in review.

#### Scenario: a status upgraded without a run
- **WHEN** a page says a piece ran live and nobody watched it run
- **THEN** the review refuses the change
