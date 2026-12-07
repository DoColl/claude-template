# render Specification

## Purpose
How the installer turns a module's files into a project's: placeholders, fragments at slots, and blocks appended to comment files. These are pure text operations in `lib/render.mjs`.

## Requirements

### Requirement: Placeholders are replaced or refused
Rendering SHALL replace every declared `__HARNESS_<KEY>__` with its value and SHALL refuse a key that is not declared; a value SHALL match its placeholder's anchored `pattern` before anything is written.
Enforced by: `test/engine.test.mjs` "render replaces declared placeholders and refuses unknown ones"; `test/install.test.mjs` "the CLI refuses bad input and --dry-run writes nothing".

#### Scenario: unknown key
- **WHEN** a file holds a placeholder that is not declared
- **THEN** rendering throws and names the file

#### Scenario: value outside the pattern
- **WHEN** `--set` gives a value its pattern does not match
- **THEN** the command exits 1 and writes nothing

### Requirement: A fragment is inserted above its slot, once
A fragment SHALL be inserted above the line that holds `harness:slot <name>` or `harness:rows <name>`, the marker line SHALL stay, a `slot` block SHALL be followed by one blank line and `rows` by none, and a slot name SHALL NOT match a longer name it prefixes.
Enforced by: `test/engine.test.mjs` "insertAtSlot: a block gets a blank line, rows do not, the marker stays", "insertAtSlot does not confuse a slot with one whose name it prefixes".

#### Scenario: rows
- **WHEN** a `rows` fragment is inserted
- **THEN** its lines sit directly above the marker with no blank line added

### Requirement: Removal undoes insertion and guesses nothing
Taking a fragment or an appended block out SHALL remove exactly the lines as they were inserted, and SHALL leave the text alone when those lines were reworded or appear more than once; an edited appended block SHALL be left unless forced.
Enforced by: `test/engine.test.mjs` "removeFromSlot undoes insertAtSlot, and guesses nothing…", "removeBlock undoes appendBlock, and leaves an edited block alone unless forced".

#### Scenario: reworded fragment
- **WHEN** the project rewrote a line of an inserted fragment
- **THEN** removal leaves the fragment in place and reports it

### Requirement: Appended blocks are appended once
A block appended to a `#`-comment file such as `.gitignore` SHALL be appended once between its markers, whatever the file ends with.
Enforced by: `test/engine.test.mjs` "appendBlock appends once, whatever the file ends with".

#### Scenario: second install
- **WHEN** the same module is installed twice
- **THEN** its block appears once
