# node-audit Specification

## Purpose
For Node projects, the gate fails on any high or critical advisory in a workspace's lockfile, with derogations that are narrow, justified and dated. Module `node-audit`.

## Requirements

### Requirement: High and critical advisories fail the gate
`scripts/audit-gate.mjs` SHALL run `npm audit` on each listed workspace's lockfile, dev dependencies included, and fail on any root advisory at high or above; an unknown severity SHALL count as critical; NA-1 SHALL skip with `--offline` (CI enforces it).
Enforced by: NA-1 (`scripts/guards.d/35-node-audit.sh`), NA-2 (`node --test scripts/audit-gate.test.mjs`).

#### Scenario: a high advisory in a dev dependency
- **WHEN** a dev dependency carries a high advisory
- **THEN** NA-1 fails

### Requirement: The audit fails closed
An error in the report, a report without `vulnerabilities`, output that is not JSON, counters announcing findings that could not be parsed, or a malformed allowlist SHALL end the run with exit 2, and a listed workspace that does not exist SHALL fail NA-1.
Enforced by: NA-2 (canned reports with a fake `npm`); the missing workspace by NA-1 only, not tested.

#### Scenario: registry error
- **WHEN** `npm audit` returns an error object
- **THEN** the run exits 2

### Requirement: A derogation names one advisory, with a reason and an expiry
An allowlist entry SHALL name a package, an advisory id, the severity accepted, a `review_by` date and a reason, optionally one workspace; an entry missing a field or scoped to an unlisted workspace SHALL refuse the whole run; past its date, or when the advisory is re-rated above its severity, it SHALL no longer apply; a stale entry SHALL be printed on every run.
Enforced by: NA-2.

#### Scenario: expired derogation
- **WHEN** an entry's `review_by` date has passed
- **THEN** its advisory fails the gate again

### Requirement: The runtime is the pinned one
The gate SHALL note when the Node major running differs from the one the project pins (NA-3), and never fail on it.
Enforced by: NA-3; `test/install.test.mjs` "NA-3: a Node runtime other than the pinned major is noted, never a failure".

#### Scenario: Node 20 where 22 is pinned
- **WHEN** the gate runs under another Node major
- **THEN** it prints a note and stays green
