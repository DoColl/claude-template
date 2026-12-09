## 1. Installer

- [x] 1.1 `optional` in `module.json`: checked in `loadKit` (an on/off placeholder of the module, shipped kit-owned files and fragments, no seed); engine test of the refusals
- [x] 1.2 `buildPlan` leaves out what is off, removes an untouched file and takes a fragment out of its seed; report lines; `docs/module-authoring.md`

## 2. release

- [x] 2.1 `GITHUB_RELEASE` covers `github-release.yml` and the `pr-lifecycle-skip` fragment; install test: off at install, on to off (untouched and edited), back on
- [x] 2.2 Convention page (opt-out, build environment, RL-3 limit, status), runbook seed, post-install steps, `README.md`; root installation updated
