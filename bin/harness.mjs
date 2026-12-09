#!/usr/bin/env node
// harness — install claude-template modules into a project. No dependency
// beyond Node (>= 20). Exit codes: 0 done, 1 error, 2 done but conflicts were
// left untouched, 3 `update --check` found the project behind the kit.
import { parseArgs } from "node:util";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { loadKit, listModules, resolveSelection, carryForward, everyModule, PHASES } from "../lib/kit.mjs";
import { byHandBetween } from "../lib/changelog.mjs";
import { readFragments, FRAGMENTS } from "../lib/release.mjs";
import { buildPlan, applyPlan, buildRemoval, applyRemoval, summarize, readManifest, resolveValues, pendingWork, drift, selector, kitVersion, MANIFEST } from "../lib/install.mjs";

const USAGE = `claude-template — a modular Claude Code harness for a project

  node bin/harness.mjs list [--json]              the modules, by adoption phase
  node bin/harness.mjs init <dir> [options]       install modules into <dir>
  node bin/harness.mjs add <dir> --modules a,b    add modules to an initialised project
  node bin/harness.mjs adopt <dir> --modules a,b  install into a project that already has its own
                                                  version of some kit files: they are kept and recorded
  node bin/harness.mjs show <dir> <file>          print the kit's version of a file, to compare
  node bin/harness.mjs status <dir>               what is installed, what drifted, what is left to write
  node bin/harness.mjs update <dir> [options]     refresh the kit-owned files left untouched
  node bin/harness.mjs remove <dir> --modules a,b take modules out of an initialised project

Options for init / add / adopt:
  --modules a,b    module ids (what they require is added; "core" always is)
  --all            every module
  --set KEY=VALUE  a placeholder value (repeatable); defaults are used otherwise
  --dry-run        show the plan, write nothing
  --force          overwrite kit files that differ in the project (never the
                   project-owned seeds such as CLAUDE.md)

Options for update:
  --modules a,b    only the files of these installed modules
  --only <path>    only this file, or this directory and what is under it
                   (repeatable; with --modules, a file must match both)
  --set KEY=VALUE  change a placeholder value (repeatable): the files that carry
                   it are rendered again, and the value is recorded
  --check          write nothing; exit 3 when something would change, the kit
                   version the manifest records included (not with --modules
                   or --only: a selection never writes it)
  --merge          a kit file edited here and changed in the kit: merge the two
                   when they do not overlap (needs git, and the kit as a git
                   checkout with its history); otherwise it stays a conflict
  --dry-run        show the plan, write nothing
  --force          overwrite the kit files edited in the project
An update also removes the files the kit no longer ships, when they are still
as installed. A partial update leaves the rest recorded as it was: the next
update, or --check, still lists it.

adopt writes what init would, except that a kit file the project already has
with other content is not a conflict: it stays, recorded as a kit file edited
here. status lists these files, show prints the kit's version of one
(--modules and --set as for init when the project is not initialised), and
update reports a conflict when the kit later changes one.

Option for adopt:
  --decline-fragments  record the sections that have no slot in the project's
                   instruction files as declined: they are not proposed again
                   (remove a key from "declined" in the manifest to undo)

remove deletes the files of the modules named that are still as installed,
takes their sections out of the instruction files and their blocks out of
.gitignore, and drops them from the manifest. What the project wrote stays and
is listed: a kit file edited here (--force deletes it too), a project-owned
file that was filled in, a section that was reworded. It refuses a module that
another installed one requires unless both are named, and "core". What a module
had you set up outside the files (repository settings, secrets, labels, git
configuration) is yours to undo. --dry-run shows the plan; exit 2 when
something of the kit's is left to remove by hand.

Without --modules or --all, init asks which modules to install when run in a
terminal. Running init again is safe: files already in place are left alone.`;

// A reader that closes early (`… | head`) is not an error: the report stops,
// the work goes on and the exit code is the one the command earned. The error
// event comes after the write that caused it, and a command writes its files
// in the same turn as its report, so nothing is left half done.
let readerGone = false;
process.stdout.on("error", (e) => { if (e.code !== "EPIPE") throw e; readerGone = true; });
const out = (s = "") => { if (!readerGone) process.stdout.write(`${s}\n`); };
class Usage extends Error {}

