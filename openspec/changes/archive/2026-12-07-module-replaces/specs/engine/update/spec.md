## ADDED Requirements

### Requirement: A retired or replaced module is carried over
`update` SHALL install the successor of a retired module, or drop it when none replaces it, keep the values both declare, remove its untouched files and count its fragments as the successor's at the same slot. `add` SHALL drop the module the new one replaces; selecting both, or a retired module, SHALL be refused.
Enforced by: `test/install.test.mjs` "update swaps a retired module for the one that replaces it…" and "adding a module that replaces an installed one swaps them…".

#### Scenario: a module retired for a successor
- **WHEN** the project lists a module the kit retired with `replacedBy`
- **THEN** `update` installs the successor, keeps the shared values and removes the old module's untouched files

#### Scenario: both selected
- **WHEN** `add` names a module and one it replaces
- **THEN** the command is refused
