## Why

The audit is pinned to a green-claude commit read in November. Release 1.7.0 refuses a file it cannot read instead of reporting it clean, cites the line of every finding, adds rules and fixes false positives in its dead-code detector. It also gives a finding's file as `path:line`, which the script took as a file name: every finding would have looked new on any change that moved lines.

## What Changes

- `eco-design`: the seed pin moves to `dcf784f` (release 1.7.0), after a reading of the diff.
- The script splits `:line` off a finding's file when what is left is a file it audited, and takes that line for the annotation; an older pin's form is still read.
- The page records the reading and the new form.

## Impact

`modules/eco-design` (seed config, script, self-test, page). A project keeps its own pin; it can move to the new one after reading it.
