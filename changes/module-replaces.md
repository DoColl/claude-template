bump: minor

- Modules can declare `replaces`, and `kit.json` keeps a tombstone (`retired`) for each module the kit stops shipping. `update` carries a project over: the successor is installed, the values both modules declare are kept, the old module's untouched files are removed and its sections count as the successor's. `add` of a module drops the one it replaces; selecting a retired module, or a module with one it replaces, is refused; `status` names the retired modules still listed.

By hand: nothing.
