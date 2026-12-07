bump: minor

- `weekly-digest`: where `pr-lifecycle` is installed without `auto-merge`, a green pull request open for 48 hours is listed as a draft a signal holds or as a ready one waiting for an admin's approval, and the open `main-red` issues are listed. Every project's digest now lists the workflow runs still queued or running 30 minutes after they were created, with the call that force-cancels them.
- `pr-lifecycle`: its dispatch and main jobs failed on every run, asking for the merge settings only the pass job holds: no workflow was started after a merge and no issue opened for a red default branch. They now read only what they use.

By hand: nothing.
