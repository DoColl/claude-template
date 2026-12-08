# kit/skills Specification

## Purpose
The skills under `skills/` (`harness-init`, `harness-adopt`, `harness-update`) drive `bin/harness.mjs` from a Claude Code session. Not a module: the kit's own repository.

## Requirements

### Requirement: The skills name only what the CLI has
Every `harness.mjs <command>` a skill names SHALL be a command of `bin/harness.mjs`, with options it parses. The rest of a skill's procedure is read, not tested; `harness-init` has never run live.
Enforced by: `test/engine.test.mjs` "the kit's skills name only commands and options bin/harness.mjs has"; the procedure is a convention.

#### Scenario: a renamed option
- **WHEN** the CLI renames an option a skill still names
- **THEN** the engine test fails
