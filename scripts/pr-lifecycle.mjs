#!/usr/bin/env node
// pr-lifecycle — everything that follows a push to a pull request: lift the
// draft once every signal is green, merge on the approval of a repository
// admin, delete the branch, close the linked issues, start again what a merge
// by the job token does not start, and open an issue when the default branch
// goes red. Run by .github/workflows/pr-lifecycle.yml; detail and reasons in
// docs/conventions/pr-lifecycle.md.
//
// No state: each pass reads the pull request, its reviews and the last run of
// every signal on its head from the API, and acts on what it reads. A pass it
// cannot judge does nothing and says why (fail closed). It never checks out or
// runs what a pull request carries: the workflow runs this file from the
// default branch.
//
// Usage: node scripts/pr-lifecycle.mjs <pass|main|dispatch|check|majors>
//   pass      a pull request: the one of the triggering run, or PR (dispatch)
//   main      a run on the default branch ended: open or close its issue
//   dispatch  after a merge: start the workflows of postMergeDispatch
//   check     the settings against the repository's workflows (guard PL-4)
//   majors    the Dependabot major derogations, checked (guard PL-7)
// env GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_EVENT_PATH, GITHUB_OUTPUT,
//     MERGE_METHOD (off|merge|squash|rebase), MANUAL_MERGE_RE, PR, MERGED_SHA.

