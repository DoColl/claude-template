// Self-test of scripts/pr-lifecycle.mjs (PL-3), run by the gate:
//   node --test scripts/pr-lifecycle.test.mjs
// No network: every pass runs against a fake API that records what it writes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import config from './pr-lifecycle.config.mjs';
import {
  checkConfig, checkEnv, globToRegExp, signalApplies, runIsFor, judgeSignal, approvalOf, decide, WRITES,
  findPull, passOn, onMain, dispatchAfterMerge, checkRepository, triggersOf, workflowName, listenedNames,
} from './pr-lifecycle.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = 'acme/app';
const HEAD = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const MERGED = 'c'.repeat(40);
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
  assert.throws(() => checkEnv({ MERGE_METHOD: 'off', MANUAL_MERGE_RE: '(' }), /not a regular expression/);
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
    branch: async () => (state.branchGone ? null : { protected: state.protectedBranch ?? false }),
    ref: async (ref) => state.refs?.[ref] ?? HEAD,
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
  const done = await passOn({ api, number: 7, config: checkConfig(over.config ?? BASE), env: over.env ?? ENV, defaultBranch: 'main', log: (l) => lines.push(l) });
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