function parseSets(list = []) {
  const given = {};
  for (const item of list) {
    const eq = item.indexOf("=");
    if (eq < 1) throw new Usage(`--set expects KEY=VALUE, got "${item}"`);
    given[item.slice(0, eq)] = item.slice(eq + 1);
  }
  return given;
}

function requireDir(dir, { create = false } = {}) {
  if (!dir) throw new Usage("missing <dir>");
  const abs = path.resolve(dir);
  if (!fs.existsSync(abs)) {
    if (!create) throw new Usage(`${abs} does not exist`);
    fs.mkdirSync(abs, { recursive: true });
  } else if (!fs.statSync(abs).isDirectory()) throw new Usage(`${abs} is not a directory`);
  return abs;
}

function printList(kit, installed = []) {
  for (const phase of PHASES) {
    const mods = listModules(kit).filter((m) => m.phase === phase);
    if (!mods.length) continue;
    out(`\n${phase}`);
    for (const m of mods) {
      const flags = [m.required ? "always installed" : null, installed.includes(m.id) ? "installed" : null, m.requires?.length ? `requires ${m.requires.join(", ")}` : null].filter(Boolean);
      out(`  ${m.id.padEnd(16)} ${m.title}${flags.length ? `  (${flags.join("; ")})` : ""}`);
      out(`  ${"".padEnd(16)} ${m.summary}`);
    }
  }
}

async function askModules(kit, rl) {
  printList(kit);
  const recommended = listModules(kit).filter((m) => m.required || m.recommended).map((m) => m.id);
  const answer = (await rl.question(`\nModules to install — ids separated by commas, "all", or Enter for the day-1 set [${recommended.join(", ")}]: `)).trim();
  if (!answer) return recommended;
  if (answer === "all") return everyModule(kit);
  return answer.split(",").map((s) => s.trim()).filter(Boolean);
}

async function askValues(kit, selected, given, previous, target, rl) {
  const { specs, values } = resolveValues(kit, selected, {}, previous, target);
  for (const [key, spec] of Object.entries(specs)) {
    if (Object.hasOwn(given, key) || (previous && Object.hasOwn(previous, key))) continue;
    for (;;) {
      const answer = (await rl.question(`${spec.prompt} [${values[key]}]: `)).trim();
      if (!answer) break;
      if (new RegExp(`^(?:${spec.pattern})$`).test(answer)) { given[key] = answer; break; }
      out(`  must match ${spec.pattern}`);
    }
  }
  return given;
}

