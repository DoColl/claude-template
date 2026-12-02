#!/usr/bin/env bash
# DF-1..2 — every dependency-bot ignore has a freeze with a reason and a review
# date (docs/conventions/dependabot.md § Freezes).
#   DF-1  node --test scripts/dependency-freezes.test.mjs — the reader of
#         .github/dependabot.yml fails closed on a shape it does not read, and
#         the register refuses a freeze with no reason, no date or a date more
#         than a year ahead.
#   DF-2  each `ignore` entry of .github/dependabot.yml has its freeze in
#         scripts/dependency-freezes.json (ecosystem, directory and
#         dependency-name spelled as the ignore spells them), and each freeze
#         an ignore entry. An ignore removes the only signal that a dependency
#         is falling behind; without a date to look again, the gap is found
#         the day an advisory has no fix on the old line. A review date that
#         has passed is a note, never a failure: the gate does not turn red on
#         a calendar date.
# Offline: it reads two files of the repository.
. "$(dirname "$0")/_lib.sh"

if ! command -v node >/dev/null 2>&1; then
  if [ -n "${CI:-}" ]; then
    fail "DF-1: node is not available, the dependency freezes cannot be checked"
    finish
  fi
  skip "DF-1: node not found"
fi

if out=$(node --test scripts/dependency-freezes.test.mjs 2>&1); then
  ok "DF-1: the dependabot.yml reader fails closed and the register keeps its bounds (self-test)"
else
  printf '%s\n' "$out" | grep -E '^(✖|not ok)|AssertionError|Error:' | head -n 20 >&2
  fail "DF-1: dependency freezes self-test failed — run: node --test scripts/dependency-freezes.test.mjs"
fi

# Each line is `level<TAB>text`; the text is printed by the script with the
# repository's values reduced to a safe set of characters.
results=$(node scripts/dependency-freezes.mjs 2>&1) || true
[ -n "$results" ] || { fail "DF-2: scripts/dependency-freezes.mjs printed nothing"; finish; }
while IFS="$(printf '\t')" read -r level text; do
  case "$level" in
    ok)   ok "$text" ;;
    note) note "$text" ;;
    fail) fail "$text" ;;
    *)    fail "DF-2: scripts/dependency-freezes.mjs printed a line it should not: run it by hand" ;;
  esac
done <<RESULTS
$results
RESULTS

finish
