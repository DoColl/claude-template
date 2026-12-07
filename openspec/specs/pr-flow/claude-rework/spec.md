# claude-rework Specification

## Purpose
When the automated review holds a pull request, a Claude session proposes a fix of its blocking findings as a separate pull request into the held one, for a human to merge. Module `claude-rework`.

## Requirements

### Requirement: Claude only edits files, a job without Claude pushes
The Claude session SHALL only read and edit files on a copy of the tree; a separate job without Claude SHALL decide what is pushed, refuse held paths, `.gitattributes`, links and mode changes, and push to a new branch only, as a pull request into the held one.
Enforced by: RW-1 (the file is the reviewed one), RW-3 (broken copies: Bash made available, edits anywhere, held paths let through, an existing branch pushed to…).

#### Scenario: a fix touching CLAUDE.md
- **WHEN** the proposed fix edits a held path
- **THEN** it is not pushed

### Requirement: Two attempts, then a human
The workflow SHALL make at most two attempts per pull request, count failed ones, never rework the same commit twice, and then label the pull request `needs-human`.
Enforced by: RW-3 (a third attempt, failed attempts not counted, a commit reworked twice).

#### Scenario: third hold
- **WHEN** the review holds the pull request a third time
- **THEN** no attempt starts and the pull request is labelled `needs-human`

### Requirement: The review keeps its verdict
The review SHALL keep its verdict as the artifact `claude-review-verdict` for the rework to read (RW-2).
Enforced by: RW-2.

#### Scenario: verdict artifact missing
- **WHEN** `claude-review.yml` no longer uploads the verdict
- **THEN** RW-2 fails
