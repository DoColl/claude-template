# Helpers shared by the guards. Source this file, report with ok / fail / note,
# and end with `finish` (exit 1 if anything failed). `skip` leaves at once with
# the "skipped" exit code the gate understands.
#
# A guard that needs a tool or the network must not pass silently without it:
# call `skip` locally, and `fail` when $CI is set and the check is mandatory.
#
# Guards run self-tests with `node --test`. A Node test run puts
# NODE_TEST_CONTEXT in the environment of what it starts, and a `node --test`
# that inherits it exits 0 whatever its tests do (Node 20.12 and later; an
# older one runs them and prints their results serialized): a gate started
# from a project's own tests would pass every failing self-test. The gate
# clears it for every guard; cleared here too for a guard started on its own.
# Same for git's local variables (GIT_DIR, from a hook in a linked worktree):
# inherited, a scratch repository's `git init` would write to the real one.
unset NODE_TEST_CONTEXT
unset $(git rev-parse --local-env-vars)
failures=0
if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
  _g=$'\033[32m'; _r=$'\033[31m'; _y=$'\033[33m'; _n=$'\033[0m'
else
  _g=""; _r=""; _y=""; _n=""
fi
ok()   { printf '  %sok%s    %s\n' "$_g" "$_n" "$1"; }
fail() { printf '  %sFAIL%s  %s\n' "$_r" "$_n" "$1" >&2; failures=$((failures + 1)); }
note() { printf '  %snote%s  %s\n' "$_y" "$_n" "$1"; }
skip() { printf '  %sskip%s  %s\n' "$_y" "$_n" "$1"; exit 77; }
finish() { [ "$failures" -eq 0 ]; exit $?; }
in_git() { git rev-parse --is-inside-work-tree >/dev/null 2>&1; }
offline() { [ "${HARNESS_OFFLINE:-false}" = true ]; }
# review_date <YYYY-MM-DD>: the state of a derogation's review date, the one
# form every derogation of the kit carries (`review by YYYY-MM-DD`). Prints
#   ok    a day that exists, from today to the same day a year ahead
#   past  a day that exists, already past: a note, never a failure
#   far   more than a year ahead: a derogation is looked at again within a year
#   bad   not a YYYY-MM-DD day that exists
# Today is UTC; HARNESS_TODAY (YYYY-MM-DD) stands in for it in tests.
review_date() {
  local d=${1:-} today=${HARNESS_TODAY:-$(date -u +%Y-%m-%d)} y m dd last
  [[ $d =~ ^([0-9]{4})-([0-9]{2})-([0-9]{2})$ ]] || { echo bad; return 0; }
  y=$((10#${BASH_REMATCH[1]})) m=$((10#${BASH_REMATCH[2]})) dd=$((10#${BASH_REMATCH[3]}))
  case $m in
    1|3|5|7|8|10|12) last=31 ;;
    4|6|9|11) last=30 ;;
    2) last=28; { [ $((y % 4)) -eq 0 ] && [ $((y % 100)) -ne 0 ]; } || [ $((y % 400)) -eq 0 ] && last=29 ;;
    *) echo bad; return 0 ;;
  esac
  { [ "$y" -lt 2000 ] || [ "$dd" -lt 1 ] || [ "$dd" -gt "$last" ]; } && { echo bad; return 0; }
  # Same-width ISO days: string order is date order, whatever the locale.
  if [[ $d > "$((10#${today:0:4} + 1))${today:4}" ]]; then echo far
  elif [[ $d < "$today" ]]; then echo past
  else echo ok
  fi
}
