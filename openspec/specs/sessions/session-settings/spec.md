# session-settings Specification

## Purpose
The project's `.claude/settings.json` keeps secrets out of a session's reach and never widens what every session may do. Module `session-settings`.

## Requirements

### Requirement: Secret files stay denied
The settings file SHALL be valid JSON and deny `Read(.env)` and `Read(.env.*)`; a carve-out SHALL name one file, never `.env` itself, never a wildcard (SS-1).
Enforced by: SS-1 (`scripts/guards.d/15-session-settings.sh`); `test/install.test.mjs` "session-settings: the gate goes red when the settings file widens…".

#### Scenario: deny removed
- **WHEN** the `Read(.env)` deny rule is deleted
- **THEN** SS-1 fails

### Requirement: No grant that widens every session
The settings file SHALL NOT set `bypassPermissions`, allow all of Bash, approve every project MCP server or disable hooks (SS-2); a sandbox that is off, or runs sandboxed commands without a prompt, SHALL be a note.
Enforced by: SS-2; same test.

#### Scenario: Bash allowed wholesale
- **WHEN** `permissions.allow` holds `Bash`
- **THEN** SS-2 fails

### Requirement: Personal settings stay untracked
No `.claude/settings.local.json` SHALL be tracked, at any depth (SS-3).
Enforced by: SS-3; same test.

#### Scenario: local settings committed
- **WHEN** a `.claude/settings.local.json` is added to git
- **THEN** SS-3 fails
