# kit/root-installation Specification

## Purpose
The kit runs part of itself at its root (`.claude/harness.json`), so that those guards, workflows and scripts run somewhere before a project trusts them. Not a module: the kit's own repository.

## Requirements

### Requirement: The root copies follow their modules
The files installed at the kit's root SHALL be what the modules ship today: none behind its module, edited in place or missing a slot for its fragments.
Enforced by: `test/install.test.mjs` "the kit's own installation is what the modules ship today"; HD-1 at the root.

#### Scenario: a module changed, the root not updated
- **WHEN** a module's file changes and `node bin/harness.mjs update .` was not run
- **THEN** the test fails and names the command

### Requirement: The kit's pages name the modules it runs
`README.md` and `CLAUDE.md` SHALL each name, in one sentence, exactly the modules installed at the root; `README.md` and the `harness-init` skill SHALL give the same day-1 command.
Enforced by: `test/install.test.mjs` "README.md and CLAUDE.md name exactly the modules installed at the kit's root", "day-1 and the pull-request flow install in one run…".

#### Scenario: a module added at the root
- **WHEN** a module is installed at the root and `CLAUDE.md` does not name it
- **THEN** the test fails
