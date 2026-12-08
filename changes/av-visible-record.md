bump: minor

- `app-verification`: AV-1..2 read the review record the way RR-1 and RR-2 read it, through `12-review-record.sh` (`RR_SECTION=print`), and only when the owner sees it as written: one `## Review record` heading, nothing left open above it, plain text to the end of the description. A `Device run:` line inside a comment, a folded block or a table is never a run; a record that is not plain, or not the last section, fails AV-1, whatever `REVIEW_RECORD` says.
- `core`: RR-2 counts a list item whose status only says no (`- <pass>: no`, none, n/a, skip, todo, -) as a skipped pass.

By hand: in a project that declares a client app (`APP_PATHS_RE`), write the review record of open pull requests as plain text, the last section of the description (no table, bold, comment or section after it), or AV-1 turns red.
