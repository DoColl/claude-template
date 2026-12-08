# agents Specification

## Purpose
The main session delegates bulk work to specialist sub-agents on lighter models, and the read-only ones are held to exact command shapes rather than trusted. Module `agents`.

## Requirements

### Requirement: Read-only agents run only allowed command shapes
The `reviewer` and `doc-sync` agents (and `security-reviewer` when installed) SHALL carry a PreToolUse hook on Bash that blocks (exit 2, with the reason) any command outside the exact shapes of their profile; `verifier` SHALL be held to the verification profile; anything the tokenizer cannot classify SHALL be blocked.
Enforced by: AG-1 (`node --test .claude/hooks/agent-bash-guard.test.mjs` and the mutants test: the allow/block table, every mutant of the lib caught).

#### Scenario: a write through a read-only agent
- **WHEN** `reviewer` runs a command that writes a file or reaches the network
- **THEN** the hook blocks it with exit 2

#### Scenario: a command it cannot parse
- **WHEN** a command uses a shell construct the tokenizer does not classify
- **THEN** it is blocked

### Requirement: The hook files are committed
Every file under `.claude/hooks/` SHALL be tracked by git (AG-2): a note before the first `git add`, a failure after it and on a runner.
Enforced by: AG-2; `test/install.test.mjs` "AG-2: untracked hook files are a note before the first git add…".

#### Scenario: hook left untracked
- **WHEN** a hook file exists but is not tracked, on a runner
- **THEN** AG-2 fails

### Requirement: Delegated work is verified, never trusted
The main session SHALL brief a sub-agent like a peer and verify its result before relying on it; `implementer` writes code and is not guarded, its diff reviewed by the main session.
Enforced by: convention — `CLAUDE.md` § Delegation and the agents' instructions, read in review.

#### Scenario: implementer's change
- **WHEN** `implementer` reports a task done
- **THEN** the main session reads its diff before committing

### Requirement: A guarded agent cannot edit, even without its hook
An agent with Bash and no editing tool SHALL declare the hook; a guarded agent SHALL list its tools on one line with no `Edit`, `Write` or `NotebookEdit`, and its declared hook line SHALL end with `|| exit 2`, so that it blocks when the hook file is missing.
Enforced by: AG-1 (self-test "each read-only agent declares the hook and the declared line really blocks").

#### Scenario: the hook file deleted
- **WHEN** the declared hook line runs and `agent-bash-guard.mjs` is missing
- **THEN** it exits 2 and the command is blocked

### Requirement: Each agent names the model it runs on
Every agent the kit ships SHALL declare `model: haiku`, `sonnet` or `opus` in its front matter, and the bulk-work agents of `agents` none on `opus`, so that bulk work runs on a lighter model than the session; which agent a session picks for a task is a convention.
Enforced by: `test/engine.test.mjs` "every agent the kit ships names its model, and the bulk-work agents run on a lighter one than opus".

#### Scenario: an agent without a model
- **WHEN** an agent file under `.claude/agents/` has no `model:` line
- **THEN** the engine test fails

#### Scenario: a bulk-work agent moved to opus
- **WHEN** `verifier` declares `model: opus`
- **THEN** the engine test fails
