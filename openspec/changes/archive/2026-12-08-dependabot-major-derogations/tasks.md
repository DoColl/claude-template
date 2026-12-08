## 1. Derogations

- [x] 1.1 `checkMajors`, `readMajors`, `majorRelease` and the `majors` mode in `scripts/pr-lifecycle.mjs`; `dependabotVerdict` consults them for every major
- [x] 1.2 Retire `MAJOR_HOLD_RE` (module.json, workflow, page); ship `scripts/dependabot-majors.json` as a seed
- [x] 1.3 PL-7 in guard 39; self-test rows for what a derogation releases and what stays held
- [x] 1.4 `GATE_RE`, `DEFAULT_GATE_RE`, `REWORK_HOLD_RE` (with `REWORK_DIGEST`) hold the file
- [x] 1.5 The weekly digest lists derogations due or past their review date
- [x] 1.6 Sync the specs and archive
