# headroom Specification

## Purpose
A person may run the Headroom compression proxy on their own machine, but nothing committed ever names it, runs it or reroutes a session's traffic. Module `headroom`; declared incompatible with `openspec` (HR-1 refuses the links OpenSpec 2.x commits under `.claude/`).

## Requirements

### Requirement: Nothing committed reroutes a session
What is committed SHALL neither name, run nor reach Headroom, nor reroute a session (HR-1): no `headroom` or port 8787 in a committed file that runs or configures anything (Markdown is read in its frontmatter, deny and ask rules may name it), no `ANTHROPIC_*BASE_URL`, custom headers or proxy variables in a settings file or a workflow; files are read from the index, escapes decoded.
Enforced by: HR-1; `test/install.test.mjs` "headroom: the gate goes red…".

#### Scenario: base URL in settings
- **WHEN** `.claude/settings.json` sets `ANTHROPIC_BASE_URL` in `env`
- **THEN** HR-1 fails, whatever the host

#### Scenario: escaped name in a workflow
- **WHEN** a workflow spells a proxy variable with `\x` escapes
- **THEN** HR-1 fails

### Requirement: Headroom's local state stays local
`.headroom/`, the `.claude/.headroom_wrap_*` files, `.claude/settings.local.json` and `CLAUDE.local.md` SHALL NOT be tracked, at any depth and in any case, and the module's `.gitignore` block SHALL remain (HR-2); no committed file SHALL hold a block written by `headroom learn` (HR-3).
Enforced by: HR-2, HR-3; same test.

#### Scenario: learn block committed
- **WHEN** a committed file holds `headroom:learn:start`
- **THEN** HR-3 fails
