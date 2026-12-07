## ADDED Requirements

### Requirement: Replaced and retired modules are declared both ways
A module's `replaces` SHALL name other modules that the kit ships or retires, none it requires or declares `incompatible`. Each `kit.json` `retired` entry SHALL give `since` and `reason`, name no module still shipped, and its `replacedBy` SHALL be the module whose `replaces` lists it.
Enforced by: `test/engine.test.mjs` "loadKit: a module replaces another module or a retired one, and kit.json says where a retired module went".

#### Scenario: a replacement without its tombstone
- **WHEN** a module replaces a module that is neither shipped nor listed in `retired`
- **THEN** loading the kit fails and names the module

#### Scenario: a tombstone pointing at the wrong successor
- **WHEN** a retired module's `replacedBy` is missing while another module replaces it
- **THEN** loading the kit fails
