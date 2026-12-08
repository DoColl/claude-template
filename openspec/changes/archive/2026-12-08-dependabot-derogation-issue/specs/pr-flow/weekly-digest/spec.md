## MODIFIED Requirements

### Requirement: Lapsed Dependabot major derogations are listed
Where the project keeps `scripts/dependabot-majors.json`, the digest SHALL list each derogation whose `review_by` is past, within 30 days, or unreadable, or whose follow-up `issue` is not an open `deadline` issue due on its `review_by`, and a file it cannot read as one line, never a failed digest.
Enforced by: WD-1 (self-test "Dependabot major derogations: due, overdue, unreadable").

#### Scenario: a derogation past its review date
- **WHEN** a derogation's `review_by` day has passed
- **THEN** the digest lists it, saying its majors wait for an approval

#### Scenario: a follow-up due another day
- **WHEN** a derogation's follow-up issue says `Due:` a day other than its `review_by`
- **THEN** the digest lists it

#### Scenario: a follow-up closed
- **WHEN** a derogation's follow-up issue is closed or not labelled `deadline`
- **THEN** the digest lists it