function report(kit, plan, { dryRun, mode }) {
  const s = summarize(plan);
  const verb = dryRun ? "would be " : "";
  out(`${kit.name} ${kit.version}${kit.commit ? ` (${kit.commit.slice(0, 7)}${kit.commit.endsWith("-dirty") ? ", uncommitted changes" : ""})` : ""} → ${plan.target}${dryRun ? "  (dry run, nothing written)" : ""}`);
  out(`modules: ${plan.selected.join(", ")}${plan.added.length && plan.previous ? `  (new: ${plan.added.join(", ")})` : ""}`);
  const line = (label, items) => { if (items.length) { out(`\n${label} (${items.length})`); for (const i of items) out(`  ${i}`); } };
  line(`modules ${verb}replaced or dropped — their files left untouched go, the values both declare stay`, (plan.replaced ?? []).map((n) => `${n.module}${n.by ? ` → ${n.by}` : ""}  (${n.why})`));
  line(`sections and blocks of replaced modules ${verb}taken out`, [...(plan.carriedOut?.fragmentsRemoved ?? []), ...(plan.carriedOut?.blocksRemoved ?? [])]);
  line("sections and blocks of replaced or retired modules NOT taken out — not found as inserted, or no longer known to the kit; remove them by hand", [...(plan.carriedOut?.fragmentsLeft ?? []).map((f) => `${f.target}  (${f.key})`), ...(plan.carriedOut?.blocksLeft ?? [])]);
  line(`${verb}created`, s.created);
  line(`${verb}updated`, s.updated);
  line(`${verb}merged — the project's changes and the kit's, to read before committing`, s.merged);
  line(`${verb}appended to`, s.appended);
  line(`${verb}removed — no longer shipped by the kit or turned off, untouched here`, s.removed);
  line(`fragments ${verb}inserted`, s.fragmentsInserted);
  line("kept — project-owned files already present", s.kept);
  line(`${dryRun ? "would be " : ""}adopted — the project's own version stays, recorded as a kit file edited here (lines only here / only in the kit)`, s.adopted.map((a) => `${a.file}  [${a.module}]  +${a.onlyHere} / -${a.onlyKit}`));
  if (mode === "update") line("left alone — edited in the project, unchanged in the kit", s.local);
  line("newer version in the kit — run `update` to refresh", s.outdated);
  line("CONFLICTS — left untouched, compare by hand or re-run with --force", s.conflicts.map((c) => `${c.file}  (${c.why})`));
  line("fragments NOT inserted — the slot is gone from the file, paste them by hand", s.fragmentsMissingSlot.map((f) => `${f.source} → ${f.target}`));
  line(`fragments ${verb}taken out — turned off`, s.fragmentsOffRemoved);
  line("fragments turned off and NOT taken out — not found as inserted; remove them by hand", s.fragmentsOffLeft.map((f) => `${f.source} → ${f.target}`));
  line(`fragments ${verb}declined — no slot for them, not proposed again`, s.fragmentsDeclined.map((f) => `${f.source} → ${f.target}`));
  line("no longer shipped by the kit or turned off, and edited here or yours to begin with — remove by hand if unused", s.dropped);
  line("no longer shipped by the kit — `update` removes the ones left untouched", s.pendingRemoval);
  line("not selected — still behind the kit", s.deferred);
  if (!s.created.length && !s.updated.length && !s.appended.length && !s.fragmentsInserted.length && !s.fragmentsOffRemoved.length && !s.removed.length && !s.merged.length) out(`\nnothing to write: the project is in step with the kit for ${s.deferred.length ? "this selection" : "these modules"}`);
  return s;
}

function nextSteps(kit, plan) {
  const steps = plan.added.flatMap((id) => (kit.modules.get(id).postInstall ?? []).map((text) => `[${id}] ${text}`));
  if (steps.length) { out("\nNext steps"); for (const step of steps) out(`  - ${step}`); }
  const todos = pendingWork(plan.target, plan.manifest);
  const total = todos.reduce((n, t) => n + t.count, 0);
  if (total) out(`\n${total} TODO(harness) marker(s) left to fill in ${todos.length} file(s) — \`node bin/harness.mjs status <dir>\` lists them.`);
}

async function install(kit, cmd, dir, opt) {
  const target = requireDir(dir, { create: cmd === "init" });
  const previous = readManifest(target);
  if (cmd === "add" && !previous) throw new Usage(`${target} is not initialised (no ${MANIFEST}); use init`);
  if (opt.only || opt.check || opt.merge) throw new Usage(`--only, --check and --merge belong to \`update\`, not to \`${cmd}\``);
  if (opt["decline-fragments"] && cmd !== "adopt") throw new Usage("--decline-fragments belongs to `adopt`");
  const given = parseSets(opt.set);
  const interactive = process.stdin.isTTY && process.stdout.isTTY;
  let moduleIds;
  if (opt.all && opt.modules) throw new Usage("--all and --modules are exclusive");
  if (opt.all) moduleIds = everyModule(kit);
  else if (opt.modules !== undefined) moduleIds = opt.modules.split(",").map((s) => s.trim()).filter(Boolean);
  else if (previous && cmd === "init") moduleIds = [];
  else if (!interactive) throw new Usage("pass --modules <ids> or --all (no terminal to ask)");
  if (interactive && (moduleIds === undefined || !opt.set)) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      moduleIds ??= await askModules(kit, rl);
      const selected = resolveSelection(kit, carryForward(kit, previous?.modules ?? [], moduleIds).ids);
      await askValues(kit, selected, given, previous?.values, target, rl);
    } finally { rl.close(); }
  }
  if (cmd === "adopt" && opt.force) throw new Usage("adopt keeps the project's files: it does not go with --force");
  const plan = buildPlan({ kit, target, moduleIds, given, mode: cmd === "adopt" ? "adopt" : "install", force: Boolean(opt.force), declineFragments: Boolean(opt["decline-fragments"]) });
  const s = report(kit, plan, { dryRun: opt["dry-run"], mode: "install" });
  if (cmd === "adopt") {
    out("\nby module            created  identical  adopted  seeds kept  conflicts");
    for (const m of s.byModule) out(`  ${m.module.padEnd(18)} ${String(m.created).padStart(7)}  ${String(m.identical).padStart(9)}  ${String(m.adopted).padStart(7)}  ${String(m.kept).padStart(10)}  ${String(m.conflicts).padStart(9)}`);
  }
  if (s.adopted.length) out(`\ncompare one with the kit's version: node bin/harness.mjs show <dir> <file> | diff - <file>`);
  if (!opt["dry-run"]) { applyPlan(plan); nextSteps(kit, plan); }
  return s.conflicts.length ? 2 : 0;
}

