# kit/ci Specification

## Purpose
The kit's own CI proves what it ships before a project trusts it: the oldest and a current Node, a real project updated by the kit, and the workflows a project gets. Not a module: the kit's own repository.

## Requirements

### Requirement: CI tests the kit on two Node versions and a real project
`ci.yml` SHALL run the engine tests and a full render on Node 20, then every test on Node 24 with `DoColl/factory-test` checked out at the commit `test/factory-test.json` pins, then render every module and run GA-2 (zizmor) on the result. `factory.test.mjs` SHALL fail, not skip, when that project is missing and `CI` is set.
Enforced by: `test/engine.test.mjs` "the kit's CI runs the engine tests on Node 20…"; the factory-test requirement is `factory.test.mjs`'s own assertion.

#### Scenario: the Node 20 step removed
- **WHEN** `ci.yml` no longer runs the engine tests on Node 20
- **THEN** the engine test fails
