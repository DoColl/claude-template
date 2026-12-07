## Why

The pull request lifecycle workflow leaves some things to a person: a green draft a signal still holds, a ready pull request waiting for an approval or refused by GitHub, a workflow red on the default branch, and runs that never end. The digest listed a stale green pull request as a merge to check in an auto-merge workflow that may not be there, and said nothing of stuck runs.

## What Changes

- Where `pr-lifecycle.yml` is installed and `auto-merge.yml` is not, a stale green pull request is listed as a held draft or as a ready one waiting for an admin's approval, both pointing at the workflow's last run.
- The open `main-red` issues are listed with the runs.
- A new section lists every run still queued or running 30 minutes after it was created, with the call that force-cancels it.

## Capabilities

### Modified Capabilities

- `pr-flow/weekly-digest`: what the lifecycle leaves to a person, and stuck runs.

## Impact

`scripts/weekly-digest.mjs`, its test and its convention page. One more read per status of unfinished runs; the workflow already holds `actions: read`.
