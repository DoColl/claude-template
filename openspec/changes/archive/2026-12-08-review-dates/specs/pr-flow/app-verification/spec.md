## MODIFIED Requirements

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
