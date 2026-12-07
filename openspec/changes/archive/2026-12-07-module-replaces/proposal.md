## Why

A module that the kit stops shipping, or that another module takes over, leaves projects that still list it with an unknown module: `update` cannot resolve the selection, and nothing says what the project should install instead. Replacing several modules by one, as the pull request lifecycle work plans to, needs a way to carry projects over.

## What Changes

- `module.json` gains `replaces`: the modules this one takes the place of, never installed beside it.
- `kit.json` gains `retired`: a tombstone per module the kit no longer ships (`since`, `reason`, optional `replacedBy`), checked against `replaces` both ways.
- `update` swaps a retired module for its successor, or drops it; the values both declare are kept, the old module's untouched files are removed. While the kit still ships the old module, its sections and appended blocks are taken out as `remove` would; once retired, its sections are listed to remove by hand. `add` of a module drops the one it replaces.
- `--all` leaves out a module another one replaces; a module cannot replace one that is always installed.
- Selecting a retired module, or a module with one it replaces, is refused; `remove` waits for the update; `status` names the retired modules still listed.

## Capabilities

### Modified Capabilities

- `engine/module-contract`: `replaces` and `retired` are checked when the kit loads.
- `engine/update`: a retired or replaced module is carried over.

## Impact

`lib/kit.mjs`, `lib/install.mjs`, `bin/harness.mjs`, `docs/module-authoring.md`, `README.md`, the engine and install tests. No module uses the fields yet; a project sees no change until one does.
