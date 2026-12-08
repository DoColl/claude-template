## Why

At the commit pinned, green-claude's `eco-audit.sh` pipes a rule's matches into `head -5` under `pipefail`. When `head` exits before the writer is done, the writer dies of SIGPIPE, the script exits 141 and the check turns red although nothing is wrong with the change. It happens at random, more often on a busy runner; a re-run passes. The bug is reported upstream; until a pin without it is read, a red check that is not a finding costs a re-run and a look each time.

## What Changes

- `eco-design`: when `eco-audit.sh` exits 141, `eco-design-audit.mjs` runs the same files once more and says so in the log. A second 141, or any other non-zero status, still fails the check as an audit that did not run.
- The page says the retry goes away with the pin bump that fixes the bug.

## Impact

`modules/eco-design` (script, self-test, page). Nothing to do in a project.
