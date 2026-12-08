bump: patch

- **Fix**: a `claude-review` verdict longer than 128 KiB no longer stops the report before it posts anything. The verdict reached it as one environment variable, which Linux caps at that size. The review job now reads it from the action's execution file and bounds it to 56 kB (long fields cut, then the last findings dropped); the comment says how many findings were not shown, and the verdict itself never changes. `CLAUDE_REVIEW_DIGEST` (CR-1) follows the workflow.
- An install test runs the two steps as written on sample execution files.

By hand: nothing. A project that pinned its own `CLAUDE_REVIEW_DIGEST` takes the new one with `update`.
