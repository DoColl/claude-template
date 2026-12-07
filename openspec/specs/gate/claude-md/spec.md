# claude-md Specification

## Purpose
`CLAUDE.md` stays small enough to be read in full by every session, and every pointer it gives leads somewhere. Module `core`.

## Requirements

### Requirement: What a session loads stays under the budget
The gate SHALL fail when the `harness:budget` line is missing, or when `CLAUDE.md` without its block comments, plus the `.claude/rules/` files that have no `paths:`, exceeds that budget (CM-1).
Enforced by: CM-1; `test/install.test.mjs` "CM-1 and CM-2: the budget and the pointers of CLAUDE.md are enforced".

#### Scenario: an unscoped rule file
- **WHEN** a rule file without `paths:` pushes the loaded size past the budget
- **THEN** CM-1 fails and names the bytes the unscoped rules add

#### Scenario: a long comment
- **WHEN** the size on disk exceeds the budget only because of block comments
- **THEN** CM-1 passes

### Requirement: Every docs path named exists
The gate SHALL fail when `CLAUDE.md` names a `docs/….md` path that does not exist (CM-2).
Enforced by: CM-2; same test.

#### Scenario: a convention page removed
- **WHEN** a page named in `CLAUDE.md` is deleted
- **THEN** CM-2 fails

### Requirement: Module bullets and rules stay short and point to a page
A module's `CLAUDE.md` bullet SHALL be at most 400 bytes and point to a convention page the module installs; a rule file a module ships under `.claude/rules/` SHALL be path-scoped, at most 1200 bytes of rule, and end with such a pointer; all modules together SHALL keep `CLAUDE.md` well under its budget.
Enforced by: `test/engine.test.mjs` "CLAUDE.md bullets stay short…", "a rule a module ships under .claude/rules/ is path-scoped…"; `test/install.test.mjs` "all modules together…".

#### Scenario: a rule without paths
- **WHEN** a module ships a rule file with no `paths:` frontmatter
- **THEN** the kit's tests fail
