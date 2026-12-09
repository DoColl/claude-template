// Kit loading: kit.json + modules/<id>/module.json. Reads only, never writes.
// The manifest format is documented in docs/module-authoring.md.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

export const KIT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const PHASES = ["day-1", "first-ci", "pr-flow", "on-demand"];

const ID = /^[a-z][a-z0-9-]{0,30}$/;
const KEY = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/; // no double underscore: it delimits the token
const MANIFEST_KEYS = new Set(["id", "title", "summary", "phase", "order", "required", "recommended", "requires", "placeholders", "seed", "append", "postInstall", "incompatible", "replaces", "optional"]);

const fail = (where, msg) => { throw new Error(`${where}: ${msg}`); };
const strings = (v) => Array.isArray(v) && v.every((x) => typeof x === "string");

function checkManifest(id, m) {
  const w = `modules/${id}/module.json`;
  if (m === null || typeof m !== "object" || Array.isArray(m)) fail(w, "must be a JSON object");
  for (const k of Object.keys(m)) if (!MANIFEST_KEYS.has(k)) fail(w, `unknown key "${k}"`);
  if (m.id !== id) fail(w, `"id" must be "${id}" (the directory name)`);
  for (const k of ["title", "summary"]) if (typeof m[k] !== "string" || !m[k].trim()) fail(w, `"${k}" must be a non-empty string`);
  if (!PHASES.includes(m.phase)) fail(w, `"phase" must be one of: ${PHASES.join(", ")}`);
  if (!Number.isInteger(m.order)) fail(w, `"order" must be an integer`);
  for (const k of ["required", "recommended"]) if (m[k] !== undefined && typeof m[k] !== "boolean") fail(w, `"${k}" must be a boolean`);
  for (const k of ["requires", "seed", "postInstall"]) if (m[k] !== undefined && !strings(m[k])) fail(w, `"${k}" must be an array of strings`);
  for (const r of m.requires ?? []) if (!ID.test(r)) fail(w, `bad module id in "requires": ${r}`);
  for (const g of m.seed ?? []) if (g.startsWith("/") || /(^|\/)\.\.(\/|$)/.test(g)) fail(w, `bad seed path: ${g}`);
  if (m.placeholders !== undefined && (m.placeholders === null || typeof m.placeholders !== "object" || Array.isArray(m.placeholders))) fail(w, `"placeholders" must be an object`);
  for (const [key, spec] of Object.entries(m.placeholders ?? {})) {
    if (!KEY.test(key)) fail(w, `bad placeholder key "${key}" (UPPER_SNAKE, no double underscore)`);
    for (const k of ["prompt", "default", "pattern"]) if (typeof spec?.[k] !== "string") fail(w, `placeholder ${key} needs a "${k}" string`);
    try { new RegExp(spec.pattern); } catch { fail(w, `placeholder ${key}: "pattern" is not a valid regular expression`); }
  }
  if (m.append !== undefined && !Array.isArray(m.append)) fail(w, `"append" must be an array`);
  for (const a of m.append ?? []) {
    for (const k of ["file", "from", "marker"]) if (typeof a?.[k] !== "string" || !a[k]) fail(w, `"append" entries need a "${k}" string`);
    if (a.file.startsWith("/") || /(^|\/)\.\.(\/|$)/.test(a.file) || /(^|\/)\.\.(\/|$)/.test(a.from)) fail(w, `"append" paths must stay inside the project and the module`);
  }
  // A module whose guard refuses what another module's pinned tool generates. Declared on both sides, with the
  // guard that goes red (checked once every manifest is read), and tested: test/install.test.mjs replays the tool's
  // recorded output with both modules installed and expects that guard to fail.
  if (m.incompatible !== undefined && !Array.isArray(m.incompatible)) fail(w, `"incompatible" must be an array`);
  for (const c of m.incompatible ?? []) {
    if (c === null || typeof c !== "object" || Array.isArray(c)) fail(w, `"incompatible" entries must be objects`);
    for (const k of Object.keys(c)) if (!["module", "guard", "reason"].includes(k)) fail(w, `"incompatible" entry: unknown key "${k}"`);
    if (typeof c.module !== "string" || !ID.test(c.module) || c.module === id) fail(w, `"incompatible" entry: "module" must be the id of another module`);
    if (typeof c.guard !== "string" || !/^[A-Z]{2,4}-\d+$/.test(c.guard)) fail(w, `"incompatible" entry: "guard" must be the ID of the check that fails (AB-1)`);
    if (typeof c.reason !== "string" || !c.reason.trim()) fail(w, `"incompatible" entry: "reason" must be a non-empty string`);
  }
  if (new Set((m.incompatible ?? []).map((c) => c.module)).size !== (m.incompatible ?? []).length) fail(w, `"incompatible" names a module twice`);
  // The modules this one takes the place of: in a project that has one of them, adding this module, or updating
  // once the kit has retired the old one, swaps it for this one and keeps the values both declare.
  if (m.replaces !== undefined && !strings(m.replaces)) fail(w, `"replaces" must be an array of strings`);
  for (const r of m.replaces ?? []) if (!ID.test(r) || r === id) fail(w, `"replaces" entry "${r}" must be the id of another module`);
  if (new Set(m.replaces ?? []).size !== (m.replaces ?? []).length) fail(w, `"replaces" names a module twice`);
  // Pieces a project may turn off: each key is an on/off placeholder of this module, each entry a kit-owned file
  // (`<path>`) or a fragment (`<target path>#<slot>`) installed only while that value is "on". Checked against the
  // module's directory in loadKit.
  if (m.optional !== undefined && (m.optional === null || typeof m.optional !== "object" || Array.isArray(m.optional))) fail(w, `"optional" must be an object keyed by placeholder`);
  const listed = new Set();
  for (const [key, entries] of Object.entries(m.optional ?? {})) {
    const spec = m.placeholders?.[key];
    if (!spec || spec.pattern !== "on|off" || !["on", "off"].includes(spec.default)) fail(w, `"optional" ${key} must be a placeholder of this module with the pattern "on|off" and a default of "on" or "off"`);
    if (!strings(entries) || !entries.length) fail(w, `"optional" ${key} must be a non-empty array of strings`);
    for (const e of entries) {
      if (!/^[A-Za-z0-9_.][A-Za-z0-9_./-]*(#[a-z0-9-]+)?$/.test(e) || /(^|\/)\.\.(\/|$)/.test(e)) fail(w, `"optional" ${key}: bad entry "${e}" (<path> or <target path>#<slot>)`);
      if (listed.has(e)) fail(w, `"optional" lists "${e}" twice`);
      listed.add(e);
    }
  }
}

// The file or fragment of a module that an "optional" entry names, relative to the module's directory.
export const optionalSource = (entry) => entry.includes("#") ? `fragments/${entry.slice(0, entry.indexOf("#"))}/${entry.slice(entry.indexOf("#") + 1)}.frag` : `files/${entry}`;

// The entries of the selected modules that the values turn off, as "<module>:<entry>".
export function optionalOff(kit, selected, values) {
  const off = new Set();
  for (const id of selected) for (const [key, entries] of Object.entries(kit.modules.get(id).optional ?? {})) {
    if (values[key] === "off") for (const e of entries) off.add(`${id}:${e}`);
  }
  return off;
}

// kit.json "retired": the modules the kit no longer ships, by id, each with the version that dropped it, why, and
// the module that replaces it if any. A project that still lists one is told, and its update carries on without it.
function checkRetired(retired = {}, modules) {
  if (retired === null || typeof retired !== "object" || Array.isArray(retired)) fail("kit.json", `"retired" must be an object keyed by module id`);
  for (const [id, r] of Object.entries(retired)) {
    const w = `kit.json "retired" ${id}`;
    if (!ID.test(id)) fail(w, "is not a module id");
    if (modules.has(id)) fail(w, "is still shipped under modules/: retire it or ship it, not both");
    if (r === null || typeof r !== "object" || Array.isArray(r)) fail(w, "must be an object");
    for (const k of Object.keys(r)) if (!["since", "reason", "replacedBy"].includes(k)) fail(w, `unknown key "${k}"`);
    if (!/^\d+\.\d+\.\d+$/.test(r.since ?? "")) fail(w, `needs "since", the kit version that dropped it`);
    if (typeof r.reason !== "string" || !r.reason.trim()) fail(w, `needs a "reason"`);
    if (r.replacedBy !== undefined && !(modules.get(r.replacedBy)?.replaces ?? []).includes(id)) fail(w, `"replacedBy" must name a module whose "replaces" lists ${id}`);
  }
  for (const [id, m] of modules) for (const r of m.replaces ?? []) {
    if (!modules.has(r) && !retired[r]) fail(`modules/${id}/module.json`, `"replaces" names "${r}", which is neither a module nor retired in kit.json`);
    if (retired[r] && retired[r].replacedBy !== id) fail(`kit.json "retired" ${r}`, `"replacedBy" must be "${id}", which replaces it`);
  }
  return retired;
}

// Sorted by (order, id): the order modules are installed and their fragments inserted.
const byOrder = (kit) => (a, b) => kit.modules.get(a).order - kit.modules.get(b).order || (a < b ? -1 : a > b ? 1 : 0);

// The commit the kit's checkout is at, "-dirty" appended when its tree has
// changes: two installs from the same version are not always the same files.
// Undefined when the kit is not the root of a git checkout (an unpacked
// archive, a package cache) — a repository higher up is not the kit's.
function checkoutCommit(root) {
  const git = (...args) => { const r = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" }); return r.status === 0 ? r.stdout.trim() : null; };
  try {
    const top = git("rev-parse", "--show-toplevel");
    if (!top || fs.realpathSync(top) !== fs.realpathSync(root)) return undefined;
    const head = git("rev-parse", "HEAD");
    if (!/^[0-9a-f]{40,64}$/.test(head ?? "")) return undefined;
    return git("status", "--porcelain") === "" ? head : `${head}-dirty`;
  } catch { return undefined; }
}

export function loadKit(root = KIT_ROOT) {
  const meta = JSON.parse(fs.readFileSync(path.join(root, "kit.json"), "utf8"));
  if (typeof meta.name !== "string" || !/^\d+\.\d+\.\d+$/.test(meta.version ?? "")) fail("kit.json", `needs "name" and a semver "version"`);
  const dir = path.join(root, "modules");
  const modules = new Map();
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const id = entry.name;
    if (!ID.test(id)) fail(`modules/${id}`, "module directory names are lower-case ids (a-z, 0-9, -)");
    const file = path.join(dir, id, "module.json");
    if (!fs.existsSync(file)) fail(`modules/${id}`, "missing module.json");
    let manifest;
    try { manifest = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { fail(`modules/${id}/module.json`, `invalid JSON (${e.message})`); }
    checkManifest(id, manifest);
    for (const e of Object.values(manifest.optional ?? {}).flat()) {
      const src = path.join(dir, id, ...optionalSource(e).split("/"));
      if (!fs.existsSync(src) || !fs.statSync(src).isFile()) fail(`modules/${id}/module.json`, `"optional" names "${e}", which the module does not ship (${optionalSource(e)})`);
      if (!e.includes("#") && (manifest.seed ?? []).some((g) => g === e || (g.endsWith("/**") && e.startsWith(g.slice(0, -2))))) fail(`modules/${id}/module.json`, `"optional" names "${e}", a seed: a seed is the project's once created`);
    }
    modules.set(id, { ...manifest, dir: path.join(dir, id) });
  }
  // Where the kit lives (owner/name on GitHub): the default of a placeholder a
  // module declares with "@kit-repository" — where a project sends what it
  // finds in a kit file. A fork names its own.
  if (meta.repository !== undefined && !/^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9_.-]+$/.test(meta.repository)) fail("kit.json", `"repository" must be <owner>/<name>`);
  const retired = checkRetired(meta.retired, modules);
  const kit = { name: meta.name, version: meta.version, repository: meta.repository, commit: checkoutCommit(root), root, modules, retired };
  for (const [id, m] of modules) for (const r of m.requires ?? []) if (!modules.has(r)) fail(`modules/${id}/module.json`, `requires unknown module "${r}"`);
  for (const [id, m] of modules) for (const c of m.incompatible ?? []) {
    const other = modules.get(c.module);
    if (!other) fail(`modules/${id}/module.json`, `"incompatible" names unknown module "${c.module}"`);
    if (!(other.incompatible ?? []).some((o) => o.module === id && o.guard === c.guard)) fail(`modules/${c.module}/module.json`, `"incompatible" must name "${id}" with guard ${c.guard}, as modules/${id}/module.json does`);
    if (closure({ modules }, [id]).has(c.module)) fail(`modules/${id}/module.json`, `"incompatible" names "${c.module}", which it requires`);
  }
  for (const id of modules.keys()) closure(kit, [id]); // throws on a cycle
  for (const [id, m] of modules) for (const r of m.replaces ?? []) {
    if (closure(kit, [id]).has(r)) fail(`modules/${id}/module.json`, `"replaces" names "${r}", which it requires`);
    if (modules.get(r)?.required) fail(`modules/${id}/module.json`, `"replaces" names "${r}", which is always installed`);
    if (m.incompatible?.some((c) => c.module === r)) fail(`modules/${id}/module.json`, `"replaces" and "incompatible" both name "${r}": a replaced module is never installed beside it`);
  }
  return kit;
}

// Every module that can be installed together: all of them, less those another shipped module replaces (`--all`).
export function everyModule(kit) {
  const replaced = new Set([...kit.modules.values()].flatMap((m) => m.replaces ?? []));
  return [...kit.modules.keys()].filter((id) => !replaced.has(id));
}

const retiredNote = (id, r) => `${id} was retired in ${r.since}: ${r.reason}`;

// The selection for a project: what it has installed (from its manifest) and what it asks for, carried to this
// kit. An installed module the kit retired is swapped for its successor, or dropped when it has none; one that a
// selected module replaces is dropped. Asking for a retired module, or for a module and one it replaces, is an
// error. notes say what was swapped or dropped, for the report.
export function carryForward(kit, installed = [], requested = []) {
  const notes = [];
  const ids = [];
  for (const id of requested) {
    const r = kit.retired?.[id];
    if (r && !kit.modules.has(id)) throw new Error(`${retiredNote(id, r)}${r.replacedBy ? ` — select ${r.replacedBy} instead` : ""}`);
  }
  for (const id of installed) {
    const r = kit.retired?.[id];
    if (!r || kit.modules.has(id)) { ids.push(id); continue; }
    if (r.replacedBy) { ids.push(r.replacedBy); notes.push({ module: id, by: r.replacedBy, why: retiredNote(id, r) }); }
    else notes.push({ module: id, why: `${retiredNote(id, r)}; its files left untouched are removed by \`update\`` });
  }
  ids.push(...requested);
  const chosen = new Set(ids);
  for (const id of [...chosen]) for (const old of kit.modules.get(id)?.replaces ?? []) {
    if (!chosen.has(old)) continue;
    if (requested.includes(old)) throw new Error(`${id} replaces ${old}: select one of them`);
    chosen.delete(old);
    if (!notes.some((n) => n.module === old)) notes.push({ module: old, by: id, why: `${id} replaces it` });
  }
  return { ids: [...chosen], notes };
}

function closure(kit, ids) {
  const seen = new Set();
  const visit = (id, trail) => {
    if (!kit.modules.has(id)) throw new Error(kit.retired?.[id] ? `${retiredNote(id, kit.retired[id])}` : `unknown module "${id}" (run \`list\` to see the available ones)`);
    if (trail.includes(id)) throw new Error(`dependency cycle: ${[...trail, id].join(" → ")}`);
    if (seen.has(id)) return;
    seen.add(id);
    for (const r of kit.modules.get(id).requires ?? []) visit(r, [...trail, id]);
  };
  for (const id of ids) visit(id, []);
  return seen;
}

// The modules to install for a selection: the selection, what it requires, and
// every module flagged "required". Returned in install order.
export function resolveSelection(kit, ids) {
  const required = [...kit.modules.values()].filter((m) => m.required).map((m) => m.id);
  const selected = closure(kit, [...required, ...ids]);
  for (const id of selected) for (const old of kit.modules.get(id).replaces ?? []) {
    if (selected.has(old)) throw new Error(`${id} replaces ${old}, which the selection still needs (${[...selected].filter((s) => kit.modules.get(s).requires?.includes(old)).join(", ") || "selected"}): it cannot be installed beside it`);
  }
  return [...selected].sort(byOrder(kit));
}

export function listModules(kit) {
  return [...kit.modules.keys()].sort(byOrder(kit)).map((id) => {
    const { dir, ...m } = kit.modules.get(id);
    return m;
  });
}
