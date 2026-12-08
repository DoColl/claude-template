bump: patch

- `eco-design`: the inventory's limit on the page now says 15 minutes, the job's timeout.
- `eco-design`: the audit's pin moves to green-claude 1.7.0 (`dcf784f`), after a reading of its diff. That release stops on a file it cannot read instead of reporting it clean, cites a line for every finding and fixes false positives of its dead-code detector. On the kit, it found no rule-and-file pair the previous pin did not.
- `eco-audit.sh` 1.7.0 gives a finding's file as `path:line`; `eco-design-audit.mjs` splits the line off when what is left is a file it audited, so a finding that only moved is not charged to the change. The previous form is still read. The retry on SIGPIPE stays: 1.7.0 still pipes a detector's matches into an early `head` under `pipefail`.

By hand: a project keeps the pin in its own `scripts/eco-design.config.json`. To move to 1.7.0, read it as `docs/conventions/eco-design.md` § Bumping the pin says, then set `commit` to `dcf784fa7cd88346503f018dcbb0f99ffad6198d` and `read` to the day of your reading.
