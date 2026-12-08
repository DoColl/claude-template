// Self-test of scripts/pr-lifecycle.mjs (PL-3), run by the gate:
//   node --test scripts/pr-lifecycle.test.mjs
// No network: every pass runs against a fake API that records what it writes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import config from './pr-lifecycle.config.mjs';
import {
  checkConfig, checkEnv, globToRegExp, signalApplies, runIsFor, judgeSignal, approvalOf, decide, WRITES,
  bumpLevel, dependabotVerdict, laneOf, checkWritten, heldPaths, GATE_RE,
  checkMajors, loadMajors, majorRelease, majorsReport, parseDay, ecosystemOf, latestReview, MAJORS,
  findPull, passOn, onMain, dispatchAfterMerge, checkRepository, triggersOf, workflowName, listenedNames,
} from './pr-lifecycle.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = 'acme/app';
const HEAD = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const MERGED = 'c'.repeat(40);
const TIP = 'd'.repeat(40);
const PARENT = 'e'.repeat(40);
const BASE = { signals: [{ path: '.github/workflows/ci.yml' }] };
const ENV = checkEnv({ MERGE_METHOD: 'squash', MANUAL_MERGE_RE: '^kit\\.json$' });

test('MANUAL_MERGE_RE is read as grep -iE reads it', () => {
  assert.throws(() => checkEnv({ MERGE_METHOD: 'off', MANUAL_MERGE_RE: '^release/[[:digit:]]+' }), /POSIX classes/);
  assert.ok(checkEnv({ MERGE_METHOD: 'off', MANUAL_MERGE_RE: '^\\.claude/' }).manual.test('.Claude/settings.json'), 'case ignored, as the merge gates read theirs');
});

test('the project settings are read whole', () => {
  assert.doesNotThrow(() => checkConfig(config), 'scripts/pr-lifecycle.config.mjs');
  assert.doesNotThrow(() => checkConfig({ signals: [] }), 'no signal: allowed, and nothing is lifted or merged (decide)');
  const bad = {
    'not an object': [null, /must export an object/],
    'unknown key': [{ ...BASE, extra: 1 }, /unknown key "extra"/],
    'a path outside the workflows': [{ signals: [{ path: 'ci.yml' }] }, /path must be a workflow file/],
    'an unknown signal key': [{ signals: [{ path: '.github/workflows/ci.yml', name: 'CI' }] }, /unknown key "name"/],
    'a bad pattern': [{ signals: [{ path: '.github/workflows/ci.yml', when: ['src/[ab]'] }] }, /when lists path patterns/],
    'an empty when': [{ signals: [{ path: '.github/workflows/ci.yml', when: [] }] }, /when lists path patterns/],
    'a bad by': [{ signals: [{ path: '.github/workflows/ci.yml', by: 'name' }] }, /by is "head" or "title"/],
    'a person in exceptAuthors': [{ signals: [{ path: '.github/workflows/ci.yml', exceptAuthors: ['octocat'] }] }, /bot logins/],
    'twice': [{ signals: [{ path: '.github/workflows/ci.yml' }, { path: '.github/workflows/ci.yml' }] }, /names a workflow twice/],
    'a bad input': [{ ...BASE, postMergeDispatch: [{ path: '.github/workflows/ci.yml', input: 'a b' }] }, /input is the name/],
    'a skip without reason': [{ ...BASE, postMergeSkip: [{ path: '.github/workflows/r.yml', reason: ' ' }] }, /reason says why/],
    'dispatched and skipped': [{ ...BASE, postMergeDispatch: [{ path: '.github/workflows/r.yml' }], postMergeSkip: [{ path: '.github/workflows/r.yml', reason: 'r' }] }, /both dispatched and skipped/],
    'a queue that is not a boolean': [{ ...BASE, queue: 'yes' }, /queue is true or false/],
  };
  for (const [why, [c, re]] of Object.entries(bad)) assert.throws(() => checkConfig(c), re, why);
  assert.throws(() => checkEnv({ MERGE_METHOD: 'fast' }), /MERGE_METHOD must be one of/);
  assert.throws(() => checkEnv({ MERGE_METHOD: 'off', MANUAL_MERGE_RE: '(' }), /not a pattern this script reads/);
  assert.throws(() => checkEnv({ MERGE_METHOD: 'off', MANUAL_MERGE_RE: '^v\\d+' }), /not a pattern this script reads/, '\\d is a d to grep');
});

test('path patterns, and the signals a pull request expects', () => {
  assert.ok(globToRegExp('frontend/**').test('frontend/app/x.ts'));
  assert.ok(globToRegExp('**/*.md').test('README.md') && globToRegExp('**/*.md').test('docs/a/b.md'));
  assert.ok(!globToRegExp('src/*.js').test('src/a/b.js'));
  assert.ok(!globToRegExp('a.b').test('axb'), 'a dot is a dot');
  const s = checkConfig({ signals: [{ path: '.github/workflows/e2e.yml', when: ['frontend/**'], exceptAuthors: ['dependabot[bot]'] }] }).signals[0];
  assert.equal(signalApplies(s, { author: 'me', files: ['frontend/a.ts'] }), true);
  assert.equal(signalApplies(s, { author: 'me', files: ['backend/a.ts'] }), false);
  assert.equal(signalApplies(s, { author: 'dependabot[bot]', files: ['frontend/a.ts'] }), false);
});

const run = (over = {}) => ({ path: '.github/workflows/ci.yml', event: 'pull_request', head_sha: HEAD, head_repository: { full_name: REPO }, run_number: 1, run_attempt: 1, status: 'completed', conclusion: 'success', html_url: 'u', pull_requests: [{ number: 7 }], ...over });

test('a signal is judged on its last run on the head; skipped and cancelled are never green', () => {
  const ci = checkConfig(BASE).signals[0];
  assert.ok(runIsFor(run(), ci, HEAD, REPO, 7));
  assert.ok(!runIsFor(run({ head_sha: OTHER }), ci, HEAD, REPO, 7), 'another head');
  assert.ok(!runIsFor(run({ head_repository: { full_name: 'fork/app' } }), ci, HEAD, REPO, 7), 'a fork');
  assert.ok(!runIsFor(run({ event: 'push' }), ci, HEAD, REPO, 7), 'a push run');
  assert.ok(!runIsFor(run({ path: '.github/workflows/other.yml' }), ci, HEAD, REPO, 7), 'another workflow');
  assert.ok(runIsFor(run(), ci, HEAD, REPO, 7));
  assert.ok(!runIsFor(run({ pull_requests: [{ number: 8 }] }), ci, HEAD, REPO, 7), 'a run GitHub ties to another pull request');
  assert.ok(!runIsFor(run({ pull_requests: [] }), ci, HEAD, REPO, 7), 'a run tied to none');
  const review = checkConfig({ signals: [{ path: '.github/workflows/claude-review.yml', by: 'title' }] }).signals[0];
  assert.ok(runIsFor(run({ path: review.path, event: 'workflow_run', head_sha: OTHER, display_title: `Claude review of ${HEAD}` }), review, HEAD, REPO));
  assert.ok(!runIsFor(run({ path: review.path, event: 'workflow_run', display_title: 'Claude review, nothing to review' }), review, HEAD, REPO));
  assert.ok(!runIsFor(run({ path: review.path, event: 'workflow_run', display_title: `Claude review of ${HEAD}0` }), review, HEAD, REPO), 'a longer hex is another commit');
  assert.equal(judgeSignal([]).verdict, 'pending');
  assert.equal(judgeSignal([run({ status: 'in_progress', conclusion: null })]).verdict, 'pending');
  assert.equal(judgeSignal([run()]).verdict, 'green');
  assert.equal(judgeSignal([run({ conclusion: 'skipped' })]).verdict, 'red', 'skipped is never green');
  assert.equal(judgeSignal([run({ conclusion: 'neutral' })]).verdict, 'red');
  assert.equal(judgeSignal([run({ conclusion: 'cancelled' })]).verdict, 'blocked');
  assert.equal(judgeSignal([run({ run_number: 2, conclusion: 'cancelled' }), run({ run_number: 1 })]).verdict, 'blocked', 'the last run counts, not an older green one');
  assert.equal(judgeSignal([run({ run_number: 1, conclusion: 'cancelled' }), run({ run_number: 2, status: 'queued', conclusion: null })]).verdict, 'pending', 'a cancelled run with a successor waits for it');
  assert.equal(judgeSignal([run({ run_attempt: 1, conclusion: 'failure' }), run({ run_attempt: 2 })]).verdict, 'green', 'a re-run counts');
});

const review = (login, state, over = {}) => ({ user: { login, type: 'User' }, state, commit_id: HEAD, ...over });
const roles = new Map([['owner', 'admin'], ['writer', 'write'], ['bot[bot]', 'admin']]);

test('only an admin approval on the head, by someone who did not write it, approves', () => {
  const ok = (reviews, authors = ['dev']) => approvalOf({ reviews, head: HEAD, roles, authors: new Set(authors) });
  assert.deepEqual(ok([review('owner', 'APPROVED')]), { ok: true, by: 'owner' });
  assert.equal(ok([review('writer', 'APPROVED')]).ok, false, 'a writer is not an admin');
  assert.equal(ok([review('owner', 'APPROVED', { commit_id: OTHER })]).ok, false, 'an approval of an older head');
  assert.equal(ok([review('owner', 'APPROVED')], ['owner']).ok, false, 'the author or a commit author');
  assert.equal(ok([review('bot[bot]', 'APPROVED', { user: { login: 'bot[bot]', type: 'Bot' } })]).ok, false, 'a bot never approves');
  assert.equal(ok([review('owner', 'APPROVED'), review('owner', 'CHANGES_REQUESTED')]).ok, false, 'the last review counts');
  assert.equal(ok([review('owner', 'APPROVED'), review('owner', 'COMMENTED')]).ok, true, 'a comment does not undo an approval');
  assert.equal(ok([review('owner', 'APPROVED'), review('owner', 'DISMISSED')]).ok, false, 'a dismissed approval is gone');
  assert.equal(ok([review('owner', 'CHANGES_REQUESTED', { user: { login: 'owner', type: 'User' } }), review('owner', 'APPROVED')]).ok, true);
});

const pull = (over = {}) => ({ number: 7, node_id: 'PR_7', state: 'open', merged: false, draft: true, base: { ref: 'main' }, head: { sha: HEAD, ref: 'feature', repo: { full_name: REPO } }, user: { login: 'dev' }, labels: [], changed_files: 1, commits: 1, ...over });
const green = [{ path: '.github/workflows/ci.yml', verdict: 'green', why: '' }];