function update(kit, dir, opt) {
  const target = requireDir(dir);
  const installed = readManifest(target);
  if (!installed) throw new Usage(`${target} is not initialised (no ${MANIFEST})`);
  if (opt.all) throw new Usage("update takes --modules or --only, not --all: without either it covers every installed module");
  if (opt["decline-fragments"]) throw new Usage("--decline-fragments belongs to `adopt`");
  if (opt.merge && opt.force) throw new Usage("--merge keeps the project's changes, --force drops them: choose one");
  if (opt.check && opt.force) throw new Usage("--check writes nothing: it does not go with --force");
  const modules = (opt.modules ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (opt.modules !== undefined && !modules.length) throw new Usage("--modules expects module ids");
  const carriedIds = carryForward(kit, installed.modules).ids;
  for (const id of modules) {
    if (kit.retired?.[id] && !kit.modules.has(id)) throw new Usage(`${id} was retired in ${kit.retired[id].since}: \`update\` without --modules carries the project over`);
    if (!carriedIds.includes(id)) throw new Usage(`${id} is not installed here (installed: ${carriedIds.join(", ")}); \`add\` installs a module`);
  }
  const only = opt.only ?? [];
  const select = selector({ modules, only });
  const plan = buildPlan({ kit, target, given: parseSets(opt.set), mode: "update", force: Boolean(opt.force), select, merge: Boolean(opt.merge) });
  const known = [...plan.files.keys(), ...Object.keys(installed.files)];
  for (const p of only) if (!known.some((rel) => selector({ only: [p] })("", rel))) throw new Usage(`--only ${p}: no installed module ships such a file or directory`);
  const from = plan.previous.kit?.version;
  if (from && from !== kit.version) out(`kit ${from} → ${kit.version}`);
  const dryRun = Boolean(opt["dry-run"] || opt.check);
  const s = report(kit, plan, { dryRun, mode: "update" });
  if (!dryRun) applyPlan(plan);
  // What no update does: the steps the changelog gives for the versions
  // crossed. Listed until the manifest names the new version; never counted
  // as "behind", since the installer cannot tell whether they were done.
  const steps = byHandBetween(kit.root, from, kit.version);
  if (steps.length) {
    out(`\nBY HAND — not done by \`update\`, from CHANGELOG.md (${steps.length} version(s) crossed; check each one)`);
    for (const e of steps) out(`  ${e.version}  ${e.byHand.replace(/\n+/g, "\n          ")}`);
  }
  // A kit ahead of its last release: fragments wait in changes/. The files are
  // those of the checkout, the version is still the last release's, and the
  // By hand steps of the fragments are in no changelog entry yet. Said here,
  // with the steps; not counted as "behind" either. The kit updating its own
  // root is where fragments are written: nothing to say there.
  if (fs.realpathSync(target) !== fs.realpathSync(kit.root)) {
    let waiting = [], unread = "";
    try { waiting = readFragments(kit.root); } catch (e) { unread = e.message; }
    if (waiting.length || unread) {
      const commit = kit.commit ? `the files are those of commit ${kit.commit.slice(0, 7)}, which the manifest records beside that version` : "the files are those of this copy of the kit, which the manifest's version does not name";
      out(`\nUNRELEASED — this kit is ahead of its release ${kit.version}: ${unread ? "" : `${waiting.length} `}changelog fragment(s) wait in ${FRAGMENTS}/; ${commit}. Their By hand steps are in no CHANGELOG.md entry yet; the update that crosses their release lists them again`);
      for (const f of waiting.filter((f) => !f.nothing)) out(`  ${f.file}  ${f.byHand.replace(/\n+/g, "\n          ")}`);
      const nothing = waiting.filter((f) => f.nothing).map((f) => f.file);
      if (nothing.length) out(`  nothing by hand: ${nothing.join(", ")}`);
      if (unread) out(`  not read as fragments, open them:\n    ${unread.replace(/\n/g, "\n    ")}`);
    }
  }
  if (opt.check) {
    const behind = s.created.length + s.updated.length + s.merged.length + s.appended.length + s.fragmentsInserted.length + s.removed.length + s.conflicts.length + s.dropped.length;
    // Every file in step, the manifest still naming an older kit: `update`
    // would write the manifest, and the By hand steps above stay listed until
    // it does. A selection never writes the version, so it is not asked about.
    const stamp = !modules.length && !only.length && Boolean(from) && from !== kit.version;
    if (behind) out(`\nbehind the kit: ${behind} item(s)`);
    else if (stamp) out(`\nbehind the kit: only the version the manifest records (${from}); \`update\` writes ${kit.version}`);
    return behind || stamp ? 3 : 0;
  }
  return s.conflicts.length ? 2 : 0;
}

function remove(kit, dir, opt) {
  const target = requireDir(dir);
  if (!readManifest(target)) throw new Usage(`${target} is not initialised (no ${MANIFEST})`);
  if (opt.all) throw new Usage("remove takes --modules: name what goes");
  for (const k of ["set", "only", "check", "merge", "decline-fragments"]) if (opt[k]) throw new Usage(`--${k} does not go with \`remove\``);
  const moduleIds = (opt.modules ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!moduleIds.length) throw new Usage("remove expects --modules <ids>");
  const plan = buildRemoval({ kit, target, moduleIds, force: Boolean(opt.force) });
  const dryRun = Boolean(opt["dry-run"]);
  const verb = dryRun ? "would be " : "";
  out(`${kit.name} ${kit.version} → ${plan.target}${dryRun ? "  (dry run, nothing written)" : ""}`);
  out(`removed: ${plan.gone.join(", ")}`);
  out(`modules: ${plan.remaining.join(", ")}`);
  const line = (label, items) => { if (items.length) { out(`\n${label} (${items.length})`); for (const i of items) out(`  ${i}`); } };
  line(`${verb}deleted`, plan.deleted);
  line(`sections ${verb}taken out`, plan.fragmentsRemoved);
  line(`blocks ${verb}taken out`, plan.blocksRemoved);
  line("kept — project-owned files that were filled in; delete them if they are of no use", plan.keptSeeds);
  line("LEFT IN PLACE — kit files edited here; delete them by hand, or re-run with --force", plan.keptEdited);
  line("sections NOT taken out — not found as they were inserted; remove them by hand", plan.fragmentsLeft.map((f) => `${f.target}  (${f.source ?? f.key})`));
  line("blocks NOT taken out — edited here; remove them by hand, or re-run with --force", plan.blocksLeft);
  out("\nWhat these modules had you set up outside the files (repository settings, secrets, labels, git configuration) is yours to undo: their convention pages say what that was.");
  if (!dryRun) applyRemoval(plan);
  return plan.keptEdited.length || plan.fragmentsLeft.length || plan.blocksLeft.length ? 2 : 0;
}

function show(kit, dir, file, opt) {
  const target = requireDir(dir);
  if (!file) throw new Usage("show expects <dir> <file>");
  if (opt.all && opt.modules) throw new Usage("--all and --modules are exclusive");
  const moduleIds = opt.all ? everyModule(kit) : (opt.modules ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!readManifest(target) && !moduleIds.length) throw new Usage(`${target} is not initialised: name the modules with --modules or --all`);
  if (!readerGone) process.stdout.write(kitVersion({ kit, target, moduleIds, given: parseSets(opt.set), rel: file }));
  return 0;
}

function status(kit, dir, opt) {
  const target = requireDir(dir);
  const manifest = readManifest(target);
  if (!manifest) throw new Usage(`${target} is not initialised (no ${MANIFEST})`);
  const d = drift(target, manifest);
  const todos = pendingWork(target, manifest);
  const carried = carryForward(kit, manifest.modules);
  const available = listModules(kit).map((m) => m.id).filter((id) => !carried.ids.includes(id) && !manifest.modules.includes(id));
  if (opt.json) { out(JSON.stringify({ kit: manifest.kit, current: kit.version, modules: manifest.modules, retired: carried.notes, available, values: manifest.values, ...d, todos }, null, 2)); return 0; }
  out(`${target}`);
  out(`installed from ${manifest.kit?.name ?? "?"} ${manifest.kit?.version ?? "?"}${typeof manifest.kit?.commit === "string" ? ` (${manifest.kit.commit.slice(0, 7)})` : ""}${manifest.kit?.version !== kit.version ? `  (this kit is ${kit.version}: \`update\` refreshes untouched files)` : ""}`);
  out(`modules:   ${manifest.modules.join(", ")}`);
  const notes = carried.notes;
  if (notes.length) out(`retired:   ${notes.map((n) => `${n.module}${n.by ? ` → ${n.by}` : ""}`).join(", ")} — \`update\` carries the project over (${notes.map((n) => n.why).join("; ")})`);
  out(`available: ${available.join(", ") || "(all installed)"}`);
  const line = (label, items) => { if (items.length) { out(`\n${label} (${items.length})`); for (const i of items) out(`  ${i}`); } };
  line("kit files edited in the project", d.modified);
  line("sections declined at adoption — the project's files cover them their own way", manifest.declined ?? []);
  line("installed files that are gone", d.missing);
  line("TODO(harness) markers left to fill", todos.map((t) => `${t.file}  ×${t.count}`));
  if (!d.modified.length && !d.missing.length && !todos.length) out("\nno drift, nothing left to fill");
  return 0;
}

async function main(argv) {
  const { values: opt, positionals } = parseArgs({
    args: argv, allowPositionals: true,
    options: { modules: { type: "string" }, all: { type: "boolean" }, set: { type: "string", multiple: true }, "dry-run": { type: "boolean" }, only: { type: "string", multiple: true }, check: { type: "boolean" }, merge: { type: "boolean" }, "decline-fragments": { type: "boolean" }, force: { type: "boolean" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" } },
  });
  const [cmd, dir, ...extra] = positionals;
  if (opt.help || !cmd || cmd === "help") { out(USAGE); return 0; }
  if (extra.length > (cmd === "show" ? 1 : 0)) throw new Usage(`unexpected argument "${extra[cmd === "show" ? 1 : 0]}"`);
  const kit = loadKit();
  switch (cmd) {
    case "list":
      if (opt.json) out(JSON.stringify({ name: kit.name, version: kit.version, modules: listModules(kit) }, null, 2));
      else { out(`${kit.name} ${kit.version}`); printList(kit); }
      return 0;
    case "init": case "add": case "adopt": return install(kit, cmd, dir, opt);
    case "show": return show(kit, dir, extra.shift(), opt);
    case "update": return update(kit, dir, opt);
    case "remove": return remove(kit, dir, opt);
    case "status": return status(kit, dir, opt);
    default: throw new Usage(`unknown command "${cmd}"`);
  }
}

main(process.argv.slice(2)).then(
  (code) => { process.exitCode = code; },
  (e) => { process.stderr.write(`harness: ${e.message}\n${e instanceof Usage ? "\n(node bin/harness.mjs --help)\n" : ""}`); process.exitCode = 1; },
);