import { readFileSync, readdirSync, appendFileSync, existsSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const HOLD_LABEL = 'session-active';
export const RED_LABEL = 'main-red';
// A branch a CI Claude session wrote: its draft is lifted by a person.
export const CLAUDE_HEAD = /^claude\/(issue|rework)-/;
const SHA = /^[0-9a-f]{40}$/;
const WORKFLOW_PATH = /^\.github\/workflows\/[A-Za-z0-9._-]+\.ya?ml$/;
const GLOB = /^[A-Za-z0-9_.\/*@-]+$/;
const BOT_LOGIN = /^[A-Za-z0-9-]+\[bot\]$/;
const INPUT = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const MERGE_METHODS = ['off', 'merge', 'squash', 'rebase'];
const PAGE = 100;

// ── Settings ────────────────────────────────────────────────────────────────

/** The project's settings, checked whole: an entry this file cannot read fails the self-test (PL-3), never a pass. */
export function checkConfig(c) {
  const where = 'pr-lifecycle.config.mjs';
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw new Error(`${where} must export an object`);
  const known = ['signals', 'postMergeDispatch', 'postMergeSkip', 'queue', 'unattended'];
  for (const k of Object.keys(c)) if (!known.includes(k)) throw new Error(`${where}: unknown key "${k}"`);
  const list = (k) => { if (!Array.isArray(c[k] ?? [])) throw new Error(`${where}: ${k} must be an array`); return c[k] ?? []; };
  const entry = (k, e, keys) => {
    if (!e || typeof e !== 'object' || Array.isArray(e)) throw new Error(`${where}: every ${k} entry is an object`);
    for (const x of Object.keys(e)) if (!keys.includes(x)) throw new Error(`${where}: ${k} entry ${e.path ?? '?'}: unknown key "${x}"`);
    if (typeof e.path !== 'string' || !WORKFLOW_PATH.test(e.path)) throw new Error(`${where}: ${k} entry: path must be a workflow file, .github/workflows/<name>.yml (got ${JSON.stringify(e.path)})`);
  };
  const signals = list('signals').map((s) => {
    entry('signals', s, ['path', 'when', 'by', 'exceptAuthors']);
    const when = s.when ?? null;
    if (when !== null && (!Array.isArray(when) || !when.length || when.some((g) => typeof g !== 'string' || !GLOB.test(g)))) throw new Error(`${where}: signal ${s.path}: when lists path patterns (ASCII letters and digits, _ . - @ /, * and **)`);
    const by = s.by ?? 'head';
    if (!['head', 'title'].includes(by)) throw new Error(`${where}: signal ${s.path}: by is "head" or "title"`);
    const exceptAuthors = s.exceptAuthors ?? [];
    if (!Array.isArray(exceptAuthors) || exceptAuthors.some((a) => typeof a !== 'string' || !BOT_LOGIN.test(a))) throw new Error(`${where}: signal ${s.path}: exceptAuthors lists bot logins (name[bot])`);
    return { path: s.path, when, by, exceptAuthors };
  });
  const dispatch = list('postMergeDispatch').map((d) => {
    entry('postMergeDispatch', d, ['path', 'input']);
    if (d.input !== undefined && (typeof d.input !== 'string' || !INPUT.test(d.input))) throw new Error(`${where}: postMergeDispatch ${d.path}: input is the name of a workflow_dispatch input`);
    return { path: d.path, input: d.input ?? null };
  });
  const skip = list('postMergeSkip').map((s) => {
    entry('postMergeSkip', s, ['path', 'reason']);
    if (typeof s.reason !== 'string' || !s.reason.trim()) throw new Error(`${where}: postMergeSkip ${s.path}: reason says why a merge need not start it`);
    return { path: s.path, reason: s.reason };
  });
  for (const [k, l] of [['signals', signals], ['postMergeDispatch', dispatch], ['postMergeSkip', skip]]) {
    if (new Set(l.map((e) => e.path)).size !== l.length) throw new Error(`${where}: ${k} names a workflow twice`);
  }
  for (const d of dispatch) if (skip.some((s) => s.path === d.path)) throw new Error(`${where}: ${d.path} is both dispatched and skipped`);
  if (c.queue !== undefined && typeof c.queue !== 'boolean') throw new Error(`${where}: queue is true or false`);
  const u = c.unattended ?? {};
  if (!u || typeof u !== 'object' || Array.isArray(u)) throw new Error(`${where}: unattended is an object`);
  for (const k of Object.keys(u)) if (!['dependabot', 'paths'].includes(k)) throw new Error(`${where}: unattended: unknown key "${k}"`);
  if (u.dependabot !== undefined && typeof u.dependabot !== 'boolean') throw new Error(`${where}: unattended.dependabot is true or false`);
  const paths = u.paths ?? [];
  if (!Array.isArray(paths) || paths.some((g) => typeof g !== 'string' || !GLOB.test(g) || g.startsWith('.github/') || /^[*/]+$/.test(g))) throw new Error(`${where}: unattended.paths lists path patterns (ASCII letters and digits, _ . - @ /, * and **), none under .github/ and none that is only * and /, which would take every file`);
  return { signals, postMergeDispatch: dispatch, postMergeSkip: skip, queue: c.queue ?? false, unattended: { dependabot: u.dependabot ?? false, paths } };
}

/**
 * A path pattern of the workflow, read as the merge gates read theirs, `grep -iE`: case ignored. null when this
 * script would read it otherwise than grep: a POSIX class, a word anchor, a JavaScript escape (\d, \w, \s, \b and
 * their capitals mean a letter to grep), a backslash inside brackets, or what JavaScript cannot parse.
 */
export function usablePattern(source) {
  if (/\[\[:|\\[<>dDwWsSbB]|\[[^\]]*\\/.test(source)) return null;
  try { return new RegExp(source, 'i'); } catch { return null; }
}
function pattern(name, source) {
  const re = usablePattern(source);
  if (!re) throw new Error(`${name} is not a pattern this script reads as grep -iE does: write [0-9]-style ranges, no POSIX classes, word anchors, \\d-style escapes or backslashes in brackets`);
  return re;
}

/** MERGE_METHOD and the path patterns, as the workflow renders them. */
export function checkEnv(env) {
  const method = env.MERGE_METHOD ?? '';
  if (!MERGE_METHODS.includes(method)) throw new Error(`MERGE_METHOD must be one of ${MERGE_METHODS.join(', ')} (got ${JSON.stringify(method)})`);
  const manual = pattern('MANUAL_MERGE_RE', env.MANUAL_MERGE_RE ?? '^$');
  // The lane's patterns: one this script cannot read holds the lane (heldPaths, dependabotVerdict), never the pass,
  // so that a value carried over from another module does not stop the merges on approval.
  const projectGate = usablePattern(env.PROJECT_GATE_RE ?? '^$');
  return { method, manual, projectGate };
}

// ── Dependabot major derogations ────────────────────────────────────────────
// Every Dependabot major holds for an approval, unless scripts/dependabot-majors.json names its package with a
// reason and a review date at most a year ahead. A date past stops releasing (the major holds again) and the weekly
// digest lists it; the gate does not turn red on a calendar date. The file is in GATE_RE: a pull request that writes
// it never merges without an approval, and a pass reads it from the default branch.

export const MAJORS = 'scripts/dependabot-majors.json';
// An ecosystem as Dependabot writes it in its branch names (npm_and_yarn, pip, docker, go_modules…), not the
// package-ecosystem key of dependabot.yml. Never github_actions: an Action runs with the workflow's token, wherever
// its action.yml sits.
const ECOSYSTEM = /^[a-z0-9][a-z0-9_-]{0,40}$/;
// A dependency as Dependabot names it (npm scopes, Maven coordinates, Go modules, images): no space, no quote.
const DEP_NAME = /^[A-Za-z0-9@][A-Za-z0-9@\/._:+-]{0,213}$/;
// A directory of the repository, `/` for its root; no `.` or `..` segment.
const DIRECTORY = /^\/?(?:[A-Za-z0-9_@-][A-Za-z0-9._@-]*)(?:\/[A-Za-z0-9_@-][A-Za-z0-9._@-]*)*\/?$|^\/$/;

/** Today at UTC midnight, as YYYY-MM-DD. */
export const isoDay = (d) => d.toISOString().slice(0, 10);

/** A YYYY-MM-DD that is a real date, as a Date at UTC midnight, or null. */
export function parseDay(s) {
  if (typeof s !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || isoDay(d) !== s ? null : d;
}

/** The ecosystem of a Dependabot branch, `dependabot/<ecosystem>/…`, or null (another separator: nothing matches). */
export function ecosystemOf(ref) {
  return /^dependabot\/([a-z0-9][a-z0-9_-]{0,40})\//.exec(ref ?? '')?.[1] ?? null;
}

/** The last day a review may be set on: the same day a year later (a 29 February, on 1 March). */
export function latestReview(today) {
  return new Date(Date.UTC(today.getUTCFullYear() + 1, today.getUTCMonth(), today.getUTCDate()));
}

/** `/api/`, `api` → `api/`; `/` → `` (every path). */
export function dirPrefix(d) {
  const t = String(d).replace(/^\/+|\/+$/g, '');
  return t ? `${t}/` : '';
}

/**
 * The derogations, checked whole: throws on anything malformed, so that a derogation with no reason, no date, a
 * date past the bound or a package twice never passes the gate. today: a Date at UTC midnight.
 */
export function checkMajors(data, today) {
  const where = MAJORS;
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(`${where}: an object with a \`derogations\` list`);
  const extra = Object.keys(data).filter((k) => k !== 'derogations');
  if (extra.length) throw new Error(`${where}: unknown key ${plain(extra[0])} (only \`derogations\`)`);
  if (!Array.isArray(data.derogations)) throw new Error(`${where}: \`derogations\` is a list`);
  const latest = latestReview(today);
  const seen = new Set();
  return data.derogations.map((d, n) => {
    const at = `${where}: derogation #${n + 1}`;
    if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error(`${at} is not an object`);
    const unknown = Object.keys(d).filter((k) => !['ecosystem', 'dependency', 'directory', 'reason', 'review_by', 'issue'].includes(k));
    if (unknown.length) throw new Error(`${at}: unknown key ${plain(unknown[0])}`);
    if (typeof d.ecosystem !== 'string' || !ECOSYSTEM.test(d.ecosystem)) throw new Error(`${at}: \`ecosystem\` is the ecosystem as Dependabot names it in its branches (npm_and_yarn, pip, docker, go_modules…): a name alone would release another ecosystem's package of that name`);
    if (d.ecosystem === 'github_actions') throw new Error(`${at}: no derogation for github_actions: an Action runs with the workflow's token, and its majors always wait for an approval`);
    if (typeof d.dependency !== 'string' || !DEP_NAME.test(d.dependency)) throw new Error(`${at}: \`dependency\` is a package name as Dependabot writes it (no space or quote)`);
    if (d.directory !== undefined && (typeof d.directory !== 'string' || !DIRECTORY.test(d.directory) || d.directory.split('/').some((s) => s === '.' || s === '..'))) throw new Error(`${at}: \`directory\` is a directory of the repository, such as /api (/ for the root)`);
    if (typeof d.reason !== 'string' || !d.reason.trim()) throw new Error(`${at}: \`reason\` says why this package's majors may merge with no approval`);
    const due = parseDay(d.review_by);
    if (!due) throw new Error(`${at}: \`review_by\` is not a YYYY-MM-DD date`);
    if (due > latest) throw new Error(`${at}: \`review_by\` ${d.review_by} is more than a year ahead (${isoDay(latest)} at the latest): a derogation is looked at again within a year`);
    // The follow-up: an issue of the repository due on the review date. A derogation nobody tracks is forgotten.
    if (!Number.isSafeInteger(d.issue) || d.issue < 1) throw new Error(`${at}: \`issue\` is the number of its follow-up issue, due on ${d.review_by}: a positive whole number`);
    const key = `${d.ecosystem} ${d.dependency} ${dirPrefix(d.directory ?? '/')}`;
    if (seen.has(key)) throw new Error(`${at}: a second derogation for ${plain(d.dependency)} in the same ecosystem and directory`);
    seen.add(key);
    return { ecosystem: d.ecosystem, dependency: d.dependency, prefix: dirPrefix(d.directory ?? '/'), directory: d.directory ?? '/', reason: d.reason, review_by: d.review_by, issue: d.issue };
  });
}

/** The derogations of a checkout: { derogations, today } (none when the file is absent) or { error }. Never throws. */
export function loadMajors(root, today) {
  const file = join(root, MAJORS);
  if (!existsSync(file)) return { derogations: [], today: isoDay(today) };
  try { return { derogations: checkMajors(JSON.parse(readFileSync(file, 'utf8')), today), today: isoDay(today) }; }
  catch (e) { return { error: e instanceof SyntaxError ? `${MAJORS} is not valid JSON` : e.message }; }
}

/**
 * Why a bump touches an Action, null when it does not: a path under .github/, an action.yml or action.yaml anywhere
 * (a composite or local action kept elsewhere, which Dependabot's github_actions ecosystem updates too), or the
 * github_actions ecosystem. An Action runs with the token of every workflow that calls it: its minors and majors
 * always wait for an approval. In the lane, LANE_NEVER already holds an action.yml, a patch's included, before this
 * runs: the test here keeps majorRelease and dependabotVerdict right on their own.
 */
export function actionTouched(paths, ecosystem) {
  if (paths.some((p) => p.startsWith('.github/'))) return 'a path under .github/';
  if (paths.some((p) => /(^|\/)action\.ya?ml$/i.test(p))) return 'an action.yml, which runs with the workflow\'s token';
  if (ecosystem === 'github_actions') return 'an Action, which runs with the workflow\'s token';
  return null;
}

/**
 * What a derogation does for this major: { ok: true, by } when one names the package in the ecosystem of the
 * Dependabot branch, covers every changed path and is not past its review date; { ok: false, why } otherwise. A path
 * under .github/ is never released: an Action runs with the workflow's token.
 */
export function majorRelease(name, paths, majors, ecosystem) {
  if (!majors || majors.error || !Array.isArray(majors.derogations) || !parseDay(majors.today)) return { ok: false, why: `${MAJORS} could not be read${majors?.error ? `: ${majors.error}` : ''}` };
  if (!paths.length) return { ok: false, why: 'no changed path to judge by' };
  // A composite action outside .github/ runs with the workflow's token too, whatever the branch calls the update.
  const action = actionTouched(paths, ecosystem);
  if (action) return { ok: false, why: action };
  if (!ecosystem) return { ok: false, why: 'the branch names no ecosystem (dependabot/<ecosystem>/…)' };
  const named = majors.derogations.filter((d) => d.dependency === name && d.ecosystem === ecosystem);
  if (!named.length) return { ok: false, why: `no derogation for ${ecosystem} in ${MAJORS}` };
  const covering = named.filter((d) => paths.every((p) => p.startsWith(d.prefix)));
  if (!covering.length) {
    const outside = paths.find((p) => named.every((d) => !p.startsWith(d.prefix)));
    return { ok: false, why: `its derogation is for ${named.map((d) => plain(d.directory)).join(', ')}, and ${plain(outside ?? paths[0])} is outside it` };
  }
  const live = covering.find((d) => d.review_by >= majors.today);
  if (!live) return { ok: false, why: `its derogation was due for review on ${covering[0].review_by}` };
  return { ok: true, by: live };
}

/** PL-7: the derogations, as `level<TAB>text` results. fail: malformed. note: a review that is due. */
export function majorsReport(majors, today) {
  if (majors.error) return [{ level: 'fail', text: `PL-7: ${plain(majors.error)}` }];
  const out = [{ level: 'ok', text: majors.derogations.length ? `PL-7: ${majors.derogations.length} Dependabot major derogation(s), each with its ecosystem, reason, follow-up issue and a review date within a year` : `PL-7: no Dependabot major derogation: every major waits for an approval` }];
  for (const d of majors.derogations) if (d.review_by < isoDay(today)) out.push({ level: 'note', text: `PL-7: the derogation of ${plain(d.dependency)} (${plain(d.ecosystem)}, ${plain(d.directory)}) was due for review on ${d.review_by}: its majors wait for an approval until it is looked at again` });
  return out;
}

// ── Pure judgement ──────────────────────────────────────────────────────────

/** A path pattern as GitHub writes them: `*` within a directory, `**` across. */
export function globToRegExp(glob) {
  if (!GLOB.test(glob)) throw new Error(`unsupported path pattern ${JSON.stringify(glob)}`);
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*' && glob[i + 1] === '*') { re += glob[i + 2] === '/' ? '(?:.*/)?' : '.*'; i += glob[i + 2] === '/' ? 2 : 1; }
    else if (ch === '*') re += '[^/]*';
    else re += ch.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

/** Whether a signal is expected on this pull request: its author, and the paths it runs for. */
export function signalApplies(signal, { author, files }) {
  if (signal.exceptAuthors.includes(author)) return false;
  if (!signal.when) return true;
  const res = signal.when.map(globToRegExp);
  return files.some((f) => res.some((re) => re.test(f)));
}

/** Whether a workflow run judged this head: run on the head itself, or (by title) named after it by the default branch's file. */
export function runIsFor(run, signal, head, repo, number) {
  if ((run.path ?? '').replace(/@.*$/, '') !== signal.path) return false;
  if (signal.by === 'title') return run.event === 'workflow_run' && run.head_repository?.full_name === repo && new RegExp(`(^|[^0-9a-f])${head}([^0-9a-f]|$)`).test(run.display_title ?? '');
  if (run.event !== 'pull_request' || run.head_sha !== head || run.head_repository?.full_name !== repo) return false;
  // A run GitHub does not tie to this pull request is not its. (A head shared with another pull request is held
  // before any run is judged: GitHub lists every pull request with that head on each run.)
  return (run.pull_requests ?? []).some((p) => p.number === number);
}

/**
 * The verdict of one signal from its runs on the head: the last run counts (run_number, then run_attempt).
 * green: success. pending: none yet, or the last still running. blocked: the last cancelled, with nothing after it.
 * red: anything else — skipped included, which a required check would count as passed.
 */
export function judgeSignal(runs) {
  if (!runs.length) return { verdict: 'pending', why: 'no run yet' };
  const last = [...runs].sort((a, b) => (b.run_number - a.run_number) || ((b.run_attempt ?? 1) - (a.run_attempt ?? 1)))[0];
  const link = last.html_url ?? '';
  if (last.status !== 'completed') return { verdict: 'pending', why: `running ${link}` };
  if (last.conclusion === 'success') return { verdict: 'green', why: link };
  if (last.conclusion === 'cancelled') return { verdict: 'blocked', why: `cancelled, nothing after it: re-run it ${link}` };
  return { verdict: 'red', why: `${last.conclusion} ${link}` };
}

/**
 * The approval that lets this head merge, or why there is none. reviews: as the API lists them (oldest first);
 * roles: login → role read from the API; authors: logins of the pull request's author and its commits' authors.
 * Each person's last approving or blocking review counts; only one on the head itself approves.
 */
export function approvalOf({ reviews, head, roles, authors }) {
  const last = new Map();
  for (const r of reviews) {
    if (!['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(r.state)) continue;
    if (!r.user?.login) continue;
    last.set(r.user.login, r);
  }
  let by = null;
  for (const [login, r] of last) {
    const admin = roles.get(login) === 'admin' && r.user.type === 'User';
    if (!admin) continue;
    // Changes requested by an admin hold the unattended lane too.
    if (r.state === 'CHANGES_REQUESTED') return { ok: false, held: true, why: `${login} requested changes` };
    if (r.state === 'APPROVED' && r.commit_id === head && !authors.has(login)) by ??= login;
  }
  return by ? { ok: true, by } : { ok: false, why: 'no approval by a repository admin on this head, other than its authors' };
}

// ── The unattended lane ─────────────────────────────────────────────────────
// A merge with no approval: a Dependabot patch or minor (a major only when scripts/dependabot-majors.json releases
// it), or a pull request whose every file matches unattended.paths. Off until the project turns it
// on in scripts/pr-lifecycle.config.mjs. Ported from the gate of the auto-merge module, which this one replaced.

// What the gate runs or reads, and the instructions every session loads: never merged without an approval. The kit
// copies it into the weekly digest and the rework hold (its tests hold the copies equal), read as grep -iE reads it.
// It still names auto-merge.yml and auto-merge-paths.txt: a project carried over may keep them until it deletes them.
export const GATE_RE = '(^|/)\\.claude(/|$)|(^|/)\\.agents(/|$)|(^|/)(claude(\\.local)?|agents)\\.md$|^\\.githooks(/|$)|(^|/)\\.mcp\\.json$|(^|/)\\.claude\\.json$|(^|/)\\.ripgreprc$|(^|/)\\.gitmodules$|(^|/)\\.husky(/|$)|^\\.github/workflows/(auto-merge|claude[^/]*)\\.ya?ml$|^(\\.github/)?zizmor\\.ya?ml$|^\\.gitleaks(\\.toml|\\.json|ignore)$|(^|/)\\.npmrc$|(^|/)openspec($|/config\\.ya?ml$|/schemas(/|$))|^scripts/guards\\.d/|^scripts/(security-checks\\.sh|fetch-pinned-release\\.sh|plugin-pins(\\.test)?\\.mjs|reviewed-plugins\\.json|auto-merge-paths\\.txt|weekly-digest(\\.test|\\.config)?\\.mjs|audit-gate(\\.test)?\\.mjs|audit-allowlist\\.json|dependency-freezes(\\.test)?\\.mjs|dependency-freezes\\.json|dependabot-majors\\.json|parallel-sessions\\.sh|eco-design-audit(\\.test)?\\.mjs|eco-design\\.config\\.json|pr-lifecycle(\\.test|\\.config)?\\.mjs)$|^security_review[^/]*\\.md$|^docs/conventions/';
// Never in the lane either, whatever the project's patterns: this workflow and its relay, who reviews what, what
// Dependabot is allowed to do, and an action.yml anywhere (it runs with the token of every workflow that calls it).
export const LANE_NEVER = /^\.github\/(workflows\/pr-lifecycle[^/]*\.ya?ml|CODEOWNERS|dependabot\.ya?ml)$|^(docs\/)?CODEOWNERS$|^openspec\/|(^|\/)action\.ya?ml$/i;
export const DEPENDABOT = 'dependabot[bot]';
// Who commits a Dependabot commit, as the API names them: GitHub's web-flow, or the bot itself.
const COMMITTERS = ['web-flow', DEPENDABOT];
// The compare API lists 300 files at most: a listing that long may be cut short.
const COMPARE_FILES = 300;

/**
 * patch | minor | major (a different major; below 1.0 a different minor, below 0.1 a different patch: breaking by
 * semver) | prerelease (the new version carries a suffix the old one does not) | bad (not a whole version: a SHA, a
 * digest, an empty field).
 */
export function bumpLevel(from, to) {
  const re = /^v?([0-9]+)(\.([0-9]+))?(\.([0-9]+))?(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;
  const f = re.exec(from ?? ''); const t = re.exec(to ?? '');
  if (!f || !t) return 'bad';
  const [fa, fb, fc, fp] = [f[1], f[3] ?? '0', f[5] ?? '0', f[6] ?? ''];
  const [ta, tb, tc, tp] = [t[1], t[3] ?? '0', t[5] ?? '0', t[6] ?? ''];
  if (tp && tp !== fp) return 'prerelease';
  if (fa !== ta) return 'major';
  if (fa === '0' && fb !== tb) return 'major';
  if (fa === '0' && fb === '0' && fc !== tc) return 'major';
  if (fb !== tb) return 'minor';
  return 'patch';
}

/**
 * Whether a Dependabot pull request may merge with no approval, from its commit messages and changed paths:
 * 'merge', or 'hold: <reason>'. Each entry of the updated-dependencies trailer is paired, by name, with its
 * "from A to B" line; a move to a pre-release, an unreadable version, a GitHub Action minor (it runs with the
 * workflow's token) or an entry without its pair holds. A major (trailer or pair), direct or indirect, holds unless
 * a derogation of scripts/dependabot-majors.json releases it (majorRelease); majors: what loadMajors returned;
 * ecosystem: that of the Dependabot branch (ecosystemOf).
 */
export function dependabotVerdict(msgs, paths, majors, ecosystem) {
  const entries = [];
  let inTrailer = false; let cur = null;
  const flush = () => { if (cur && cur.name) entries.push(cur); cur = null; };
  for (const line of String(msgs ?? '').split('\n')) {
    if (line === 'updated-dependencies:') { inTrailer = true; continue; }
    if (line === '...') { inTrailer = false; flush(); continue; }
    if (!inTrailer) continue;
    if (line.startsWith('- ')) { flush(); cur = { name: '', type: '-', update: '-' }; }
    let m;
    if (cur && (m = /^- dependency-name: (\S+)/.exec(line))) cur.name = m[1].replaceAll('"', '');
    else if (cur && (m = /^ {2}dependency-type: (\S+)/.exec(line))) cur.type = m[1];
    else if (cur && (m = /^ {2}update-type: (\S+)/.exec(line))) cur.update = m[1];
  }
  flush();
  // A major, whether the trailer or the pair says so, needs its derogation.
  for (const e of entries) {
    if (e.update !== 'version-update:semver-major') continue;
    const r = majorRelease(e.name, paths, majors, ecosystem);
    if (!r.ok) return `hold: the trailer says semver-major for ${e.name}: ${r.why}`;
  }
  const pairs = [];
  for (const raw of String(msgs ?? '').split('\n')) {
    if (!/^(Bumps|Updates) /.test(raw)) continue;
    const line = raw.replace(/\.$/, '');
    const m = /^Bumps \[([^\]]+)\]\([^)]*\) from ([^ ]+) to ([^ ]+)$/.exec(line)
      ?? /^Bumps ([^ [\]]+) from ([^ ]+) to ([^ ]+)$/.exec(line)
      ?? /^Updates `([^`]+)` from ([^ ]+) to ([^ ]+)$/.exec(line);
    if (m) pairs.push({ name: m[1], from: m[2], to: m[3] });
  }
  const names = [...new Set(entries.map((e) => e.name))].sort();
  const paired = [...new Set(pairs.map((p) => p.name))].sort();
  if (!names.length || names.join('\n') !== paired.join('\n')) return 'hold: the version pairs do not match the trailer entries';
  for (const { name, from, to } of pairs) {
    const level = bumpLevel(from, to);
    if (level === 'patch') continue;
    if (level === 'minor') {
      // The same test as a major's: an action.yml outside .github/, or a github_actions branch, holds too.
      const action = actionTouched(paths, ecosystem);
      if (action) return `hold: minor bump of ${name}: ${action}`;
      continue;
    }
    if (level === 'major') {
      const r = majorRelease(name, paths, majors, ecosystem);
      if (!r.ok) return `hold: major bump of ${name}: ${from} -> ${to}: ${r.why}`;
      continue;
    }
    return `hold: ${level} bump of ${name}: ${from} -> ${to}`;
  }
  return 'merge';
}

/** The paths of a compare listing, a rename's old path included: a rename out of a held path is still seen. */
const pathsOf = (files) => files.flatMap((f) => [f.filename, f.previous_filename].filter(Boolean));

/** The paths no unattended merge may touch: the gate's, the project's own (PROJECT_GATE_RE: every path when unusable), and LANE_NEVER. */
export function heldPaths(paths, env) {
  const gate = new RegExp(GATE_RE, 'i');
  return paths.filter((p) => gate.test(p) || !env.projectGate || env.projectGate.test(p) || LANE_NEVER.test(p));
}

/**
 * Whether this pull request may merge with no approval. range: the compare listing from the default branch's tip to
 * the head (what the merge brings in, not what the pull request shows), as { files, commits, total, mergeBase }.
 */
export function laneOf({ unattended, pr, range, env }) {
  const no = (why) => ({ ok: false, why });
  if (!unattended.dependabot && !unattended.paths.length) return no('no unattended lane is set');
  if (range.files.length >= COMPARE_FILES || range.files.length !== pr.changed_files) return no(`${range.files.length} file(s) listed from the tip, ${pr.changed_files} on the pull request: not judged unattended`);
  if (!SHA.test(range.mergeBase ?? '')) return no('the range from the tip came back without its merge base');
  const paths = pathsOf(range.files);
  const held = heldPaths(paths, env);
  if (held.length) return no(`touches ${held[0]}, never merged without an approval`);
  if (pr.user?.login === DEPENDABOT) {
    if (!unattended.dependabot) return no('the Dependabot lane is off');
    // Every commit Dependabot's: a commit pushed onto its branch would ride the lane unreviewed.
    if (range.total !== range.commits.length) return no('Dependabot: commit list incomplete');
    if (range.commits.some((c) => c.author?.login !== DEPENDABOT)) return no('Dependabot: a commit another author wrote');
    // The author is read from an e-mail anyone can write. A commit Dependabot made is signed by GitHub, which also
    // commits it: anything else is someone writing in Dependabot's name.
    if (range.commits.some((c) => c.commit?.verification?.verified !== true || !COMMITTERS.includes(c.committer?.login))) return no('Dependabot: a commit not signed and committed by GitHub for Dependabot');
    const verdict = dependabotVerdict(range.commits.map((c) => c.commit?.message ?? '').join('\n'), paths, env.majors, ecosystemOf(pr.head?.ref));
    return verdict === 'merge' ? { ok: true, kind: 'dependabot', why: 'a Dependabot bump the lane takes' } : no(`Dependabot: ${verdict.replace(/^hold: /, '')}`);
  }
  if (!unattended.paths.length) return no('no unattended path is set');
  if (CLAUDE_HEAD.test(pr.head.ref)) return no(`${pr.head.ref} is a branch a CI Claude session wrote`);
  const res = unattended.paths.map(globToRegExp);
  const outside = paths.find((p) => p.startsWith('.github/') || !res.some((re) => re.test(p)));
  if (outside !== undefined) return no(`${outside} is outside unattended.paths`);
  return { ok: true, kind: 'paths', why: 'every file is in unattended.paths' };
}

/** What a merge by the lane wrote, judged again: the problems found, none when it holds. */
export function checkWritten({ files, kind, unattended, env }) {
  if (files.length >= COMPARE_FILES) return [`${files.length} files changed: the listing may be cut short`];
  const paths = pathsOf(files);
  const problems = heldPaths(paths, env).map((p) => `${p} is never merged without an approval`);
  if (kind === 'paths') {
    const res = unattended.paths.map(globToRegExp);
    for (const p of paths) if (p.startsWith('.github/') || !res.some((re) => re.test(p))) problems.push(`${p} is outside unattended.paths`);
  }
  return problems;
}

/**
 * What a pass does, from what it read. Steps: 'ready' (lift the draft), 'merge'. A pass that lifts a draft an
 * admin already approved merges it too: nothing else would start a pass after the lift.
 */
export function decide({ pr, repo, defaultBranch, declared, verdicts, approval, lane = { ok: false, why: '' }, otherReady, manualHeld, method, queue }) {
  const stop = (state, why) => ({ state, steps: [], why });
  if (pr.state !== 'open') return stop('closed', `#${pr.number} is ${pr.merged ? 'merged' : 'closed'}`);
  if (pr.base.ref !== defaultBranch) return stop('other-base', `#${pr.number} goes into ${pr.base.ref}, not ${defaultBranch}`);
  if (pr.head.repo?.full_name !== repo) return stop('fork', `#${pr.number} comes from another repository`);
  if (pr.labels.some((l) => l.name === HOLD_LABEL)) return stop('at-work', `#${pr.number} carries ${HOLD_LABEL}: a session is at work on it`);
  if (!declared) return stop('no-signal', 'scripts/pr-lifecycle.config.mjs declares no signal: nothing is lifted or merged');
  const by = (v) => verdicts.filter((x) => x.verdict === v);
  if (by('red').length) return stop('red', by('red').map((x) => `${x.path}: ${x.why}`).join('; '));
  if (by('blocked').length) return stop('blocked', by('blocked').map((x) => `${x.path}: ${x.why}`).join('; '));
  if (by('pending').length) return stop('submitted', by('pending').map((x) => `${x.path}: ${x.why}`).join('; '));
  const steps = [];
  const claude = CLAUDE_HEAD.test(pr.head.ref);
  if (pr.draft) {
    if (claude) return stop('claude-branch', `#${pr.number} comes from ${pr.head.ref}, a branch a CI Claude session wrote: a person lifts its draft`);
    if (queue && otherReady) return stop('queued', `#${pr.number} is green and waits: #${otherReady} is ready`);
    steps.push('ready');
  }
  if (method === 'off') return { state: 'ready', steps, why: 'MERGE_METHOD is off: a person merges' };
  if (manualHeld) return { state: 'ready', steps, why: `#${pr.number} touches ${manualHeld}, merged by hand here (MANUAL_MERGE_RE)` };
  if (approval.ok) return { state: 'merging', steps: [...steps, 'merge'], why: `approved by ${approval.by}` };
  // No approval: the unattended lane, unless an admin requested changes. Never on no signal (every one filtered
  // out by its paths or authors: nothing ran), nor with a rebase, whose last commit alone the check after it reads.
  const ran = verdicts.some((v) => v.verdict === 'green');
  if (lane.ok && !ran) return { state: 'ready', steps, why: `${approval.why}; no signal ran on this pull request, so the lane does not take it` };
  if (lane.ok && method === 'rebase') return { state: 'ready', steps, why: `${approval.why}; the lane does not merge with rebase` };
  if (!approval.held && lane.ok) return { state: 'merging', steps: [...steps, 'merge'], unattended: true, why: `unattended: ${lane.why}` };
  return { state: 'ready', steps, why: lane.why ? `${approval.why}; ${lane.why}` : approval.why };
}

// ── The API ─────────────────────────────────────────────────────────────────

// Every call this script makes that changes something. The self-test (PL-3) holds this list, and the script makes
// no write that is not one of these.
export const WRITES = Object.freeze({
  ready: 'POST /graphql markPullRequestReadyForReview',
  merge: 'PUT /repos/{repo}/pulls/{n}/merge',
  deleteBranch: 'DELETE /repos/{repo}/git/refs/heads/{ref}',
  comment: 'POST /repos/{repo}/issues/{n}/comments',
  closeIssue: 'PATCH /repos/{repo}/issues/{n}',
  openIssue: 'POST /repos/{repo}/issues',
  dispatch: 'POST /repos/{repo}/actions/workflows/{file}/dispatches',
});

export function makeApi({ token, repo, fetch = globalThis.fetch }) {
  const call = async (method, path, body) => {
    const res = await fetch(`https://api.github.com${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'pr-lifecycle', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: res.status, data };
  };
  const get = async (path) => {
    const r = await call('GET', path);
    if (r.status !== 200) throw new Error(`GET ${path}: HTTP ${r.status}`);
    return r.data;
  };
  const r = `/repos/${repo}`;
  return {
    repo,
    get,
    // reads
    repository: () => get(r),
    pull: (n) => get(`${r}/pulls/${n}`),
    pullsForCommit: (sha) => get(`${r}/commits/${sha}/pulls?per_page=${PAGE}`),
    openPulls: () => get(`${r}/pulls?state=open&per_page=${PAGE}`),
    files: (n) => get(`${r}/pulls/${n}/files?per_page=${PAGE}`),
    commits: (n) => get(`${r}/pulls/${n}/commits?per_page=${PAGE}`),
    reviews: (n) => get(`${r}/pulls/${n}/reviews?per_page=${PAGE}`),
    role: async (login) => {
      const res = await call('GET', `${r}/collaborators/${encodeURIComponent(login)}/permission`);
      if (res.status === 404) return null; // not a collaborator: no role
      if (res.status !== 200) throw new Error(`GET the role of ${login}: HTTP ${res.status}`);
      return res.data?.role_name ?? null;
    },
    compare: (base, head) => get(`${r}/compare/${base}...${head}`),
    commit: (sha) => get(`${r}/git/commits/${sha}`),
    runs: (file, query) => get(`${r}/actions/workflows/${encodeURIComponent(file)}/runs?per_page=${PAGE}&${query}`),
    branch: async (ref) => {
      const res = await call('GET', `${r}/branches/${encodeURIComponent(ref)}`);
      if (res.status === 404) return null; // already deleted
      if (res.status !== 200) throw new Error(`GET the branch ${ref}: HTTP ${res.status}`);
      return res.data;
    },
    ref: async (ref) => (await get(`${r}/git/ref/heads/${ref}`)).object?.sha ?? null,
    openIssues: (label) => get(`${r}/issues?state=open&labels=${encodeURIComponent(label)}&per_page=${PAGE}`),
    linkedIssues: async (n) => {
      const [owner, name] = repo.split('/');
      const q = 'query($owner: String!, $name: String!, $n: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $n) { closingIssuesReferences(first: 20) { nodes { number state repository { nameWithOwner } } } } } }';
      const res = await call('POST', '/graphql', { query: q, variables: { owner, name, n } });
      if (res.status !== 200 || res.data?.errors) throw new Error(`the issues #${n} closes could not be read`);
      return res.data.data.repository.pullRequest.closingIssuesReferences.nodes;
    },
    // writes: one per entry of WRITES
    ready: async (nodeId) => {
      const res = await call('POST', '/graphql', { query: 'mutation($id: ID!) { markPullRequestReadyForReview(input: {pullRequestId: $id}) { clientMutationId } }', variables: { id: nodeId } });
      return res.status === 200 && !res.data?.errors;
    },
    merge: (n, sha, method) => call('PUT', `${r}/pulls/${n}/merge`, { sha, merge_method: method }),
    deleteBranch: (ref) => call('DELETE', `${r}/git/refs/heads/${ref}`),
    comment: (n, body) => call('POST', `${r}/issues/${n}/comments`, { body }),
    closeIssue: (n) => call('PATCH', `${r}/issues/${n}`, { state: 'closed', state_reason: 'completed' }),
    openIssue: (issue) => call('POST', `${r}/issues`, issue),
    dispatch: (file, ref, inputs) => call('POST', `${r}/actions/workflows/${encodeURIComponent(file)}/dispatches`, { ref, ...(inputs ? { inputs } : {}) }),
  };
}

// ── A pass on a pull request ────────────────────────────────────────────────

// One page, whole: 100 entries or more could hide one, so they fail closed. `capped`: only the first entries matter.
const list = (data, what, { capped = false } = {}) => {
  if (!Array.isArray(data)) throw new Error(`${what}: the API did not answer a list`);
  if (!capped && data.length >= PAGE) throw new Error(`${what}: ${PAGE} or more, more than one page reads`);
  return data;
};
// Text written by others, printed on one line: no workflow command can ride on it.
const plain = (s) => String(s ?? '').replace(/[\r\n\t]+/g, ' ').replace(/::/g, ': :');

/** The pull request a triggering run names: by number when GitHub gives one, else by its head (or its title, for a run named after a head). */
export async function findPull({ api, event, defaultBranch }) {
  const run = event.workflow_run;
  const repo = api.repo;
  if (!run) throw new Error('no workflow_run in the event');
  if (run.head_repository?.full_name !== repo) return { none: 'the run comes from another repository' };
  let sha = run.head_sha;
  if (run.event === 'workflow_run') {
    const m = /(?:^|[^0-9a-f])([0-9a-f]{40})(?:[^0-9a-f]|$)/.exec(run.display_title ?? '');
    if (!m) return { none: 'the run names no commit' };
    sha = m[1];
  }
  if (!SHA.test(sha ?? '')) return { none: 'no commit could be read from the run' };
  const found = list(await api.pullsForCommit(sha), 'pull requests of the commit')
    .filter((p) => p.state === 'open' && p.head.sha === sha && p.base.ref === defaultBranch && p.head.repo?.full_name === repo);
  if (found.length !== 1) return { none: `${found.length} open pull requests into ${defaultBranch} have head ${sha.slice(0, 7)}` };
  return { number: found[0].number };
}

/** The approval that merges, read fresh: the role is read only for those whose last review decides. */
async function readApproval({ api, number, head, authors }) {
  const reviews = list(await api.reviews(number), `#${number} reviews`);
  const last = new Map();
  for (const r of reviews) if (r.user?.login && ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(r.state)) last.set(r.user.login, r.state);
  const roles = new Map();
  for (const [login, state] of last) if (state !== 'DISMISSED') roles.set(login, await api.role(login));
  return approvalOf({ reviews, head, roles, authors });
}

/** The unattended lane, judged on what the merge would bring in: the range from the default branch's tip to the head. */
async function readLane({ api, pr, config, env, defaultBranch }) {
  const u = config.unattended;
  if (!u.dependabot && !u.paths.length) return { ok: false, why: '' };
  const tip = await api.ref(defaultBranch);
  if (!SHA.test(tip ?? '')) throw new Error(`the tip of ${defaultBranch} could not be read`);
  const c = await api.compare(tip, pr.head.sha);
  if (!Array.isArray(c?.files) || !Array.isArray(c?.commits) || !Number.isInteger(c?.total_commits)) throw new Error(`#${pr.number}: the range from the tip of ${defaultBranch} could not be read`);
  const range = { files: c.files, commits: c.commits, total: c.total_commits, mergeBase: c.merge_base_commit?.sha };
  return laneOf({ unattended: u, pr, range, env });
}

/** Everything a decision needs, read fresh. */
export async function gatherPull({ api, number, config, env, defaultBranch }) {
  const pr = await api.pull(number);
  const repo = api.repo;
  const head = pr.head.sha;
  if (!SHA.test(head)) throw new Error(`#${number}: no head commit`);
  const files = list(await api.files(number), `#${number} files`).flatMap((f) => [f.filename, f.previous_filename].filter(Boolean));
  if (pr.changed_files > files.length) throw new Error(`#${number}: ${pr.changed_files} files changed, ${files.length} listed`);
  const author = pr.user?.login ?? '';
  const commits = list(await api.commits(number), `#${number} commits`);
  if (pr.commits > commits.length) throw new Error(`#${number}: ${pr.commits} commits, ${commits.length} listed`);
  const authors = new Set([author, ...commits.flatMap((c) => [c.author?.login, c.committer?.login === 'web-flow' ? null : c.committer?.login]).filter(Boolean)]);
  const verdicts = [];
  const sharing = list(await api.pullsForCommit(head), 'pull requests of the head').filter((p) => p.number !== pr.number && p.state === 'open' && p.head?.sha === head);
  if (sharing.length) verdicts.push({ path: '(head)', verdict: 'blocked', why: `#${sharing.map((p) => p.number).join(', #')} has the same head, and a run cannot tell them apart: a person lifts and merges it` });
  for (const signal of config.signals) {
    if (!signalApplies(signal, { author, files })) continue;
    let query = `event=pull_request&head_sha=${head}`;
    if (signal.by === 'title') {
      // A run named after the head starts after the head was pushed: the runs since its commit, on one page.
      const date = commits.find((c) => c.sha === head)?.commit?.committer?.date;
      if (!/^\d{4}-\d{2}-\d{2}T[0-9:]{8}Z$/.test(date ?? '')) throw new Error(`#${number}: the date of its head commit could not be read`);
      // A day's margin: a committer date is the committer's clock. The full commit in the run name binds the run.
      const since = new Date(Date.parse(date) - 86400000).toISOString().replace(/\.\d{3}Z$/, 'Z');
      query = `event=workflow_run&created=${encodeURIComponent(`>=${since}`)}`;
    }
    const data = await api.runs(basename(signal.path), query);
    const runs = list(data?.workflow_runs, `runs of ${signal.path}`).filter((run) => runIsFor(run, signal, head, repo, number));
    verdicts.push({ path: signal.path, ...judgeSignal(runs) });
  }
  const approval = await readApproval({ api, number, head, authors });
  // A lane that cannot be read is no lane: the pass goes on, and the draft is still lifted for an approval.
  const lane = approval.ok || approval.held ? { ok: false, why: '' } : await readLane({ api, pr, config, env, defaultBranch }).catch((e) => ({ ok: false, why: `the lane could not be judged: ${e.message}` }));
  const manualHeld = files.find((f) => env.manual.test(f)) ?? null;
  let otherReady = null;
  if (config.queue && pr.draft) {
    const open = list(await api.openPulls(), 'open pull requests');
    otherReady = open.find((p) => p.number !== pr.number && !p.draft && p.base.ref === defaultBranch && p.head.repo?.full_name === repo)?.number ?? null;
  }
  return { pr, verdicts, approval, lane, authors, manualHeld, otherReady };
}

async function deleteBranch({ api, pr, defaultBranch, log }) {
  const ref = pr.head.ref;
  if (!(await api.repository()).delete_branch_on_merge) return log(`${ref} kept: the repository does not delete merged branches`);
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(ref) || ref.includes('..') || ref === defaultBranch) return log(`${plain(ref)} kept: not a plain branch name, or the default branch`);
  const open = list(await api.openPulls(), 'open pull requests');
  if (open.some((p) => p.head.ref === ref || p.base.ref === ref)) return log(`${ref} kept: an open pull request uses it`);
  const branch = await api.branch(ref);
  if (branch === null) return log(`${ref}: already deleted`);
  if (branch.protected !== false) return log(`${ref} kept: protected`);
  if ((await api.ref(ref)) !== pr.head.sha) return log(`${ref} kept: it moved since #${pr.number} was merged`);
  const res = await api.deleteBranch(ref);
  log(res.status === 204 ? `deleted ${ref}` : `::warning::could not delete ${ref} (HTTP ${res.status}): delete it by hand`);
}

async function closeLinked({ api, pr, log }) {
  let issues;
  try { issues = await api.linkedIssues(pr.number); } catch (e) { return log(`::warning::${e.message}: close them by hand`); }
  for (const i of issues) {
    if (i.state !== 'OPEN' || i.repository?.nameWithOwner !== api.repo) continue;
    await api.comment(i.number, `Closed by #${pr.number}, merged by pr-lifecycle (a merge by the workflow token does not close the issues it names).`);
    const res = await api.closeIssue(i.number);
    log(res.status === 200 ? `closed #${i.number}` : `::warning::could not close #${i.number} (HTTP ${res.status})`);
  }
}

/** What a merge by the lane wrote, listed against its first parent (the tip it landed on) and judged again. */
async function writtenBy({ api, merged, kind, config, env, sleep }) {
  // A commit just written can take a moment to be readable: three reads, five and ten seconds apart.
  const retry = async (read) => {
    for (const delay of [0, 5000, 10000]) {
      await sleep(delay);
      try { const v = await read(); if (v) return v; } catch { /* read again */ }
    }
    return null;
  };
  const parent = await retry(async () => { const p = (await api.commit(merged))?.parents?.[0]?.sha; return SHA.test(p ?? '') ? p : null; });
  if (!parent) return [`could not be read (${merged.slice(0, 7)})`];
  const files = await retry(async () => { const c = await api.compare(parent, merged); return Array.isArray(c?.files) ? c.files : null; });
  if (!files) return ['could not be listed'];
  return checkWritten({ files, kind, unattended: config.unattended, env });
}

/** One pass on one pull request. Returns what it did; `merged` holds the merge commit when it merged. */
export async function passOn({ api, number, config, env, defaultBranch, log, liftOnly = false, onMerged = () => {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const read = await gatherPull({ api, number, config, env, defaultBranch });
  const d = decide({ ...read, repo: api.repo, defaultBranch, declared: config.signals.length, method: liftOnly ? 'off' : env.method, queue: config.queue });
  log(`#${number}: ${d.state} — ${plain(d.why)}`);
  const head = read.pr.head.sha;
  const again = async () => {
    const now = await api.pull(number);
    // Retargeted since the read, it would land where nothing judged it.
    return now.state === 'open' && now.head.sha === head && now.base.ref === defaultBranch && now.head.repo?.full_name === api.repo && !now.labels.some((l) => l.name === HOLD_LABEL) ? now : null;
  };
  let done = { number, state: d.state, lifted: false, merged: null };
  if (d.steps.includes('ready')) {
    if (!(await again())) { log(`#${number}: moved since it was read — its next pass decides`); return done; }
    if (!(await api.ready(read.pr.node_id))) { log(`::warning::#${number}: could not lift the draft — lift it by hand`); return done; }
    log(`#${number}: draft lifted at ${head.slice(0, 7)}`);
    done.lifted = true;
  }
  if (d.steps.includes('merge')) {
    const now = await again();
    if (!now || now.draft) { log(`#${number}: moved since it was read — its next pass decides`); return done; }
    // A review submitted since the read (changes requested, a dismissal) counts: read it again, last thing.
    const approval = await readApproval({ api, number, head, authors: read.authors });
    let lane = null;
    if (!approval.ok) {
      // The lane, judged again on the tip as it is now: a branch landed since can change what the merge writes.
      lane = d.unattended && !approval.held ? await readLane({ api, pr: now, config, env, defaultBranch }).catch((e) => ({ ok: false, why: `the lane could not be judged: ${e.message}` })) : null;
      if (!lane?.ok) { log(`#${number}: ${plain(lane?.why || approval.why)} — not merged`); return done; }
    }
    const res = await api.merge(number, head, env.method);
    let sha = res.data?.sha;
    let answered = true;
    if (res.status !== 200 || !SHA.test(sha ?? '')) {
      // A call can merge and answer an error. Merged by this job's token, it is this pass's merge, and what
      // follows a merge follows it; merged by anyone else, it is not.
      const after = await api.pull(number);
      if (!after.merged) {
        log(`::warning::#${number}: GitHub refused the merge (HTTP ${res.status}: ${plain(res.data?.message)}) — merge it by hand`);
        return { ...done, state: 'blocked' };
      }
      if (after.merged_by?.login !== 'github-actions[bot]') { log(`#${number}: merged by someone else meanwhile`); return done; }
      sha = after.merge_commit_sha;
      if (!SHA.test(sha ?? '')) {
        done.checkFailed = true;
        log(`::error::#${number} was merged by this job, and GitHub names no merge commit: read by hand what it changed`);
        return { ...done, state: 'merged' };
      }
      answered = false;
      log(`#${number}: the merge call answered HTTP ${res.status}, and it merged`);
    }
    log(`#${number}: merged at ${head.slice(0, 7)} as ${sha.slice(0, 7)}`);
    done = { ...done, state: 'merged', merged: sha };
    // A merge by the lane is checked before anything starts after it: a merge that wrote what the lane does not
    // take starts no postMergeDispatch workflow (a deploy among them).
    let clean = true;
    if (lane) {
      const problems = await writtenBy({ api, merged: sha, kind: lane.kind, config, env, sleep });
      if (problems.length) {
        clean = false;
        done.checkFailed = true;
        log(`::error::#${number} was merged with no approval as ${sha.slice(0, 7)}, and what that commit wrote is not what the lane takes: ${plain(problems.slice(0, 5).join('; '))}. Read it and revert what nobody reviewed; nothing was started after the merge.`);
        try {
          const said = await api.comment(number, `Merged with no approval by pr-lifecycle as ${sha}, and what that commit wrote is not what the unattended lane takes: ${problems.slice(0, 5).join('; ')}. Read it and revert what nobody reviewed. No workflow was started after this merge.`);
          if (said.status !== 201) log(`::warning::#${number}: could not comment (HTTP ${said.status})`);
        } catch (e) { log(`::warning::#${number}: could not comment: ${plain(e.message)}`); }
      } else log(`#${number}: what the merge wrote stays within the unattended lane`);
    }
    // A merge seen only after an error answer may be another pass's, whose check held what follows it: only a
    // merge this pass checked itself hands out its commit then.
    if (clean && (answered || lane)) onMerged(sha);
    else if (clean) log(`::warning::#${number}: merged, but the merge call answered an error: start the postMergeDispatch workflows by hand if they did not run`);
    // What follows a merge never undoes it, nor stops the rest: a failure is a warning to finish by hand.
    for (const [what, step] of [['delete the branch', deleteBranch], ['close the issues it names', closeLinked]]) {
      try { await step({ api, pr: read.pr, defaultBranch, log }); } catch (e) { log(`::warning::#${number} merged, but could not ${what}: ${plain(e.message)} — do it by hand`); }
    }
  }
  return done;
}

/** After a merge, with the queue on: lift the oldest green draft that waited. */
async function advanceQueue({ api, config, env, defaultBranch, log }) {
  if (!config.queue) return;
  const open = list(await api.openPulls(), 'open pull requests')
    .filter((p) => p.draft && p.base.ref === defaultBranch && p.head.repo?.full_name === api.repo && !p.labels.some((l) => l.name === HOLD_LABEL))
    .sort((a, b) => a.number - b.number);
  for (const p of open.slice(0, 10)) {
    const r = await passOn({ api, number: p.number, config, env, defaultBranch, log, liftOnly: true });
    if (r.lifted) return;
  }
}

// ── The default branch ──────────────────────────────────────────────────────

/** A run of a postMergeDispatch workflow ended on the default branch: red opens its issue, green closes it. */
export async function onMain({ api, event, config, defaultBranch, owner, log }) {
  const run = event.workflow_run;
  const path = (run?.path ?? '').replace(/@.*$/, '');
  if (!config.postMergeDispatch.some((d) => d.path === path)) return log(`${plain(path)} is not a workflow pr-lifecycle starts after a merge — nothing to do`);
  if (run.head_branch !== defaultBranch || !['push', 'workflow_dispatch'].includes(run.event)) return log('not a run of the default branch — nothing to do');
  // Runs end out of order: only the newest completed run on the default branch speaks for it.
  const newest = list((await api.runs(basename(path), `branch=${encodeURIComponent(defaultBranch)}&status=completed`))?.workflow_runs ?? null, `runs of ${path}`, { capped: true })
    .find((r) => ['push', 'workflow_dispatch'].includes(r.event) && r.head_repository?.full_name === api.repo);
  if (!newest || newest.id !== run.id) return log(`${path}: a newer run (${plain(newest?.html_url)}) speaks for ${defaultBranch} — nothing to do`);
  const title = `${path} is red on ${defaultBranch}`;
  const open = list(await api.openIssues(RED_LABEL), `open ${RED_LABEL} issues`).filter((i) => i.title === title && !i.pull_request);
  const link = run.html_url;
  if (run.conclusion === 'success') {
    for (const i of open) {
      await api.comment(i.number, `Green again: ${link}`);
      await api.closeIssue(i.number);
      log(`closed #${i.number}: ${path} is green`);
    }
    return;
  }
  if (!['failure', 'timed_out', 'startup_failure'].includes(run.conclusion)) return log(`${path} ended ${plain(run.conclusion)} — nothing to do`);
  if (open.length) return log(`${path} is red again; #${open[0].number} is open`);
  const res = await api.openIssue({ title, body: `The last run of ${path} on ${defaultBranch} failed: ${link}\n\nOpened by pr-lifecycle; closed by the next green run.`, labels: [RED_LABEL], ...(owner ? { assignees: [owner] } : {}) });
  log(res.status === 201 ? `opened #${res.data.number}: ${title}` : `::warning::could not open the issue (HTTP ${res.status})`);
}

/** After a merge: start each postMergeDispatch workflow on the default branch. */
export async function dispatchAfterMerge({ api, config, defaultBranch, mergedSha, log }) {
  if (!SHA.test(mergedSha ?? '')) throw new Error('MERGED_SHA is not a commit');
  for (const d of config.postMergeDispatch) {
    const res = await api.dispatch(basename(d.path), defaultBranch, d.input ? { [d.input]: mergedSha } : null);
    log(res.status === 204 ? `started ${d.path} on ${defaultBranch}` : `::warning::could not start ${d.path} (HTTP ${res.status}): run it by hand`);
  }
}

// ── check: the settings against the repository (PL-4) ─────────────────────

/** A workflow's `name:`, quoted or not. */
export function workflowName(yml) {
  const m = /^name:[ \t]*(.*)$/m.exec(yml);
  if (!m) return null;
  const v = m[1].trim();
  if (/^".*"/.test(v)) return /^"([^"]*)"/.exec(v)[1];
  if (/^'.*'/.test(v)) return /^'([^']*)'/.exec(v)[1];
  return v.replace(/\s+#.*$/, '').trim();
}

/** The events a workflow is triggered by: block (`on:` then keys at two spaces), flow (`on: [a, b]`) or one (`on: a`). */
export function triggersOf(yml) {
  const lines = yml.split('\n');
  const at = lines.findIndex((l) => /^(on|"on"|'on'):/.test(l));
  if (at < 0) return [];
  const rest = lines[at].replace(/^[^:]+:/, '').replace(/\s+#.*$/, '').trim();
  if (rest.startsWith('[')) return rest.replace(/[[\]\s]/g, '').split(',').filter(Boolean);
  if (rest) return [rest];
  const out = [];
  for (const l of lines.slice(at + 1)) {
    if (/^\S/.test(l) && !/^#/.test(l)) break;
    const m = /^ {2}([a-z_]+):/.exec(l);
    if (m) out.push(m[1]);
  }
  return out;
}

/** The workflow names pr-lifecycle.yml listens to (its workflow_run trigger). */
export function listenedNames(yml) {
  const m = /\n {2}workflow_run:[^\n]*\n {4}workflows: \[([^\]]*)\]/.exec(yml);
  if (!m) return null;
  return [...m[1].matchAll(/"([^"]*)"/g)].map((x) => x[1]);
}

/** What PL-4 finds wrong; an empty list when the settings and the workflows agree. */
export function checkRepository({ config, workflows }) {
  const problems = [];
  const byPath = new Map(workflows.map((w) => [w.path, w]));
  const self = byPath.get('.github/workflows/pr-lifecycle.yml');
  const listened = self ? listenedNames(self.text) : null;
  if (!listened) problems.push('.github/workflows/pr-lifecycle.yml: its workflow_run trigger lists no workflow names this check can read');
  const heard = (path, what) => {
    const w = byPath.get(path);
    if (!w) return problems.push(`${what} ${path}: no such workflow`);
    const name = workflowName(w.text);
    if (!name) return problems.push(`${what} ${path}: no name: line`);
    if (listened && !listened.includes(name)) problems.push(`${what} ${path}: its name "${name}" is not among the workflows pr-lifecycle.yml listens to — add it with \`update --set EXTRA_SIGNAL_WORKFLOWS=…\``);
    return w;
  };
  for (const s of config.signals) heard(s.path, 'signal');
  for (const d of config.postMergeDispatch) {
    const w = heard(d.path, 'postMergeDispatch');
    if (w?.text && !triggersOf(w.text).includes('workflow_dispatch')) problems.push(`postMergeDispatch ${d.path}: it has no workflow_dispatch trigger, so it cannot be started after a merge`);
  }
  for (const s of config.postMergeSkip) if (!byPath.has(s.path)) problems.push(`postMergeSkip ${s.path}: no such workflow`);
  for (const w of workflows) {
    if (!triggersOf(w.text).includes('push')) continue;
    if (config.postMergeDispatch.some((d) => d.path === w.path) || config.postMergeSkip.some((s) => s.path === w.path)) continue;
    problems.push(`${w.path} runs on push, and a merge by pr-lifecycle starts no push run: list it in postMergeDispatch, or in postMergeSkip with the reason`);
  }
  return problems;
}

/** Every workflow file of the repository, as text. Reads leniently: no workflows directory is no workflow, and each file is judged by checkRepository, which refuses what it cannot read. */
export function readWorkflows(dir = join(ROOT, '.github/workflows')) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort().map((f) => ({ path: `.github/workflows/${f}`, text: readFileSync(join(dir, f), 'utf8') }));
}

// ── Entry point ─────────────────────────────────────────────────────────────

async function main(mode) {
  const now = new Date();
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  // PL-7 reads the derogations alone: a settings file PL-3 refuses does not hide them.
  if (mode === 'majors') {
    const results = majorsReport(loadMajors(ROOT, today), today);
    for (const r of results) console.log(`${r.level}\t${r.text}`);
    process.exit(results.some((r) => r.level === 'fail') ? 1 : 0);
  }
  const { default: raw } = await import('./pr-lifecycle.config.mjs');
  const config = checkConfig(raw);
  const log = (line) => console.log(line);
  if (mode === 'check') {
    const problems = checkRepository({ config, workflows: readWorkflows() });
    for (const p of problems) console.log(p);
    process.exit(problems.length ? 1 : 0);
  }
  const repo = process.env.GITHUB_REPOSITORY ?? '';
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw new Error('GITHUB_REPOSITORY is not owner/name');
  const api = makeApi({ token: process.env.GITHUB_TOKEN, repo });
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const repository = event.repository ?? await api.repository();
  const defaultBranch = repository.default_branch;
  if (mode === 'dispatch') return dispatchAfterMerge({ api, config, defaultBranch, mergedSha: process.env.MERGED_SHA, log });
  if (mode === 'main') return onMain({ api, event, config, defaultBranch, owner: repository.owner?.type === 'User' ? repository.owner.login : null, log });
  if (mode !== 'pass') throw new Error(`unknown mode ${mode}`);
  // Only the pass job renders the merge settings: the dispatch and main jobs never read them.
  // The derogations as the default branch holds them: one that cannot be read releases no major.
  const env = { ...checkEnv(process.env), majors: loadMajors(ROOT, today) };
  let number = null;
  if (process.env.PR) {
    if (!/^[1-9][0-9]{0,9}$/.test(process.env.PR)) throw new Error('PR must be a pull request number');
    number = Number(process.env.PR);
  } else {
    const found = await findPull({ api, event, defaultBranch });
    if (found.none) return log(`nothing to do: ${found.none}`);
    number = found.number;
  }
  // The merge commit goes out as soon as it exists: whatever fails after it, the dispatch job still starts.
  const onMerged = (sha) => { if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `merged_sha=${sha}\n`); };
  const done = await passOn({ api, number, config, env, defaultBranch, log, onMerged });
  // A merge by the lane that wrote what the lane does not take: the run goes red, after everything else.
  if (done.checkFailed) process.exitCode = 1;
  if (done.merged) {
    try { await advanceQueue({ api, config, env, defaultBranch, log }); } catch (e) { log(`::warning::the queue did not move: ${plain(e.message)} — the next pass moves it`); }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv[2]).catch((e) => {
    // Fail closed: nothing was done past the point of the error, and the run says so.
    console.log(`::error::pr-lifecycle: ${plain(e.message)} — nothing more was done`);
    process.exit(1);
  });
}
