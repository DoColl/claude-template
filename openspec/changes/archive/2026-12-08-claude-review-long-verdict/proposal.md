## Why

`claude-review`'s verdict step runs under `set -euo pipefail` and cut the review text with `head -c 60000` at the end of a pipeline. `head -c` exits once it has its bytes; on a review longer than that plus the pipe buffers, the writers before it die of SIGPIPE, the pipeline fails and `set -e` ends the step before the verdict is posted. It fails loud (no pass), but the review of a large change is lost.

## What Changes

- The verdict step reads the text whole, replaces backticks and cuts it in bash (`${text:0:60000}` under `LC_ALL=C`: bytes, as `head -c` counted).
- `claude-review.yml` changes, so `CLAUDE_REVIEW_DIGEST` in `45-claude-review.sh` (CR-1) is updated with it.
- An engine test refuses `head` or `grep -m` at the end of a pipeline in a module's scripts and workflows that set `pipefail`; `31-ci-workflow.sh`, which had one where it did no harm, reads its input whole.

No requirement changes: the workflow now does what its spec already states (`skip_specs`).

## Impact

`modules/claude-review`, `modules/ci-workflow`, `test/engine.test.mjs`.
