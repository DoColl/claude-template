## ADDED Requirements

### Requirement: Every derogation the kit reads is dated
A derogation a guard reads SHALL carry `review by YYYY-MM-DD`, a day that exists at most a year ahead to the day, checked by one helper; a date past SHALL be a note, never a failure. The forms: the review record (RR-2), the findings catalogue (DD-1), the device run (AV-2), the zizmor config (GA-3), the eco-design decisions (ED-4), the dependency freezes (DF-2).
Enforced by: DD-1, RR-2, AV-2, GA-3, ED-4, DF-2; `test/install.test.mjs` "DD-1, GA-3, ED-4: a derogation without…".

#### Scenario: a derogation past its date
- **WHEN** a derogation's review date has passed
- **THEN** its guard notes it and the gate stays green
