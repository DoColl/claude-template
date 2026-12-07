## MODIFIED Requirements

### Requirement: What the pull request lifecycle leaves to a person is listed
With `pr-lifecycle.yml`, the digest SHALL list a pull request green for 48 hours as a held draft or a ready one awaiting an admin's approval, pointing at that workflow's last run, and each open `main-red` issue. Without it, it SHALL list such a pull request as waiting for a merge, pointing at no workflow. It SHALL list every run still queued or running 30 minutes after its creation.
Enforced by: WD-1 (self-test "PR reasons", "PR reasons with pr-lifecycle…", "runs not finished…").

#### Scenario: a run that never ends
- **WHEN** a workflow run is still queued 40 minutes after it was created
- **THEN** the digest lists it with the call that force-cancels it

#### Scenario: a green draft held for two days
- **WHEN** pr-lifecycle is installed and a green pull request is still a draft after 48 hours
- **THEN** the digest lists it and points at the last pr-lifecycle run

#### Scenario: nothing merges on its own
- **WHEN** pr-lifecycle is not installed and a pull request has been green for 48 hours
- **THEN** the digest lists it as waiting for a merge, naming no workflow
