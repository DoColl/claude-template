## 1. Workflows

- [x] 1.1 The kit's CI: held runs in `ci-noop-<run id>`, no cancellation on main, `workflow_dispatch`
- [x] 1.2 The ci-workflow skeleton: the hold on every job, the types, the concurrency, `workflow_dispatch`
- [x] 1.3 eco-design: the hold on drafts only, a group of its own for held runs

## 2. Guard and tests

- [x] 2.1 CW-2 and CW-3 accept the hold; CW-4 checks the contract
- [x] 2.2 Broken copies of the skeleton turn CW-4 red
- [x] 2.3 A test evaluates the three workflows' conditions on a table of events

## 3. Docs and specs

- [x] 3.1 ci-workflow and eco-design convention pages
- [x] 3.2 Sync the deltas and archive
