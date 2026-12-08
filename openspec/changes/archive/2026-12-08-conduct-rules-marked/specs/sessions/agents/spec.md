## MODIFIED Requirements

### Requirement: Delegated work is verified, never trusted
The main session SHALL brief a sub-agent like a peer and verify its result before relying on it; `implementer` writes code and is not guarded, its diff reviewed by the main session.
Enforced by: convention — `CLAUDE.md` § Delegation and the agents' instructions, read in review.

#### Scenario: implementer's change
- **WHEN** `implementer` reports a task done
- **THEN** the main session reads its diff before committing

## ADDED Requirements

### Requirement: Each agent names the model it runs on
Every agent the kit ships SHALL declare `model: haiku`, `sonnet` or `opus` in its front matter, and the bulk-work agents of `agents` none on `opus`, so that bulk work runs on a lighter model than the session; which agent a session picks for a task is a convention.
Enforced by: `test/engine.test.mjs` "every agent the kit ships names its model, and the bulk-work agents run on a lighter one than opus".

#### Scenario: an agent without a model
- **WHEN** an agent file under `.claude/agents/` has no `model:` line
- **THEN** the engine test fails

#### Scenario: a bulk-work agent moved to opus
- **WHEN** `verifier` declares `model: opus`
- **THEN** the engine test fails
