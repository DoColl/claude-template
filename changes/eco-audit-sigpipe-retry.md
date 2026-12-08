bump: patch

- **Fix**: the eco-design audit no longer turns red at random when green-claude's `eco-audit.sh` dies of SIGPIPE (exit 141). At the commit pinned, the script pipes a rule's matches into `head -5` under `pipefail`, and the writer is sometimes killed when `head` exits first, more often on a busy runner. `eco-design-audit.mjs` now runs the same files once more on that status only, and says so in the log; a second 141, or any other failure, still fails the check. The retry goes with the pin bump that fixes the bug upstream.

By hand: nothing.
