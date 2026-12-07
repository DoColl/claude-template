# update Specification

## Purpose
How a project follows the kit: `update` refreshes what the kit owns and the project left untouched, reports what both sides changed, and tells the person what each crossed version asks of them by hand.

## Requirements

### Requirement: Untouched kit files follow the kit, edited ones stay
`update` SHALL refresh a kit-owned file whose hash still matches the manifest, create the files the kit now ships, leave a file edited in the project and unchanged in the kit alone, report a file changed on both sides as a conflict, and never touch a seed.
Enforced by: `test/install.test.mjs` "update refreshes the kit files left untouched and leaves edited ones alone".

#### Scenario: edited here and changed in the kit
- **WHEN** the project edited a convention page and the kit changed it too
- **THEN** `update` keeps the project's version and lists the file as a conflict

#### Scenario: second update
- **WHEN** `update` runs twice with the same kit
- **THEN** the second run has nothing to refresh

### Requirement: Files the kit no longer ships are removed only when untouched
`update` SHALL delete a file the kit stopped shipping when it is still as installed, and SHALL keep and list it when the project edited it; `init` and `add` SHALL never delete.
Enforced by: `test/install.test.mjs` "update removes what the kit no longer ships when it is untouched, and only then".

#### Scenario: dropped and edited
- **WHEN** the kit drops a page the project edited
- **THEN** the page stays and is listed as dropped

### Requirement: Partial updates keep the rest pending
`update --modules` and `update --only` SHALL refresh only the selection and keep the rest recorded as installed, so the next `update` or `--check` still lists it.
Enforced by: `test/install.test.mjs` "update --modules / --only refreshes the selection and leaves the rest behind, still listed".

#### Scenario: one file only
- **WHEN** `update --only scripts/guards.d/` runs on a project behind in other places too
- **THEN** only that directory is refreshed and the rest is still reported behind

### Requirement: Merge a file edited on both sides when they do not overlap
`update --merge` SHALL merge a kit file edited in the project and changed in the kit when the two changes do not overlap, and SHALL leave it a conflict when they overlap or when the kit's git history cannot give the installed version; `--merge` SHALL refuse `--force`.
Enforced by: `test/install.test.mjs` "update --merge merges a kit file edited on both sides, and leaves an overlap to a human".

#### Scenario: overlapping edits
- **WHEN** both sides changed the same lines
- **THEN** the file is left as the project had it and reported as a conflict

### Requirement: Check mode reports without writing
`update --check` SHALL write nothing and exit 3 when anything would change, the kit version the manifest records included.
Enforced by: `test/install.test.mjs` "update --check exits 3 when only the kit version the manifest records is behind".

#### Scenario: only the version is behind
- **WHEN** every file is current but the manifest names an older kit version
- **THEN** `update --check` exits 3

### Requirement: By-hand steps of crossed versions are listed
`update` SHALL list the "By hand" steps of every changelog entry between the version the manifest names and the kit's, until the manifest names the new version.
Enforced by: `test/install.test.mjs` "update lists the By hand steps of the versions it crosses, until the manifest names the new one".

#### Scenario: two versions behind
- **WHEN** a project behind a release whose entry has a By hand step runs `update`
- **THEN** the output lists that step, and leaves out a release whose By hand part says nothing

### Requirement: Drift is visible in the gate
The gate SHALL list the kit files that drifted from their recorded hash (HD-1) and the markers left for the project to fill, as notes that keep it green.
Enforced by: HD-1 (`scripts/guards.d/91-harness-drift.sh`), `scripts/guards.d/90-harness-todo.sh`; `test/install.test.mjs` "HD-1: the gate lists the kit files that drifted…".

#### Scenario: a guard edited in the project
- **WHEN** a project edits a kit-owned guard
- **THEN** the gate names the file and still exits 0

### Requirement: A retired or replaced module is carried over
`update` SHALL install the successor of a retired module, or drop it, keep the values both declare and remove its untouched files. A replaced module still shipped SHALL have its sections and blocks taken out; a retired one's sections SHALL be listed. Selecting a module with one it replaces, or a retired one, SHALL be refused.
Enforced by: `test/install.test.mjs` "update swaps a retired module for the one that replaces it…" and "adding a module that replaces an installed one swaps them…".

#### Scenario: a module retired for a successor
- **WHEN** the project lists a module the kit retired with `replacedBy`
- **THEN** `update` installs the successor, keeps the shared values and removes the old module's untouched files

#### Scenario: both selected
- **WHEN** `add` names a module and one it replaces
- **THEN** the command is refused
