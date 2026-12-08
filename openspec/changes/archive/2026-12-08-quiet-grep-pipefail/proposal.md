## Why

A quiet `grep` at the end of a pipeline stops reading at its first match. Under `pipefail` (set in `31-ci-workflow.sh`, and by `set -euo pipefail` in `claude-rework`'s push step) the writer then dies of SIGPIPE once its output passes the pipe buffer, the pipeline fails, and the `if` around it reads false although the match is there. CW-2 let a stray `if:` through on a large job; `claude-rework`'s push step could miss a link, a submodule or a mode change.

## What Changes

- Every such pipeline in a module's scripts and workflows reads its input whole first (a variable or a here-string).
- `claude-rework.yml` changes, so `REWORK_DIGEST` in `47-claude-rework.sh` is updated with it.
- An engine test refuses a quiet `grep` at the end of a pipeline in every script and workflow a module ships; the `ci-workflow` table gains a case past the pipe buffer.

No requirement changes: the guards now do what their specs already state (`skip_specs`).

## Impact

`modules/{app-verification,ci-security,ci-workflow,claude-rework,headroom,pr-lifecycle}`, the root copies, `test/engine.test.mjs`, `test/install.test.mjs`.