test('decide: the draft comes off when every signal is green, the merge follows an admin approval', () => {
  const d = (over) => decide({ pr: pull(), repo: REPO, defaultBranch: 'main', declared: 1, verdicts: green, approval: { ok: false, why: 'none' }, otherReady: null, manualHeld: null, method: 'squash', queue: false, ...over });
  assert.deepEqual(d().steps, ['ready']);
  assert.deepEqual(d({ approval: { ok: true, by: 'owner' } }).steps, ['ready', 'merge'], 'approved while a draft: lifted and merged in one pass');
  assert.deepEqual(d({ pr: pull({ draft: false }), approval: { ok: true, by: 'owner' } }).steps, ['merge']);
  assert.deepEqual(d({ pr: pull({ labels: [{ name: 'session-active' }] }), approval: { ok: true, by: 'owner' } }).steps, [], 'a session at work');
  assert.equal(d({ verdicts: [{ path: 'x', verdict: 'red', why: 'skipped' }] }).state, 'red');
  assert.equal(d({ verdicts: [...green, { path: 'x', verdict: 'blocked', why: '' }] }).state, 'blocked');
  assert.equal(d({ verdicts: [...green, { path: 'x', verdict: 'pending', why: '' }] }).state, 'submitted');
  assert.deepEqual(d({ pr: pull({ head: { sha: HEAD, ref: 'claude/issue-4', repo: { full_name: REPO } } }) }).steps, [], 'a CI Claude branch keeps its draft');
  assert.deepEqual(d({ pr: pull({ draft: false, head: { sha: HEAD, ref: 'claude/rework-4', repo: { full_name: REPO } } }), approval: { ok: true, by: 'owner' } }).steps, ['merge'], 'once a person lifted it, an approval merges it');
  assert.deepEqual(d({ pr: pull({ head: { sha: HEAD, ref: 'f', repo: { full_name: 'fork/app' } } }) }).steps, [], 'a fork');
  assert.deepEqual(d({ pr: pull({ base: { ref: 'next' } }) }).steps, [], 'another base');
  assert.deepEqual(d({ pr: pull({ state: 'closed' }) }).steps, []);
  assert.equal(d({ queue: true, otherReady: 3 }).state, 'queued');
  assert.deepEqual(d({ queue: false, otherReady: 3 }).steps, ['ready'], 'no queue');
  assert.deepEqual(d({ method: 'off', approval: { ok: true, by: 'owner' } }).steps, ['ready'], 'MERGE_METHOD off');
  assert.deepEqual(d({ manualHeld: 'kit.json', approval: { ok: true, by: 'owner' } }).steps, ['ready'], 'MANUAL_MERGE_RE');
  assert.deepEqual(d({ declared: 0, verdicts: [], approval: { ok: true, by: 'owner' } }).steps, [], 'no signal declared: nothing is lifted or merged');
  assert.deepEqual(d({ declared: undefined, approval: { ok: true, by: 'owner' } }).steps, [], 'a caller that forgets the count fails closed');
});

// The compare listing from the tip to the head, as the fake API answers it by default: the pull request's files and commits.
const rangeOf = (state) => {
  const commits = (state.commits?.[7] ?? ['dev']).map((login) => ({ author: { login }, committer: { login: 'web-flow' }, commit: { message: state.message ?? 'x', verification: { verified: true } } }));
  return { files: (state.files?.[7] ?? ['src/a.js']).map((filename) => ({ filename })), commits, total_commits: commits.length, merge_base_commit: { sha: OTHER } };
};

// A fake API: the reads answer from `state`, the writes are recorded and answer as GitHub would.
function fakeApi(state) {
  const writes = [];
  const w = (name, ...args) => { writes.push([name, ...args]); };
  const api = {
    repo: REPO,
    writes,
    repository: async () => ({ delete_branch_on_merge: state.deleteOnMerge ?? true, default_branch: 'main' }),
    pull: async (n) => ({ ...state.pulls[n], merged: state.pulls[n].merged ?? false }),
    pullsForCommit: async (sha) => Object.values(state.pulls).filter((p) => p.head.sha === sha),
    openPulls: async () => Object.values(state.pulls).filter((p) => p.state === 'open'),
    files: async (n) => (state.files?.[n] ?? ['src/a.js']).map((filename) => ({ filename })),
    commits: async (n) => (state.commits?.[n] ?? ['dev']).map((login, i, all) => ({ sha: i === all.length - 1 ? HEAD : OTHER, author: { login }, committer: { login: 'web-flow' }, commit: { committer: { date: '2026-01-02T03:04:05Z' } } })),
    // a review submitted after the first read shows from the second on
    reviews: async (n) => { state.reviewReads = (state.reviewReads ?? 0) + 1; return [...(state.reviews?.[n] ?? []), ...(state.reviewReads > 1 ? state.laterReviews?.[n] ?? [] : [])]; },
    role: async (login) => { (state.rolesRead ??= []).push(login); return roles.get(login) ?? null; },
    runs: async (file, query) => {
      state.queries = [...(state.queries ?? []), query];
      return { workflow_runs: (state.runs ?? []).filter((r) => r.path.endsWith(`/${file}`) && (!/head_sha=/.test(query) || query.includes(r.head_sha)) && (!/branch=/.test(query) || r.head_branch === 'main')).sort((a, b) => b.run_number - a.run_number) };
    },
    compare: async (base, head) => {
      (state.compared ??= []).push(`${base}...${head}`);
      if (base === TIP) return state.range ?? rangeOf(state);
      return { files: (state.wrote ?? state.files?.[7] ?? ['src/a.js']).map((filename) => ({ filename })) };
    },
    commit: async () => ({ parents: [{ sha: PARENT }] }),
    branch: async () => (state.branchGone ? null : { protected: state.protectedBranch ?? false }),
    ref: async (ref) => state.refs?.[ref] ?? (ref === 'main' ? TIP : HEAD),
    openIssues: async () => state.issues ?? [],
    linkedIssues: async (n) => state.linked?.[n] ?? [],
    ready: async (id) => { w('ready', id); const p = Object.values(state.pulls).find((x) => x.node_id === id); p.draft = false; return true; },
    merge: async (n, sha, method) => {
      w('merge', n, sha, method);
      if (state.refuseMerge) return { status: 405, data: { message: 'Pull Request is not mergeable' } };
      Object.assign(state.pulls[n], { state: 'closed', merged: true });
      return { status: 200, data: { sha: MERGED } };
    },
    deleteBranch: async (ref) => { w('deleteBranch', ref); return { status: 204 }; },
    comment: async (n, body) => { w('comment', n, body); return { status: 201 }; },
    closeIssue: async (n) => { w('closeIssue', n); return { status: 200 }; },
    openIssue: async (issue) => { w('openIssue', issue); return { status: 201, data: { number: 99 } }; },
    dispatch: async (file, ref, inputs) => { w('dispatch', file, ref, inputs); return { status: 204 }; },
  };
  return api;
}

const pass = async (state, over = {}) => {
  const api = fakeApi(state);
  const lines = [];
  const done = await passOn({ api, number: 7, config: checkConfig(over.config ?? BASE), env: over.env ?? ENV, defaultBranch: 'main', log: (l) => lines.push(l), sleep: async () => {} });
  return { done, writes: api.writes, lines };
};

test('a pass lifts a green draft, and merges, deletes and closes once an admin approved', async () => {
  let r = await pass({ pulls: { 7: pull() }, runs: [run()] });
  assert.deepEqual(r.writes, [['ready', 'PR_7']]);
  r = await pass({ pulls: { 7: pull() }, runs: [run()], reviews: { 7: [review('owner', 'APPROVED')] }, linked: { 7: [{ number: 3, state: 'OPEN', repository: { nameWithOwner: REPO } }, { number: 4, state: 'CLOSED', repository: { nameWithOwner: REPO } }, { number: 5, state: 'OPEN', repository: { nameWithOwner: 'acme/other' } }] } });
  assert.deepEqual(r.writes.map((x) => x[0]), ['ready', 'merge', 'deleteBranch', 'comment', 'closeIssue']);
  assert.deepEqual(r.writes[1], ['merge', 7, HEAD, 'squash'], 'pinned to the head it judged');
  assert.equal(r.writes[4][1], 3, 'only the open issue of this repository');
  assert.equal(r.done.merged, MERGED);
});

test('a pass does nothing on red, pending, a session at work, a moved head, or a refused merge', async () => {
  assert.deepEqual((await pass({ pulls: { 7: pull() }, runs: [run({ conclusion: 'skipped' })] })).writes, []);
  assert.deepEqual((await pass({ pulls: { 7: pull() }, runs: [] })).writes, [], 'no run yet');
  assert.deepEqual((await pass({ pulls: { 7: pull({ labels: [{ name: 'session-active' }] }) }, runs: [run()] })).writes, []);
  assert.deepEqual((await pass({ pulls: { 7: pull() }, runs: [run({ head_sha: OTHER })] })).writes, [], 'a run of another head');
  const r = await pass({ pulls: { 7: pull({ draft: false }) }, runs: [run()], reviews: { 7: [review('owner', 'APPROVED')] }, refuseMerge: true });
  assert.deepEqual(r.writes.map((x) => x[0]), ['merge']);
  assert.equal(r.done.state, 'blocked');
  assert.ok(r.lines.some((l) => /merge it by hand/.test(l)));
  // The head moves between the read and the lift.
  const state = { pulls: { 7: pull() }, runs: [run()] };
  const api = fakeApi(state);
  const pullOnce = api.pull;
  let calls = 0;
  api.pull = async (n) => (++calls === 1 ? pullOnce(n) : { ...(await pullOnce(n)), head: { ...state.pulls[7].head, sha: OTHER } });
  await passOn({ api, number: 7, config: checkConfig(BASE), env: ENV, defaultBranch: 'main', log: () => {} });
  assert.deepEqual(api.writes, [], 'a head pushed since the read is left to its own pass');
});

