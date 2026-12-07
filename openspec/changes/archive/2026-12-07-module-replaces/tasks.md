## 1. Engine

- [x] 1.1 `replaces` in `module.json`, `retired` in `kit.json`, checked when the kit loads
- [x] 1.2 Carry a project over: successor installed, shared values kept, old files and fragments handed over
- [x] 1.3 Refuse a retired module or a module with one it replaces; `remove` waits for the update; `status` names them

## 2. Tests and docs

- [x] 2.1 Engine tests on malformed manifests and on the carry-over; install tests on update and add
- [x] 2.2 `docs/module-authoring.md` § Retiring a module, README § Updates
- [x] 2.3 Sync the deltas and archive
