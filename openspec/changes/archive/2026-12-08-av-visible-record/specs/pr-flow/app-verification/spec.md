## MODIFIED Requirements

### Requirement: A change to the app needs a device run line
When the range changes a path matching `APP_PATHS_RE`, the review record SHALL have a `Device run:` line (AV-1), read only from a record the owner sees as written, as RR-1 and RR-2 read it; otherwise AV-1 SHALL fail. With `APP_PATHS_RE` at `^$` the guard SHALL only note; outside a pull request run it SHALL skip.
Enforced by: AV-1; `test/install.test.mjs` "AV-1..2: a change to the client app needs a current device run…", "AV-1: with no client app declared, the guard notes it…".

#### Scenario: no line
- **WHEN** a pull request changes the app and its record has no `Device run:` line
- **THEN** the gate fails

#### Scenario: a line the owner does not see
- **WHEN** the only `Device run:` line sits inside an HTML comment or a folded block of the record
- **THEN** AV-1 fails
