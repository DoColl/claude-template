## ADDED Requirements

### Requirement: A retired or replaced module is carried over
`update` SHALL install the successor of a retired module, or drop it, keep the values both declare and remove its untouched files. A replaced module still shipped SHALL have its sections and blocks taken out; a retired one's sections SHALL be listed. Selecting a module with one it replaces, or a retired one, SHALL be refused.
Enforced by: `test/install.test.mjs` "update swaps a retired module for the one that replaces it…" and "adding a module that replaces an installed one swaps them…".

#### Scenario: a module retired for a successor
- **WHEN** the project lists a module the kit retired with `replacedBy`
- **THEN** `update` installs the successor, keeps the shared values and removes the old module's untouched files

#### Scenario: both selected
- **WHEN** `add` names a module and one it replaces
- **THEN** the command is refused
