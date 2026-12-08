# tool-output-recording Specification

## Purpose
How the kit records what a pinned tool writes into a project (`openspec init`, for example), so that the tests can replay it next to every module without the network. The replay and the incompatibilities it proves are in `engine/module-contract`.

## Requirements

### Requirement: The recording is made by running the pinned tool
`node bin/record-tool-output.mjs <module>` SHALL install the package the module pins from its lockfile with `npm ci --ignore-scripts`, run the recorded command in an empty git repository with the recorded environment, and write every file (with its executable bit) and link it left there into `entries`, with the pinned version.
Enforced by: untested — it needs npm and the registry.

#### Scenario: pin bumped
- **WHEN** a module's pin changes and the command is run
- **THEN** `tool-output.json` names the new version and holds what that version writes

### Requirement: Check mode tells whether the recording is current
With `--check`, the command SHALL write nothing and exit 1 when the recording differs from what the tool writes now.
Enforced by: untested — it needs npm and the registry.

#### Scenario: stale recording
- **WHEN** the tool now writes a file the recording lacks
- **THEN** `--check` exits 1

### Requirement: A recording is read strictly
The reader SHALL refuse any recording shape it cannot replay rather than skip it: a path that leaves its root, climbs with `..`, or goes under `.git`; an unknown key; an entry that is neither a file nor a link. When recording, the tree walk SHALL refuse a special file or a file that is not UTF-8 text (not tested).
Enforced by: `test/engine.test.mjs` "readToolOutput refuses…"; `test/install.test.mjs` "replayToolOutput: a recorded link…".

#### Scenario: path outside the project
- **WHEN** a recording holds an entry `../x`
- **THEN** reading it fails

#### Scenario: a link
- **WHEN** a recording holds a link entry
- **THEN** the replay writes a link, not a copy
