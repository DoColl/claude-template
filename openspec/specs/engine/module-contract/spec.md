# module-contract Specification

## Purpose
What every module under `modules/<id>/` declares and may contain, so that the installer can resolve, install and remove it without knowing it. The contract is written out in `docs/module-authoring.md`; this spec states what the kit guarantees about it.

## Requirements

### Requirement: Manifests are checked before anything is installed
The kit SHALL load every `modules/<id>/module.json` and refuse a kit whose manifests are malformed: an unknown key, an `id` other than the directory name, an unknown `phase`, or an `incompatible` entry that is not declared on both sides with one guard.
Enforced by: `test/engine.test.mjs` "loadKit rejects malformed kits", "loadKit: an incompatibility is declared on both sides…".

#### Scenario: the kit's own modules
- **WHEN** the kit's tests run
- **THEN** they fail unless `core` is flagged required and every module declares a known phase ("the kit has a required core…")

#### Scenario: unknown key
- **WHEN** a `module.json` holds a key the contract does not list
- **THEN** loading the kit fails and names the module

#### Scenario: one-sided incompatibility
- **WHEN** module A declares module B incompatible and B does not declare A
- **THEN** loading the kit fails

### Requirement: Selection resolves requirements in install order
Installing a set of modules SHALL also install every module they require, transitively, and `core` always, sorted by `order`.
Enforced by: `test/engine.test.mjs` "resolveSelection adds requirements and required modules, in install order".

#### Scenario: a module that requires another
- **WHEN** a person asks for a module that requires another
- **THEN** `core`, the required module and the module asked for are installed, sorted by `order`

### Requirement: Placeholders are declared once, with one spec
Every `__HARNESS_<KEY>__` a module uses SHALL be declared by the module or by a module it requires, and a key declared by several modules SHALL carry an identical spec.
Enforced by: `test/engine.test.mjs` "every placeholder a module uses is declared…", "a placeholder declared by several modules has one spec".

#### Scenario: undeclared placeholder
- **WHEN** a module's file uses a key no module in its requirements declares
- **THEN** the kit's tests fail

### Requirement: Files have one owner
No two modules SHALL ship the same path, no module SHALL ship the manifest `.claude/harness.json`, and a marker asking the project to fill something in SHALL appear only in seed files.
Enforced by: `test/engine.test.mjs` "no two modules ship the same path, and none ships the manifest", "no kit-owned file asks the project to edit it…".

#### Scenario: a kit-owned script asks to be edited
- **WHEN** a kit-owned file asks the project to edit it
- **THEN** the kit's tests fail

### Requirement: Fragments target seeds at existing slots
A fragment SHALL target a seed file and a slot that the installed seed provides.
Enforced by: `test/engine.test.mjs` "every fragment targets a seed file and a slot that will be there".

#### Scenario: fragment aimed at a kit-owned file
- **WHEN** a module ships a fragment for a file that is not a seed
- **THEN** the kit's tests fail

### Requirement: Guards follow the gate contract
A module's guard SHALL be an executable `scripts/guards.d/NN-<name>.sh` that sources `_lib.sh` and ends with `finish`, with a number unique across modules. Its one line per check starting with a stable ID is a rule of `docs/module-authoring.md`, not checked by a test.
Enforced by: `test/engine.test.mjs` "guards follow the contract and scripts are executable", "guard numbers are unique across modules".

#### Scenario: two modules take the same number
- **WHEN** two modules ship guards with the same `NN`
- **THEN** the kit's tests fail

### Requirement: Every module passes alone
A module installed with only what it requires SHALL leave no unrendered placeholder and SHALL pass its own gate; all modules installed together SHALL pass one gate with every fragment placed and `CLAUDE.md` under its budget.
Enforced by: `test/install.test.mjs` "<id>: installs with what it requires, leaves no placeholder, passes its own gate", "all modules together: one gate, every fragment placed…".

#### Scenario: a module alone
- **WHEN** a module is installed into an empty project with only its requirements
- **THEN** the gate exits 0

