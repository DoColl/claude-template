bump: minor

- `node-audit`: NA-3 compares the Node major running with the one the project pins (`.nvmrc`, `.node-version`, `.tool-versions`, `engines.node`, at the root and in each workspace) and notes a mismatch in one line, with a warning annotation on a runner; never a failure.
- `core`: the local-gate page says that a red test under a runtime other than the pinned one is not a result.

By hand: nothing.
