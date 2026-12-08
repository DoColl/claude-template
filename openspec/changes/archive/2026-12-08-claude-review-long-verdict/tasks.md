## 1. Workflow and guards

- [x] 1.1 Read the review text whole, then cut it in bash, in the verdict step
- [x] 1.2 Update `CLAUDE_REVIEW_DIGEST` for `claude-review.yml`
- [x] 1.3 Read the input whole in `31-ci-workflow.sh` where it ended in `head`

## 2. Tests

- [x] 2.1 Engine test: no `head` or `grep -m` at the end of a pipeline in a module's files that set pipefail