### Requirement: A pinned tool's output is recorded and replayed
A module that pins a tool writing into the project SHALL record that output in `modules/<id>/tool-output.json` at the pinned version, and the replayed output SHALL keep the gate green next to every other module, except for a declared incompatibility, whose named check SHALL go red.
Enforced by: `test/engine.test.mjs` "a recorded tool output is that of the version…", "an incompatibility is tested through a recording…"; `test/install.test.mjs` "<id>: what <run> writes at the pin…".

#### Scenario: pin bumped without re-recording
- **WHEN** the pinned version changes and `tool-output.json` still names the old one
- **THEN** the kit's tests fail

### Requirement: Replaced and retired modules are declared both ways
A module's `replaces` SHALL name other modules that the kit ships or retires, none it requires or declares `incompatible`. Each `kit.json` `retired` entry SHALL give `since` and `reason`, name no module still shipped, and its `replacedBy` SHALL be the module whose `replaces` lists it.
Enforced by: `test/engine.test.mjs` "loadKit: a module replaces another module or a retired one, and kit.json says where a retired module went".

#### Scenario: a replacement without its tombstone
- **WHEN** a module replaces a module that is neither shipped nor listed in `retired`
- **THEN** loading the kit fails and names the module

#### Scenario: a tombstone pointing at the wrong successor
- **WHEN** a retired module's `replacedBy` is missing while another module replaces it
- **THEN** loading the kit fails

### Requirement: A module's readers fail closed
Every exported `read*` function of a module script SHALL be refused a malformed shape by its self-test, or its comment SHALL say `Reads leniently:` and why.
Enforced by: `test/engine.test.mjs` "every exported read* of a module script fails closed…".

#### Scenario: a lenient reader
- **WHEN** a module exports `readConfig` and no self-test calls it inside `assert.throws`
- **THEN** the engine test fails unless its comment says `Reads leniently:`

### Requirement: A guard that runs a workflow step's script pins how the step runs
When a guard runs the script of a workflow step marked `# harness:<name>-begin`, it SHALL also fail when the step or its job gains an `if:` or `continue-on-error`, the step another `shell`, or the job or workflow a `defaults`.
Enforced by: `test/install.test.mjs` "a guard that runs a workflow step's script pins how the step runs…".

#### Scenario: the step made optional
- **WHEN** the marked step gains `continue-on-error: true`
- **THEN** the module's guard fails

### Requirement: Post-install lines are plain and name their page
Every `postInstall` line and module summary SHALL be one line of plain text, and a line that says what was run SHALL name its convention page's § Status.
Enforced by: `test/engine.test.mjs` "every post-install line and summary is one line of plain text", "a post-install line that says what was run names its page's § Status".

#### Scenario: a multi-line step
- **WHEN** a `postInstall` entry holds a line break
- **THEN** the engine test fails

### Requirement: Workflows follow the workflow contract
Every workflow a module ships, and every one the kit runs, SHALL have a top-level `permissions: {}`, a `timeout-minutes` on each job that has a `runs-on`, `persist-credentials: false` on each checkout unless its job has `contents: write` and says why, and no `${{ }}` inside `run:`. A job's runner is left to review.
Enforced by: `test/engine.test.mjs` "every workflow the kit ships or runs follows…", "workflowBreaches reads…".

#### Scenario: an expression in a script
- **WHEN** a shipped workflow writes `${{ github.head_ref }}` inside a `run:` block
- **THEN** the engine test fails

### Requirement: A module's optional pieces follow an on/off value
A module SHALL name in `optional`, under an on/off placeholder of its own, kit-owned files and fragments it ships, installed only while that value is `on`. Turned off, an untouched file SHALL be removed and an edited one listed, a fragment taken out of its seed, and later updates SHALL keep them out.
Enforced by: `test/engine.test.mjs` "loadKit: an optional piece is a shipped kit-owned file…"; `test/install.test.mjs` "release: GITHUB_RELEASE=off…".

#### Scenario: a piece that is not the module's
- **WHEN** `optional` names a file the module does not ship, a seed, or a placeholder whose pattern is not `on|off`
- **THEN** loading the kit fails

#### Scenario: turned off after install
- **WHEN** a project runs `update --set <KEY>=off`
- **THEN** the untouched files it covers are removed, its fragments taken out of their seeds, and the next `update` leaves them out
