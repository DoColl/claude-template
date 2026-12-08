# install Specification

## Purpose
How `bin/harness.mjs` puts modules into a project and takes them out: `list`, `init`, `add`, `adopt`, `show`, `status` and `remove`, and the manifest `.claude/harness.json` that records what was done.

## Requirements

### Requirement: Kit-owned files are never overwritten silently
`init` and `add` SHALL write a kit-owned file only where the project has none or has the same content; a differing file SHALL be reported as a conflict with exit code 2 and left as it is, unless `--force` is given.
Enforced by: `test/install.test.mjs` "an existing file is never overwritten silently; seeds not even with --force".

#### Scenario: project already has the gate script
- **WHEN** `init` runs in a project whose `scripts/security-checks.sh` differs from the kit's
- **THEN** the file is kept, listed under CONFLICTS, and the command exits 2

#### Scenario: forced
- **WHEN** the same `init` runs with `--force`
- **THEN** the kit's version replaces it and the command exits 0

### Requirement: Seeds belong to the project
A seed file SHALL be created once and never overwritten, `--force` included.
Enforced by: `test/install.test.mjs` "an existing file is never overwritten silently; seeds not even with --force".

#### Scenario: CLAUDE.md already written
- **WHEN** `init --force` runs in a project that has its own `CLAUDE.md`
- **THEN** that `CLAUDE.md` is unchanged

### Requirement: Fragments are inserted once, or listed when their slot is gone
A module added later SHALL insert its fragments once, recorded in the manifest; when the target seed lacks the slot, the installer SHALL list the fragment to paste by hand and SHALL insert it once the slot is back.
Enforced by: `test/install.test.mjs` "a module added later inserts its fragments once", "a removed slot leaves the fragment pending until the slot is back".

#### Scenario: slot removed by the project
- **WHEN** a module is added and its target slot is missing from `CLAUDE.md`
- **THEN** the output lists the fragment under "fragments NOT inserted" and the manifest does not record it

### Requirement: Adopt keeps the project's version
`adopt` SHALL keep a kit file the project already has with other content, exit 0 and record it as edited here, and SHALL refuse `--force`; `status` SHALL list such files and `show` SHALL print the kit's version; `--decline-fragments` SHALL record the slotless sections as declined so they are not proposed again.
Enforced by: `test/install.test.mjs` "adopt keeps the project's own version of a kit file…", "adopt --decline-fragments records the sections a slotless file will not take, once".

#### Scenario: adopt over an existing workflow
- **WHEN** `adopt` installs a module whose workflow the project already has with other content
- **THEN** the project's file stays and the manifest marks it as edited here

### Requirement: Remove leaves the project as if the module had never been installed
`remove` SHALL delete the files of the named modules that are still as installed, take their fragments and blocks out, drop them from the manifest, and keep and list whatever the project wrote; it SHALL refuse `core` and a module another installed module requires unless both are named.
Enforced by: `test/install.test.mjs` "remove <id>: an untouched project ends…", "remove deletes nothing the project wrote…".

#### Scenario: untouched project
- **WHEN** a module is removed from a project nobody edited
- **THEN** the tree equals a fresh install without that module

#### Scenario: required by another module
- **WHEN** `remove` names a module that another installed module requires, without naming that one too
- **THEN** the command refuses and names the modules to remove in the same run

### Requirement: Nothing is written or removed outside the project
The installer SHALL refuse, as a whole and before writing, a plan whose path resolves outside the project through a symlink, and SHALL never delete a path outside the project, whatever the manifest names.
Enforced by: `test/install.test.mjs` "nothing is written through a symlink that leaves the project", "remove deletes nothing outside the project, whatever the manifest names".

#### Scenario: symlinked scripts directory
- **WHEN** `scripts/` is a link to a directory outside the project and `init --all` runs
- **THEN** the command exits 1 and nothing is written on either side, `--force` or not

### Requirement: Dry runs and bad input write nothing
`--dry-run` SHALL show the plan and write nothing, and a bad argument or value SHALL exit 1 before any write.
Enforced by: `test/install.test.mjs` "the CLI refuses bad input and --dry-run writes nothing".

#### Scenario: dry run
- **WHEN** `init --dry-run` runs in an empty directory
- **THEN** the directory stays empty

### Requirement: The manifest records what was installed
The manifest SHALL record the kit version, the commit of the kit's checkout when the kit is a git checkout other than the project, the modules, the placeholder values, each kit file with its module and hash or its seed flag, and the inserted fragments; the kit's own version SHALL agree across `kit.json`, `package.json` and the root manifest.
Enforced by: `test/install.test.mjs` "the manifest names the commit of the kit's checkout, and versions agree across the kit".

#### Scenario: version mismatch in the kit
- **WHEN** `kit.json` and `package.json` name different versions
- **THEN** the kit's tests fail

### Requirement: The CLI answers through its exit code and in JSON
`bin/harness.mjs` SHALL exit 0 on success, 1 on refused input (`init` outside a terminal included, without `--modules` or `--all`), 2 on conflicts, 3 when `update --check` finds the kit ahead; `list` and `status` SHALL print JSON with `--json`; a reader that closes early SHALL stop the report only.
Enforced by: `test/install.test.mjs` "the CLI refuses bad input…", "an existing file is never overwritten…", "update --check exits 3…", "a reader that closes early…".

#### Scenario: init in a script
- **WHEN** `init` runs outside a terminal without `--modules` or `--all`
- **THEN** it exits 1 and names both options
