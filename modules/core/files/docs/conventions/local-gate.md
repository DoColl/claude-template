# The local gate and its guards

**Rule (CLAUDE.md § Key conventions):** a rule that matters is a check. Every fixed bug or review finding gets an ID, a line in `SECURITY_REVIEW.md` and a guard in `scripts/guards.d/`; one gate runs them, before a push and in CI where a workflow calls it.

## Why

A rule written as a sentence is followed until the day it is not, and nothing says which day that was. A model reading instructions is no different from a person here: wording does not enforce anything. What holds is a check that fails loudly, names the rule by its ID and points at its story.

The second half of the rule is that the check runs in two places from one source. A gate that exists only in CI is discovered after the push; a gate that exists only on a laptop is skipped. `scripts/security-checks.sh` is the single entry point: run it before pushing, and have CI call the very same script.

That second place is not installed with this page. The gate is local until a CI workflow runs it (the kit's `ci-security` module ships one). Until then nothing checks a push that skipped the local run: read every sentence here about CI as "once a workflow calls the gate".

## Details

- **Entry point**: `./scripts/security-checks.sh` runs every `scripts/guards.d/NN-name.sh` in order and fails if any guard fails. `--offline` exports `HARNESS_OFFLINE=true`; guards that need the network skip themselves.
- **Guard contract**: a bash script; exit `0` = pass, `77` = skipped (tool missing, offline), anything else = fail. Source `_lib.sh` for `ok`, `fail`, `note`, `skip`, `finish`. A guard prints one line per check, starting with the check's ID.
- **A self-test fails whatever started the gate**: the gate clears `NODE_TEST_CONTEXT` for every guard, and `_lib.sh` again for a guard started on its own. A Node test run sets it for every process it starts, and a `node --test` that inherits it exits 0 whatever its tests do (Node 20.12 and later; an older one runs them but prints their results serialized) — so a project whose own tests call the gate, to watch a guard go red, would otherwise see every self-test pass. The same variable is how Node stops a test run that starts itself again: a guard that runs tests which start the gate would now loop, so the gate refuses to run more than three levels deep (`HARNESS_GATE_DEPTH`).
- **The gate works on the repository it sits in, whatever started it**: from a linked worktree git exports `GIT_DIR` to the pre-push hook, and a git `!` alias or `rebase -x` does the same for what it runs. Inherited, it points every git command of the guards at that repository whatever directory they run in, so a self-test's `git init` in a scratch directory re-initialises the real repository as bare. The hook, the gate and `_lib.sh` drop it with git's other local variables (`unset $(git rev-parse --local-env-vars)`) before anything runs; a project guard that builds a scratch repository without `_lib.sh` drops them itself. Two consequences: a gate pointed by `--git-dir`/`--work-tree` at a work tree other than its own refuses to run (it would otherwise find no repository and pass having checked nothing); and the guards read the repository's own index, never a temporary one a caller names in `GIT_INDEX_FILE` (the kit runs the gate from `pre-push`, never from `pre-commit`). Configuration passed with `git -c` does not reach the guards either: a self-test sets what it needs.
- **A red test under another runtime is not a result.** When the runtime running (a language major, a toolchain) is not the one the project pins, tests can fail as a whole for reasons the diff has nothing to do with. Check the version first, switch to the pinned one, and run again before reading the failures; a delegated agent that reports them says which runtime ran them. A stack module may add a guard that compares the two.
- **Skipping is not passing**: a guard whose tool is missing skips locally but must fail in CI (`$CI` set) when the check is mandatory — otherwise a broken runner image turns the gate green.
- **Numbering**: `10-` instruction files, `20-49` harness modules, `50-project.sh` the project's own regression checks, `90-99` advisory notes. A new family of project checks is a new file (`60-<name>.sh`).
- **IDs**: stable and short (`CM-1`, `AG-2`, `H3`). The same ID appears in the guard's output, in `SECURITY_REVIEW.md` and in the convention file, so a red line leads straight to the reason.
- **Cheap on purpose**: guards are grep-level or a small script. They do not re-test the fix (that is the regression test's job); they catch the fix being removed, renamed away or bypassed.
- **`50-project.sh` is yours**: the kit never overwrites it. The other guards belong to the kit and are refreshed by its `update` command as long as you have not edited them.

### Conflict markers

A rebase or a merge that stops on a conflict leaves the markers in the file. When the commands that follow stage it and go on — a script meant to resolve the conflict that failed before writing, a chain of commands that does not stop on the first error — the conflict is committed as text, and every other check can stay green on it. `scripts/guards.d/10-conflict-markers.sh` (CF-1) refuses, in every tracked text file, a line that starts with an opening, base or closing marker: `<<<<<<<`, `|||||||` or `>>>>>>>`, then a space or the end of the line.

- The separator `=======` is not looked for: it underlines a Markdown heading, and a conflict always carries an opening and a closing marker as well.
- A marker shown as an example is indented, even inside a fenced block; at the start of a line it is refused wherever it is.
- Binary files are not read. The markers are the default seven characters: a `conflict-marker-size` set in `.gitattributes` makes longer ones, which CF-1 does not see.

### Kit files and their hashes

`.claude/harness.json` records what the installer wrote. A kit-owned file (a guard, a hook, a workflow, a convention page) is recorded with the sha256 of its content at installation; a seed (`CLAUDE.md`, an index, a config: yours to fill) is recorded with `"seed": true` and no hash.

`scripts/guards.d/91-harness-drift.sh` (HD-1) hashes every kit-owned file and lists the ones that no longer match, or are gone. It needs neither the kit's checkout nor Node, and it never fails: editing a kit file is allowed. What it gives is the line between what was reviewed where:

- a kit file **identical to its hash** is what the kit shipped; it was reviewed in the kit, and a review in the project need not read it again;
- a kit file **HD-1 lists**, a **seed** and every file of the project's own are reviewed in the project.

The manifest is the reference of that comparison, so HD-1 says nothing about a change that writes the manifest: an installation or an update of the kit. There the reference is the kit's checkout, which whoever installs has at hand: `node <kit>/bin/harness.mjs update . --dry-run` compares each file with what that kit renders. It must print `nothing to write`, with no `left alone`, `would be updated` or `CONFLICTS` list; name the kit commit installed from in the pull request.

### Dated derogations

A derogation leaves a finding open, a check silenced or a pass skipped on purpose. Without a date to look at it again, it stays for good. Every derogation the kit reads carries one, in the same form: `review by YYYY-MM-DD`, a day that exists, at most a year ahead to the day. A date already past is a note, never a failure: a gate that turned red on a calendar date would block every change for a reason none of them caused. The shell guards share one check, `review_date` in `scripts/guards.d/_lib.sh`; RR-2 reads its dates in its own awk, with the same bounds, and every one of them takes `HARNESS_TODAY` in place of today in tests. Here, the `Review by` column of the Derogations table of `SECURITY_REVIEW.md` (and of every `SECURITY_REVIEW_<round>.md`) is read by `scripts/guards.d/13-derogation-dates.sh` (DD-1); the review record's derogations by RR-2. The modules that read other derogations check theirs with the same helper.

### Feeding the catalogue: `/retro`

The catalogue only grows if someone turns a mistake into a finding. `.claude/skills/retro/` is a skill run at the end of a session that changed files, hit a red gate or was corrected (`CLAUDE.md` § Working rules), in a closing form that works from what the session already holds and stops at five candidates; and by hand, in full, on a session the user names. It reads the session's evidence and what the project already has, lists the incidents, and gives each one destination, cheapest to enforce first: an issue for the kit when the cause is in a file the kit owns, a check (a finding with its ID, its row and its guard), a review rule, a pointer, an access to set up, an instruction to prune, or no action with its reason. It proposes; it changes nothing until the user picks.

**What concerns the kit goes to the kit.** A fault in a kit-owned file is not fixed in the project: the next update would bring it back. The skill drafts an issue for the kit's repository (`__HARNESS_KIT_REPOSITORY__`, a value of the installation: `update . --set KIT_REPOSITORY=<owner>/<name>` for a fork), in general terms — no name, code, path or data of this project — and posts it only once the user has read it and said yes. A session that cannot reach that repository leaves the text ready to paste. An unattended session runs no retrospective and posts nothing.

The rule that starts it is a sentence in `CLAUDE.md`, not a check: nothing fails when a session skips it, and its cost is paid at the end of every session that qualifies. Prune the sentence if its proposals stop being used.

It was first declared `disable-model-invocation: true`, run by hand only; that line went when the closing form was added, since a session must be able to start it.

Status: written for the kit. Its closing form ran once, at the end of a session on the kit itself, and the issues it drafted for the kit were posted after the user's yes. It has since been loaded by a session in an installed project that cannot reach the kit's repository (the read was refused). A first session there found no incident and stopped at one line. A second was given an incident that was staged for the test, and the premise turned out to be wrong; it drafted an issue for the kit with nothing of the project in it, left the text ready to paste because the repository was out of reach, and stopped where the skill asks for the user's yes. A session started by another agent has been watched once: a headless session on a light model, told that no person would read its result, in a project with `core` installed. It changed files, ran the gate, committed, and ran neither form, without saying why. Its closing form has since run a second time on the kit itself, at the end of a session that really hit incidents: findings of a fresh review and of `/code-review`, a red test. It searched the kit's issues for a duplicate, drafted one issue, and posted it only after the user had read it and said yes. It also missed an incident the user then pointed out: the session's own review record had marked a required pass "not required" on its own call. The skill now lists such passes. The full form has then run in an installed project that can reach the kit's repository (kit 0.12.0), driven turn by turn in a headless session. The session had added a workflow, and in place of a required review pass that could not start, it wrote a review of its own. The retrospective read its primary sources and ranked that incident first, against the tier rules. It searched the kit's issues, found a closed one on the same cause, and drafted a new issue with nothing of the project in it. It offered a stopgap check and posted nothing; the issue was posted after the owner's yes, relayed in the next turn. Not seen: a user typing the request in an interactive session. Treat that as its test.

## Sources

- [mattpocock/skills](https://github.com/mattpocock/skills), MIT licence, read at commit `5863806` (2026-11-12): the idea of a retrospective that proposes changes to an agent's environment (`skills/engineering/retro`), its split between a mechanical violation, which gets a deterministic check, and a judgement call, which gets a written rule, and the retrospective task of its software-factory notes (`skills/in-progress/software-factory/EXAMPLE-TASKS.md`). The skill's text, its order of destinations and its tie to this catalogue are the kit's own; no text was copied.

## Checks

The gate checks itself only in the obvious way: with no guard to run, it fails rather than report success.

- **CF-1** — no tracked text file holds a line that starts with a git conflict marker (`scripts/guards.d/10-conflict-markers.sh`, § Conflict markers).
- **DD-1** — each row of the Derogations table of `SECURITY_REVIEW.md` and of every `SECURITY_REVIEW_<round>.md` has a `Review by` cell that starts with a day that exists, at most a year ahead (a note may follow), or with `Closed` for a derogation kept as history; a date past is a note; rows inside an HTML comment or a code block are examples, and one left open fails (`scripts/guards.d/13-derogation-dates.sh`, § Dated derogations).
- **RR-1** (advisory) — the pull request description has a `## Review record` section that names the head the pull request has now; skipped unless a description is given (`scripts/guards.d/12-review-record.sh`, `docs/conventions/review-tiers.md` § Checks).
- **RR-2** (advisory) — the record is the last section of the description, in plain ASCII text with no markup; in it, a pass marked "not run" says "not required" on its line or has a `Derogation:` line that names it, with a reason and a review date, all in a strict form: a pass the tier requires is skipped only by the owner (same guard, same page).
- **RR-3** (a note) — outside GitHub Actions, a clone with an `origin` remote has an `origin/HEAD` that resolves, which `/security-review` needs (same guard, same page).
- **HD-1** (advisory) — the kit-owned files that differ from the hash recorded in `.claude/harness.json` (`scripts/guards.d/91-harness-drift.sh`).

## History

- Installed with the kit.
- The `/retro` skill added, to turn a session's mistakes into findings.
- `/retro` gets a closing form, run at the end of a session, and a destination for what concerns the kit: a drafted issue for the kit's repository, posted on the user's yes.
- The gate and `_lib.sh` clear `NODE_TEST_CONTEXT`, and the gate stops at three levels of itself. With the gate started from a Node test run, the self-tests that four guards run with `node --test` reported `ok` while failing; the kit's own tests had met it and worked around it on their side only.
- The hook, the gate and `_lib.sh` drop git's local variables. A push from a linked worktree ran the gate under the hook's `GIT_DIR`, and a project self-test's `git init` in a scratch directory set `core.bare = true` on the real repository and tagged it: every checkout and worktree of the clone stopped working until it was repaired by hand. The gate also refuses a caller whose variables name another work tree. Tested in the kit's suite (a push from a linked worktree with a guard that runs `git init` in a scratch directory, the hook alone, the gate and a lone guard under `GIT_DIR`, a gate pointed at another repository); in production in the project it came from, without the refusal.
- CF-1 added: a rebase stopped on a conflict, the file was staged and the rebase continued, and the commit held the conflict's markers with every guard green. Tested in the kit's suite (two-way and diff3 conflicts refused; a heading underlined with `=======` and an indented example kept); not yet run on a conflict in a live project.
