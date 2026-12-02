#!/usr/bin/env node
// Dependency freezes — every `ignore` entry of .github/dependabot.yml has a
// freeze in scripts/dependency-freezes.json: a reason and a date to look again
// (docs/conventions/dependabot.md § Freezes). Run by the DF-2 guard.
//
// An `ignore` entry silences the only signal that a frozen dependency is
// falling behind. The register gives each one a reason and a `review_by` date,
// at most a year ahead, so the freeze is looked at again before the gap is a
// migration nobody planned. A lapsed date is reported, not enforced: the gate
// must not turn red on a calendar date.
//
// The reader of dependabot.yml knows the shapes Dependabot documents for
// `ignore` and fails closed on anything else: an entry it cannot read would be
// an ignore without a freeze.
//
// Usage: node scripts/dependency-freezes.mjs [--root <dir>] [--today YYYY-MM-DD]
//   prints one line per result, `ok|fail|note<TAB>text`; exit 1 on a failure.
// No dependency beyond Node (20 or later).

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REGISTER = 'scripts/dependency-freezes.json';
export const DEPENDABOT = '.github/dependabot.yml';
/** How far ahead a review may be set: a freeze is looked at again within a year. */
export const MAX_REVIEW_DAYS = 366;
/** The largest lag a tracked freeze may allow, in majors. */
export const MAX_MAJORS_BEHIND = 3;
const DAY = 24 * 3600 * 1000;
const NPM_NAME = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;

/** Text from the repository, as printed in the gate's output: no control characters, nothing that reads as a workflow command. */
export function shown(s) {
  return String(s).replace(/[^\w@/.*+~^<>=, -]/g, '?').slice(0, 80);
}

/** `/`, `/app`, `app/` → `/`, `/app`, `/app`. */
export function normDir(d) {
  const t = `/${String(d).trim().replace(/^\/+|\/+$/g, '')}`;
  return t === '/' ? '/' : t.replace(/\/\.$/, '') || '/';
}

