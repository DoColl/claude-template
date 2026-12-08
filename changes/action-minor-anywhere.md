bump: patch

- `pr-lifecycle`: the unattended lane holds a GitHub Action's minor wherever its `action.yml` sits, as it holds its major: a Dependabot minor that changes an `action.yml` or `action.yaml` outside `.github/`, or comes from a `github_actions` branch, waits for an approval. No unattended merge writes an `action.yml` or `action.yaml` anywhere, under `unattended.paths` included.

By hand: nothing.
