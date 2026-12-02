#!/usr/bin/env bash
# NA-1..3 — npm audit gate, and the Node runtime against the project's pin
# (docs/conventions/node-audit.md).
#   NA-1  no advisory at high or above in the lockfile of each workspace below,
#         dev dependencies included, unless scripts/audit-allowlist.json
#         accepts that one advisory for that one package, with a reason and a
#         review date that has not passed (scripts/audit-gate.mjs). The audit
#         resolves the advisory graph from package-lock.json through the
#         registry: no node_modules needed, but it needs the network, so it is
#         skipped with --offline and CI is where it gates.
#   NA-2  the gate's own self-test (scripts/audit-gate.test.mjs): it fails
#         closed when npm fails or its report changes shape, and a derogation
#         stays as narrow as written. Offline and fast, so it runs every time.
#   NA-3  the Node major running is the one the project pins: `.nvmrc`,
#         `.node-version`, a `nodejs` line of `.tool-versions`, or a single
#         major in `engines.node` of `package.json` (`24`, `24.x`, `^24`; a
#         `>=20` floor is compared as a floor), at the root and in each
#         workspace below. A mismatch is a note, never a failure: tests that
#         fail under another major say nothing about the change, and the line
#         says so before anyone reads them as a result. The gate's own
#         scripts need Node 20 or later only, so NA-2 still runs.
. "$(dirname "$0")/_lib.sh"

workspaces="__HARNESS_NODE_WORKSPACES__"

# Leaves the guard without auditing, never hiding an earlier failure behind
# the "skipped" exit code.
leave() {
  if [ "$failures" -gt 0 ]; then
    note "NA-1: skipped — $1"
    finish
  fi
  skip "NA-1: $1"
}

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  if [ -n "${CI:-}" ]; then
    fail "NA-1: node and npm are mandatory on a CI runner"
    finish
  fi
  skip "NA-1: node or npm not found"
fi

# ─── NA-3 ───────────────────────────────────────────────────────────────
running=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null)
pins="" # lines "<major> <source>"; a floor is "<major>+ <source>"
pin_of() { # pin_of <text>: the major of a version pin, or nothing
  printf '%s' "$1" | tr -d ' \t\r' | sed -n -E 's/^[v=]?([0-9]{1,4})(\.([0-9]+|x|\*))*$/\1/p'
}
for dir in $(printf '%s\n' . $workspaces | awk '!seen[$0]++'); do
  [ -d "$dir" ] || continue
  p() { [ "$dir" = . ] && printf '%s' "$1" || printf '%s/%s' "$dir" "$1"; }
  for f in .nvmrc .node-version; do
    if [ -f "$dir/$f" ]; then
      v=$(pin_of "$(grep -v -E '^[[:space:]]*(#|$)' "$dir/$f" | head -n 1)")
      if [ -n "$v" ]; then pins="$pins$v $(p "$f")
"; else note "NA-3: $(p "$f") holds no version number this guard reads (an alias such as lts/*): not compared"; fi
    fi
  done
  if [ -f "$dir/.tool-versions" ]; then
    line=$(grep -E '^[[:space:]]*(nodejs|node)[[:space:]]' "$dir/.tool-versions" | head -n 1 | awk '{print $2}')
    v=$(pin_of "$line")
    [ -n "$v" ] && pins="$pins$v $(p .tool-versions)
"
  fi
  if [ -f "$dir/package.json" ]; then
    eng=$(node -e 'try{const e=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).engines;if(e&&typeof e.node==="string")process.stdout.write(e.node)}catch{}' "$dir/package.json" 2>/dev/null)
    if [ -n "$eng" ]; then
      v=$(pin_of "$(printf '%s' "$eng" | sed -E 's/^[[:space:]]*[~^]//')")
      floor=$(printf '%s' "$eng" | tr -d ' ' | sed -n -E 's/^>=v?([0-9]{1,4})(\.[0-9]+)*$/\1/p')
      if [ -n "$v" ]; then pins="$pins$v $(p package.json) engines
"
      elif [ -n "$floor" ]; then pins="$pins$floor+ $(p package.json) engines
"
      fi
    fi
  fi
done
pins=$(printf '%s' "$pins" | sort -u)
if [ -z "$running" ]; then
  note "NA-3: could not read the running Node version"
elif [ -z "$pins" ]; then
  ok "NA-3: no Node major pinned (.nvmrc, .node-version, .tool-versions, engines): node $running, nothing to compare"
else
  off=""
  while read -r want src; do
    case "$want" in
      *+) [ "$running" -ge "${want%+}" ] || off="$off; ${want%+} or later ($src)" ;;
      *)  [ "$running" -eq "$want" ] || off="$off; $want ($src)" ;;
    esac
  done <<EOF_PINS
$pins
EOF_PINS
  if [ -z "$off" ]; then
    ok "NA-3: node $running running, as the project pins it"
  else
    msg="runtime mismatch: node $running running, the project pins ${off#; } — a test that fails under this runtime is not a result: switch to the pinned major and run again"
    note "NA-3: $msg"
    [ "${GITHUB_ACTIONS:-}" = true ] && printf '::warning::NA-3: %s\n' "$msg"
  fi
fi

if selftest=$(node --test scripts/audit-gate.test.mjs 2>&1); then
  ok "NA-2: the audit gate fails closed and keeps derogations narrow (self-test)"
else
  fail "NA-2: scripts/audit-gate.test.mjs fails — run: node --test scripts/audit-gate.test.mjs"
  printf '%s\n' "$selftest" | grep -E '^(not ok|✖)|AssertionError|Error:' | head -20 | sed 's/^/          /' >&2
fi

audited=""
for dir in $workspaces; do
  if [ ! -d "$dir" ]; then
    fail "NA-1: workspace '$dir' does not exist — fix the workspaces= line of this guard"
  elif [ -f "$dir/package-lock.json" ]; then
    audited="$audited $dir"
  else
    note "NA-1: $dir has no package-lock.json — nothing to audit there"
  fi
done

[ -n "$audited" ] || leave "no package-lock.json in: $workspaces"
offline && leave "npm audit needs the registry — not run offline"

known=$(printf '%s' "$workspaces" | tr ' ' ',')
for dir in $audited; do
  if node scripts/audit-gate.mjs --workspaces="$known" "$dir"; then
    ok "NA-1: $dir — no unlisted high+ advisory"
  else
    fail "NA-1: $dir — unlisted high+ advisories, or the audit could not be trusted (above)"
  fi
done

finish
