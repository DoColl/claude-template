#!/usr/bin/env node
// Weekly digest — everything the automated harness is waiting on the owner for,
// gathered into ONE GitHub issue (label `weekly-digest`, assigned to the repo
// owner so GitHub notifies). Run by .github/workflows/weekly-digest.yml.
// Detail and reasons: docs/conventions/weekly-digest.md.
//
// The harness blocks and detects on its own, but some signals only wait for a
// human (hand merges by design, red PRs, untriaged alerts, scheduled runs that
// failed or never fired, overdue follow-ups). Nothing surfaces them otherwise.
//
// Read-only on the repo except for the digest issue itself. Needs a token with
// contents:read, pull-requests:read, actions:read, issues:write.
//
// Usage: node scripts/weekly-digest.mjs [--dry-run]
//   env GITHUB_TOKEN, GITHUB_REPOSITORY (owner/name), optional GITHUB_STEP_SUMMARY.
//   --dry-run prints the digest and writes nothing to GitHub.
// Project settings (default branch, CI workflow, per-workflow slack) live in
// scripts/weekly-digest.config.mjs, which belongs to the project.

import { readFileSync, readdirSync, appendFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import config from './weekly-digest.config.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const isoDay = (d) => d.toISOString().slice(0, 10);

const DIGEST_LABEL = 'weekly-digest';
const DEADLINE_LABEL = 'deadline';
const STALE_PR_HOURS = 48;
// The label a session puts on a pull request it is still at work on: the
// pull request is the session's, not the owner's — until nothing has moved on
// it for this long, when the label may have been left behind.
const HOLD_LABEL = 'session-active';
const STALE_HOLD_HOURS = 48;
const STALE_ALERT_DAYS = 7;
// A workflow run still queued or running after this long is stuck: GitHub
// does not end it, and a run in a concurrency group holds the next one back.
const STUCK_RUN_MINUTES = 30;
// The issue pr-lifecycle opens while a workflow it starts after a merge is red
// on the default branch.
const RED_LABEL = 'main-red';
const DEADLINE_SOON_DAYS = 7;

// A path pattern of a workflow trigger, in the subset the digest reads: ASCII
// letters and digits, `_ . - @ /`, `*` (within a directory) and `**` (across
// directories). A wider set would need more escaping in patternSource.
const CI_PATTERN = /^[\w.\/*@-]+$/;
const CI_PATTERN_SET = 'ASCII letters and digits, _ . - @ /, * and **';
const CI_PATTERN_WAY_OUT = 'a ?, […] or {…} pattern written as the paths it covers, any other character as *';

/** The project's settings, checked once: a typo must fail the self-test (WD-1), not a scheduled run. */
export function checkConfig(c) {
  const text = (v) => typeof v === 'string' && v.trim() !== '';
  if (!c || typeof c !== 'object') throw new Error('weekly-digest.config.mjs must export an object');
  if (!text(c.defaultBranch)) throw new Error('weekly-digest.config.mjs: defaultBranch must be a branch name');
  if (!text(c.ciWorkflow)) throw new Error('weekly-digest.config.mjs: ciWorkflow must be the `name:` of the CI workflow');
  const ages = c.maxAgeDays ?? {};
  if (typeof ages !== 'object' || Array.isArray(ages) || Object.values(ages).some((n) => !Number.isInteger(n) || n < 1)) {
    throw new Error('weekly-digest.config.mjs: maxAgeDays maps a workflow file name to a whole number of days');
  }
  const also = c.ciAlsoRunsOn;
  if (also !== undefined && !Array.isArray(also)) {
    throw new Error("weekly-digest.config.mjs: ciAlsoRunsOn is a list of the paths CI takes back ('.claude/**', '**/CLAUDE.md')");
  }
  const bad = also === undefined ? -1 : also.findIndex((g) => !text(g) || !CI_PATTERN.test(g));
  if (bad !== -1) {
    throw new Error(`weekly-digest.config.mjs: ciAlsoRunsOn entry ${JSON.stringify(also[bad]) ?? String(also[bad])} is outside what the digest reads (${CI_PATTERN_SET}): list the paths CI takes back, ${CI_PATTERN_WAY_OUT}`);
  }
  return { defaultBranch: c.defaultBranch, ciWorkflow: c.ciWorkflow, maxAgeDays: ages, ...(also === undefined ? {} : { ciAlsoRunsOn: also }) };
}
const SETTINGS = checkConfig(config);
export const DEFAULT_BRANCH = SETTINGS.defaultBranch;
/** The `name:` of the CI workflow; ciWorkflowFile() finds the file the runs API wants. */
export const CI_WORKFLOW = SETTINGS.ciWorkflow;

// How old a scheduled workflow's last scheduled run may get before the digest
// reports it. Every workflow with a `schedule:` is watched (scheduledWorkflows),
// weekly by default; GitHub crons fire hours late or are dropped, hence the slack.
// Workflows that run more often get an entry in the settings' maxAgeDays.
export const DEFAULT_MAX_AGE_DAYS = 9;
export const MAX_AGE_DAYS = SETTINGS.maxAgeDays;
// The digest cannot report on itself: if it stops running, nothing is posted.
// Its absence is the signal (no run of the workflow on its scheduled day).
export const SELF = 'weekly-digest.yml';

// DEFAULT_GATE_RE is used only when auto-merge.yml is not installed
// (loadRules): the paths that Claude Code or git EXECUTE rather than read.
// With auto-merge.yml, its own declaration is read instead, so the digest and
// the merge gate cannot drift. DEFAULT_DOCS_RE is the documentation set a CI
// workflow that still filters its triggers skips (the kit's skeleton no longer
// does: it runs on every pull request).
export const DEFAULT_GATE_RE = '(^|/)\\.claude(/|$)|(^|/)\\.agents(/|$)|(^|/)(claude(\\.local)?|agents)\\.md$|^\\.githooks(/|$)|(^|/)\\.mcp\\.json$|(^|/)\\.claude\\.json$|(^|/)\\.ripgreprc$|(^|/)\\.gitmodules$|(^|/)\\.husky(/|$)|^\\.github/workflows/(auto-merge|claude[^/]*)\\.ya?ml$|^(\\.github/)?zizmor\\.ya?ml$|^\\.gitleaks(\\.toml|\\.json|ignore)$|(^|/)\\.npmrc$|(^|/)openspec($|/config\\.ya?ml$|/schemas(/|$))|^scripts/guards\\.d/|^scripts/(security-checks\\.sh|fetch-pinned-release\\.sh|plugin-pins(\\.test)?\\.mjs|reviewed-plugins\\.json|auto-merge-paths\\.txt|weekly-digest(\\.test|\\.config)?\\.mjs|audit-gate(\\.test)?\\.mjs|audit-allowlist\\.json|dependency-freezes(\\.test)?\\.mjs|dependency-freezes\\.json|parallel-sessions\\.sh|eco-design-audit(\\.test)?\\.mjs|eco-design\\.config\\.json|pr-lifecycle(\\.test|\\.config)?\\.mjs)$|^security_review[^/]*\\.md$|^docs/conventions/';
export const DEFAULT_DOCS_RE = '(\\.md$|^docs/|^LICENSE$|^\\.gitignore$)';

/**
 * What auto-merge.yml never merges unattended (the AM-1 source of truth):
 * CLAUDE_GATE_RE, the kit's list, joined with PROJECT_GATE_RE, the project's
 * additions, when the workflow declares one.
 */
export function readGateRe(autoMergeYml) {
  const m = declaration(autoMergeYml, 'CLAUDE_GATE_RE');
  if (m === null) throw new Error('CLAUDE_GATE_RE not found in auto-merge.yml');
  const own = declaration(autoMergeYml, 'PROJECT_GATE_RE');
  return new RegExp(own !== null ? `(?:${m})|(?:${own})` : m, 'i');
}

/**
 * The value of a workflow-level `env:` entry of auto-merge.yml, written
 * `  NAME: '<pattern>'`, or null when no line declares NAME. A line that
 * declares it any other way (other quotes, another indentation, twice) throws
 * with its line number: a pattern the digest skipped would drop paths from it.
 */
export function declaration(yml, name) {
  const lines = yml.split(/\r?\n/);
  const keys = lines.flatMap((l, i) => (new RegExp(`^\\s*["']?${name}["']?\\s*:`).test(l) ? [i] : []));
  if (!keys.length) return null;
  const at = keys.find((i) => !new RegExp(`^ {2}${name}: '(.*)'$`).test(lines[i]));
  if (keys.length > 1 || at !== undefined) {
    throw new Error(`auto-merge.yml line ${(at ?? keys[1]) + 1}: ${name} declared another way than \`  ${name}: '<pattern>'\` once, which the digest does not read`);
  }
  return lines[keys[0]].match(new RegExp(`^ {2}${name}: '(.*)'$`))[1];
}

/**
 * The tests auto-merge.yml will not let a pull request weaken (TEST_HOLD_RE,
 * AM-8), or null: an auto-merge.yml installed before that pattern existed has
 * none, and `^$`, the shipped value, matches no path. A declaration written
 * another way throws (declaration).
 */
export function readTestRe(autoMergeYml) {
  const m = declaration(autoMergeYml, 'TEST_HOLD_RE');
  return m !== null && m !== '^$' ? new RegExp(m, 'i') : null;
}

/**
 * What pr-lifecycle.yml merges, from the two values its pass step renders:
 * { method, manualRe }. Reads leniently: a value written another way is
 * unread (null), and the digest then gives the reason that holds whatever it
 * is; PL-1 and PL-3 refuse a broken copy of that workflow.
 */
export function readLifecycle(yml) {
  const method = /^ {10}MERGE_METHOD: (off|merge|squash|rebase)$/m.exec(yml)?.[1] ?? null;
  const src = /^ {10}MANUAL_MERGE_RE: '(.*)'$/m.exec(yml)?.[1];
  let manualRe = null;
  try { manualRe = src !== undefined && src !== '^$' ? new RegExp(src, 'i') : null; } catch { manualRe = null; }
  return { method, manualRe };
}

/**
 * { gateRe, docsRe, testRe, autoMerge, lifecycle }: read from auto-merge.yml
 * when that workflow is installed (and it throws if the file lost a
 * declaration), built-in otherwise. `lifecycle`: what pr-lifecycle.yml, when
 * installed, merges (readLifecycle); null without it.
 */
export function loadRules(dir = join(ROOT, '.github/workflows')) {
  const file = join(dir, 'auto-merge.yml');
  const lc = join(dir, 'pr-lifecycle.yml');
  const lifecycle = existsSync(lc) ? readLifecycle(readFileSync(lc, 'utf8')) : null;
  if (!existsSync(file)) return { gateRe: new RegExp(DEFAULT_GATE_RE, 'i'), docsRe: new RegExp(DEFAULT_DOCS_RE), testRe: null, autoMerge: false, lifecycle };
  const yml = readFileSync(file, 'utf8');
  return { gateRe: readGateRe(yml), docsRe: new RegExp(DEFAULT_DOCS_RE), testRe: readTestRe(yml), autoMerge: true, lifecycle };
}

/** One path pattern of a workflow trigger as a regular expression source. */
function patternSource(glob) {
  if (!CI_PATTERN.test(glob)) {
    throw new Error(`the CI workflow's path pattern '${glob}' is outside what the digest reads (${CI_PATTERN_SET}): list the paths it takes back in ciAlsoRunsOn (weekly-digest.config.mjs), ${CI_PATTERN_WAY_OUT}`);
  }
  return glob.replace(/\./g, '\\.').replace(/\*\*\/|\*\*|\*/g, (m) => (m === '**/' ? '(?:.*/)?' : m === '**' ? '.*' : '[^/]*'));
}

/** The patterns as one anchored expression, or null for an empty list. */
export function ciAlsoRe(patterns) {
  return patterns.length ? new RegExp(`^(?:${patterns.map(patternSource).join('|')})$`) : null;
}

/**
 * The paths the CI workflow takes back after skipping documentation: in its
 * `pull_request` trigger, the patterns of `paths` that follow the last `!`
 * exclusion (`'**'`, `'!**.md'`, then `'CLAUDE.md'`). A pull request touching
 * only such files does get a CI run, although every one of them is in the
 * docs-only set. Returns the patterns, [] when the trigger takes nothing back.
 * Throws on what it cannot read rather than returning [] (WD-1 then points to
 * `ciAlsoRunsOn`): a `pull_request` written as a flow mapping, a `paths` value
 * that is neither a block list nor a one-line `[…]` list, and a path taken
 * back before a later `!` exclusion — GitHub weighs each path against the
 * entries in order, the last match deciding, so a later exclusion that does
 * not match it leaves it taken back, while this reading would drop it.
 */
export function readCiAlso(ciYml) {
  const lines = ciYml.split(/\r?\n/).map((l) => l.replace(/(^|\s)#.*$/, ''));
  const indentOf = (l) => l.match(/^ */)[0].length;
  const unquote = (v) => v.trim().replace(/^(['"])(.*)\1$/, '$2');
  const unread = (what) => new Error(`the CI workflow's pull_request trigger ${what}, which the digest does not read: list the paths it takes back in ciAlsoRunsOn (weekly-digest.config.mjs)`);
  if (lines.some((l) => /\bpull_request["']?\s*:\s*\{/.test(l))) throw unread('is a flow mapping ({…})');
  const start = lines.findIndex((l) => /^ +["']?pull_request["']?:\s*$/.test(l));
  if (start === -1) return [];
  const patterns = [];
  let list = null; // indentation of the `paths:` key while its block list is being read
  for (const l of lines.slice(start + 1)) {
    if (!l.trim()) continue;
    if (indentOf(l) <= indentOf(lines[start])) break;
    const item = l.match(/^ *- +(.*)$/);
    if (list !== null && item && indentOf(l) >= list) { patterns.push(unquote(item[1])); continue; }
    list = null;
    const key = l.match(/^ +["']?paths["']?\s*:(.*)$/);
    if (!key) continue;
    const flow = key[1].match(/^\s*\[(.*)\]\s*$/);
    if (flow) patterns.push(...flow[1].split(',').map(unquote).filter(Boolean));
    else if (!key[1].trim()) list = indentOf(l);
    else throw unread(`has a paths value written another way (${key[1].trim()})`);
  }
  const firstExclusion = patterns.findIndex((p) => p.startsWith('!'));
  const lastExclusion = patterns.findLastIndex((p) => p.startsWith('!'));
  if (lastExclusion === -1) return [];
  if (patterns.slice(firstExclusion + 1, lastExclusion).some((p) => !p.startsWith('!'))) {
    throw unread('takes a path back before a later ! exclusion');
  }
  return patterns.slice(lastExclusion + 1);
}

/**
 * Whether the CI workflow's triggers filter on paths (`paths` or `paths-ignore`
 * anywhere under `on:`). Without a filter a docs-only pull request gets a run
 * like any other, so a missing one is reported. Anything unread counts as a
 * filter: the digest then keeps its older, quieter reading.
 * Reads leniently: what it cannot read gives the quieter answer, never a
 * wrong one: a missing CI run on a documentation-only pull request is then
 * listed once the pull request is stale, not after one hour.
 */
export function readCiFilters(ciYml) {
  const lines = ciYml.split(/\r?\n/).map((l) => l.replace(/(^|\s)#.*$/, ''));
  const start = lines.findIndex((l) => /^["']?on["']?\s*:/.test(l));
  if (start === -1) return true;
  const end = lines.findIndex((l, i) => i > start && /^[^\s]/.test(l));
  return lines.slice(start, end === -1 ? undefined : end).some((l) => /(^|[\s{,])["']?paths(-ignore)?["']?\s*:/.test(l));
}

/** Whether the CI workflow found by `ciWorkflow` filters on paths; true when none is found. */
export function loadCiFilters(dir = join(ROOT, '.github/workflows'), settings = SETTINGS) {
  const file = ciWorkflowFile(settings.ciWorkflow, dir);
  return file ? readCiFilters(readFileSync(join(dir, file), 'utf8')) : true;
}

/**
 * The expression of the paths CI runs on although they are documentation: the
 * project's `ciAlsoRunsOn` setting when it has one, else what the trigger of
 * the CI workflow says. null: none, or no CI workflow. Throws on a pattern the
 * digest cannot read, so that WD-1 fails rather than a scheduled run.
 */
export function loadCiAlso(dir = join(ROOT, '.github/workflows'), settings = SETTINGS) {
  if (settings.ciAlsoRunsOn) return ciAlsoRe(settings.ciAlsoRunsOn);
  const file = ciWorkflowFile(settings.ciWorkflow, dir);
  return file ? ciAlsoRe(readCiAlso(readFileSync(join(dir, file), 'utf8'))) : null;
}

/** Workflow files that declare a schedule trigger. */
export function scheduledWorkflows(dir = join(ROOT, '.github/workflows')) {
  return readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f))
    .filter((f) => hasSchedule(readFileSync(join(dir, f), 'utf8')));
}

/** Any `schedule:` key outside a comment: block style, trailing comment or flow style. */
export function hasSchedule(yml) {
  return yml
    .split('\n')
    .map((l) => l.replace(/\s#.*$/, ''))
    .some((l) => !/^\s*#/.test(l) && /(^|[\s{,])["']?schedule["']?\s*:/.test(l));
}

/** The top-level `name:` of a workflow, or null when it has none. */
export function workflowName(yml) {
  const m = yml.match(/^name:[ \t]*(.*)$/m);
  if (!m) return null;
  const raw = m[1].trim();
  const quoted = raw.match(/^(['"])(.*?)\1/);
  return (quoted ? quoted[2] : raw.replace(/\s+#.*$/, '').trim()) || null;
}

/** The workflow file whose `name:` is `name` (the runs API is addressed by file), or null. */
export function ciWorkflowFile(name, dir = join(ROOT, '.github/workflows')) {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort();
  return files.find((f) => workflowName(readFileSync(join(dir, f), 'utf8')) === name) ?? null;
}

/**
 * External text (PR / issue titles) goes into an issue body: break @mentions so
 * the digest never pings anyone (`@types/node`), strip line breaks, cap length.
 */
export function safeText(s, max = 120) {
  let t = String(s ?? '').replace(/[\r\n]+/g, ' ').replace(/@/g, '@\u200b'); // zero-width space
  if (t.length > max) t = `${t.slice(0, max - 1)}…`;
  return t;
}

/** `Due: 2030-03-07` (case and spaces tolerant) → Date or null. */
export function parseDeadline(body) {
  const m = String(body ?? '').match(/\bdue\s*:\s*(\d{4}-\d{2}-\d{2})/i);
  if (!m) return null;
  const d = new Date(`${m[1]}T00:00:00Z`); // UTC midnight, compared with today's UTC midnight
  return Number.isNaN(d.getTime()) ? null : d;
}

// ── Dependency freezes ────────────────────────────────────────────────────────
// When the project keeps scripts/dependency-freezes.json (a freeze per ignore
// entry of its dependency bot: a reason, a review date, optionally one npm
// package whose lag is bounded), the digest lists the freezes due for review
// and those behind their bound. Its gate checks the register's shape; here a
// register that cannot be read is one line, never a failed digest.
export const FREEZES = 'scripts/dependency-freezes.json';
export const FREEZE_SOON_DAYS = 30;
const NPM_NAME = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const plain = (s) => safeText(s, 80).replace(/`/g, "'");

/** The register's freezes, null when the project has none, { error } when it cannot be read. */
export function loadFreezes(root = ROOT) {
  const file = join(root, FREEZES);
  if (!existsSync(file)) return null;
  let data;
  try { data = JSON.parse(readFileSync(file, 'utf8')); } catch { return { error: 'not valid JSON' }; }
  if (!data || !Array.isArray(data.freezes)) return { error: 'no `freezes` list' };
  return { freezes: data.freezes.filter((f) => f && typeof f === 'object') };
}

/** The major of the version of `pkg` in a package-lock.json (v2 or v3), or null. */
export function lockedMajor(lock, pkg) {
  const v = lock?.packages?.[`node_modules/${pkg}`]?.version ?? lock?.dependencies?.[pkg]?.version;
  const m = typeof v === 'string' && v.match(/^(\d+)\./);
  return m ? Number(m[1]) : null;
}

/** The major of the `latest` dist-tag of a registry document, or null. */
export function latestMajor(doc) {
  const m = String(doc?.['dist-tags']?.latest ?? '').match(/^(\d+)\./);
  return m ? Number(m[1]) : null;
}

/** The directory of a freeze as a relative path, or null when it leaves the repository. */
export function freezeDir(d) {
  const rel = String(d ?? '').replace(/^\/+|\/+$/g, '');
  return rel.split('/').some((part) => part === '..') ? null : rel;
}

const freezeKey = (f) => `${f.ecosystem} ${f.directory} ${f.dependency}`;

/**
 * Pure: the digest lines for the freezes. `lags` maps a freeze's key to
 * { used, latest } or { error } for a freeze that tracks a package.
 */
export function freezeLines(register, now, lags = new Map()) {
  if (!register) return [];
  if (register.error) return [`- [ ] \`${FREEZES}\` cannot be read (${register.error}): run the gate (DF-2)`];
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const lines = [];
  for (const f of register.freezes) {
    const what = `${plain(f.dependency)} (${plain(f.ecosystem)}, ${plain(f.directory)})`;
    const due = typeof f.review_by === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f.review_by) ? new Date(`${f.review_by}T00:00:00Z`) : null;
    // A date that does not exist (2030-02-30) does not round-trip: no date.
    const real = due && !Number.isNaN(due.getTime()) && isoDay(due) === f.review_by;
    const days = real ? Math.round((due - today) / DAY) : null;
    // One line per freeze, whatever it waits for: the digest counts decisions.
    const parts = [];
    if (days === null) parts.push('no review date this digest reads — run the gate (DF-2)');
    else if (days < 0) parts.push(`**review overdue since ${f.review_by}** — look at it again, then move the date or lift the ignore`);
    else if (days <= FREEZE_SOON_DAYS) parts.push(`review due ${f.review_by}`);
    const track = f.track;
    const lag = track ? lags.get(freezeKey(f)) : null;
    if (lag?.error) parts.push(`the lag of ${plain(track.package)} could not be read (${lag.error})`);
    else if (lag && lag.latest - lag.used > track.max_majors_behind) {
      parts.push(`${plain(track.package)} is **${lag.latest - lag.used} major(s) behind** (${lag.used} in use, ${lag.latest} published), the freeze allows ${track.max_majors_behind}`);
    }
    if (parts.length) lines.push(`- [ ] freeze of ${what}: ${parts.join('; ')}`);
  }
  return lines;
}

/**
 * Why an open PR waits on the owner, or null when it is not (yet) the owner's move.
 * `autoMerge`: auto-merge.yml is installed (green PRs are expected to merge on
 * their own). `hasCi`: a CI workflow exists (a run is expected on every PR).
 */
export function prReason(pr, { gateRe, docsRe, testRe = null, ciAlso = null, autoMerge = true, lifecycle = null, hasCi = true, ciFilters = true }, now) {
  const ageH = (now - new Date(pr.createdAt)) / HOUR;
  const { files } = pr;
  // A CI workflow that still filters its triggers skips docs-only PRs: no run
  // is expected then (the kit's skeleton runs on every PR, and a docs-only PR
  // without a run is listed once stale, below).
  // A truncated listing never counts as docs-only. Without a CI workflow, no
  // run is expected at all. `ciAlso`: the documentation paths the CI workflow
  // runs on all the same (instruction files it takes back after skipping
  // Markdown) — one such file and a run IS expected, so a missing one is
  // reported as missing, not as a hand merge that waits.
  const docsOnly = pr.filesComplete !== false && files.length > 0 && files.every((p) => docsRe.test(p));
  // `ciFilters`: the CI workflow filters its triggers on paths; without a
  // filter (the kit's skeleton) every PR gets a run, docs-only ones included.
  const ciSkipped = !hasCi || (ciFilters && docsOnly && !(ciAlso && files.some((p) => ciAlso.test(p))));
  const gated = files.some((p) => gateRe.test(p)) || pr.headRef.startsWith('claude/issue-');
  const ci = pr.ci; // { status, conclusion } of the latest CI run on the head SHA, or null

  // Held by a session at work on it: its conflicts and its CI are the session's.
  if ((pr.labels ?? []).includes(HOLD_LABEL)) {
    const idleH = (now - new Date(pr.updatedAt ?? pr.createdAt)) / HOUR;
    if (idleH < STALE_HOLD_HOURS) return null;
    const lift = pr.draft ? ', then lift the draft once CI is green on it' : '';
    return `labelled \`${HOLD_LABEL}\`, no activity for ${Math.floor(idleH / 24)} d: if no session is at work on it any more, remove the label${lift}`;
  }

  if (pr.mergeableState === 'dirty') return `conflicts with \`${DEFAULT_BRANCH}\`: needs a rebase`;
  if (ci && ci.status !== 'completed') return ageH >= STALE_PR_HOURS ? 'CI has been running for a long time' : null;
  if (ci && ci.conclusion !== 'success') return `CI **${ci.conclusion}**`;
  if (!ci && !ciSkipped) return ageH >= 1 ? '**no CI run** on the latest commit' : null;

  // Green, or no CI by design, from here: only stale PRs are worth a line.
  if (ageH < STALE_PR_HOURS) return null;
  // pr-lifecycle lifts a draft once every signal is green, and merges on an
  // admin's approval of the head where its merge is on: what it leaves alone
  // is a person's, the rest is held by a signal, an approval or a refused
  // merge, and its last run says which.
  if (lifecycle && !autoMerge) {
    if (!hasCi) return 'no CI workflow to wait for: merge it or close it';
    if (pr.fork) return 'from a fork: `pr-lifecycle.yml` leaves it to a person — merge it by hand or close it';
    if (/^claude\/(issue|rework)-/.test(pr.headRef) && pr.draft) return 'a branch a CI Claude session wrote: lift its draft by hand';
    if (pr.draft) return 'still a draft: a signal is not green — see the last `pr-lifecycle.yml` run';
    if (lifecycle.method === 'off') return 'ready, and `pr-lifecycle.yml` does not merge here (MERGE_ON_APPROVAL off): merge it by hand';
    if (lifecycle.manualRe && files.some((p) => lifecycle.manualRe.test(p))) return 'touches a path merged by hand (MANUAL_MERGE_RE): merge it by hand';
    return 'ready: waits for an admin\'s approval of its head, or GitHub refused the merge — see the last `pr-lifecycle.yml` run';
  }
  if (gated) return 'merge by hand (Claude instruction files)';
  if (!hasCi) return 'no CI workflow to wait for: merge it or close it';
  // Without auto-merge.yml nothing merges on its own: a green PR simply waits.
  if (!autoMerge) return ci ? 'CI green, not merged: merge it or close it' : 'docs-only, no CI run expected: merge it or close it';
  // auto-merge.yml only merges after a green CI run: a docs-only PR without
  // one waits for nothing.
  if (!ci) return 'docs-only, no CI run: `auto-merge.yml` waits for one — drop the CI workflow\'s path filter, or merge by hand';
  // auto-merge.yml merges Dependabot patch and minor bumps; its verdict holds
  // the rest (its run names why). An Action PR may also have hit the 403: from
  // here only the run tells which.
  const dependabot = pr.author === 'dependabot[bot]';
  if (dependabot && pr.updateTypes.includes('semver-major')) return 'Dependabot major: merge by hand';
  if (dependabot && files.some((p) => p.startsWith('.github/'))) {
    return 'Dependabot on `.github/`: Action minor, held bump or 403 — see the `auto-merge.yml` run, merge by hand';
  }
  if (files.some((p) => p.startsWith('.github/workflows/'))) {
    return 'touches `.github/workflows/`: merge by hand if auto-merge got a 403';
  }
  if (dependabot) return 'Dependabot bump held by `auto-merge.yml` (0.x, unreadable version…): see the run, merge by hand';
  // Only paths are known here, not which lines went: the run says whether AM-8 held it.
  if (testRe && files.some((p) => testRe.test(p))) return 'touches tests (`TEST_HOLD_RE`): held if it deleted or rewrote test lines — see the `auto-merge.yml` run, merge by hand';
  return 'CI green but not merged: check `auto-merge.yml`';
}

/** The lines of the runs still queued or running past STUCK_RUN_MINUTES, oldest first. */
export function stuckLines(runs, now, repo) {
  // From when the run (or its re-run) started: a re-run keeps its first creation date.
  const since = (r) => new Date(r.startedAt ?? r.createdAt);
  const seen = new Set();
  return (runs ?? [])
    .filter((r) => !seen.has(r.id) && seen.add(r.id))
    .filter((r) => r.status !== 'completed' && (now - since(r)) / 60000 >= STUCK_RUN_MINUTES)
    .sort((a, b) => since(a) - since(b))
    .map((r) => {
      const h = Math.floor((now - since(r)) / HOUR);
      const age = h >= 1 ? `${h} h` : `${Math.floor((now - since(r)) / 60000)} min`;
      return `- [ ] \`${safeText(r.name, 60)}\` ${r.status} for ${age} — ${r.url} (if cancelling does not end it: \`gh api -X POST repos/${repo}/actions/runs/${r.id}/force-cancel\`)`;
    });
}

/** Pure: data in, { count, markdown } out. */
export function buildDigest({ now, prs, alerts, deadlines, schedules, mainCi, gateRe, docsRe, testRe = null, ciAlso = null, autoMerge = true, lifecycle = false, hasCi = true, ciFilters = true, freezes = null, lags = new Map(), stuck = [], redIssues = [], repo = 'OWNER/REPO' }) {
  const sections = [];
  let count = 0;
  const section = (title, lines) => {
    if (!lines.length) return;
    count += lines.length;
    sections.push(`### ${title} (${lines.length})\n\n${lines.join('\n')}`);
  };
  const item = (n, title, rest) => `- [ ] #${n} ${safeText(title)} ${rest}`;
  const ageD = (d) => Math.floor((now - new Date(d)) / DAY);

  section('Pull requests', prs.flatMap((pr) => {
    const why = prReason(pr, { gateRe, docsRe, testRe, ciAlso, autoMerge, lifecycle, hasCi, ciFilters }, now);
    return why ? [item(pr.number, pr.title, `— ${why} (${ageD(pr.createdAt)} d)`)] : [];
  }));

  const runLines = [];
  if (mainCi?.conclusion && mainCi.conclusion !== 'success') {
    runLines.push(`- [ ] latest CI run on \`${DEFAULT_BRANCH}\`: **${mainCi.conclusion}** — ${mainCi.url}`);
  }
  // The issues pr-lifecycle opened: each names a workflow red on the default branch.
  for (const i of redIssues) runLines.push(item(i.number, i.title, `(open for ${ageD(i.createdAt)} d)`));
  for (const { workflow, maxAgeDays, lastRun, createdAt } of schedules) {
    const age = lastRun && ageD(lastRun.createdAt);
    // A workflow GitHub first saw less than its slack ago may not have reached
    // its first scheduled day yet. created_at is when any branch first carried
    // the file, never after it reached the default branch: it can only make the
    // workflow look older, so it never hides a missing run past the slack.
    const msg = !lastRun ? (createdAt && ageD(createdAt) <= maxAgeDays ? null : 'no scheduled run found')
      : age > maxAgeDays ? `last scheduled run ${age} d ago (skipped cron?) — ${lastRun.url}`
      : lastRun.status === 'completed' && !['success', 'skipped'].includes(lastRun.conclusion)
        ? `last scheduled run **${lastRun.conclusion}** — ${lastRun.url}`
        : null;
    if (msg) runLines.push(`- [ ] \`${workflow}\`: ${msg}`);
  }
  section('Scheduled runs', runLines);
  section(`Runs not finished after ${STUCK_RUN_MINUTES} min`, stuckLines(stuck, now, repo));

  section(`Dependabot alerts untriaged for ${STALE_ALERT_DAYS} days`, alerts
    .filter((a) => ageD(a.createdAt) >= STALE_ALERT_DAYS)
    .map((a) => item(a.number, a.title, `(open for ${ageD(a.createdAt)} d)`)));

  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  section('Deadlines', deadlines.flatMap((d) => {
    const due = parseDeadline(d.body);
    const days = due && Math.round((due - today) / DAY); // 0 = due today, not overdue
    const rest = !due ? `— label \`${DEADLINE_LABEL}\` without a \`Due: YYYY-MM-DD\` line`
      : days < 0 ? `— **overdue since ${isoDay(due)}**`
      : days <= DEADLINE_SOON_DAYS ? `— due ${isoDay(due)}`
      : null;
    return rest ? [item(d.number, d.title, rest)] : [];
  }));

  section('Dependency freezes', freezeLines(freezes, now, lags));

  const markdown = count
    ? [
        `Digest of ${isoDay(now)}: **${count} item(s)** wait for a decision or an action.`,
        ...sections,
        '---',
        '_Issue generated by `weekly-digest.yml` and replaced every week (the previous one is closed). ' +
          'Rules and thresholds: `docs/conventions/weekly-digest.md`._',
        ...(hasCi ? [] : [`_No workflow named \`${CI_WORKFLOW}\` in \`.github/workflows/\`: pull requests are listed on conflicts and age only (\`scripts/weekly-digest.config.mjs\`)._`]),
      ].join('\n\n')
    : `Digest of ${isoDay(now)}: nothing waiting.`;
  return { count, markdown };
}

// ── GitHub I/O ────────────────────────────────────────────────────────────────

function client(token, repo) {
  const base = `https://api.github.com/repos/${repo}`;
  const headers = {
    authorization: `Bearer ${token}`,
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    'user-agent': 'weekly-digest',
  };
  async function call(method, path, body) {
    const res = await fetch(path.startsWith('http') ? path : `${base}${path}`, {
      method,
      headers: body ? { ...headers, 'content-type': 'application/json' } : headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`${method} ${path.split('?')[0]} → ${res.status}`);
    return { data: res.status === 204 ? null : await res.json(), link: res.headers.get('link') };
  }
  async function all(path, pick = (d) => d) {
    const out = [];
    let url = path;
    for (let i = 0; url && i < 10; i++) {
      const { data, link } = await call('GET', url);
      out.push(...pick(data));
      url = link?.match(/<([^>]+)>;\s*rel="next"/)?.[1];
    }
    return out;
  }
  return { call, all };
}

// When GitHub first registered the workflow file (`created_at`).
async function workflowCreated(gh, workflow) {
  const { data } = await gh.call('GET', `/actions/workflows/${workflow}`);
  return data.created_at ?? null;
}

async function latestRun(gh, workflow, query) {
  const { data } = await gh.call('GET', `/actions/workflows/${workflow}/runs?per_page=1&${query}`);
  const r = data.workflow_runs?.[0];
  return r
    ? { createdAt: r.created_at, status: r.status, conclusion: r.conclusion, url: r.html_url, message: r.head_commit?.message ?? '' }
    : null;
}

/**
 * The single-PR endpoint (the list omits changed_files and mergeability).
 * GitHub computes mergeability lazily: the first read is often `unknown`.
 */
async function prDetail(gh, number) {
  for (let i = 0; ; i++) {
    const { data } = await gh.call('GET', `/pulls/${number}`);
    if ((data.mergeable !== null && data.mergeable_state !== 'unknown') || i === 3) return data;
    await new Promise((r) => setTimeout(r, 3000));
  }
}

async function collectPr(gh, p, ciFile) {
  const [listing, detail, run] = await Promise.all([
    gh.all(`/pulls/${p.number}/files?per_page=100`),
    prDetail(gh, p.number),
    ciFile ? latestRun(gh, ciFile, `event=pull_request&head_sha=${p.head.sha}`) : null,
  ]);
  return {
    number: p.number,
    title: p.title,
    createdAt: p.created_at,
    author: p.user?.login ?? '',
    headRef: p.head.ref,
    fork: p.head.repo?.full_name !== p.base.repo?.full_name,
    draft: Boolean(p.draft),
    labels: (p.labels ?? []).map((l) => l.name),
    updatedAt: p.updated_at,
    // Both sides of a rename, as auto-merge.yml counts them.
    files: listing.flatMap((f) => (f.previous_filename ? [f.filename, f.previous_filename] : [f.filename])),
    filesComplete: listing.length >= (detail.changed_files ?? 0),
    mergeableState: detail.mergeable_state,
    ci: run && { status: run.status, conclusion: run.conclusion },
    updateTypes: [...(run?.message ?? '').matchAll(/update-type: version-update:(semver-[a-z]+)/g)].map((m) => m[1]),
  };
}

/**
 * Every run of the repository still queued or running, created before the
 * threshold (every page). `waiting` is left out: a run waiting for an
 * environment's reviewer is not stuck.
 */
async function unfinishedRuns(gh, now) {
  const before = new Date(now - STUCK_RUN_MINUTES * 60000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const out = [];
  for (const status of ['queued', 'in_progress', 'pending', 'requested']) {
    const runs = await gh.all(`/actions/runs?status=${status}&created=${encodeURIComponent(`<${before}`)}&per_page=100`, (d) => d.workflow_runs ?? []);
    for (const r of runs) out.push({ id: r.id, name: r.name ?? r.path ?? '', status: r.status, createdAt: r.created_at, startedAt: r.run_started_at ?? null, url: r.html_url });
  }
  return out;
}

/** Latest completed CI run of the default branch itself: not a pull_request run from a fork branch of the same name. */
async function mainCiRun(gh, repo, ciFile) {
  const { data } = await gh.call('GET', `/actions/workflows/${ciFile}/runs?branch=${encodeURIComponent(DEFAULT_BRANCH)}&status=completed&per_page=20`);
  const r = (data.workflow_runs ?? []).find((x) => x.event !== 'pull_request' && x.head_repository?.full_name === repo);
  return r ? { conclusion: r.conclusion, url: r.html_url } : null;
}

/** Map with at most `limit` calls in flight (GitHub's secondary rate limit dislikes bursts). */
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

const openIssues = (gh, label) =>
  gh.all(`/issues?state=open&labels=${label}&per_page=100`, (d) => d.filter((i) => !i.pull_request));

// WD-1 fails on a CI trigger the digest cannot read. A scheduled run must not:
// a digest that says less is worth more than no digest.
function ciAlsoOrWarn() {
  try { return loadCiAlso(); } catch (e) {
    console.log(`::warning::${e.message} — until then, a missing CI run on a documentation path may be listed as a hand merge`);
    return null;
  }
}

/** The lag of each freeze that tracks an npm package: Map key → { used, latest } | { error }. Never throws. */
async function collectLags(register, root = ROOT) {
  const lags = new Map();
  for (const f of register?.freezes ?? []) {
    const t = f.track;
    if (!t || typeof t !== 'object') continue;
    const key = freezeKey(f);
    try {
      if (typeof t.package !== 'string' || !NPM_NAME.test(t.package)) throw new Error('not an npm package name');
      if (!Number.isInteger(t.max_majors_behind)) throw new Error('no max_majors_behind');
      const dir = freezeDir(f.directory);
      if (dir === null) throw new Error('a directory outside the repository');
      const lockFile = join(root, dir, 'package-lock.json');
      if (!existsSync(lockFile)) throw new Error(`no package-lock.json in /${dir}`);
      const used = lockedMajor(JSON.parse(readFileSync(lockFile, 'utf8')), t.package);
      if (used === null) throw new Error(`not in /${dir ? `${dir}/` : ''}package-lock.json`);
      const res = await fetch(`https://registry.npmjs.org/${t.package.replace('/', '%2f')}`, {
        headers: { accept: 'application/vnd.npm.install-v1+json', 'user-agent': 'weekly-digest' },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw new Error(`the registry answered ${res.status}`);
      const latest = latestMajor(await res.json());
      if (latest === null) throw new Error('the registry gave no latest version');
      lags.set(key, { used, latest });
    } catch (e) {
      lags.set(key, { error: e.name === 'TimeoutError' ? 'the registry did not answer' : safeText(e.message, 80) });
    }
  }
  return lags;
}

async function collect(gh, repo, now) {
  const rules = loadRules();
  const ciFile = ciWorkflowFile(CI_WORKFLOW); // null: no workflow carries that name
  const watched = scheduledWorkflows().filter((w) => w !== SELF);

  const [prs, alertIssues, deadlineIssues, lastRuns, mainCi, created, stuck, redIssues] = await Promise.all([
    gh.all('/pulls?state=open&per_page=100').then((open) => mapLimit(open, 4, (p) => collectPr(gh, p, ciFile))),
    openIssues(gh, 'dependabot-alert'),
    openIssues(gh, DEADLINE_LABEL),
    mapLimit(watched, 4, (w) => latestRun(gh, w, 'event=schedule')),
    ciFile ? mainCiRun(gh, repo, ciFile) : null,
    mapLimit(watched, 4, (w) => workflowCreated(gh, w)),
    unfinishedRuns(gh, now),
    rules.lifecycle ? openIssues(gh, RED_LABEL) : [],
  ]);

  const freezes = loadFreezes();

  return {
    now,
    freezes,
    lags: await collectLags(freezes),
    prs,
    alerts: alertIssues.map((i) => ({ number: i.number, title: i.title, createdAt: i.created_at })),
    deadlines: deadlineIssues.map((i) => ({ number: i.number, title: i.title, body: i.body })),
    schedules: watched.map((workflow, k) => ({
      workflow, maxAgeDays: MAX_AGE_DAYS[workflow] ?? DEFAULT_MAX_AGE_DAYS, lastRun: lastRuns[k], createdAt: created[k],
    })),
    mainCi,
    stuck,
    redIssues: redIssues.map((i) => ({ number: i.number, title: i.title, createdAt: i.created_at })),
    repo,
    ...rules,
    ciAlso: ciAlsoOrWarn(),
    ciFilters: loadCiFilters(),
    hasCi: ciFile !== null,
  };
}

async function publish(gh, owner, { count, markdown }, now) {
  // Labels are idempotent: 422 = already there.
  for (const [name, color, description] of [
    [DIGEST_LABEL, '0E8A16', 'Weekly digest of what waits on the owner'],
    [DEADLINE_LABEL, 'FBCA04', 'Follow-up with a "Due: YYYY-MM-DD" line, picked up by the weekly digest'],
  ]) {
    await gh.call('POST', '/labels', { name, color, description }).catch((e) => {
      if (!String(e.message).endsWith('422')) throw e;
    });
  }
  const previous = await openIssues(gh, DIGEST_LABEL);
  let created = null;
  if (count > 0) {
    const issue = { title: `Weekly digest of ${isoDay(now)} — ${count} item(s) waiting`, body: markdown, labels: [DIGEST_LABEL] };
    // The assignment is what notifies; an unassignable owner (an org, a
    // renamed login) must not cost the digest itself.
    ({ data: created } = await gh.call('POST', '/issues', { ...issue, assignees: [owner] }).catch(async (e) => {
      if (!String(e.message).endsWith('422')) throw e;
      console.log(`::warning::could not assign ${owner}: the digest is posted unassigned, so GitHub will not notify`);
      return gh.call('POST', '/issues', issue);
    }));
    console.log(`Opened #${created.number}`);
  }
  for (const i of previous) {
    const note = created ? `Superseded by #${created.number}.` : 'Nothing waiting any more.';
    await gh.call('POST', `/issues/${i.number}/comments`, { body: note });
    await gh.call('PATCH', `/issues/${i.number}`, { state: 'closed', state_reason: 'completed' });
  }
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo, GITHUB_STEP_SUMMARY: summary } = process.env;
  if (!token || !repo) throw new Error('GITHUB_TOKEN and GITHUB_REPOSITORY are required');
  const gh = client(token, repo);
  const now = new Date();
  const digest = buildDigest(await collect(gh, repo, now));
  // Titles come from outside: workflow commands are off while they print.
  const stop = randomUUID();
  console.log(`::stop-commands::${stop}\n${digest.markdown}\n::${stop}::`);
  if (summary) appendFileSync(summary, `${digest.markdown}\n`);
  if (!dryRun) await publish(gh, repo.split('/')[0], digest, now);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(`::error::${e.message}`);
    process.exit(1);
  });
}
