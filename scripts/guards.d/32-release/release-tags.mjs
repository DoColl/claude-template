#!/usr/bin/env node
// Release tags — what a tag can start holds the least it needs
// (docs/conventions/release.md § Checks). Run by the RL-2..3 guard.
//
// A tag is a privileged trigger: a workflow it starts can sign, publish or
// deploy the commit it names, and whoever can push a tag picks that commit.
// So every job a tag can start that reads a secret runs in a named release
// environment (RL-2), and none runs in the production environment or reads a
// secret of production (RL-3).
//
// The reader of a workflow file knows the shapes of `on:`, `jobs:` and
// `environment:` that GitHub documents in block style, and fails closed on
// anything else: a workflow it cannot read could start on a tag unseen.
//
// Usage: node scripts/guards.d/32-release/release-tags.mjs --release-env <regexp>
//          --production-env <name> --production-secrets <regexp> [--root <dir>]
//   prints one line per result, `ok|fail|note<TAB>text`; exit 1 on a failure.
// No dependency beyond Node (20 or later).

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const WORKFLOWS = '.github/workflows';
/** Events a tag starts: a push of a tag, its creation or deletion, a release (which names a tag). */
export const TAG_EVENTS = ['push', 'create', 'delete', 'release'];
/** The job's own token: its reach is the job's `permissions:`, not an environment. */
const JOB_TOKEN = 'GITHUB_TOKEN';
/** Every secret, for a job that can read any of them (`secrets: inherit`, `toJSON(secrets)`, `secrets[expr]`). */
export const ALL = '*';

/** Text from the repository, as printed in the gate's output: no control characters, nothing that reads as a workflow command. */
export function shown(s) {
  return String(s).replace(/[^\w./:,` -]/g, '?').slice(0, 120);
}

const indentOf = (l) => l.match(/^ */)[0].length;
const KEY = /^(?:"([^"\\]+)"|'([^']+)'|([A-Za-z_][\w-]*))\s*:(?:\s+(.*))?$/;

/**
 * The line less its comment: a `#` at the start or after a space, outside quotes.
 * Throws on a backslash inside double quotes (an escape GitHub decodes and this reader would
 * read as written) and on a quoted scalar left open at the end of the line (its next line is
 * text GitHub folds into it, `#` included).
 */
function stripComment(line, where) {
  let q = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q === '"') {
      if (c === '\\') throw new Error(`${where}: a backslash escape in a double-quoted scalar, which this reader does not read`);
      if (c === '"') q = '';
    } else if (q === "'") {
      if (c === "'" && line[i + 1] === "'") i++; // '' is a quote inside the scalar
      else if (c === "'") q = '';
    } else if (c === '"' || c === "'") {
      if (i === 0 || /[\s:[,{-]/.test(line[i - 1])) q = c;
    } else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i).trimEnd();
    }
  }
  if (q) throw new Error(`${where}: a quoted scalar that goes on to the next line, which this reader does not read`);
  return line.trimEnd();
}

const unquote = (v) => {
  const t = v.trim();
  const m = t.match(/^"((?:[^"\\]|\\.)*)"$|^'((?:[^']|'')*)'$/);
  return m ? (m[1] ?? m[2].replace(/''/g, "'")) : t;
};

/** A flow sequence of plain or quoted scalars: `[a, 'b', "c"]`. Throws on anything nested. */
function flowList(v, where) {
  const m = v.match(/^\[(.*)\]$/);
  if (!m || /[[\]{}]/.test(m[1])) throw new Error(`${where}: a flow value this reader does not read`);
  return m[1].split(',').map((s) => unquote(s)).filter((s) => s !== '');
}

/**
 * The workflow's lines, each `{ n, indent, text, raw, block }`: `text` without
 * its comment, `block` true for a line of a block scalar (`run: |`), whose
 * text is the script's and is never read as YAML. Blank and comment lines go.
 * Throws on a tab in the indentation, a second document, an anchor, an alias
 * or a merge key outside a block scalar.
 */
