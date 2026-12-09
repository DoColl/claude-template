// Project settings of pr-lifecycle (docs/conventions/pr-lifecycle.md). This
// file is yours: the kit never overwrites it, and other modules add their rows
// at the slots below. scripts/pr-lifecycle.mjs checks it whole (PL-3), and the
// gate checks it against the workflows of the repository (PL-4).
export default {
  // The workflows whose last run on a pull request's head must be green before
  // its draft is lifted and it may merge. A workflow is named by its file. Its
  // `name:` must also be one pr-lifecycle.yml listens to: the CI workflow and
  // the kit's own are; add yours with `update --set EXTRA_SIGNAL_WORKFLOWS=…`.
  //   when: ['frontend/**'] — expected only when the pull request changes one
  //     of these paths (a workflow filtered by paths gets no run otherwise,
  //     and the draft would wait for it forever).
  //   by: 'title' — a workflow started by workflow_run, which names the head
  //     it judged in its run name.
  //   exceptAuthors: ['dependabot[bot]'] — not expected on that bot's pull
  //     requests.
  signals: [
    { path: '.github/workflows/ci.yml' },
    { path: '.github/workflows/eco-design.yml' },
    // harness:rows pr-lifecycle-signals
  ],

  // A merge by the workflow token starts no push run. Every workflow that runs
  // on push is started after a merge from here (it needs a workflow_dispatch
  // trigger; `input` names an input that receives the merged commit), or
  // listed in postMergeSkip with the reason. A new push workflow turns PL-4
  // red until it is placed.
  postMergeDispatch: [
    { path: '.github/workflows/ci.yml' },
    // harness:rows pr-lifecycle-dispatch
  ],
  postMergeSkip: [
    { path: '.github/workflows/release.yml', reason: 'release pull requests change kit.json and are merged by hand (MANUAL_MERGE_RE), so their push runs it' },
    { path: '.github/workflows/github-release.yml', reason: 'it runs on the push of a v* tag only, which no merge starts (github-release)' },
    // harness:rows pr-lifecycle-skip
  ],

  // true: one pull request ready at a time. The others stay drafts once green,
  // and the oldest is lifted when the ready one merges. Worth it when the
  // default branch requires branches to be up to date before merging.
  queue: false,
};
