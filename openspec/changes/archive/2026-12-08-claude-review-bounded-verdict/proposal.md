## Why

`claude-review`'s report job receives the verdict as one environment variable. Linux caps a single environment string at 128 KiB: a longer verdict makes the runner fail to start the step, so the run goes red with no comment and no `verdict.json`. It fails closed, but the review of a large change is lost.

## What Changes

- A step of the review job reads the verdict from the action's execution file (`execution_file` output), never through an environment variable, and bounds it to 56 kB: only the schema's keys kept, summary and findings cut, then the last findings dropped and counted (`omitted`). The verdict is never changed; an unreadable file, no result message or a verdict outside the schema fails the job, which the report turns into a hold.
- The report's comment says how many findings were not shown.
- `CLAUDE_REVIEW_DIGEST` (CR-1) follows the workflow; the convention page says how the verdict is bounded and what to re-read on a bump of the action.
- An install test runs both steps as written on sample execution files.

## Impact

`modules/claude-review`, `test/install.test.mjs`, `openspec/specs/pr-flow/claude-review/spec.md` (one requirement added).