function linesOf(yml, name) {
  const out = [];
  let blockAt = -1; // indent of the key that opened a block scalar
  // YAML breaks a line on a lone CR and on NEL, LS and PS too: a reader that did not would take
  // what follows one for the rest of a line (a comment's, say). Refused.
  const nl = yml.search(/\r(?!\n)|[\u0085\u2028\u2029]/);
  if (nl >= 0) throw new Error(`${name}:${yml.slice(0, nl).split('\n').length}: a line break other than LF or CRLF, which this reader does not read`);
  const raw = yml.replace(/^\uFEFF/, '').split(/\r?\n/);
  for (let i = 0; i < raw.length; i++) {
    const line = raw[i];
    if (blockAt >= 0) {
      if (line.trim() === '' || indentOf(line) > blockAt) {
        if (line.trim() !== '') out.push({ n: i + 1, indent: indentOf(line), text: line.trim(), raw: line, block: true });
        continue;
      }
      blockAt = -1;
    }
    if (/^\s*\t/.test(line)) throw new Error(`${name}:${i + 1}: a tab in the indentation, which this reader does not read`);
    const text = stripComment(line, `${name}:${i + 1}`);
    if (text.trim() === '') continue;
    if (/^(---|\.\.\.)(\s|$)/.test(text)) {
      if (out.length) throw new Error(`${name}:${i + 1}: a second YAML document, which this reader does not read`);
      continue;
    }
    // An anchor or an alias starts a value: at the start, after a key, a dash, or inside a flow
    // collection. Quoted text aside; a plain scalar that holds `: *x` is refused too (fail closed).
    // An expression `${{ … }}` is text inside a plain scalar: its `!`, `*` or `{` are not YAML's.
    const bare = text.trim().replace(/\$\{\{[\s\S]*?\}\}/g, 'x').replace(/"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'/g, '""');
    if (/(^|[[{,]\s*|:\s+|^-\s+)[&*][\w-]/.test(bare) || /(^|[\s{,])<<\s*:/.test(bare)) {
      throw new Error(`${name}:${i + 1}: an anchor, an alias or a merge key, which this reader does not read`);
    }
    // A tag (`!!str push`) changes how a value reads; a block indicator alone on its line opens a
    // block scalar this reader would read as YAML (and cut at ` #`). Both refused.
    if (/(^|[[{,]\s*|:\s+|^-\s+)!/.test(bare)) throw new Error(`${name}:${i + 1}: a YAML tag, which this reader does not read`);
    if (/^(-\s+)?[|>][-+0-9]*$/.test(bare) && !/^-\s/.test(bare)) throw new Error(`${name}:${i + 1}: a block indicator alone on its line, which this reader does not read`);
    out.push({ n: i + 1, indent: indentOf(text), text: text.trim(), raw: line, block: false });
    // `key: |`, `key: >-`, `- |`… opens a block scalar: deeper lines are its text.
    const t = text.trim();
    if (/:\s+[|>][-+0-9]*$/.test(t)) blockAt = indentOf(text) + (t.startsWith('- ') ? 2 : 0);
    else if (/^-\s+[|>][-+0-9]*$/.test(t)) blockAt = indentOf(text);
  }
  return out;
}

/** The children of the line at `i`: the lines after it, deeper than it, up to the next line at its depth or above. */
function childrenOf(lines, i) {
  const out = [];
  for (let j = i + 1; j < lines.length && lines[j].indent > lines[i].indent; j++) out.push(j);
  return out;
}

/** Throws when the line at `i`, which holds an inline value, has deeper lines that are not block text: a plain scalar going on there changes the value GitHub reads. */
function single(lines, i, where) {
  if (childrenOf(lines, i).some((j) => !lines[j].block)) throw new Error(`${where}:${lines[i].n}: a value that goes on to the next line, which this reader does not read`);
}

/** The direct keys of a block mapping made of `lines[idx]`: [{ key, value, i }]. Throws on a line that is no key at that depth. */
function mappingOf(lines, idx, where) {
  const yaml = idx.filter((j) => !lines[j].block);
  if (!yaml.length) return [];
  const depth = lines[yaml[0]].indent;
  const out = [];
  for (const j of yaml) {
    if (lines[j].indent < depth) throw new Error(`${where}:${lines[j].n}: a line less indented than its block`);
    if (lines[j].indent > depth) continue;
    const m = lines[j].text.match(KEY);
    if (!m) throw new Error(`${where}:${lines[j].n}: expected a key at this depth`);
    out.push({ key: m[1] ?? m[2] ?? m[3], value: (m[4] ?? '').trim(), i: j });
  }
  return out;
}

/**
 * The events of `on:` and, for each, the keys of its filter: { event: [keys] }.
 * Throws on a flow mapping, a sequence where a mapping goes, or a shape it does not read.
 */
function readOn(lines, i, name) {
  const value = lines[i].text.match(KEY)[4]?.trim() ?? '';
  const where = `${name}:${lines[i].n}`;
  if (value.startsWith('{')) throw new Error(`${where}: \`on:\` as a flow mapping, which this reader does not read`);
  if (value) single(lines, i, name);
  if (value.startsWith('[')) return Object.fromEntries(flowList(value, where).map((e) => [e, []]));
  if (value) return { [unquote(value)]: [] };
  const kids = childrenOf(lines, i).filter((j) => !lines[j].block);
  if (!kids.length) throw new Error(`${where}: \`on:\` with no event`);
  if (lines[kids[0]].text.startsWith('- ')) {
    const out = {};
    for (const j of kids) {
      if (lines[j].indent !== lines[kids[0]].indent || !lines[j].text.startsWith('- ')) throw new Error(`${name}:${lines[j].n}: an \`on:\` list item this reader does not read`);
      single(lines, j, name);
      const e = unquote(lines[j].text.slice(2));
      if (!/^[a-z_]+$/.test(e)) throw new Error(`${name}:${lines[j].n}: an \`on:\` list item this reader does not read`);
      out[e] = [];
    }
    return out;
  }
  const out = {};
  for (const { key, value: v, i: j } of mappingOf(lines, kids, name)) {
    if (v) single(lines, j, name);
    if (v === '{}') { out[key] = []; continue; }
    if (v.startsWith('{')) throw new Error(`${name}:${lines[j].n}: \`${shown(key)}:\` as a flow mapping, which this reader does not read`);
    if (v && v !== 'null' && v !== '~') throw new Error(`${name}:${lines[j].n}: \`${shown(key)}:\` with a value this reader does not read`);
    const sub = childrenOf(lines, j).filter((k) => !lines[k].block);
    if (sub.length && lines[sub[0]].text.startsWith('- ')) {
      // A sequence: `schedule:` holds one. A tag event never does.
      if (TAG_EVENTS.includes(key)) throw new Error(`${name}:${lines[j].n}: \`${key}:\` holds a list, which this reader does not read`);
      out[key] = [];
    } else {
      // A filter counts only when it holds something: GitHub may read an empty one as none.
      out[key] = mappingOf(lines, sub, name).filter((e) => {
        if (e.value) single(lines, e.i, name);
        const holds = childrenOf(lines, e.i).some((k) => !lines[k].block);
        return holds || !['', '[]', 'null', '~', '""', "''"].includes(e.value);
      }).map((e) => e.key);
    }
  }
  return out;
}

/** Whether a tag can start a workflow with these events (`on:` as readOn gives it). */
export function tagTriggered(events) {
  const hit = [];
  for (const [event, keys] of Object.entries(events)) {
    if (!TAG_EVENTS.includes(event)) continue;
    if (event === 'push') {
      const branches = keys.includes('branches') || keys.includes('branches-ignore');
      const tags = keys.includes('tags') || keys.includes('tags-ignore');
      // Only a branch filter keeps tags out; a path filter is not evaluated for a tag.
      if (branches && !tags) continue;
    }
    hit.push(event);
  }
  return hit;
}

/**
 * The expressions of a text: what lies between `${{` and the `}}` that closes it, outside the
 * single-quoted strings of the expression language (`''` an escaped quote). One left open throws.
 */
function expressionsIn(text, name) {
  const out = [];
  let at = text.indexOf('${{');
  while (at >= 0) {
    let i = at + 3, q = false, end = -1;
    for (; i < text.length; i++) {
      if (q) {
        if (text[i] === "'" && text[i + 1] === "'") i++;
        else if (text[i] === "'") q = false;
      } else if (text[i] === "'") q = true;
      else if (text[i] === '}' && text[i + 1] === '}') { end = i; break; }
    }
    if (end < 0) throw new Error(`${name}: an expression \`\${{\` that is never closed, which this reader does not read`);
    out.push(text.slice(at + 3, end));
    at = text.indexOf('${{', end + 2);
  }
  return out;
}

/** The secrets the expressions of a text read: names, or ALL. Context names ignore case. */
function secretsIn(text, name = 'workflow') {
  const found = new Set();
  for (const expr of expressionsIn(text, name)) {
    for (const m of expr.matchAll(/\bsecrets\b(\s*\.\s*([A-Za-z_][\w-]*)|\s*\[\s*(?:'([^']*)'|"([^"]*)")\s*\]|)/gi)) {
      const n = m[2] ?? m[3] ?? m[4];
      found.add(n === undefined ? ALL : n.toUpperCase());
    }
  }
  return found;
}

/**
 * A workflow file: { events, jobs: [{ id, environment, environmentExpr, reusable, secrets }] }.
 * `reusable` is the workflow a job calls (its `uses:`), or null.
 * `environment` is the literal name, or null; `environmentExpr` true when it is an expression.
 * `secrets` holds every secret the job reads, the workflow-level ones included, and ALL for
 * `secrets: inherit` or an expression that can reach any secret.
 * Throws on what it does not read: a flow mapping for `on:`, an event, a job or `environment:`;
 * an anchor, an alias or a merge key; a tab; a second document; no `on:` or no `jobs:`.
 */
export function readWorkflow(yml, name = 'workflow') {
  const lines = linesOf(yml, name);
  const top = lines.map((l, i) => ({ ...l, i })).filter((l) => l.indent === 0 && !l.block);
  for (const l of top) if (!KEY.test(l.text)) throw new Error(`${name}:${l.n}: expected a top-level key`);
  const keyOf = (l) => { const m = l.text.match(KEY); return m[1] ?? m[2] ?? m[3]; };
  const onLines = top.filter((l) => ['on', 'true'].includes(keyOf(l)));
  if (onLines.length !== 1) throw new Error(`${name}: ${onLines.length ? 'more than one' : 'no'} \`on:\` key`);
  const jobsLines = top.filter((l) => keyOf(l) === 'jobs');
  if (jobsLines.length !== 1) throw new Error(`${name}: ${jobsLines.length ? 'more than one' : 'no'} \`jobs:\` key`);
  const events = readOn(lines, onLines[0].i, name);

  // Secrets read outside `jobs:` (a workflow-level `env:`) reach every job.
  const jobsIdx = new Set([jobsLines[0].i, ...childrenOf(lines, jobsLines[0].i)]);
  const workflowSecrets = new Set();
  // A block scalar's text is read whole: GitHub evaluates an expression even in a shell comment.
  const said = (l) => (l.block ? l.raw : l.text);
  const textOf = (idx) => idx.map((i) => said(lines[i])).join('\n');
  for (const s of secretsIn(textOf(lines.map((_, i) => i).filter((i) => !jobsIdx.has(i))), name)) workflowSecrets.add(s);

  if (jobsLines[0].text.match(KEY)[4]) throw new Error(`${name}:${jobsLines[0].n}: \`jobs:\` with an inline value, which this reader does not read`);
  const jobs = [];
  for (const { key: id, value, i } of mappingOf(lines, childrenOf(lines, jobsLines[0].i), name)) {
    if (value) throw new Error(`${name}:${lines[i].n}: job \`${shown(id)}\` with an inline value, which this reader does not read`);
    const body = childrenOf(lines, i);
    const keys = mappingOf(lines, body, name);
    const secrets = new Set(workflowSecrets);
    for (const s of secretsIn(textOf(body), name)) secrets.add(s);
    let environment = null, environmentExpr = false, reusable = null;
    for (const { key, value: v, i: j } of keys) {
      if (['uses', 'secrets', 'environment'].includes(key) && v) single(lines, j, name);
      if (key === 'uses') reusable = unquote(v);
      if (key === 'secrets' && unquote(v) === 'inherit') secrets.add(ALL);
      if (key === 'secrets' && !v) {
        const sub = childrenOf(lines, j).filter((k) => !lines[k].block);
        if (sub.length && !KEY.test(lines[sub[0]].text)) throw new Error(`${name}:${lines[j].n}: \`secrets:\` with a value on the next line, which this reader does not read`);
      }
      if (key !== 'environment') continue;
      let envName = v;
      if (v.startsWith('{') || v.startsWith('[')) throw new Error(`${name}:${lines[j].n}: \`environment:\` as a flow value, which this reader does not read`);
      if (!v) {
        const sub = mappingOf(lines, childrenOf(lines, j), name).filter((e) => e.key === 'name');
        if (sub.length !== 1) throw new Error(`${name}:${lines[j].n}: \`environment:\` with no \`name:\``);
        envName = sub[0].value;
        if (!envName) throw new Error(`${name}:${lines[sub[0].i].n}: an environment \`name:\` with no value on its line, which this reader does not read`);
        single(lines, sub[0].i, name);
      }
      if (/^[|>]/.test(envName)) throw new Error(`${name}:${lines[j].n}: an environment name as a block scalar, which this reader does not read`);
      envName = unquote(envName);
      if (/\$\{\{/.test(envName)) environmentExpr = true;
      else environment = envName;
    }
    secrets.delete(JOB_TOKEN);
    jobs.push({ id, environment, environmentExpr, reusable, secrets: [...secrets].sort() });
  }
  if (!jobs.length) throw new Error(`${name}: \`jobs:\` holds no job`);
  return { events, jobs };
}

/**
 * The findings for the workflows of `root`: [{ level: 'ok'|'fail'|'note', text }].
 * `releaseEnv` and `productionSecrets` are regular expressions, `productionEnv` a name.
 */
export function checkWorkflows(root, { releaseEnv, productionEnv, productionSecrets }) {
  const relRe = new RegExp(releaseEnv, 'i'); // GitHub's environment names ignore case
  const prodSecretRe = new RegExp(productionSecrets, 'i');
  const isProdEnv = (e) => e.toLowerCase() === productionEnv.toLowerCase();
  const dir = join(root, WORKFLOWS);
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort() : [];
  const rl2 = [], rl3 = [];
  let tagged = 0, unreadable = 0;
  const read = new Map(); // file → workflow, or the error that refused it
  for (const f of files) {
    try {
      read.set(f, readWorkflow(readFileSync(join(dir, f), 'utf8'), `${WORKFLOWS}/${f}`));
    } catch (e) {
      read.set(f, e);
    }
  }
  // A job a tag can start. `passed` are the secrets its caller hands it; `stack` the workflows calling it.
  const judge = (job, label, passed, stack) => {
    const secrets = [...new Set([...job.secrets, ...passed])].sort();
    if (job.reusable !== null) {
      const local = job.reusable.match(/^\.\/\.github\/workflows\/([^/@]+\.ya?ml)$/);
      if (!local) {
        rl3.push(`${label} calls ${shown(job.reusable)}, a workflow the guard cannot read: its jobs could run in production`);
        return;
      }
      const called = read.get(local[1]);
      if (called === undefined || called instanceof Error) {
        rl2.push(`${label} calls ${WORKFLOWS}/${shown(local[1])}, which ${called === undefined ? 'is not there' : 'the reader refuses'}`);
        return;
      }
      if (stack.includes(local[1])) return; // GitHub refuses a cycle; nothing more to judge
      for (const sub of called.jobs) judge(sub, `${label} → ${WORKFLOWS}/${shown(local[1])}, job ${shown(sub.id)}`, secrets, [...stack, local[1]]);
      return;
    }
    if (secrets.length) {
      if (job.environmentExpr) rl2.push(`${label} reads a secret in an environment named by an expression: name it literally`);
      else if (job.environment === null) rl2.push(`${label} reads a secret outside any environment`);
      else if (!relRe.test(job.environment)) rl2.push(`${label} reads a secret in environment ${shown(job.environment)}, which RELEASE_ENVIRONMENT_RE does not match`);
    }
    if (job.environmentExpr) rl3.push(`${label} runs in an environment named by an expression, which may be ${shown(productionEnv)}`);
    else if (job.environment !== null && isProdEnv(job.environment)) rl3.push(`${label} runs in ${shown(productionEnv)}, the production environment`);
    const prod = secrets.filter((x) => (x === ALL ? productionSecrets !== '^$' : prodSecretRe.test(x)));
    if (prod.length) rl3.push(`${label} reads ${prod.includes(ALL) ? 'every secret' : `production secret(s) ${prod.map(shown).join(', ')}`}`);
  };
  for (const f of files) {
    const wf = read.get(f);
    if (wf instanceof Error) {
      unreadable++;
      rl2.push(`${shown(wf.message)} — RL-2 cannot tell whether a tag starts it`);
      continue;
    }
    const events = tagTriggered(wf.events);
    if (!events.length) continue;
    tagged++;
    const at = `${WORKFLOWS}/${shown(f)} (a tag starts it: ${events.join(', ')})`;
    for (const job of wf.jobs) judge(job, `${at}, job ${shown(job.id)}`, [], [f]);
  }
  const out = [];
  const scope = `${files.length} workflow(s), ${tagged} a tag can start${unreadable ? `, ${unreadable} unreadable` : ''}`;
  if (rl2.length) for (const p of rl2) out.push({ level: 'fail', text: `RL-2: ${p}` });
  else out.push({ level: 'ok', text: `RL-2: every job a tag can start that reads a secret runs in a release environment (${scope})` });
  if (rl3.length) for (const p of rl3) out.push({ level: 'fail', text: `RL-3: ${p}` });
  else out.push({ level: 'ok', text: `RL-3: no job a tag can start runs in production or reads a production secret` });
  if (productionSecrets === '^$') out.push({ level: 'note', text: 'RL-3: PRODUCTION_SECRETS_RE is ^$, no production secret is declared: set it with `update <dir> --set PRODUCTION_SECRETS_RE=<pattern>`' });
  return out;
}

function main(argv) {
  const opt = {};
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i], v = argv[i + 1];
    if (v === undefined || !['--root', '--release-env', '--production-env', '--production-secrets'].includes(k)) {
      console.error('usage: release-tags.mjs --release-env <re> --production-env <name> --production-secrets <re> [--root <dir>]');
      return 2;
    }
    opt[k] = v;
  }
  for (const k of ['--release-env', '--production-env', '--production-secrets']) {
    if (opt[k] === undefined) { console.error(`release-tags.mjs: ${k} is required`); return 2; }
  }
  let out;
  try {
    out = checkWorkflows(opt['--root'] ?? '.', { releaseEnv: opt['--release-env'], productionEnv: opt['--production-env'], productionSecrets: opt['--production-secrets'] });
  } catch (e) {
    console.log(`fail\tRL-2: ${shown(e.message)}`);
    return 1;
  }
  for (const r of out) console.log(`${r.level}\t${r.text}`);
  return out.some((r) => r.level === 'fail') ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main(process.argv.slice(2)));
