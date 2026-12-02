bump: patch

- `git-hooks`, `core`: the pre-push hook, `security-checks.sh` and `guards.d/_lib.sh` drop git's local variables (`unset $(git rev-parse --local-env-vars)`) before anything runs. From a linked worktree git exports `GIT_DIR` to the hook; inherited, a guard's `git init` in a scratch directory re-initialised the real repository as bare (`core.bare = true`), which broke the checkout and every worktree of the clone.

By hand: nothing, after `harness update`. A clone already hit shows `fatal: this operation must be run in a work tree`: repair it with `git config --file <clone>/.git/config core.bare false`, and delete any tag the scratch repository's commands left (`git tag -l`). A project guard that builds a scratch repository without sourcing `_lib.sh` should drop the same variables itself.
