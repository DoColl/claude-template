## ADDED Requirements

### Requirement: A module's optional pieces follow an on/off value
A module SHALL name in `optional`, under an on/off placeholder of its own, kit-owned files and fragments it ships, installed only while that value is `on`. Turned off, an untouched file SHALL be removed and an edited one listed, a fragment taken out of its seed, and later updates SHALL keep them out.
Enforced by: `test/engine.test.mjs` "loadKit: an optional piece is a shipped kit-owned file…"; `test/install.test.mjs` "release: GITHUB_RELEASE=off…".

#### Scenario: a piece that is not the module's
- **WHEN** `optional` names a file the module does not ship, a seed, or a placeholder whose pattern is not `on|off`
- **THEN** loading the kit fails

#### Scenario: turned off after install
- **WHEN** a project runs `update --set <KEY>=off`
- **THEN** the untouched files it covers are removed, its fragments taken out of their seeds, and the next `update` leaves them out