test('a review submitted since the read counts; only deciding reviewers have their role read', async () => {
  const r = await pass({ pulls: { 7: pull({ draft: false }) }, runs: [run()], reviews: { 7: [review('owner', 'APPROVED'), review('passer-by', 'COMMENTED')] }, laterReviews: { 7: [review('owner', 'CHANGES_REQUESTED')] } });
  assert.deepEqual(r.writes, [], 'changes requested between the read and the merge: not merged');
  const roles = (await (async () => { const st = { pulls: { 7: pull({ draft: false }) }, runs: [run()], reviews: { 7: [review('owner', 'APPROVED'), review('passer-by', 'COMMENTED')] } }; await pass(st); return st.rolesRead; })());
  assert.ok(!roles.includes('passer-by'), 'a comment review reads no role');
});

test('a merge stands, and its commit goes out, whatever fails after it', async () => {
  const state = { pulls: { 7: pull({ draft: false }) }, runs: [run()], reviews: { 7: [review('owner', 'APPROVED')] } };
  const api = fakeApi(state);
  api.openPulls = async () => { throw new Error('GET pulls: HTTP 502'); };
  api.linkedIssues = async () => { throw new Error('boom'); };
  const out = [], lines = [];
  const done = await passOn({ api, number: 7, config: checkConfig(BASE), env: ENV, defaultBranch: 'main', log: (l) => lines.push(l), onMerged: (sha) => out.push(sha) });
  assert.equal(done.merged, MERGED);
  assert.deepEqual(out, [MERGED], 'the merge commit is handed out before the follow-ups');
  assert.ok(lines.some((l) => /::warning::#7 merged, but could not delete the branch/.test(l)));
  const gone = await pass({ ...structuredClone(state), pulls: { 7: pull({ draft: false }) }, branchGone: true });
  assert.ok(gone.lines.some((l) => /already deleted/.test(l)));
});

test('a title signal reads the runs since its head commit, on one page', async () => {
  const cfg = { signals: [{ path: '.github/workflows/claude-review.yml', by: 'title' }] };
  const state = { pulls: { 7: pull() }, runs: [run({ path: '.github/workflows/claude-review.yml', event: 'workflow_run', head_sha: OTHER, display_title: `Claude review of ${HEAD}` })] };
  assert.deepEqual((await pass(state, { config: cfg })).writes, [['ready', 'PR_7']]);
  assert.ok(state.queries.some((q) => q === `event=workflow_run&created=${encodeURIComponent('>=2026-01-01T03:04:05Z')}`), `a day before the head commit: ${state.queries.join(' ')}`);
  state.runs = Array.from({ length: 100 }, (_, i) => run({ path: '.github/workflows/claude-review.yml', event: 'workflow_run', run_number: i, display_title: 'x' }));
  state.pulls[7].draft = true;
  await assert.rejects(pass(state, { config: cfg }), /100 or more/);
});

test('a head two open pull requests share is held for a person', async () => {
  const r = await pass({ pulls: { 7: pull({ draft: false }), 8: pull({ number: 8, node_id: 'PR_8', base: { ref: 'release' } }) }, runs: [run({ pull_requests: [{ number: 7 }, { number: 8 }] })], reviews: { 7: [review('owner', 'APPROVED')] } });
  assert.deepEqual(r.writes, []);
  assert.ok(r.lines.some((l) => /#8 has the same head/.test(l)));
});

test('the branch stays when the repository keeps branches, another pull request uses it, or it moved', async () => {
  const approved = { pulls: { 7: pull({ draft: false }) }, runs: [run()], reviews: { 7: [review('owner', 'APPROVED')] } };
  const names = async (extra) => (await pass({ ...structuredClone(approved), ...extra })).writes.map((x) => x[0]);
  assert.ok(!(await names({ deleteOnMerge: false })).includes('deleteBranch'));
  assert.ok(!(await names({ refs: { feature: OTHER } })).includes('deleteBranch'));
  assert.ok(!(await names({ protectedBranch: true })).includes('deleteBranch'));
  const stacked = structuredClone(approved);
  stacked.pulls[8] = pull({ number: 8, node_id: 'PR_8', base: { ref: 'feature' }, head: { sha: OTHER, ref: 'next', repo: { full_name: REPO } } });
  assert.ok(!(await names(stacked)).includes('deleteBranch'), 'a stacked pull request still uses it');
});

test('MANUAL_MERGE_RE and conditional signals', async () => {
  const r = await pass({ pulls: { 7: pull({ draft: false }) }, runs: [run()], reviews: { 7: [review('owner', 'APPROVED')] }, files: { 7: ['kit.json'] } });
  assert.deepEqual(r.writes, []);
  const cfg = { signals: [{ path: '.github/workflows/ci.yml' }, { path: '.github/workflows/e2e.yml', when: ['frontend/**'] }] };
  assert.deepEqual((await pass({ pulls: { 7: pull() }, runs: [run()], files: { 7: ['backend/a.ts'] } }, { config: cfg })).writes, [['ready', 'PR_7']], 'not expected outside its paths');
  assert.deepEqual((await pass({ pulls: { 7: pull() }, runs: [run()], files: { 7: ['frontend/a.ts'] } }, { config: cfg })).writes, [], 'expected, and not run yet');
});

test('a pass fails closed on a page it cannot read whole', async () => {
  const state = { pulls: { 7: pull() }, runs: [run()], reviews: { 7: Array.from({ length: 100 }, () => review('owner', 'APPROVED')) } };
  await assert.rejects(pass(state), /100 or more/);
  await assert.rejects(pass({ pulls: { 7: pull({ changed_files: 3 }) }, runs: [run()] }), /3 files changed, 1 listed/);
});

test('findPull: the pull request a run names, by head or by title, one only', async () => {
  const api = fakeApi({ pulls: { 7: pull() } });
  const ev = (over) => ({ workflow_run: { event: 'pull_request', head_sha: HEAD, head_repository: { full_name: REPO }, ...over } });
  assert.deepEqual(await findPull({ api, event: ev(), defaultBranch: 'main' }), { number: 7 });
  assert.deepEqual(await findPull({ api, event: ev({ event: 'workflow_run', head_sha: OTHER, display_title: `Claude review of ${HEAD}` }), defaultBranch: 'main' }), { number: 7 });
  assert.ok((await findPull({ api, event: ev({ head_repository: { full_name: 'fork/app' } }), defaultBranch: 'main' })).none);
  assert.ok((await findPull({ api, event: ev({ head_sha: OTHER }), defaultBranch: 'main' })).none);
  const two = fakeApi({ pulls: { 7: pull(), 8: pull({ number: 8 }) } });
  assert.match((await findPull({ api: two, event: ev(), defaultBranch: 'main' })).none, /2 open pull requests/);
});

test('the default branch: red opens one issue, green closes it', async () => {
  const cfg = checkConfig({ ...BASE, postMergeDispatch: [{ path: '.github/workflows/ci.yml' }] });
  const ev = (over) => ({ workflow_run: { id: 5, path: '.github/workflows/ci.yml', head_branch: 'main', event: 'push', conclusion: 'failure', html_url: 'https://x/run', ...over } });
  const runs = [run({ id: 5, event: 'push', head_branch: 'main', run_number: 5 })];
  let api = fakeApi({ pulls: {}, runs });
  await onMain({ api, event: ev(), config: cfg, defaultBranch: 'main', owner: 'owner', log: () => {} });
  assert.equal(api.writes[0][0], 'openIssue');
  assert.deepEqual(api.writes[0][1].assignees, ['owner']);
  assert.equal(api.writes[0][1].title, '.github/workflows/ci.yml is red on main');
  const issue = { number: 9, title: '.github/workflows/ci.yml is red on main' };
  api = fakeApi({ pulls: {}, issues: [issue], runs });
  await onMain({ api, event: ev(), config: cfg, defaultBranch: 'main', owner: 'owner', log: () => {} });
  assert.deepEqual(api.writes, [], 'one issue while it is open');
  await onMain({ api, event: ev({ conclusion: 'success' }), config: cfg, defaultBranch: 'main', owner: null, log: () => {} });
  assert.deepEqual(api.writes.map((x) => x[0]), ['comment', 'closeIssue']);
  api = fakeApi({ pulls: {}, runs: [...runs, run({ id: 6, event: 'push', head_branch: 'main', run_number: 6 })] });
  await onMain({ api, event: ev(), config: cfg, defaultBranch: 'main', owner: null, log: () => {} });
  assert.deepEqual(api.writes, [], 'a newer run speaks for the branch');
  api = fakeApi({ pulls: {}, runs: [...runs, run({ id: 7, head_branch: 'main', run_number: 7, head_repository: { full_name: 'fork/app' } })] });
  await onMain({ api, event: ev(), config: cfg, defaultBranch: 'main', owner: null, log: () => {} });
  assert.equal(api.writes[0]?.[0], 'openIssue', "a fork's pull request from its own main does not speak for this one");
  api = fakeApi({ pulls: {}, runs });
  await onMain({ api, event: ev({ path: '.github/workflows/release.yml' }), config: cfg, defaultBranch: 'main', owner: null, log: () => {} });
  await onMain({ api, event: ev({ head_branch: 'feature' }), config: cfg, defaultBranch: 'main', owner: null, log: () => {} });
  await onMain({ api, event: ev({ conclusion: 'cancelled' }), config: cfg, defaultBranch: 'main', owner: null, log: () => {} });
  assert.deepEqual(api.writes, [], 'another workflow, another branch, a cancelled run');
});

test('after a merge, each postMergeDispatch workflow is started with the merged commit where it asks for it', async () => {
  const cfg = checkConfig({ ...BASE, postMergeDispatch: [{ path: '.github/workflows/ci.yml' }, { path: '.github/workflows/deploy.yml', input: 'merged_sha' }] });
  const api = fakeApi({ pulls: {} });
  await dispatchAfterMerge({ api, config: cfg, defaultBranch: 'main', mergedSha: MERGED, log: () => {} });
  assert.deepEqual(api.writes, [['dispatch', 'ci.yml', 'main', null], ['dispatch', 'deploy.yml', 'main', { merged_sha: MERGED }]]);
  await assert.rejects(dispatchAfterMerge({ api, config: cfg, defaultBranch: 'main', mergedSha: 'main', log: () => {} }), /not a commit/);
});

test('PL-4: every push workflow is started after a merge or skipped with a reason; every signal is listened to', () => {
  const self = { path: '.github/workflows/pr-lifecycle.yml', text: 'name: PR lifecycle\non:\n  workflow_run: # x\n    workflows: ["CI", "PR lifecycle approval"]\n    types: [completed]\n' };
  const ci = { path: '.github/workflows/ci.yml', text: 'name: CI\non:\n  push:\n    branches: [main]\n  pull_request:\n  workflow_dispatch:\n' };
  const release = { path: '.github/workflows/release.yml', text: "name: 'Release'\non: push\n" };
  const lint = { path: '.github/workflows/lint.yml', text: 'name: Lint # x\non: [pull_request]\n' };
  const cfg = (c) => checkConfig({ ...BASE, postMergeDispatch: [{ path: '.github/workflows/ci.yml' }], ...c });
  assert.deepEqual(checkRepository({ config: cfg({ postMergeSkip: [{ path: '.github/workflows/release.yml', reason: 'by hand' }] }), workflows: [self, ci, release, lint] }), []);
  assert.match(checkRepository({ config: cfg(), workflows: [self, ci, release] }).join('\n'), /release\.yml runs on push/);
  assert.match(checkRepository({ config: cfg({ signals: [{ path: '.github/workflows/lint.yml' }] }), workflows: [self, ci, lint] }).join('\n'), /"Lint" is not among the workflows/);
  assert.match(checkRepository({ config: cfg(), workflows: [self, { ...ci, text: 'name: CI\non:\n  push:\n' }] }).join('\n'), /no workflow_dispatch trigger/);
  assert.match(checkRepository({ config: cfg(), workflows: [ci] }).join('\n'), /lists no workflow names/);
  assert.deepEqual(triggersOf('on:\n  push:\n    branches: [main]\n  # c\n  schedule:\njobs:\n'), ['push', 'schedule']);
  assert.equal(workflowName('name: "A b" # c\n'), 'A b');
  assert.deepEqual(listenedNames(self.text), ['CI', 'PR lifecycle approval']);
});

// The writes this script can make, and where it makes them: a new one is a change to this list, read in review.
test('the script writes through the calls of WRITES only', () => {
  const src = readFileSync(join(HERE, 'pr-lifecycle.mjs'), 'utf8');
  const methods = [...src.matchAll(/call\('(PUT|POST|PATCH|DELETE)', (`[^`]*`|'[^']*')/g)].map((m) => `${m[1]} ${m[2]}`);
  const calls = [...src.matchAll(/\bcall\(([^,]*),/g)].map((m) => m[1]).filter((m) => m !== 'method');
  assert.ok(calls.every((m) => /^'(GET|PUT|POST|PATCH|DELETE)'$/.test(m)), `every call names its method: ${calls}`);
  assert.deepEqual(methods.sort(), [
    "DELETE `${r}/git/refs/heads/${ref}`",
    "PATCH `${r}/issues/${n}`",
    "POST '/graphql'",
    "POST '/graphql'",
    "POST `${r}/actions/workflows/${encodeURIComponent(file)}/dispatches`",
    "POST `${r}/issues/${n}/comments`",
    "POST `${r}/issues`",
    "PUT `${r}/pulls/${n}/merge`",
  ]);
  assert.equal([...src.matchAll(/mutation\(/g)].length, 1, 'one GraphQL mutation');
  assert.match(src, /markPullRequestReadyForReview\(input/);
  assert.equal(Object.keys(WRITES).length, 7);
  assert.doesNotMatch(src, /child_process|execSync|spawn\(/, 'no command is run');
});

test('the dispatch and main jobs run without the merge settings, which only the pass job renders', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pr-lifecycle-'));
  const event = join(dir, 'event.json');
  writeFileSync(event, JSON.stringify({ repository: { default_branch: 'main', owner: { type: 'User', login: 'owner' } } }));
  const env = { PATH: process.env.PATH, GITHUB_REPOSITORY: REPO, GITHUB_EVENT_PATH: event, GITHUB_TOKEN: 'x', MERGED_SHA: 'not-a-commit' };
  const r = spawnSync(process.execPath, [join(HERE, 'pr-lifecycle.mjs'), 'dispatch'], { env, encoding: 'utf8' });
  assert.match(r.stdout, /MERGED_SHA is not a commit/, `stops on its own input, before any call, not on MERGE_METHOD:\n${r.stdout}${r.stderr}`);
  const pass = spawnSync(process.execPath, [join(HERE, 'pr-lifecycle.mjs'), 'pass'], { env: { ...env, PR: '7' }, encoding: 'utf8' });
  assert.match(pass.stdout, /MERGE_METHOD must be one of/, 'the pass job still refuses missing settings');
});

// ── The unattended lane ─────────────────────────────────────────────────────

// The Dependabot table of the auto-merge module this one replaced, on commit bodies in the shapes Dependabot writes and on every shape that
// must hold. Derogations (MAJORS_SET): lib-b under /api, x anywhere.
const AM5 = [
  ["merge", "security update, indirect, no update-type", "api/package-lock.json", "Bumps [@scope/server](https://github.com/example/server) from 2.0.12 to 2.1.6.\n---\nupdated-dependencies:\n- dependency-name: \"@scope/server\"\n  dependency-type: indirect\n..."],
  ["merge", "minor group", "api/package.json", "Bumps the api-minor group with 3 updates in the /api directory:\nUpdates `@scope/core` from 12.0.4 to 12.3.2\nUpdates `@types/node` from 24.13.5 to 24.19.2\nUpdates `globals` from 17.12.0 to 17.14.0\n---\nupdated-dependencies:\n- dependency-name: \"@scope/core\"\n  update-type: version-update:semver-minor\n- dependency-name: \"@types/node\"\n  update-type: version-update:semver-minor\n- dependency-name: globals\n  update-type: version-update:semver-minor\n..."],
  ["merge", "patch group, header line carrying links", "api/package.json", "Bumps the api-patch group in /api with 3 updates: [@scope/sdk](https://github.com/example/sdk), [@scope/core](https://github.com/example/core) and [@scope/cli](https://github.com/example/cli).\nUpdates `@scope/sdk` from 1.32.1 to 1.32.2\nUpdates `@scope/core` from 12.0.3 to 12.0.5\nUpdates `@scope/cli` from 12.0.10 to 12.0.11\n---\nupdated-dependencies:\n- dependency-name: \"@scope/sdk\"\n  update-type: version-update:semver-patch\n- dependency-name: \"@scope/core\"\n  update-type: version-update:semver-patch\n- dependency-name: \"@scope/cli\"\n  update-type: version-update:semver-patch\n..."],
  ["merge", "actions patch group", ".github/workflows/ci.yml", "Bumps the actions-patch group with 2 updates: [actions/upload-artifact](https://github.com/actions/upload-artifact) and [actions/download-artifact](https://github.com/actions/download-artifact).\nUpdates `actions/upload-artifact` from 7.0.1 to 7.0.2\nUpdates `actions/download-artifact` from 8.0.1 to 8.0.2\n---\nupdated-dependencies:\n- dependency-name: actions/upload-artifact\n  update-type: version-update:semver-patch\n- dependency-name: actions/download-artifact\n  update-type: version-update:semver-patch\n..."],
  ["hold", "GitHub Action minor", ".github/workflows/ci.yml", "Updates `docker/login-action` from 4.6.0 to 4.7.0\n---\nupdated-dependencies:\n- dependency-name: docker/login-action\n  update-type: version-update:semver-minor\n..."],
  ["hold", "Action minor, action.yml outside .github/", "tools/deploy/action.yml", "Updates `docker/login-action` from 4.6.0 to 4.7.0\n---\nupdated-dependencies:\n- dependency-name: docker/login-action\n  update-type: version-update:semver-minor\n..."],
  ["hold", "Action minor, action.yaml at the root", "action.yaml", "Updates `docker/login-action` from 4.6.0 to 4.7.0\n---\nupdated-dependencies:\n- dependency-name: docker/login-action\n  update-type: version-update:semver-minor\n..."],
  ["hold", "Action minor, ACTION.YML in upper case", "tools/deploy/ACTION.YML", "Updates `docker/login-action` from 4.6.0 to 4.7.0\n---\nupdated-dependencies:\n- dependency-name: docker/login-action\n  update-type: version-update:semver-minor\n..."],
  ["hold", "major in the trailer", "api/package.json", "Bumps [lib-a](https://github.com/example/lib-a) from 17.4.2 to 18.0.9.\n---\nupdated-dependencies:\n- dependency-name: lib-a\n  update-type: version-update:semver-major\n..."],
  ["hold", "trailer says major, pair looks minor", "api/package.json", "Bumps [y](u) from 1.2.0 to 1.3.0.\n---\nupdated-dependencies:\n- dependency-name: y\n  update-type: version-update:semver-major\n..."],
  ["merge", "indirect major its derogation releases", "api/package-lock.json", "Bumps [lib-b](https://github.com/example/lib-b) from 9.0.5 to 11.0.1.\n---\nupdated-dependencies:\n- dependency-name: lib-b\n  dependency-type: indirect\n..."],
  ["merge", "indirect major typed semver-major, released", "api/package-lock.json", "Bumps [lib-b](https://github.com/example/lib-b) from 9.0.5 to 11.0.1.\n---\nupdated-dependencies:\n- dependency-name: lib-b\n  dependency-type: indirect\n  update-type: version-update:semver-major\n..."],
  ["hold", "direct major without update-type, no derogation", "api/package.json", "Bumps [lib-a](https://github.com/example/lib-a) from 17.4.2 to 18.0.9.\n---\nupdated-dependencies:\n- dependency-name: lib-a\n  dependency-type: direct:development\n..."],
  ["hold", "indirect move to a pre-release", "api/package-lock.json", "Bumps [lib-b](https://github.com/example/lib-b) from 9.0.5 to 11.0.1-rc.1.\n---\nupdated-dependencies:\n- dependency-name: lib-b\n  dependency-type: indirect\n..."],
  ["hold", "major touching .github/, though released", ".github/workflows/ci.yml", "Bumps [x](u) from 1.0.0 to 2.0.0.\n---\nupdated-dependencies:\n- dependency-name: x\n  dependency-type: indirect\n..."],
  ["hold", "indirect major outside its derogation's directory", "mobile/package-lock.json", "Bumps [lib-b](u) from 9.0.5 to 11.0.1.\n---\nupdated-dependencies:\n- dependency-name: lib-b\n  dependency-type: indirect\n..."],
  ["merge", "indirect 0.x minor (rated major), released", "api/package-lock.json", "Bumps [x](u) from 0.3.1 to 0.4.0.\n---\nupdated-dependencies:\n- dependency-name: x\n  dependency-type: indirect\n..."],
  ["hold", "type line outside the trailer block", "api/package-lock.json", "Bumps [lib-a](u) from 17.4.2 to 18.0.9.\n---\nupdated-dependencies:\n- dependency-name: lib-a\n  dependency-type: direct:development\n...\n  dependency-type: indirect"],
  ["hold", "same package direct in one manifest, indirect in another", "api/package-lock.json", "Updates `lib-a` from 17.4.2 to 18.0.9\nUpdates `lib-a` from 16.4.7 to 16.6.1\n---\nupdated-dependencies:\n- dependency-name: lib-a\n  dependency-type: direct:development\n- dependency-name: lib-a\n  dependency-type: indirect\n..."],
  ["hold", "group: direct major next to an indirect one", "api/package-lock.json", "Updates `lib-b` from 9.0.5 to 11.0.1\nUpdates `lib-a` from 17.4.2 to 18.0.9\n---\nupdated-dependencies:\n- dependency-name: lib-b\n  dependency-type: indirect\n- dependency-name: lib-a\n  dependency-type: direct:production\n..."],
  ["hold", "0.x minor typed semver-minor", "web/package.json", "Updates `foo` from 0.3.1 to 0.4.0\n---\nupdated-dependencies:\n- dependency-name: foo\n  update-type: version-update:semver-minor\n..."],
  ["hold", "group: one entry without a pair", "api/package.json", "Updates `a` from 1.2.0 to 1.3.0\nUpdates `b` to 3.0.0\n---\nupdated-dependencies:\n- dependency-name: a\n  update-type: version-update:semver-minor\n- dependency-name: b\n..."],
  ["hold", "SHAs starting with the same digits", "api/package.json", "Bumps foo from 1a2b3c4 to 1f0e9d8.\n---\nupdated-dependencies:\n- dependency-name: foo\n..."],
  ["hold", "untyped Action minor (security update shape)", ".github/workflows/ci.yml", "Bumps [docker/login-action](https://github.com/docker/login-action) from 4.6.0 to 4.7.0.\n---\nupdated-dependencies:\n- dependency-name: docker/login-action\n  dependency-type: direct:production\n..."],
  ["hold", "duplicate pair standing in for an entry without one", "api/package-lock.json", "Updates `a` from 1.0.0 to 1.0.1\nUpdates `a` from 2.0.0 to 2.0.1\nUpdates the requirements on [b](u) to permit the latest version.\n---\nupdated-dependencies:\n- dependency-name: a\n- dependency-name: b\n..."],
  ["hold", "0.0.x patch", "api/package.json", "Bumps [foo](u) from 0.0.3 to 0.0.4.\n---\nupdated-dependencies:\n- dependency-name: foo\n  update-type: version-update:semver-patch\n..."],
  ["hold", "stable to pre-release", "api/package.json", "Bumps [foo](u) from 1.2.3 to 1.3.0-beta.1.\n---\nupdated-dependencies:\n- dependency-name: foo\n  update-type: version-update:semver-minor\n..."],
  ["merge", "docker base image minor", "api/Dockerfile", "Bumps node from 24.11-alpine to 24.12-alpine.\n---\nupdated-dependencies:\n- dependency-name: node\n  update-type: version-update:semver-minor\n..."],
  ["hold", "no trailer", "api/package.json", "Bumps [x](u) from 1.0.0 to 1.0.1."],
];

const TODAY = '2026-12-08';
const majorsOf = (derogations, today = TODAY) => ({ derogations: checkMajors({ derogations }, parseDay(today)), today });
const NPM = 'npm_and_yarn';
const dero = (dependency, over = {}) => ({ ecosystem: NPM, dependency, reason: 'the only fix of an advisory', review_by: '2027-03-01', issue: 12, ...over });
const MAJORS_NONE = majorsOf([]);
const MAJORS_SET = majorsOf([dero('lib-b', { directory: '/api' }), dero('x')]);

test('Dependabot: patch and minor merge, a major only where a dated derogation releases it, the rest holds', () => {
  for (const [want, label, path, body] of AM5) {
    const got = dependabotVerdict(body, [path], MAJORS_SET, NPM);
    assert.equal(got === 'merge' ? 'merge' : 'hold', want, `${label}: ${got}`);
    // With no derogation, only what holds no major merges: every merge of the table above that is not a major's.
    const none = dependabotVerdict(body, [path], MAJORS_NONE, NPM);
    if (/major|rated major/.test(label)) assert.match(none, /^hold/, `${label}, no derogation: ${none}`);
  }
  assert.match(dependabotVerdict('Bumps [x](u) from 1.0.0 to 1.0.1.', ['api/package.json'], MAJORS_SET), /^hold/, 'no trailer');
  assert.match(dependabotVerdict('', ['api/package.json'], MAJORS_SET), /^hold/, 'empty body');
  const actionMinor = 'Updates `docker/login-action` from 4.6.0 to 4.7.0\n---\nupdated-dependencies:\n- dependency-name: docker/login-action\n  update-type: version-update:semver-minor\n...';
  assert.match(dependabotVerdict(actionMinor, ['tools/deploy/README.md'], MAJORS_SET, 'github_actions'), /^hold: minor bump of docker\/login-action: an Action/, 'a github_actions branch with no .github/ path or action.yml');
  assert.equal(dependabotVerdict(actionMinor, ['tools/deploy/action.yml.md'], MAJORS_SET, NPM), 'merge', 'a file named after action.yml is not one');
  assert.equal(dependabotVerdict(actionMinor, ['tools/deploy/myaction.yml'], MAJORS_SET, NPM), 'merge', 'only action.yml and action.yaml are an action');
  assert.equal(dependabotVerdict('Bumps [@scope/server](https://github.com/example/server) from 2.0.12 to 2.1.6.\n---\nupdated-dependencies:\n- dependency-name: "@scope/server"\n  dependency-type: indirect\n...', ['api/package-lock.json'], MAJORS_NONE), 'merge', 'an indirect minor, no derogation');
});

test('a derogation releases the majors of its package, in its directory, until its review date', () => {
  const direct = 'Bumps [lib-a](https://github.com/example/lib-a) from 17.4.2 to 18.0.9.\n---\nupdated-dependencies:\n- dependency-name: lib-a\n  dependency-type: direct:production\n  update-type: version-update:semver-major\n...';
  const v = (majors, paths = ['api/package.json'], body = direct, eco = NPM) => { const got = dependabotVerdict(body, paths, majors, eco); return got === 'merge' ? 'merge' : got; };
  assert.equal(v(majorsOf([dero('lib-a')])), 'merge', 'a direct major, released (the owner allowed direct majors too)');
  assert.equal(v(majorsOf([dero('lib-a', { directory: '/api' })]), ['api/package.json', 'api/package-lock.json']), 'merge', 'every path under its directory');
  assert.equal(v(majorsOf([dero('lib-a', { directory: 'api/' })])), 'merge', 'the directory written without its leading slash');
  assert.equal(v(majorsOf([dero('lib-a', { directory: '/' })])), 'merge', '/ is the whole repository');
  assert.equal(v(majorsOf([dero('lib-a', { review_by: TODAY })])), 'merge', 'its review day itself still releases');
  for (const [majors, paths, label] of [
    [MAJORS_NONE, undefined, 'no derogation'],
    [majorsOf([dero('lib-a', { review_by: '2026-12-07' })]), undefined, 'a review date past: holds again'],
    [majorsOf([dero('lib-ab')]), undefined, 'another package with a longer name'],
    [majorsOf([dero('Lib-a')]), undefined, 'another case: names are compared as written'],
    [majorsOf([dero('lib')]), undefined, 'a prefix of the name'],
    [majorsOf([dero('lib-a', { directory: '/web' })]), undefined, 'another directory'],
    [majorsOf([dero('lib-a', { directory: '/ap' })]), undefined, 'a directory that is a prefix of the path\'s'],
    [majorsOf([dero('lib-a', { directory: '/api' })]), ['api/package.json', 'web/package.json'], 'one path outside its directory'],
    [majorsOf([dero('lib-a')]), ['.github/workflows/ci.yml'], 'a path under .github/'],
    [majorsOf([dero('lib-a')]), ['api/package.json', '.github/actions/x/action.yml'], 'one path under .github/'],
    [majorsOf([dero('lib-a')]), [], 'no path to judge by'],
    [{ error: 'broken' }, undefined, 'a file that could not be read'],
    [{ derogations: [{ dependency: 'lib-a', prefix: '', directory: '/', review_by: '2027-03-01' }], today: 'soon' }, undefined, 'no date to judge by'],
    [null, undefined, 'none passed'],
  ]) assert.match(v(majors, paths), /^hold/, label);
  // The name alone never releases: the Docker image or the pip package of that name stays held.
  assert.match(v(majorsOf([dero('lib-a')]), undefined, direct, 'docker'), /no derogation for docker/, 'another ecosystem');
  assert.match(v(majorsOf([dero('lib-a')]), undefined, direct, null), /names no ecosystem/, 'a branch with another separator');
  assert.equal(v(majorsOf([dero('lib-a', { ecosystem: 'docker' })]), ['Dockerfile'], direct, 'docker'), 'merge', 'its own ecosystem');
  // An Action's major outside .github/ (a composite action.yml elsewhere) holds, even with a derogation slipped past PL-7.
  const forged = { derogations: [{ ecosystem: 'github_actions', dependency: 'lib-a', prefix: '', directory: '/', review_by: '2027-03-01' }], today: TODAY };
  assert.match(v(forged, ['actions/build/index.js'], direct, 'github_actions'), /an Action,/, 'github_actions never released');
  assert.match(v(majorsOf([dero('lib-a')]), ['actions/build/Action.YAML'], direct, 'group-name'), /an action\.yml/, 'an action.yml under a group named in place of the ecosystem');
  assert.equal(v(majorsOf([dero('lib-a')]), ['docs/action.yml.md']), 'merge', 'a file that only begins with action.yml');
  assert.match(v(majorsOf([dero('lib-a', { directory: '/api' })]), ['api/package.json', 'package-lock.json']), /\/api, and package-lock\.json is outside it/, 'the path outside is named (a workspace lockfile at the root)');
  assert.deepEqual(['dependabot/npm_and_yarn/api/lib-a-18.0.9', 'dependabot/docker/redis-7', 'dependabot-npm_and_yarn-x', 'feature/x', undefined, 'dependabot/NPM/x'].map(ecosystemOf), [NPM, 'docker', null, null, null, null]);
  // Two derogations for one package: the one covering the paths and still live releases.
  assert.equal(v(majorsOf([dero('lib-a', { directory: '/web' }), dero('lib-a', { directory: '/api' })])), 'merge', 'the one for this directory');
  assert.match(v(majorsOf([dero('lib-a', { directory: '/api', review_by: '2026-01-01' }), dero('lib-a', { directory: '/web' })])), /due for review on 2026-01-01/, 'the one for this directory has lapsed');
  // A group: each major needs its own.
  const group = 'Updates `lib-a` from 17.4.2 to 18.0.9\nUpdates `lib-b` from 9.0.5 to 11.0.1\n---\nupdated-dependencies:\n- dependency-name: lib-a\n  dependency-type: direct:production\n- dependency-name: lib-b\n  dependency-type: indirect\n...';
  assert.match(v(majorsOf([dero('lib-a')]), undefined, group), /^hold: major bump of lib-b/, 'a group with one major left unreleased');
  assert.equal(v(majorsOf([dero('lib-a'), dero('lib-b')]), undefined, group), 'merge', 'a group whose every major is released');
  // A derogation releases a major, nothing else: a pre-release, a bad version and an Action's minor still hold.
  assert.match(v(majorsOf([dero('lib-a')]), undefined, direct.replace('18.0.9', '18.0.0-rc.1')), /^hold: prerelease/);
  assert.match(v(majorsOf([dero('lib-a')]), undefined, direct.replace('18.0.9', 'abc1234')), /^hold: bad/);
  assert.equal(majorRelease('lib-a', ['api/package.json'], majorsOf([dero('lib-a')]), NPM).ok, true);
});

test('PL-7: the derogations file is read whole, its dates bounded', () => {
  const today = parseDay(TODAY);
  assert.deepEqual(checkMajors({ derogations: [] }, today), []);
  assert.doesNotThrow(() => checkMajors({ derogations: [dero('@scope/pkg'), dero('org.example:lib'), dero('github.com/a/b'), dero('library/node', { directory: '/docker/app' })] }, today));
  assert.doesNotThrow(() => checkMajors({ derogations: [dero('x', { review_by: '2027-12-08' })] }, today), 'a year ahead, to the day');
  assert.equal(latestReview(parseDay('2028-02-29')).toISOString().slice(0, 10), '2029-03-01', 'a 29 February');
  assert.doesNotThrow(() => checkMajors({ derogations: [dero('x'), dero('x', { ecosystem: 'pip' })] }, today), 'one name in two ecosystems');
  for (const [data, re, label] of [
    [null, /an object/, 'null'], [[], /an object/, 'a list'], [{}, /is a list/, 'no list'], [{ derogations: {} }, /is a list/, 'not a list'],
    [{ derogations: [], extra: 1 }, /unknown key extra/, 'an unknown top key'],
    [{ derogations: ['x'] }, /is not an object/, 'a string entry'],
    [{ derogations: [dero('x', { until: '2027-01-01' })] }, /unknown key until/, 'an unknown key'],
    [{ derogations: [dero('')] }, /dependency/, 'an empty name'], [{ derogations: [dero('a b')] }, /dependency/, 'a space'],
    [{ derogations: [dero('"x"')] }, /dependency/, 'a quote'], [{ derogations: [dero('*')] }, /dependency/, 'a wildcard'],
    [{ derogations: [{ ecosystem: NPM, reason: 'r', review_by: '2027-01-01' }] }, /dependency/, 'no name'],
    [{ derogations: [dero('x', { directory: '../app' })] }, /directory/, 'a .. segment'],
    [{ derogations: [dero('x', { directory: 'app/./b' })] }, /directory/, 'a . segment'],
    [{ derogations: [dero('x', { directory: 'a b' })] }, /directory/, 'a space in the directory'],
    [{ derogations: [dero('x', { directory: '//' })] }, /directory/, 'two slashes'],
    [{ derogations: [dero('x', { directory: 3 })] }, /directory/, 'a number'],
    [{ derogations: [dero('x', { reason: ' ' })] }, /reason/, 'a blank reason'],
    [{ derogations: [dero('x', { reason: undefined })] }, /reason/, 'no reason'],
    [{ derogations: [dero('x', { review_by: undefined })] }, /review_by/, 'no date'],
    [{ derogations: [dero('x', { issue: undefined })] }, /`issue` is the number of its follow-up issue, due on 2027-03-01/, 'no follow-up issue'],
    [{ derogations: [dero('x', { issue: '12' })] }, /issue/, 'an issue number as a string'],
    [{ derogations: [dero('x', { issue: 0 })] }, /issue/, 'issue 0'],
    [{ derogations: [dero('x', { issue: 1.5 })] }, /issue/, 'not a whole number'],
    [{ derogations: [dero('x', { review_by: '2027-02-30' })] }, /not a YYYY-MM-DD date/, 'a day that does not exist'],
    [{ derogations: [dero('x', { review_by: '27-01-01' })] }, /not a YYYY-MM-DD date/, 'a short year'],
    [{ derogations: [dero('x', { review_by: '2027-12-09' })] }, /more than a year ahead \(2027-12-08 at the latest\)/, 'a day past the bound'],
    [{ derogations: [dero('x', { ecosystem: undefined })] }, /ecosystem/, 'no ecosystem'],
    [{ derogations: [dero('x', { ecosystem: 'NPM' })] }, /ecosystem/, 'an ecosystem in capitals'],
    [{ derogations: [dero('x', { ecosystem: 'npm/yarn' })] }, /ecosystem/, 'a slash in the ecosystem'],
    [{ derogations: [dero('actions/x', { ecosystem: 'github_actions', directory: '/actions' })] }, /no derogation for github_actions/, 'an Action'],
    [{ derogations: [dero('x'), dero('x', { directory: '/' })] }, /a second derogation/, 'the same package twice for the whole repository'],
    [{ derogations: [dero('x', { directory: '/api' }), dero('x', { directory: 'api/' })] }, /a second derogation/, 'one directory spelled two ways'],
  ]) assert.throws(() => checkMajors(data, today), re, label);
  // The report: a past date is a note, never a failure.
  const report = majorsReport(majorsOf([dero('x', { review_by: '2026-12-01' }), dero('y')]), today);
  assert.deepEqual(report.map((r) => r.level), ['ok', 'note']);
  assert.match(report[1].text, /^PL-7: the derogation of x \(npm_and_yarn, \/\) was due for review on 2026-12-01/);
  assert.deepEqual(majorsReport({ error: 'bad\n::error::x' }, today), [{ level: 'fail', text: 'PL-7: bad : :error: :x' }]);
  assert.deepEqual(majorsReport({ error: 'a\tb' }, today), [{ level: 'fail', text: 'PL-7: a b' }], 'a tab never splits a result line');
  // The file: absent is none; malformed or not JSON is an error, never an exception.
  const dir = mkdtempSync(join(tmpdir(), 'majors-'));
  assert.deepEqual(loadMajors(dir, today), { derogations: [], today: TODAY });
  mkdirSync(join(dir, 'scripts'));
  writeFileSync(join(dir, MAJORS), '{ "derogations": [ }');
  assert.match(loadMajors(dir, today).error, /not valid JSON/);
  writeFileSync(join(dir, MAJORS), JSON.stringify({ derogations: [dero('x', { review_by: '2030-01-01' })] }));
  assert.match(loadMajors(dir, today).error, /more than a year ahead/);
  writeFileSync(join(dir, MAJORS), JSON.stringify({ derogations: [dero('x')] }));
  assert.equal(loadMajors(dir, today).derogations.length, 1);
  // The file as shipped holds none.
  assert.deepEqual(loadMajors(join(HERE, '..'), today).error, undefined, `${MAJORS} as it stands here is well formed`);
});

test('bumpLevel reads versions as the auto-merge gate reads them', () => {
  for (const [from, to, want] of [
    ['2.0.12', '2.1.6', 'minor'], ['1.2.3', '1.2.4', 'patch'], ['v4.6.0', 'v4.7.0', 'minor'], ['24-alpine', '24.12-alpine', 'minor'],
    ['1.2.3-rc.1', '1.2.3', 'patch'], ['17.4.2', '18.0.9', 'major'], ['0.3.1', '0.4.0', 'major'], ['0.0.3', '0.0.4', 'major'],
    ['0.3.1', '0.3.2', 'patch'], ['1.2.3', '1.3.0-beta.1', 'prerelease'], ['de7274f', '77dd5b2', 'bad'], ['1a2b3c4', '1f0e9d8', 'bad'],
    ['`1.2.3`', '`1.2.4`', 'bad'], ['1.2.3', '-', 'bad'],
  ]) assert.equal(bumpLevel(from, to), want, `${from} -> ${to}`);
});

const LANE_ENV = { ...checkEnv({ MERGE_METHOD: 'squash', MANUAL_MERGE_RE: '^$', PROJECT_GATE_RE: '^infra/' }), majors: MAJORS_NONE };
const PATCH = 'Bumps [x](u) from 1.0.0 to 1.0.1.\n---\nupdated-dependencies:\n- dependency-name: x\n  update-type: version-update:semver-patch\n...';
const bot = { user: { login: 'dependabot[bot]' }, head: { sha: HEAD, ref: 'dependabot/npm_and_yarn/x-1.0.1' }, changed_files: 1 };
const signed = (login = 'dependabot[bot]', over = {}) => ({ author: { login }, committer: { login: 'web-flow' }, commit: { message: PATCH, verification: { verified: true } }, ...over });
const range = (files, commits = [signed()], over = {}) => ({ files: files.map((filename) => ({ filename })), commits, total: commits.length, mergeBase: OTHER, ...over });

test('the lane: what it takes and what it never takes', () => {
  const on = { dependabot: true, paths: ['docs/**'] };
  const lane = (pr, r, u = on) => laneOf({ unattended: u, pr: { ...bot, ...pr }, range: r, env: LANE_ENV });
  assert.deepEqual(lane({}, range(['package.json'])), { ok: true, kind: 'dependabot', why: 'a Dependabot bump the lane takes' });
  assert.equal(lane({}, range(['package.json']), { dependabot: false, paths: [] }).ok, false, 'off as shipped');
  assert.equal(lane({}, range(['package.json']), { dependabot: false, paths: ['docs/**'] }).ok, false, 'the Dependabot lane off');
  assert.equal(lane({}, range(['package.json'], [signed('dev')])).ok, false, 'a commit another author pushed');
  assert.equal(lane({}, range(['package.json'], [signed(undefined, { commit: { message: PATCH, verification: { verified: false } } })])).ok, false, "a commit written in Dependabot's name, unsigned");
  assert.equal(lane({}, range(['package.json'], [signed(undefined, { committer: { login: 'mallory' } })])).ok, false, 'a commit someone else committed');
  assert.equal(lane({}, range(['package.json'], undefined, { total: 2 })).ok, false, 'a commit list cut short');
  assert.equal(lane({ changed_files: 2 }, range(['package.json'])).ok, false, 'a count that differs from the range');
  assert.equal(lane({ changed_files: 300 }, range(Array.from({ length: 300 }, (_, i) => `f${i}`))).ok, false, 'a listing of 300 may be cut short');
  assert.equal(lane({}, range(['package.json'], undefined, { mergeBase: null })).ok, false, 'no merge base');
  assert.equal(lane({}, range(['.github/workflows/pr-lifecycle.yml'])).ok, false, 'this workflow');
  assert.equal(lane({}, range(['infra/compose.yml'])).ok, false, 'PROJECT_GATE_RE');
  const dev = { user: { login: 'dev' }, head: { sha: HEAD, ref: 'feature' } };
  assert.deepEqual(lane(dev, range(['docs/guide.md'])), { ok: true, kind: 'paths', why: 'every file is in unattended.paths' });
  assert.equal(lane(dev, range(['docs/guide.md', 'src/a.js'])).ok, false, 'one file outside');
  assert.equal(lane(dev, { ...range([]), files: [{ filename: 'docs/new.md', previous_filename: 'CLAUDE.md' }] }).ok, false, 'a rename out of a held path');
  assert.equal(lane(dev, range(['docs/conventions/local-gate.md'])).ok, false, 'the gate reads docs/conventions/');
  assert.equal(lane(dev, range(['openspec/specs/a/spec.md']), { dependabot: false, paths: ['openspec/**'] }).ok, false, 'openspec/ never');
  assert.equal(lane(dev, range(['docs/.Claude/x.md'])).ok, false, 'case ignored, as grep -iE');
  assert.equal(lane(dev, range(['docs/action.yml'])).ok, false, 'an action.yml, even inside unattended.paths');
  assert.match(lane({}, range(['.github/actions/setup/action.yml'])).why, /never merged without an approval/, 'a Dependabot patch to a local action holds too');
  assert.equal(lane(dev, range(['docs/action.yml.md'])).ok, true, 'a page named after one is not one');
  assert.equal(lane({ ...dev, head: { sha: HEAD, ref: 'claude/issue-3' } }, range(['docs/guide.md'])).ok, false, 'a CI Claude branch');
  assert.equal(lane(dev, range(['package.json'])).ok, false, 'not Dependabot, not in the paths');
  for (const p of ['.claude/settings.json', 'CLAUDE.md', 'scripts/pr-lifecycle.mjs', 'scripts/pr-lifecycle.config.mjs', '.github/CODEOWNERS', '.github/dependabot.yml', 'SECURITY_REVIEW.md', 'action.yml', 'tools/deploy/action.yaml', 'docs/Action.YML']) {
    assert.deepEqual(heldPaths([p], LANE_ENV), [p], `${p} is never in the lane`);
  }
  assert.ok(new RegExp(GATE_RE, 'i').test('scripts/guards.d/39-pr-lifecycle.sh'));
});

// GATE_RE on a table: the paths it must hold — instruction files at any depth and in any case, what runs Claude in
// CI, the gate and what it runs or reads, whether or not a module ships them — and paths next to them it must not.
// The kit's engine test runs the same held rows on the rework hold (REWORK_HOLD_RE): keep this list JSON.
const GATE_HELD = [
  "CLAUDE.md",
  "claude.md",
  "sub/CLAUDE.md",
  "CLAUDE.local.md",
  "AGENTS.md",
  "agents.md",
  "sub/AGENTS.md",
  "docs/Agents.md",
  ".claude/agents/x.md",
  "sub/.Claude/agents/x.md",
  "sub/.claude",
  ".agents/skills/x/SKILL.md",
  "sub/.Agents/skills/x/SKILL.md",
  ".agents",
  ".agents/rules/x.md",
  ".CLAUDE/settings.local.json",
  ".claude/harness.json",
  ".githooks/pre-commit",
  ".mcp.json",
  "sub/.mcp.json",
  ".claude.json",
  ".ripgreprc",
  ".gitmodules",
  ".husky/pre-commit",
  "sub/.ripgreprc",
  ".github/workflows/claude.yml",
  ".github/workflows/claude-review.yml",
  ".github/workflows/auto-merge.yml",
  "scripts/guards.d/40-auto-merge.sh",
  "scripts/guards.d/44-claude-ci.sh",
  "scripts/reviewed-plugins.json",
  "scripts/security-checks.sh",
  "scripts/guards.d/50-project.sh",
  "scripts/guards.d/_lib.sh",
  "scripts/guards.d/60-new.sh",
  "scripts/plugin-pins.mjs",
  "scripts/plugin-pins.test.mjs",
  "scripts/weekly-digest.mjs",
  "scripts/weekly-digest.test.mjs",
  "scripts/weekly-digest.config.mjs",
  "scripts/audit-gate.mjs",
  "scripts/audit-gate.test.mjs",
  "scripts/audit-allowlist.json",
  "scripts/dependency-freezes.mjs",
  "scripts/dependency-freezes.test.mjs",
  "scripts/dependency-freezes.json",
  "scripts/dependabot-majors.json",
  "SCRIPTS/Dependabot-Majors.JSON",
  "Scripts/Dependency-Freezes.JSON",
  "scripts/parallel-sessions.sh",
  "Scripts/Audit-Allowlist.JSON",
  "scripts/eco-design-audit.mjs",
  "scripts/eco-design-audit.test.mjs",
  "scripts/eco-design.config.json",
  "Scripts/Eco-Design.Config.JSON",
  "scripts/pr-lifecycle.mjs",
  "scripts/pr-lifecycle.test.mjs",
  "scripts/pr-lifecycle.config.mjs",
  "scripts/fetch-pinned-release.sh",
  ".gitleaks.toml",
  ".gitleaksignore",
  ".gitleaks.json",
  ".GITLEAKS.JSON",
  "zizmor.yml",
  "zizmor.yaml",
  ".npmrc",
  "packages/api/.npmrc",
  "openspec/config.yaml",
  "sub/openspec/config.yaml",
  "OpenSpec/Config.YML",
  "openspec/schemas/x/schema.yaml",
  "sub/openspec/schemas",
  "openspec",
  "sub/OpenSpec",
  ".github/zizmor.yml",
  ".github/zizmor.yaml",
  "scripts/auto-merge-paths.txt",
  "SECURITY_REVIEW.md",
  "SECURITY_REVIEW_2026-11.md",
  "security_review.md",
  "docs/conventions/auto-merge-policy.md",
  "docs/conventions/new-rule.md",
  "docs/Conventions/agent-bash-guard.md",
];
const GATE_FREE = [
  "README.md",
  "docs/foo.md",
  "docs/conventionsx/a.md",
  "src/docs/conventions/a.md",
  "x/claudette.md",
  "docs/my-agents.md",
  "docs/agents.mdx",
  "AGENTS.md.txt",
  "docs/adr/ADR-001.md",
  "docs/agents/x.md",
  ".agentsx/skills/x.md",
  "src/.agents.md",
  ".agentsrc",
  "x.agents/y",
  "src/claude.service.ts",
  ".gitignore",
  "LICENSE",
  "src/claude/x.ts",
  ".github/workflows/ci.yml",
  ".github/dependabot.yml",
  "scripts/build.sh",
  "scripts/security-checks.sh.md",
  "scripts/guards.dx/a.sh",
  "src/scripts/guards.d/a.sh",
  "scripts/plugin-pins.md",
  "scripts/plugin-pins-report.mjs",
  "scripts/fetch.sh",
  "scripts/weekly-digest-notes.md",
  "scripts/weekly-digest.mjs.md",
  "scripts/audit-gate.md",
  "scripts/audit-allowlist.json.example",
  "scripts/dependency-freezes.md",
  "scripts/dependency-freezes.json.example",
  "scripts/dependabot-majors.json.example",
  "scripts/dependabot-majors.jsonl",
  "src/scripts/dependency-freezes.mjs",
  "scripts/parallel-sessions.md",
  "src/scripts/audit-gate.mjs",
  "scripts/eco-design-audit.md",
  "scripts/eco-design.config.json.example",
  "src/scripts/eco-design-audit.mjs",
  "scripts/eco-design-audit-notes.md",
  "src/.gitleaks.toml",
  ".gitleaks.toml.md",
  "docs/zizmor.yml",
  ".github/zizmor.md",
  "src/.gitleaks.json",
  ".gitleaks.json.md",
  "src/zizmor.yml",
  "zizmor.yml.md",
  ".npmrc.example",
  "docs/npmrc.md",
  "openspec/changes/x/tasks.md",
  "openspec/specs/x/spec.md",
  "docs/openspec-notes.md",
  "openspec/config.yaml.md",
  "openspec/configx.yaml",
  "openspec/schemasx/a.yaml",
  "openspec.md",
  "bin/openspec-cli",
  "src/openspecs/config.yaml",
  "scripts/auto-merge-paths.txt.md",
  "SECURITY.md",
  "docs/SECURITY_REVIEW.md",
  "SECURITY_REVIEW.md.txt",
];

test('GATE_RE holds every gated path and none of its neighbours, as grep -iE reads it', () => {
  const re = new RegExp(GATE_RE, 'i');
  assert.deepEqual(GATE_HELD.filter((p) => !re.test(p)), [], 'gated paths GATE_RE does not hold');
  assert.deepEqual(GATE_FREE.filter((p) => re.test(p)), [], 'ordinary paths GATE_RE holds');
});

test('the lane settings are read whole', () => {
  assert.deepEqual(checkConfig(BASE).unattended, { dependabot: false, paths: [] }, 'off by default');
  for (const [u, re] of [
    [{ dependabot: 'yes' }, /dependabot is true or false/], [{ other: 1 }, /unknown key "other"/], [[], /unattended is an object/],
    [{ paths: ['**'] }, /none that is only \* and \//], [{ paths: ['.github/workflows/*.yml'] }, /none under \.github/], [{ paths: ['docs/[a]'] }, /path patterns/],
  ]) assert.throws(() => checkConfig({ ...BASE, unattended: u }), re, JSON.stringify(u));
  // A lane pattern this script cannot read holds the lane, never the pass (a value carried over from auto-merge).
  const unusable = checkEnv({ MERGE_METHOD: 'off', PROJECT_GATE_RE: '^infra/[[:alpha:]]+' });
  assert.equal(unusable.projectGate, null);
  assert.deepEqual(heldPaths(['docs/a.md'], unusable), ['docs/a.md'], 'every path held');
});

test('decide: the lane merges with no approval, unless an admin asked for changes', () => {
  const d = (over) => decide({ pr: pull({ draft: false }), repo: REPO, defaultBranch: 'main', declared: 1, verdicts: green, approval: { ok: false, why: 'none' }, lane: { ok: true, why: 'lane' }, otherReady: null, manualHeld: null, method: 'squash', queue: false, ...over });
  assert.deepEqual(d().steps, ['merge']);
  assert.equal(d().unattended, true);
  assert.deepEqual(d({ approval: { ok: false, held: true, why: 'changes' } }).steps, [], 'changes requested');
  assert.deepEqual(d({ method: 'off' }).steps, [], 'MERGE_METHOD off');
  assert.deepEqual(d({ manualHeld: 'kit.json' }).steps, [], 'MANUAL_MERGE_RE');
  assert.deepEqual(d({ verdicts: [{ path: 'x', verdict: 'red', why: '' }] }).steps, [], 'a red signal');
  assert.deepEqual(d({ pr: pull({ labels: [{ name: 'session-active' }] }) }).steps, [], 'a session at work');
  assert.equal(d({ lane: { ok: false, why: 'no' } }).why, 'none; no');
  assert.deepEqual(d({ verdicts: [] }).steps, [], 'no signal ran: every one filtered out by its paths or authors');
  assert.deepEqual(d({ method: 'rebase' }).steps, [], 'a rebase: the check after it would read the last commit only');
  assert.deepEqual(d({ method: 'rebase', approval: { ok: true, by: 'owner' } }).steps, ['merge'], 'an approval merges with rebase');
});

const DEPENDABOT_LANE = { ...BASE, unattended: { dependabot: true } };
const botPull = () => pull({ draft: false, user: { login: 'dependabot[bot]' }, head: { sha: HEAD, ref: 'dependabot/npm_and_yarn/x', repo: { full_name: REPO } } });

test('a pass merges a Dependabot patch with no approval, judged on the range from the tip, then checks what it wrote', async () => {
  const state = { pulls: { 7: botPull() }, runs: [run()], files: { 7: ['package.json'] }, commits: { 7: ['dependabot[bot]'] }, message: PATCH };
  const r = await pass(state, { config: DEPENDABOT_LANE, env: LANE_ENV });
  assert.deepEqual(r.writes.map((x) => x[0]), ['merge', 'deleteBranch']);
  assert.ok(state.compared.includes(`${TIP}...${HEAD}`), 'judged from the tip, not from the pull request');
  assert.ok(state.compared.includes(`${PARENT}...${MERGED}`), 'what the merge wrote, against its first parent');
  assert.ok(r.lines.some((l) => /stays within the unattended lane/.test(l)));
  assert.ok(!r.done.checkFailed);
  assert.deepEqual((await pass({ ...structuredClone(state), pulls: { 7: botPull() } }, { config: BASE, env: LANE_ENV })).writes, [], 'the lane off');
  assert.deepEqual((await pass({ ...structuredClone(state), pulls: { 7: botPull() }, message: PATCH.replace('1.0.1', '2.0.0') }, { config: DEPENDABOT_LANE, env: LANE_ENV })).writes, [], 'a major');
  const released = { ...LANE_ENV, majors: majorsOf([dero('x')]) };
  assert.deepEqual((await pass({ ...structuredClone(state), pulls: { 7: botPull() }, message: PATCH.replace('1.0.1', '2.0.0') }, { config: DEPENDABOT_LANE, env: released })).writes.map((x) => x[0]), ['merge', 'deleteBranch'], 'a major its derogation releases');
  assert.deepEqual((await pass({ ...structuredClone(state), pulls: { 7: botPull() }, message: PATCH.replace('1.0.1', '2.0.0') }, { config: DEPENDABOT_LANE, env: { ...released, majors: majorsOf([dero('x', { review_by: '2026-12-07' })]) } })).writes, [], 'a major whose derogation lapsed');
  assert.deepEqual((await pass({ ...structuredClone(state), pulls: { 7: botPull() }, reviews: { 7: [review('owner', 'CHANGES_REQUESTED')] } }, { config: DEPENDABOT_LANE, env: LANE_ENV })).writes, [], 'changes requested');
});

test('a merge by the lane that wrote a held path goes red and says so on the pull request', async () => {
  const state = { pulls: { 7: botPull() }, runs: [run()], files: { 7: ['package.json'] }, commits: { 7: ['dependabot[bot]'] }, message: PATCH, wrote: ['package.json', '.claude/settings.json'] };
  const r = await pass(state, { config: DEPENDABOT_LANE, env: LANE_ENV });
  assert.equal(r.done.merged, MERGED, 'the merge stands');
  assert.ok(r.done.checkFailed);
  assert.ok(r.lines.some((l) => /^::error::#7 was merged with no approval/.test(l)));
  assert.ok(r.writes.some((w) => w[0] === 'comment' && w[1] === 7 && /\.claude\/settings\.json/.test(w[2])));
  const out = [];
  const api = fakeApi({ ...structuredClone(state), pulls: { 7: botPull() } });
  await passOn({ api, number: 7, config: checkConfig(DEPENDABOT_LANE), env: LANE_ENV, defaultBranch: 'main', log: () => {}, onMerged: (sha) => out.push(sha), sleep: async () => {} });
  assert.deepEqual(out, [], 'nothing is started after a merge that wrote what the lane does not take');
  assert.deepEqual(checkWritten({ files: [{ filename: 'docs/a.md' }, { filename: 'src/b.js' }], kind: 'paths', unattended: { paths: ['docs/**'] }, env: LANE_ENV }), ['src/b.js is outside unattended.paths']);
  assert.deepEqual(checkWritten({ files: [{ filename: 'docs/a.md' }], kind: 'paths', unattended: { paths: ['docs/**'] }, env: LANE_ENV }), []);
});

test('the lane is judged again just before the merge: a tip that moved can change it', async () => {
  const state = { pulls: { 7: botPull() }, runs: [run()], files: { 7: ['package.json'] }, commits: { 7: ['dependabot[bot]'] }, message: PATCH };
  const api = fakeApi(state);
  const compare = api.compare;
  let n = 0;
  api.compare = async (base, head) => (base === TIP && ++n === 2 ? { ...rangeOf(state), files: [{ filename: 'package.json' }, { filename: 'CLAUDE.md' }] } : compare(base, head));
  const lines = [];
  await passOn({ api, number: 7, config: checkConfig(DEPENDABOT_LANE), env: LANE_ENV, defaultBranch: 'main', log: (l) => lines.push(l), sleep: async () => {} });
  assert.deepEqual(api.writes, [], 'not merged');
  assert.ok(lines.some((l) => /not merged/.test(l)));
});

test('a lane merge: retargeted since the read, merged by a call that answered an error, or unreadable', async () => {
  const base = () => ({ pulls: { 7: botPull() }, runs: [run()], files: { 7: ['package.json'] }, commits: { 7: ['dependabot[bot]'] }, message: PATCH });
  // Retargeted between the read and the merge call.
  let state = base();
  let api = fakeApi(state);
  const pullOnce = api.pull;
  let calls = 0;
  api.pull = async (n) => (++calls === 1 ? pullOnce(n) : { ...(await pullOnce(n)), base: { ref: 'release' } });
  await passOn({ api, number: 7, config: checkConfig(DEPENDABOT_LANE), env: LANE_ENV, defaultBranch: 'main', log: () => {}, sleep: async () => {} });
  assert.deepEqual(api.writes, [], 'not merged into a branch nothing judged');
  // A merge call that answers 502 but merged: checked, then handed out.
  state = base();
  api = fakeApi(state);
  api.merge = async (n) => { Object.assign(state.pulls[n], { state: 'closed', merged: true, merged_by: { login: 'github-actions[bot]' }, merge_commit_sha: MERGED }); return { status: 502, data: null }; };
  const out = [];
  let done = await passOn({ api, number: 7, config: checkConfig(DEPENDABOT_LANE), env: LANE_ENV, defaultBranch: 'main', log: () => {}, onMerged: (sha) => out.push(sha), sleep: async () => {} });
  assert.equal(done.merged, MERGED);
  assert.deepEqual(out, [MERGED]);
  assert.ok(state.compared.includes(`${PARENT}...${MERGED}`), 'what it wrote is checked');
  // On approval, a call that answered an error: merged, maybe by another pass whose check held the dispatch.
  state = { pulls: { 7: pull({ draft: false }) }, runs: [run()], reviews: { 7: [review('owner', 'APPROVED')] } };
  api = fakeApi(state);
  api.merge = async (n) => { Object.assign(state.pulls[n], { state: 'closed', merged: true, merged_by: { login: 'github-actions[bot]' }, merge_commit_sha: MERGED }); return { status: 502, data: null }; };
  const none = [];
  done = await passOn({ api, number: 7, config: checkConfig(BASE), env: ENV, defaultBranch: 'main', log: () => {}, onMerged: (sha) => none.push(sha), sleep: async () => {} });
  assert.equal(done.merged, MERGED);
  assert.deepEqual(none, [], 'nothing is started on a merge this pass did not check');
  // Merged by a person meanwhile: not this pass's merge.
  state = base();
  api = fakeApi(state);
  api.merge = async (n) => { Object.assign(state.pulls[n], { state: 'closed', merged: true, merged_by: { login: 'owner' } }); return { status: 405, data: { message: 'merged' } }; };
  done = await passOn({ api, number: 7, config: checkConfig(DEPENDABOT_LANE), env: LANE_ENV, defaultBranch: 'main', log: () => {}, sleep: async () => {} });
  assert.equal(done.merged, null);
  // A lane that cannot be read: the pass goes on, nothing merges.
  state = base();
  api = fakeApi(state);
  api.compare = async () => { throw new Error('GET compare: HTTP 502'); };
  const lines = [];
  done = await passOn({ api, number: 7, config: checkConfig(DEPENDABOT_LANE), env: LANE_ENV, defaultBranch: 'main', log: (l) => lines.push(l), sleep: async () => {} });
  assert.deepEqual(api.writes, []);
  assert.ok(lines.some((l) => /the lane could not be judged/.test(l)));
});
