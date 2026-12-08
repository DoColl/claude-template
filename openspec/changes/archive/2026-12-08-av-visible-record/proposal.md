## Why

AV-1..2 read the review record with an awk of their own that skipped code fences only. A `Device run:` line inside an HTML comment or a closed folded block, which the owner does not see, passed both checks, and a heading written inside a comment above the visible one started the section. RR-1 and RR-2 already read the description as the owner sees it, and refuse a record that is not plain text, but RR-2 is advisory unless enforced, while AV is enforcing. Separately, RR-2 did not count a review pass whose status only says no (`- /security-review: no`) as a skipped pass.

## What Changes

- `core`: `12-review-record.sh` can print the record for another guard (`--print-section`): the lines after the one heading the owner sees, only when nothing is left open above it and the record is plain text; otherwise it prints nothing and exits non-zero.
- `app-verification`: AV-1..2 read the record through it. A record that is not one the owner sees as written fails AV-1, whatever `REVIEW_RECORD` says.
- `core`: RR-2 counts `- /<pass>: no` (n/a, pending, not done, skip, todo, -), a review pass named as a slash command, as a skipped pass of that name.

## Impact

`modules/core` (`12-review-record.sh`, `review-tiers.md`), `modules/app-verification` (guard, page), `test/install.test.mjs`. A project that declares a client app and writes its record with a table, bold or another section after it goes red until the record is plain and last.
