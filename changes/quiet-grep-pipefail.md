bump: patch

- **Fix**: no script or workflow a module ships ends a pipeline in a quiet `grep` any more (`… | grep -q`): under `pipefail` the writer can die of SIGPIPE once its output passes the pipe buffer, and the check around it reads the wrong verdict. CW-2 (`ci-workflow`) let a stray `if:` on the job that calls `security.yml` through on a large job, and `claude-rework`'s push step could miss a link, a submodule or a mode change in a rework that changes many files. Both now read their input whole, like the other guards (`app-verification`, `ci-security`, `headroom`, `pr-lifecycle`) and `fetch-pinned-release.sh`, which were correct without `pipefail` but would have broken with it.
- An engine test refuses a quiet `grep` at the end of a pipeline in every script and workflow a module ships; the `ci-workflow` table gains a 200 KB case.

By hand: nothing.
