# pr-flow/pr-lifecycle Specification

## Purpose

How a pull request goes from its last push to its merge: a draft is lifted once every signal is green on its head, merged on a repository admin's approval of that head, and followed by branch deletion, linked issue closing and the declared dispatches. Module `pr-lifecycle`.

## Requirements

### Requirement: A pull request cannot change what runs
`pr-lifecycle.yml` SHALL run on `workflow_run` and `workflow_dispatch` only, check out the default branch only, run `scripts/pr-lifecycle.mjs` only, refuse runs from another repository and passes by hand on another branch, and hold per job only the permissions it needs (PL-1). The approval relay SHALL hold no permission, action, secret or expression (PL-2).
Enforced by: PL-1, PL-2; `test/install.test.mjs` "pr-lifecycle: broken copies of its workflows…".

#### Scenario: a checkout of the head
- **WHEN** a copy of the workflow checks out the pull request's head
- **THEN** PL-1 fails

### Requirement: A draft is lifted on the last run of every signal
A draft SHALL be lifted only when the last run of every expected signal on its head ended `success`; skipped is red, cancelled without a successor blocks, a running one waits. A pull request labelled `session-active`, from a fork, or from a CI Claude branch SHALL keep its draft, and nothing SHALL be lifted or merged while no signal is declared.
Enforced by: PL-3 (self-test "a signal is judged on its last run…", "decide: the draft comes off…").

#### Scenario: a skipped signal
- **WHEN** the last run of a signal on the head ended `skipped`
- **THEN** the draft stays

### Requirement: Only an admin's approval of the head merges
With a merge method set, a pass SHALL merge, pinned to the head it read, only on a last approving review of a person with the admin role on that head who wrote none of it, or through the unattended lane, with none of an admin requesting changes and no path of `MANUAL_MERGE_RE`; a refused merge SHALL be left to a person.
Enforced by: PL-3 (self-test "only an admin approval on the head…", "a pass does nothing on red…", "decide: the lane merges…").

#### Scenario: an approval of an older head
- **WHEN** the admin approved a commit that is no longer the head
- **THEN** nothing merges

### Requirement: What follows a merge is done in the job that merged
After its merge call succeeded, the job SHALL delete the branch only where safe, close the issues the pull request names, and start every `postMergeDispatch` workflow, a failure of one never skipping the others; every workflow that runs on push SHALL be listed there or skipped with a reason (PL-4).
Enforced by: PL-3 (self-test "a pass lifts a green draft…", "the branch stays…", "a merge stands…", "after a merge…"); PL-4; "pr-lifecycle: broken copies…".

#### Scenario: a push workflow added
- **WHEN** a workflow that runs on push is neither dispatched nor skipped
- **THEN** PL-4 fails

### Requirement: A red default branch opens one issue
A failed run of a `postMergeDispatch` workflow on the default branch SHALL open one issue for it while none is open, assigned to the owner; the next green run SHALL close it.
Enforced by: PL-3 (self-test "the default branch: red opens one issue, green closes it").

#### Scenario: red twice
- **WHEN** the workflow fails again while its issue is open
- **THEN** no second issue is opened

### Requirement: One workflow lifts and merges
No other workflow that lifts drafts or merges (`auto-merge.yml`, `ready-on-green.yml`) SHALL stand beside it (PL-5).
Enforced by: PL-5; "pr-lifecycle: broken copies…".

#### Scenario: auto-merge installed too
- **WHEN** `auto-merge.yml` is in the repository
- **THEN** PL-5 fails

### Requirement: The unattended lane takes only what the project names
Once turned on, the lane SHALL merge with no approval a Dependabot pull request, or one whose every file matches `unattended.paths`, judged on the range from the default branch's tip, once a signal ran green and never with rebase; never a path the gate holds, `PROJECT_GATE_RE` names or an `action.yml`/`.yaml` anywhere, nor a CI Claude branch.
Enforced by: PL-3 (self-test "the lane: what it takes…", "decide: the lane merges…"); engine "the merge gate and the rework hold every file…".

