#!/usr/bin/env bash
# The local gate. Runs every guard in scripts/guards.d/ (NN-name.sh, in
# order). A CI workflow is meant to run this same script, so that a green gate
# here is a green gate there; until one does, this run is the only one
# (docs/conventions/local-gate.md).
#
#   ./scripts/security-checks.sh            everything
#   ./scripts/security-checks.sh --offline  skip what needs the network
#
# A guard is a bash script that exits 0 (pass), 77 (skipped: tool missing or
# offline) or anything else (fail). Project regression checks go in
# scripts/guards.d/50-project.sh; a new family of checks is a new NN-name.sh.
set -uo pipefail
cd "$(dirname "$0")/.."

offline=false
for arg in "$@"; do
  case "$arg" in
    --offline) offline=true ;;
    *) echo "usage: $0 [--offline]" >&2; exit 2 ;;
  esac
done
export HARNESS_OFFLINE="$offline"

# Git hands a hook the repository it runs for in GIT_DIR (from a linked
# worktree at least), and a `!` alias or `rebase -x` does the same. Inherited,
# it points every git command of the guards at that repository, whatever
# directory they run in: a self-test's `git init` in a scratch directory would
# re-initialise the real repository as bare. The gate finds its repository from
# its own directory; drop what would override it, as git lists it. A caller
# whose variables named another work tree (`--git-dir`/`--work-tree` on a
# repository without a `.git` in it) is refused: without them the guards would
# find no repository, skip, and the gate would pass having checked nothing.
given=$(git rev-parse --show-toplevel 2>/dev/null) && given=$(cd "$given" && pwd -P) || given=""
unset $(git rev-parse --local-env-vars)
found=$(git rev-parse --show-toplevel 2>/dev/null) && found=$(cd "$found" && pwd -P) || found=""
if [ -n "$given" ] && [ "$given" != "$found" ]; then
  echo "the gate checks the repository git finds from its own directory ($(pwd -P)), and git was pointed at $given: run it from a checkout of that repository" >&2
  exit 1
fi

# Started from a Node test run, every guard would inherit NODE_TEST_CONTEXT,
# and a `node --test` that inherits it passes whatever its tests do (Node 20.12
# and later). Cleared for every guard, the ones that do not source _lib.sh too.
unset NODE_TEST_CONTEXT
# That variable was also what stopped a test run that starts itself again. A
# guard that runs tests which start this gate would now loop: a few levels are
# a project testing its guards, more is that loop.
depth=${HARNESS_GATE_DEPTH:-0}
case "$depth" in ''|*[!0-9]*) depth=0 ;; esac
HARNESS_GATE_DEPTH=$((10#$depth + 1))
if [ "$HARNESS_GATE_DEPTH" -gt 3 ]; then
  echo "the gate was started from inside its own guards $((HARNESS_GATE_DEPTH - 1)) times: a guard runs tests that start the gate again" >&2
  exit 1
fi
export HARNESS_GATE_DEPTH

passed=0
failed=""
skipped=""
ran=0
for guard in scripts/guards.d/[0-9][0-9]-*.sh; do
  [ -f "$guard" ] || continue
  ran=$((ran + 1))
  name=$(basename "$guard" .sh)
  printf '\n== %s ==\n' "$name"
  bash "$guard"
  case $? in
    0) passed=$((passed + 1)) ;;
    77) skipped="$skipped $name" ;;
    *) failed="$failed $name" ;;
  esac
done

if [ "$ran" -eq 0 ]; then
  echo "no guard found in scripts/guards.d/ — the gate checked nothing" >&2
  exit 1
fi

printf '\n%d guard(s): %d passed' "$ran" "$passed"
[ -z "$skipped" ] || printf ', skipped:%s' "$skipped"
if [ -n "$failed" ]; then
  printf '\nFAILED:%s\n' "$failed" >&2
  exit 1
fi
printf '\n'
