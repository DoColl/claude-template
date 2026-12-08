## ADDED Requirements

### Requirement: A review of any length is posted
The review job SHALL read the verdict from the action's execution file, never through an environment variable, and bound it to 56 kB before passing it on: long fields cut, then the last findings dropped, which the comment counts. The verdict SHALL never change, and one the job cannot read SHALL be a hold.
Enforced by: `test/install.test.mjs` "claude-review bounds a verdict of any length, keeps the verdict, posts it and holds on anything but a pass"; CR-1.

#### Scenario: a review of 300 KB
- **WHEN** the review returns a hold with 300 KB of findings
- **THEN** the comment posts the hold with the first findings and the number of the others, and the run fails

#### Scenario: no result in the execution file
- **WHEN** the execution file holds no result message
- **THEN** the review job fails and the pull request is held
