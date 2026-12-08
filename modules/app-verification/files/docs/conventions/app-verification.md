# Run the client app before its pull request

**Rule (CLAUDE.md § Key conventions):** a pull request whose diff changes the client app (the paths `APP_PATHS_RE` matches) is opened, or marked ready, only once the session has run the app on each target platform that `docs/runbook/device-run.md` lists, with the project's end-to-end suite, and has checked by hand the flow the change touches. A session with no simulator or emulator runs it on a machine that has one, or records an open point and tells the owner; it never replaces the run with a reading of the code. The review record says what ran (AV-1), and the gate stays red until it names a current run or the owner's derogation (AV-2).

## Status

**Never run live.** The guard is tested in the kit's suite (`test/install.test.mjs`): no app declared, no app path changed, a missing line, a current run, a run on an earlier commit with and without later app changes, an open point with and without a derogation, pending and failed runs, a fenced example, a derogation that would also cover a skipped review pass, a commit outside the head's history, a non-ASCII path, GitHub's merge commit as the base, the description never printed. No project has used the rule on a real pull request yet.

## Why

Static checks and code review say little about a change to a client app: an SDK upgrade, a navigation change or a style change compiles, passes its unit tests and reads well, and the screen is still blank on one platform. The run on a device is the check, and it is also the step a session drops first: it is slow, it needs a simulator or an emulator, and a session in a cloud container has neither. Without a rule that says *when* to run it and *what to do without a device*, the run happens when the owner asks for it, after CI has gone red or after the merge.

## Details

- **What triggers it.** A path the pull request's range changes (from the merge base with the base branch to the head) that `APP_PATHS_RE` matches. The project sets it at install or with `update <dir> --set APP_PATHS_RE=<pattern>`, an extended regular expression such as `^(app|web)/`. Left at `^$`, no client app is declared and the rule asks nothing.
- **What runs.** Each target platform of `docs/runbook/device-run.md` (web, Android, iOS, desktop…), with the end-to-end suite, then the flow the change touches, by hand. The concrete commands, the devices and the known pitfalls are the project's, in that runbook, or in a runbook it already has and points to.
- **When.** Before the pull request is opened, or before its draft is lifted. A change pushed after the run that touches the app again calls for another run (AV-2 sees it).
- **A session without a device** (a cloud container, a machine without a simulator or an emulator) runs the steps where it can: a remote session on the owner's computer, when it has that access and the computer has the devices. Where it has none, it does not read the code instead and call it a run: it writes `Device run: open point` with the reason, and tells the owner in its hand-over. The pull request then stays red until the owner runs the app (and the line names the commit) or grants a derogation.
- **The record.** The `## Review record` section of the pull request description (`docs/conventions/review-tiers.md`; the last section of the description, in plain text, where RR-2 reads it) gains one line per run, or one for all of them:
  - `Device run: web, Android, iOS — <suite> — on 1a2b3c4 — pass`, with the platforms, the suite run, the commit and the result. The record is plain text: letters, digits, spaces, `. , : ; ! ? ' " ( ) / + = % @ # -` and the dashes only, so name the suite (`e2e`, `integration test`) rather than paste a command that holds `_`, `&`, `$` or a backtick, which turns AV-1 red;
  - `Device run: open point — <why the session could not run it>`, with a `Derogation: device run — <the owner's reason> — review by YYYY-MM-DD` (the form RR-2 reads) line once the owner accepts it unrun;
  - `Device run: not run`, which only a derogation covers too.
- **A derogation is the owner's.** As for a review pass (RR-2): a session never writes one on its own say-so. The guard cannot tell who wrote it; the hand merge can.

## Checks

`scripts/guards.d/43-app-verification.sh`, run by the gate. It reads the description and the range like RR-1 (`docs/conventions/review-tiers.md` § Checks): `PR_BODY` or `PR_BODY_FILE`, and `PR_HEAD_SHA`, set on the gate step from the pull request's event, the same two lines of `env:` RR-1 needs. With neither `PR_BODY_FILE` nor `PR_HEAD_SHA` — a laptop run, a push, a schedule — it skips.

- **AV-1** — when the range changes a path of the client app, the review record has a `Device run:` line (a plain line, a bullet or a numbered item). The record is read the way RR-1 and RR-2 read it (`12-review-record.sh` prints it with `RR_SECTION=print`), and only when the owner sees it as written: one `## Review record` heading, nothing left open above it, plain text to the end of the description. Otherwise AV-1 fails, whatever `REVIEW_RECORD` says: a line inside a comment, a folded block or a table is never read as a run. With `APP_PATHS_RE` at `^$`, a note and nothing more.
- **AV-2** — each `Device run:` line is a run of a commit that this clone knows, that is the head or one of its ancestors, and after which no path of the client app changed; or it is covered by a `Derogation: device run — <reason> — review by YYYY-MM-DD` line, with a reason that is not a placeholder, one derogation per line that is not such a run. A line is not a run when it names no such commit, or says the run is an open point, not run, skipped, pending, or that it failed (fail, failed, red, KO), whatever commit it names: write a passing run as `pass`, and keep words like `--fail-fast` off the line. A derogation for the device run is not one for a review pass: when it is what balances RR-2's count of skipped passes, AV-2 fails.
- **Enforcing**, not advisory, as soon as `APP_PATHS_RE` declares a client app, and not switched by `REVIEW_RECORD`: an advisory rule does not hold a session that skips the run, and an open point that passed would be the way round it for every session without a device.
- **The base.** `PR_BASE_SHA` when set; otherwise, on GitHub's merge commit of a pull request (first parent the base branch, second the head), its first parent; otherwise `origin/HEAD`. The range starts at the merge base of that commit and the head, so it needs the history (`fetch-depth: 0` on the checkout). A base, a head, a merge base or a diff missing from the clone fails rather than passes.
- **The description is untrusted.** It reaches the guard through `env:` or a file, never a `run:` script; the guard prints counts only, never a line or a token of it, and passes a token to git only once it is a run of hexadecimal characters.
- **Not checked.** That the run happened, that every platform listed was run, that the result is true, or who wrote a derogation. A record can name a real commit and be false. What the guard sees is a pull request that changes the app with no line, a line that names nothing it can hold, and a run older than the app it claims.

## Limits

- A session writes the description it is judged on. The guard makes a skipped run a visible, deliberate statement rather than an omission; it does not prove the run. What does is a human: the owner's review before the hand merge, or a ruleset that requires it.
- Running emulators in CI is left to each project (its minutes, a manual workflow or none): it would be the only check a session could not write.
- Framework commands (Expo, Flutter, Capacitor…) stay in the project's runbook.
- A `Derogation: device run — …` line passes whoever wrote it. Where a person reviews before every merge, that is the owner's statement. In a project that merges on green checks with no approval, a session that writes its own derogation lands an app change without a device run: `pr-lifecycle` merges only on a repository admin's approval, which closes it.

## History

- Written for the kit, from a project that pushed a mobile SDK upgrade and a frontend change the same day without a device run or a local end-to-end suite: CI showed a red end-to-end test, and the run happened when the owner asked. The project had a complete mobile testing runbook; what it lacked was the rule that says when to follow it and what to do without a device. Unit-tested only.
- AV reads the record through RR-1 and RR-2 (`RR_SECTION=print`): it had read the section with an awk of its own that skipped fences only, so a `Device run:` line inside a comment or a closed folded block, unseen by the owner, passed AV-1 and AV-2. A record that is not plain text, or not the last section, now fails AV-1. Unit-tested only.
