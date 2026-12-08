bump: minor

- `app-verification`: AV-1..2 read the review record the way RR-1 and RR-2 read it, through `12-review-record.sh` (`--print-section`), and only when the owner sees it as written: one `## Review record` heading, nothing left open above it, plain text to the end of the description. A `Device run:` line inside a comment, a folded block or a table is never a run; a record that is not plain, or not the last section, fails AV-1, whatever `REVIEW_RECORD` says.
- `core`: RR-2 counts a list item that names a review pass as a slash command and whose status only says no (`- /security-review: no`, n/a, pending, not done, skip, todo, -; `none` reads as no findings and is not one) as a skipped pass of that name, which a derogation for it covers.

By hand: in a project that declares a client app (`APP_PATHS_RE`), write the review record of open pull requests as plain text, the last section of the description (no table, bold, comment, `_`, `&`, `$` or section after it), or AV-1 turns red.