const unquote = (v) => {
  const t = v.trim();
  const m = t.match(/^(['"])(.*)\1$/);
  return m ? m[2] : t;
};
const indentOf = (l) => l.match(/^ */)[0].length;

/**
 * The `ignore` entries of a dependabot.yml: [{ ecosystem, directory, dependency, line }].
 * Throws on what it does not read: a flow-style `ignore`, an anchor or an alias,
 * a key an ignore entry does not have, an entry with no `dependency-name`, an
 * update block with ignores but no `package-ecosystem` or a single `directory`.
 */
export function readIgnores(yml) {
  const raw = yml.split(/\r?\n/);
  if (raw.some((l) => /\t/.test(l.replace(/#.*$/, '')))) throw new Error('dependabot.yml: a tab in the indentation, which this reader does not read');
  // A quoted value holding ` #` would be cut by the comment stripping below: refused.
  raw.forEach((l, i) => {
    if (!/^\s*#/.test(l) && /(:|^\s*-)\s+(['"])[^'"]*\s#/.test(l)) throw new Error(`dependabot.yml line ${i + 1}: a quoted value holding " #", which this reader does not read`);
  });
  // Comments go: a `#` at the start or after a space.
  const lines = raw.map((l) => l.replace(/(^|\s)#.*$/, '').replace(/\s+$/, ''));
  lines.forEach((l, i) => {
    // Explicit keys (`? key` / `: value`): a key the reader would not see.
    if (/^\s*(-\s+)?[?:](\s|$)/.test(l)) throw new Error(`dependabot.yml line ${i + 1}: an explicit key (? or :), which this reader does not read`);
    if (/(^|[\s[{,:])[&*][\w-]/.test(l.replace(/(['"]).*?\1/g, '""')) || /^\s*<<\s*:/.test(l)) {
      throw new Error(`dependabot.yml line ${i + 1}: an anchor, an alias or a merge key, which this reader does not read`);
    }
  });
  const top = lines.findIndex((l) => /^["']?updates["']?\s*:\s*$/.test(l));
  if (top === -1) {
    if (lines.some((l) => /^["']?updates["']?\s*:/.test(l))) throw new Error('dependabot.yml: `updates` written as a flow list, which this reader does not read');
    return [];
  }
  // A second YAML document is not read: refused rather than merged into the last block.
  const docMark = lines.findIndex((l, i) => i > top && /^(---|\.\.\.)(\s|$)/.test(l));
  if (docMark !== -1) throw new Error(`dependabot.yml line ${docMark + 1}: a second YAML document, which this reader does not read`);
  // The update blocks: list items under `updates:`.
  const blocks = [];
  let itemIndent = null;
  for (let i = top + 1; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) continue;
    if (indentOf(l) === 0 && !/^-/.test(l)) break;
    const m = l.match(/^( *)-( |$)/);
    if (m && l.trim() === '-') throw new Error(`dependabot.yml line ${i + 1}: an update block whose first key is not on the dash line, which this reader does not read`);
    if (m && (itemIndent === null || m[1].length === itemIndent)) {
      if (/^ *- +[[{]/.test(l)) throw new Error(`dependabot.yml line ${i + 1}: an update block in flow style, which this reader does not read`);
      itemIndent = m[1].length;
      blocks.push({ start: i, lines: [] });
    }
    if (blocks.length) blocks.at(-1).lines.push({ i, text: l });
  }
  const out = [];
  for (const block of blocks) {
    // The block's own keys sit at the indentation of the text after `- `.
    const first = block.lines[0].text;
    const keyIndent = first.match(/^( *- +)/)[1].length;
    const asKey = (t) => (t.match(/^ *- +/) && indentOf(t) === itemIndent ? ' '.repeat(keyIndent) + t.slice(keyIndent) : t);
    const body = block.lines.map(({ i, text }) => ({ i, text: asKey(text) }));
    // An own key written twice is refused: which one Dependabot keeps is not this reader's guess.
    const owns = (k) => body.filter(({ text }) => indentOf(text) === keyIndent && new RegExp(`^ *["']?${k}["']?\\s*:`).test(text));
    const own = (k) => {
      const rows = owns(k);
      if (rows.length > 1) throw new Error(`dependabot.yml line ${rows[1].i + 1}: \`${k}\` twice in one update block`);
      return rows[0];
    };
    own('package-ecosystem'); own('directory'); own('ignore');
    const ignoreAt = body.findIndex(({ text }) => indentOf(text) === keyIndent && /^ *["']?ignore["']?\s*:/.test(text));
    if (ignoreAt === -1) {
      // `ignore` anywhere else in the block is a key this reader did not place.
      const stray = body.find(({ text }) => /(^|[\s{,"'])ignore["']?\s*:/.test(text));
      if (stray) throw new Error(`dependabot.yml line ${stray.i + 1}: an \`ignore\` key this reader does not place`);
      continue;
    }
    const head = body[ignoreAt];
    const after = head.text.replace(/^ *["']?ignore["']?\s*:/, '').trim();
    if (after) throw new Error(`dependabot.yml line ${head.i + 1}: \`ignore\` written on one line (${after.startsWith('[') ? 'a flow list' : 'a scalar'}), which this reader does not read`);
    const eco = own('package-ecosystem');
    const dir = own('directory');
    if (own('directories')) throw new Error(`dependabot.yml line ${head.i + 1}: \`ignore\` in a block with \`directories\`: give each directory its own block, with \`directory\``);
    if (!eco || !dir) throw new Error(`dependabot.yml line ${head.i + 1}: \`ignore\` in a block without \`package-ecosystem\` or \`directory\``);
    const value = (row) => unquote(row.text.replace(/^[^:]*:/, ''));
    const ecosystem = value(eco);
    const directory = normDir(value(dir));
    // The ignore list: the lines after `ignore:` that are deeper than it, or a
    // list item at its own column (YAML's compact form), up to the next key.
    const items = [];
    let entryIndent = null; // the column of the dashes of the entries
    let listKey = null; // a key of the current entry whose value is a block list
    function readKey(kv, i, item, column) {
      const m = kv.match(/^["']?([\w-]+)["']?\s*:(?:\s+(.*))?$/);
      if (!m) throw new Error(`dependabot.yml line ${i + 1}: an ignore entry line this reader does not read`);
      const name = m[1];
      const rest = (m[2] ?? '').trim();
      if (!['dependency-name', 'versions', 'update-types'].includes(name)) throw new Error(`dependabot.yml line ${i + 1}: \`${shown(name)}\` is not a key of an ignore entry`);
      if (name in item.keys) throw new Error(`dependabot.yml line ${i + 1}: \`${name}\` twice in one ignore entry`);
      if (!rest) { item.keys[name] = []; listKey = { name, column }; return; }
      listKey = null;
      const flow = rest.match(/^\[(.*)\]$/);
      if (/^[[{]/.test(rest) && !flow) throw new Error(`dependabot.yml line ${i + 1}: a flow value this reader does not read`);
      item.keys[name] = flow ? flow[1].split(',').map(unquote).filter(Boolean) : unquote(rest);
    }
    for (const { text, i } of body.slice(ignoreAt + 1)) {
      const col = indentOf(text);
      const dash = text.match(/^( *)- +(.*)$/);
      if (col < keyIndent || (col === keyIndent && !dash)) break;
      if (dash && (entryIndent === null || col === entryIndent)) {
        if (entryIndent === null) entryIndent = col;
        const entry = dash[2].trim();
        if (!/^["']?[\w-]+["']?\s*:(\s|$)/.test(entry)) throw new Error(`dependabot.yml line ${i + 1}: an ignore entry that is not a block mapping`);
        items.push({ line: i + 1, keys: {}, column: text.length - dash[2].length });
        listKey = null;
        readKey(entry, i, items.at(-1), items.at(-1).column);
        continue;
      }
      if (!items.length) throw new Error(`dependabot.yml line ${i + 1}: \`ignore\` is not a list`);
      if (dash) {
        if (!listKey || col < listKey.column) throw new Error(`dependabot.yml line ${i + 1}: a list item this reader does not place`);
        const v = dash[2].trim();
        if (/^[[{]/.test(v) || /^["']?[\w-]+["']?\s*:(\s|$)/.test(v)) throw new Error(`dependabot.yml line ${i + 1}: a list item this reader does not read`);
        items.at(-1).keys[listKey.name].push(unquote(v));
        continue;
      }
      if (col !== items.at(-1).column) throw new Error(`dependabot.yml line ${i + 1}: an ignore entry line at a column this reader does not place`);
      readKey(text.trim(), i, items.at(-1), col);
    }
    for (const it of items) {
      const dep = it.keys['dependency-name'];
      if (typeof dep !== 'string' || !dep) throw new Error(`dependabot.yml line ${it.line}: an ignore entry without a single \`dependency-name\``);
      out.push({ ecosystem, directory, dependency: dep, line: it.line });
    }
    if (!items.length) throw new Error(`dependabot.yml line ${head.i + 1}: an empty \`ignore\``);
  }
  return out;
}

const isoDay = (d) => d.toISOString().slice(0, 10);
const keyOf = (f) => `${f.ecosystem} ${normDir(f.directory)} ${f.dependency}`;

/** A YYYY-MM-DD that is a real date, as a Date at UTC midnight, or null. */
export function parseDay(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || isoDay(d) !== s ? null : d;
}

/**
 * The register, checked: throws on anything malformed, so that a freeze with no
 * reason, no date or a date past the bound never passes. Returns the freezes.
 */
export function checkRegister(data, today) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(`${REGISTER}: an object with a \`freezes\` list`);
  const extra = Object.keys(data).filter((k) => k !== 'freezes');
  if (extra.length) throw new Error(`${REGISTER}: unknown key ${shown(extra[0])} (only \`freezes\`)`);
  if (!Array.isArray(data.freezes)) throw new Error(`${REGISTER}: \`freezes\` is a list`);
  const seen = new Set();
  const latest = new Date(today.getTime() + MAX_REVIEW_DAYS * DAY);
  data.freezes.forEach((f, n) => {
    const at = `${REGISTER}: freeze #${n + 1}`;
    if (!f || typeof f !== 'object' || Array.isArray(f)) throw new Error(`${at} is not an object`);
    const unknown = Object.keys(f).filter((k) => !['ecosystem', 'directory', 'dependency', 'reason', 'review_by', 'track'].includes(k));
    if (unknown.length) throw new Error(`${at}: unknown key ${shown(unknown[0])}`);
    for (const k of ['ecosystem', 'directory', 'dependency', 'reason', 'review_by']) {
      if (typeof f[k] !== 'string' || !f[k].trim()) throw new Error(`${at}: \`${k}\` is missing or empty`);
    }
    const due = parseDay(f.review_by);
    if (!due) throw new Error(`${at}: \`review_by\` is not a YYYY-MM-DD date`);
    if (due > latest) throw new Error(`${at}: \`review_by\` ${f.review_by} is more than ${MAX_REVIEW_DAYS} days ahead: a freeze is looked at again within a year`);
    if (f.track !== undefined) {
      const t = f.track;
      if (f.ecosystem !== 'npm') throw new Error(`${at}: \`track\` reads the npm registry, and this freeze is not in the npm ecosystem`);
      if (!t || typeof t !== 'object' || Array.isArray(t)) throw new Error(`${at}: \`track\` is an object { package, max_majors_behind }`);
      const bad = Object.keys(t).filter((k) => !['package', 'max_majors_behind'].includes(k));
      if (bad.length) throw new Error(`${at}: unknown key ${shown(bad[0])} in \`track\``);
      if (typeof t.package !== 'string' || !NPM_NAME.test(t.package)) throw new Error(`${at}: \`track.package\` is an npm package name`);
      if (!Number.isInteger(t.max_majors_behind) || t.max_majors_behind < 0 || t.max_majors_behind > MAX_MAJORS_BEHIND) {
        throw new Error(`${at}: \`track.max_majors_behind\` is a whole number from 0 to ${MAX_MAJORS_BEHIND}`);
      }
    }
    const key = keyOf(f);
    if (seen.has(key)) throw new Error(`${at}: a second freeze for ${shown(key)}`);
    seen.add(key);
  });
  return data.freezes;
}

/**
 * Results of comparing the ignores with the freezes: [{ level: ok|fail|note, text }].
 * fail: an ignore without a freeze, a freeze that matches no ignore. note: a review that is due.
 */
export function compare(ignores, freezes, today) {
  const out = [];
  const byKey = new Map(freezes.map((f) => [keyOf(f), f]));
  const ignored = new Set(ignores.map(keyOf));
  for (const ig of ignores) {
    if (!byKey.has(keyOf(ig))) out.push({ level: 'fail', text: `DF-2: the ignore of ${shown(ig.dependency)} (${shown(ig.ecosystem)}, ${shown(ig.directory)}, ${DEPENDABOT} line ${ig.line}) has no freeze in ${REGISTER}: add one with its reason and a review_by date` });
  }
  for (const f of freezes) {
    if (!ignored.has(keyOf(f))) out.push({ level: 'fail', text: `DF-2: the freeze of ${shown(f.dependency)} (${shown(f.ecosystem)}, ${shown(normDir(f.directory))}) matches no ignore entry of ${DEPENDABOT}: remove it, or spell it as the ignore does` });
    const due = parseDay(f.review_by);
    if (due && due < today) out.push({ level: 'note', text: `DF-2: the freeze of ${shown(f.dependency)} was due for review on ${f.review_by}: look at it again, then move the date or lift the ignore` });
  }
  if (!out.some((r) => r.level === 'fail')) {
    out.unshift({ level: 'ok', text: ignores.length ? `DF-2: ${ignores.length === 1 ? 'the ignore entry has' : `each of the ${ignores.length} ignore entries has`} a freeze with its reason and review date` : `DF-2: no ignore entry in ${DEPENDABOT}` });
  }
  return out;
}

/** The whole check on a project directory: [{ level, text }]. */
export function run(root, today) {
  const ymlPath = join(root, DEPENDABOT);
  const regPath = join(root, REGISTER);
  let ignores;
  try {
    ignores = existsSync(ymlPath) ? readIgnores(readFileSync(ymlPath, 'utf8')) : [];
  } catch (e) {
    return [{ level: 'fail', text: `DF-2: ${e.message}` }];
  }
  let freezes = [];
  if (existsSync(regPath)) {
    try {
      freezes = checkRegister(JSON.parse(readFileSync(regPath, 'utf8')), today);
    } catch (e) {
      return [{ level: 'fail', text: `DF-2: ${e instanceof SyntaxError ? `${REGISTER} is not valid JSON` : e.message}` }];
    }
  } else if (ignores.length) {
    return [{ level: 'fail', text: `DF-2: ${DEPENDABOT} has ignore entries and ${REGISTER} is missing` }];
  }
  return compare(ignores, freezes, today);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = (name) => { const i = process.argv.indexOf(name); return i === -1 ? undefined : process.argv[i + 1]; };
  const root = arg('--root') ?? join(dirname(fileURLToPath(import.meta.url)), '..');
  const now = new Date();
  const today = arg('--today') ? parseDay(arg('--today')) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (!today) { console.log('fail\tDF-2: --today is not a YYYY-MM-DD date'); process.exit(1); }
  const results = run(root, today);
  for (const r of results) console.log(`${r.level}\t${r.text}`);
  process.exit(results.some((r) => r.level === 'fail') ? 1 : 0);
}
