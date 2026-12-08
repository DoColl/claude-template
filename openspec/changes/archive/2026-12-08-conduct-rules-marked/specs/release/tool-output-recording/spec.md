## MODIFIED Requirements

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
