# app-verification Specification

## Purpose
A pull request that changes the client app is opened or marked ready only after the app ran on each target platform; the review record says so, and the gate stays red until it names a current run or a derogation line. Module `app-verification`.

## Requirements

### Requirement: A change to the app needs a device run line
When the range changes a path matching `APP_PATHS_RE`, the review record SHALL have a `Device run:` line (AV-1), read only from a record the owner sees as written, as RR-1 and RR-2 read it; otherwise AV-1 SHALL fail. With `APP_PATHS_RE` at `^$` the guard SHALL only note; outside a pull request run it SHALL skip.
Enforced by: AV-1; `test/install.test.mjs` "AV-1..2: a change to the client app needs a current device run…", "AV-1: with no client app declared, the guard notes it…".

#### Scenario: no line
- **WHEN** a pull request changes the app and its record has no `Device run:` line
- **THEN** the gate fails

#### Scenario: a line the owner does not see
- **WHEN** the only `Device run:` line sits inside an HTML comment or a folded block of the record
- **THEN** AV-1 fails

### Requirement: The run is current, or a derogation covers it
Each `Device run:` line SHALL name a commit of the head's history after which no app path changed, or be covered by a `Derogation: device run — <reason> — review by YYYY-MM-DD` line with a real reason and a day at most a year ahead (a date past covers, with a note; the guard cannot tell who wrote it); a line that says the run is an open point or not run SHALL not count as a run (AV-2).
Enforced by: AV-2; same tests.

#### Scenario: app changed after the run
- **WHEN** the line names a commit and the app changed after it
- **THEN** AV-2 fails

#### Scenario: derogation
- **WHEN** the record holds a valid device-run derogation, dated
- **THEN** AV-2 passes

#### Scenario: an undated derogation
- **WHEN** the only derogation for an open point has no review date
- **THEN** AV-2 fails

### Requirement: Enforcing once an app is declared
The guard SHALL be enforcing as soon as a client app is declared, whatever `REVIEW_RECORD` says, and SHALL fail on a base, head or diff missing from the clone.
Enforced by: AV-1, AV-2; same tests.

#### Scenario: review record not enforced
- **WHEN** `REVIEW_RECORD` is off and the app changed with no `Device run:` line
- **THEN** the gate still fails
