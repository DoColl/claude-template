## MODIFIED Requirements

### Requirement: Only an admin's approval of the head merges
With a merge method set, a pass SHALL merge, pinned to the head it read, only on a last approving review of a person with the admin role on that head who wrote none of it, or through the unattended lane, with none of an admin requesting changes and no path of `MANUAL_MERGE_RE`; a refused merge SHALL be left to a person.
Enforced by: PL-3 (self-test "only an admin approval on the head…", "a pass does nothing on red…", "decide: the lane merges…").

#### Scenario: an approval of an older head
- **WHEN** the admin approved a commit that is no longer the head
- **THEN** nothing merges

## ADDED Requirements

### Requirement: The unattended lane takes only what the project names
Once turned on, the lane SHALL merge with no approval a Dependabot pull request, or one whose every file matches `unattended.paths`, judged on the range from the default branch's tip, once a signal ran green and never with rebase; never a path the gate holds or `PROJECT_GATE_RE` names, nor a CI Claude branch.
Enforced by: PL-3 (self-test "the lane: what it takes…", "decide: the lane merges…"); engine "pr-lifecycle's gate pattern…".

#### Scenario: a documentation change that also edits CLAUDE.md
- **WHEN** every other file matches `unattended.paths`
- **THEN** nothing merges without an approval

### Requirement: A Dependabot bump merges unattended only on its versions
The lane SHALL take a Dependabot patch or minor, commits signed by GitHub, each trailer entry paired with its versions, and an indirect major outside `.github/` and `MAJOR_HOLD_RE`; a direct major, a pre-release, a bad version, an Action's minor or an unpaired entry SHALL hold. With the lane on, `dependabot.yml` SHALL set no `allow` (PL-6).
Enforced by: PL-3 (self-test "Dependabot: patch and minor merge…", "bumpLevel…"); PL-6.

#### Scenario: a direct major
- **WHEN** Dependabot bumps a direct dependency from 17.4.2 to 18.0.9
- **THEN** it waits for an approval

### Requirement: What the lane merged is judged again
The lane SHALL be judged again on the tip just before the merge call, and what the merge wrote, against its first parent, after it; a merge that wrote what the lane does not take SHALL turn the run red, say so on the pull request and start nothing after it.
Enforced by: PL-3 (self-test "a merge by the lane that wrote a held path…", "the lane is judged again…", "a lane merge: retargeted…").

#### Scenario: a tip that moved
- **WHEN** the range from the new tip holds `CLAUDE.md`
- **THEN** nothing merges
