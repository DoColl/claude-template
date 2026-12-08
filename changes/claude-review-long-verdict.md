bump: patch

- **Fix**: `claude-review`'s verdict step no longer stops before posting the verdict on a long review. It cut the text with `head -c` at the end of a pipeline under `set -euo pipefail`: past the cut and the pipe buffer the writers died of SIGPIPE, the pipeline failed and the step ended red with no comment. The text is now read whole, then cut in bash, in bytes as before. `CLAUDE_REVIEW_DIGEST` (CR-1) follows the workflow.
- An engine test refuses `head` or `grep -m` at the end of a pipeline in every script and workflow a module ships that sets `pipefail`; `ci-workflow`'s guard, which had one where it was harmless, reads its input whole too.

By hand: nothing. A project that pinned its own `CLAUDE_REVIEW_DIGEST` takes the new one with `update`.