#### Scenario: a documentation change that also edits CLAUDE.md
- **WHEN** every other file matches `unattended.paths`
- **THEN** nothing merges without an approval

#### Scenario: an action.yml under unattended.paths
- **WHEN** a pull request changes `docs/action.yml` and `unattended.paths` names `docs/**`
- **THEN** nothing merges without an approval

### Requirement: A Dependabot bump merges unattended only on its versions
The lane SHALL take a Dependabot patch or minor, commits signed by GitHub, each trailer entry paired with its versions; a major, direct or indirect, only where a dated derogation releases it. A pre-release, a bad version, an unpaired entry or an Action's minor, wherever its `action.yml`/`.yaml` sits or on a `github_actions` branch, SHALL hold. With the lane on, `dependabot.yml` SHALL set no `allow` (PL-6).
Enforced by: PL-3 (self-test "Dependabot: patch and minor merge…", "bumpLevel…"); PL-6.

#### Scenario: a direct major
- **WHEN** Dependabot bumps a direct dependency from 17.4.2 to 18.0.9 and no derogation names it
- **THEN** it waits for an approval

#### Scenario: an indirect major, default settings
- **WHEN** Dependabot bumps an indirect dependency across a major and `scripts/dependabot-majors.json` is as shipped
- **THEN** it waits for an approval

#### Scenario: an Action's minor outside .github/
- **WHEN** Dependabot bumps an Action by a minor in `tools/deploy/action.yml`
- **THEN** it waits for an approval

### Requirement: What the lane merged is judged again
The lane SHALL be judged again on the tip just before the merge call, and what the merge wrote, against its first parent, after it; a merge that wrote what the lane does not take SHALL turn the run red, say so on the pull request and start nothing after it.
Enforced by: PL-3 (self-test "a merge by the lane that wrote a held path…", "the lane is judged again…", "a lane merge: retargeted…").

#### Scenario: a tip that moved
- **WHEN** the range from the new tip holds `CLAUDE.md`
- **THEN** nothing merges

### Requirement: The gate pattern holds every file the kit ships to be run or read
`GATE_RE` SHALL match every file a module ships, except pages under `docs/adr/` and `docs/runbook/` and the files the engine test names with a reason (workflows the lane holds by another rule), and every path of the self-test's held table (`GATE_HELD`).
Enforced by: `test/engine.test.mjs` "the merge gate and the rework hold every file…".

#### Scenario: a module ships a new script
- **WHEN** a module ships a script that `GATE_RE` does not match
- **THEN** the engine test fails until the pattern holds it, or the test names it with a reason

### Requirement: A dated derogation releases a Dependabot major
A derogation in `scripts/dependabot-majors.json` SHALL release its package's majors in its ecosystem when every changed path is under its directory, none under `.github/`, until its `review_by` day, at most a year ahead; past it, nothing, noted only. A malformed file SHALL fail PL-7 and release nothing. The merge gate SHALL hold the file.
Enforced by: PL-3 (self-test "a derogation releases…", "PL-7: the derogations…"); PL-7; engine "the merge gate and the rework hold…".

#### Scenario: a lapsed derogation
- **WHEN** a derogation names the package and its `review_by` day has passed
- **THEN** the major waits for an approval, PL-7 notes it and the gate stays green

#### Scenario: a path outside the derogation's directory
- **WHEN** the derogation is for `/api` and the bump also changes `web/package.json`
- **THEN** the major waits for an approval

#### Scenario: a pull request that adds a derogation
- **WHEN** a pull request changes `scripts/dependabot-majors.json`
- **THEN** the lane never merges it without an approval

### Requirement: A derogation names its follow-up issue
Each derogation in `scripts/dependabot-majors.json` SHALL name its follow-up, `issue`, the number of an issue of the repository; PL-7 SHALL fail a derogation without a positive whole number there.
Enforced by: PL-7 (self-test "PL-7: the derogations file is read whole…"); `test/install.test.mjs` "pr-lifecycle: broken copies of its workflows…".

#### Scenario: a derogation with no follow-up
- **WHEN** a derogation has no `issue` number
- **THEN** PL-7 fails
