// node --test test/*.test.mjs — end-to-end: install modules into a scratch project, run its gate, add, update, conflict.
// Needs git and bash. The gate runs offline, and with CI unset so a guard whose tool is missing skips.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { entries as changelogEntries, byHandBetween } from "../lib/changelog.mjs";
import { nextVersion } from "../lib/release.mjs";
import { loadKit, listModules, everyModule, KIT_ROOT } from "../lib/kit.mjs";
import { loadToolOutputs, replayToolOutput } from "../lib/tool-output.mjs";
import { buildPlan, applyPlan, buildRemoval, applyRemoval, summarize, readManifest, drift, walk, MANIFEST } from "../lib/install.mjs";

const kit = loadKit();
const CLI = path.join(KIT_ROOT, "bin/harness.mjs");
const ALL = listModules(kit).map((m) => m.id);
// What can be installed together: every module but those another one replaces (`--all` leaves them out).
const TOGETHER = everyModule(kit);
const tmp = (prefix = "harness-e2e-") => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
// Under `node --test`, NODE_TEST_CONTEXT is set, and a `node --test` started with it in its environment exits 0
// whatever its tests do. The gate runs the modules' self-tests that way (AG-1, PL-1, WD-1…), so the guards clear it
// (_lib.sh). gate() below starts the gate with it set, however this suite is run: as a project's own tests would.
const ENV = process.env;
const run = (cwd, cmd, args, opts = {}) => spawnSync(cmd, args, { cwd, encoding: "utf8", env: ENV, ...opts });
const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", input: "" });
const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), "utf8");
const write = (dir, rel, text, mode) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); if (mode) fs.chmodSync(path.join(dir, rel), mode); };
const install = (target, moduleIds, extra = {}) => { const plan = buildPlan({ kit, target, moduleIds, given: { PROJECT_NAME: "demo-app" }, ...extra }); applyPlan(plan); return plan; };

// The gate reads tracked files (AG-2, the TODO count): put the tree in an index first.
function gate(dir, ...args) {
  assert.equal(run(dir, "git", ["init", "-q", "-b", "main"]).status, 0, "git init");
  assert.equal(run(dir, "git", ["add", "-A"]).status, 0, "git add");
  return run(dir, "bash", ["scripts/security-checks.sh", ...(args.length ? args : ["--offline"])], { env: { ...ENV, CI: "", NODE_TEST_CONTEXT: "child-v8" } });
}
const output = (r) => `${r.stdout}\n${r.stderr}`;

// A directory of links to a few commands, given to a guard as its whole PATH. Each command is linked from a place
// where it works alone: some sessions put a stand-in first on PATH — an `rm` that refuses, or one that hands over to
// the next `rm` on PATH and finds none in such a directory. So every place PATH names is tried, and for a command
// with a probe the first copy that does its job is the one linked. Returns the names with no working copy.
const PROBES = {
  rm: (exe) => {
    const dir = tmp("harness-probe-"), file = path.join(dir, "file"), bin = path.join(dir, "bin");
    fs.writeFileSync(file, ""); fs.mkdirSync(bin); fs.symlinkSync(exe, path.join(bin, "rm"));
    spawnSync(path.join(bin, "rm"), [file], { env: { PATH: bin } });
    const deleted = !fs.existsSync(file);
    fs.rmSync(dir, { recursive: true, force: true });
    return deleted;
  },
};
function linkTools(bin, tools) {
  const missing = [];
  for (const tool of tools) {
    const places = run(os.tmpdir(), "bash", ["-c", `type -aP ${tool}`]).stdout.split("\n").filter((p) => path.isAbsolute(p));
    const found = places.find((p) => !PROBES[tool] || PROBES[tool](p));
    if (found) fs.symlinkSync(found, path.join(bin, tool)); else missing.push(tool);
  }
  return missing;
}
// On a CI runner every command is there and works: a missing one is a failure. Elsewhere, a machine where no `rm`
// deletes says so and the test is skipped, rather than failing on an assertion that is not about the change.
function noWorkingRm(t, missing) {
  if (process.env.CI || !missing.includes("rm")) return false;
  t.skip("no rm on this machine's PATH deletes a file when it is run alone: the guard cannot be exercised here");
  return true;
}

// What a session loads of CLAUDE.md: the file without its block-level HTML comments. Same narrow definition as CM-1
// (a comment opening at column 0, outside a code fence, whose closing --> ends its line), written a second time here
// on purpose: the test below compares the two.
function loadedBytes(text) {
  let hidden = 0, pending = 0, inComment = false, fence = "";
  for (const line of text.split("\n").slice(0, text.endsWith("\n") ? -1 : undefined)) {
    const len = Buffer.byteLength(line) + 1;
    if (inComment) {
      const i = line.indexOf("-->");
      if (i < 0) { pending += len; continue; }
      if (!line.slice(i + 3).trim()) hidden += pending + len;
      inComment = false; pending = 0; continue;
    }
    const f = /^ {0,3}(```|~~~)/.exec(line)?.[1][0] ?? "";
    if (fence) { if (f === fence) fence = ""; continue; }
    if (f) { fence = f; continue; }
    if (line.startsWith("<!--")) {
      const i = line.indexOf("-->");
      if (i < 0) { inComment = true; pending = len; continue; }
      if (!line.slice(i + 3).trim()) hidden += len;
    }
  }
  return Buffer.byteLength(text) - hidden;
}

for (const id of ALL) {
  test(`${id}: installs with what it requires, leaves no placeholder, passes its own gate`, () => {
    const dir = tmp();
    const plan = install(dir, [id]);
    assert.deepEqual(summarize(plan).fragmentsMissingSlot, []);
    for (const rel of walk(dir)) if (!rel.startsWith(".git/")) assert.doesNotMatch(read(dir, rel), /__HARNESS_[A-Z0-9_]+__/, `${rel} still has a placeholder`);
    const r = gate(dir);
    assert.equal(r.status, 0, `the gate fails in a project with only ${plan.selected.join(", ")}:\n${output(r)}`);
  });
}

test("all modules together: one gate, every fragment placed, CLAUDE.md well under its budget, idempotent", () => {
  const dir = tmp();
  const plan = install(dir, TOGETHER);
  assert.deepEqual(plan.fragments.filter((f) => f.status !== "insert").map((f) => `${f.key}: ${f.status}`), [], "every fragment finds its slot when everything is installed");
  const r = gate(dir);
  assert.equal(r.status, 0, output(r));
  const budget = Number(/harness:budget (\d+)/.exec(read(dir, "CLAUDE.md"))[1]);
  const size = loadedBytes(read(dir, "CLAUDE.md"));
  assert.match(r.stdout, new RegExp(`CM-1: CLAUDE\\.md loads ${size} bytes into a session`), "the guard and this test count the same bytes");
  assert.ok(size <= budget * 0.6, `CLAUDE.md loads ${size} bytes with every module: leave the project at least 40% of its ${budget}-byte budget`);
  const rules = fs.readdirSync(path.join(dir, ".claude/rules"));
  assert.ok(rules.length >= 4, "the path-scoped rules are installed");
  assert.equal(run(dir, "git", ["check-ignore", "-q", `.claude/rules/${rules[0]}`]).status, 1, "a rule file is not ignored by git: it is shared, like an agent");
  const passes = /\n\n((?:(?:1\. | {3})[^\n]*\n)+)\nInstruction files are executed/.exec(read(dir, "CLAUDE.md"))?.[1].split("\n").filter((l) => l.startsWith("1. "));
  assert.ok(passes?.length >= 5, "the review passes of every module and the built-in ones form one numbered list, with nothing at the left margin between them");
  for (const p of passes) assert.match(p, /^1\. \*\*[^*]+\*\* \(tiers? [23]/, p);
  const again = summarize(buildPlan({ kit, target: dir }));
  assert.deepEqual([again.created, again.updated, again.appended, again.fragmentsInserted, again.conflicts, again.outdated], [[], [], [], [], [], []], "a second run writes nothing");
  assert.deepEqual(drift(dir, readManifest(dir)), { modified: [], missing: [] });
  assert.deepEqual(readManifest(dir).modules, plan.selected);
  const hashed = Object.values(readManifest(dir).files).filter((f) => f.sha256).length;
  assert.match(r.stdout, new RegExp(`HD-1: ${hashed} kit file\\(s\\) identical`), "the guard hashes every kit-owned file the way the installer does");
  assert.doesNotMatch(r.stdout, /HD-1: \d+ kit file\(s\) differ/);
});

// A module's pinned tool writes files the installer never does (docs/module-authoring.md § A pinned tool's output):
// replayed next to every module it is not declared incompatible with, they leave the gate green. Next to a module
// it is declared incompatible with, the declared guard goes red: a declaration that no longer holds is caught too.
const recordings = loadToolOutputs(kit);
for (const [id, rec] of recordings) {
  const incompatible = (kit.modules.get(id).incompatible ?? []).map((c) => c.module);
  test(`${id}: what ${rec.run.join(" ")} writes at the pin keeps the gate green next to every other module`, () => {
    const dir = tmp();
    install(dir, TOGETHER.filter((m) => !incompatible.includes(m)));
    replayToolOutput(rec, dir);
    const r = gate(dir);
    assert.equal(r.status, 0, `the gate fails once ${rec.pin.package}@${rec.pin.version} has run (${rec.run.join(" ")}):\n${output(r)}`);
  });
  for (const c of kit.modules.get(id).incompatible ?? []) test(`${id} and ${c.module}: declared incompatible, ${c.guard} goes red once ${rec.run.join(" ")} has run`, () => {
    const dir = tmp();
    install(dir, [id, c.module]);
    const before = gate(dir);
    assert.equal(before.status, 0, `installed together, before the tool runs, the two modules pass:\n${output(before)}`);
    replayToolOutput(rec, dir);
    const r = gate(dir);
    assert.equal(r.status, 1, `declared incompatible, yet the gate passes: drop the declaration from both module.json files and both pages\n${output(r)}`);
    assert.match(output(r), new RegExp(`\\b${c.guard}: `), `the declared guard ${c.guard} is the one that fails:\n${output(r)}`);
  });
}

// The replay writes what a tool writes, links included, and the gate reads it as committed.
test("replayToolOutput: a recorded link reaches the gate as a link", () => {
  if (!kit.modules.has("headroom")) return;
  const dir = tmp();
  install(dir, ["headroom"]);
  replayToolOutput({ entries: { ".agents/skills/x/SKILL.md": { file: "---\nname: x\n---\n" }, ".claude/skills/x": { link: "../../.agents/skills/x" }, "tools/x.sh": { file: "#!/bin/sh\n", executable: true } } }, dir);
  assert.ok(fs.lstatSync(path.join(dir, ".claude/skills/x")).isSymbolicLink());
  assert.equal(fs.statSync(path.join(dir, "tools/x.sh")).mode & 0o111, 0o111);
  const r = gate(dir);
  assert.equal(r.status, 1, output(r));
  assert.match(output(r), /HR-1: committed as a symlink or a submodule[^\n]*\.claude\/skills\/x/);
});

// HD-1 lists, without the kit, what `status` lists with it. A note, never a failure: a project may edit a kit file.
test("HD-1: the gate lists the kit files that drifted from their recorded hash, and stays green", () => {
  const dir = tmp();
  install(dir, []);
  write(dir, "scripts/guards.d/_lib.sh", `${read(dir, "scripts/guards.d/_lib.sh")}# edited in the project\n`);
  fs.rmSync(path.join(dir, "docs/conventions/claude-md.md"));
  write(dir, "CLAUDE.md", read(dir, "CLAUDE.md").replace("docs/conventions/claude-md.md", "docs/conventions/local-gate.md"));
  assert.deepEqual(drift(dir, readManifest(dir)), { modified: ["scripts/guards.d/_lib.sh"], missing: ["docs/conventions/claude-md.md"] });
  const r = gate(dir);
  assert.equal(r.status, 0, output(r));
  const listed = /HD-1: 2 kit file\(s\) differ[^\n]*\n((?: {10}[^\n]+\n)+)/.exec(r.stdout)?.[1].trim().split("\n").map((l) => l.trim());
  assert.deepEqual(listed, ["docs/conventions/claude-md.md  (missing)", "scripts/guards.d/_lib.sh"], output(r));
  assert.doesNotMatch(r.stdout, /CLAUDE\.md  /, "a seed carries no hash: filling it is not drift");
  // a manifest the awk cannot read says so instead of reporting a clean tree
  write(dir, MANIFEST, JSON.stringify(readManifest(dir)));
  assert.match(gate(dir).stdout, /HD-1: no hashed file could be read/);
});

// The one-run installation the README and the harness-init skill give for a new repository: day-1 set, CI, merge on approval.
test("day-1 and the pull-request flow install in one run, and the CI workflow carries the name pr-lifecycle waits for", () => {
  const command = /init \. --modules (git-hooks,agents,security-review,ci-security,ci-workflow,pr-lifecycle) --set MERGE_ON_APPROVAL=squash\n/;
  const ids = command.exec(read(KIT_ROOT, "README.md"))?.[1];
  assert.ok(ids, "the README gives the command");
  assert.equal(command.exec(read(KIT_ROOT, "skills/harness-init/SKILL.md"))?.[1], ids, "the skill gives the same one");
  const dir = tmp();
  const r = cli("init", dir, "--modules", ids, "--set", "CI_WORKFLOW=Build and test", "--set", "MERGE_ON_APPROVAL=squash");
  assert.equal(r.status, 0, output(r));
  assert.match(read(dir, ".github/workflows/ci.yml"), /^name: Build and test\n/);
  assert.match(read(dir, ".github/workflows/pr-lifecycle.yml"), /^    workflows: \["Build and test", /m);
  assert.match(read(dir, ".github/workflows/pr-lifecycle.yml"), /^ {10}MERGE_METHOD: squash$/m, "an approval merges");
  const g = gate(dir);
  assert.equal(g.status, 0, output(g));
  assert.doesNotMatch(g.stdout, /security\.yml is not called by any workflow|no workflow named/, "nothing is left to wire by hand");
});

test("core alone says nothing about what is not installed", () => {
  const dir = tmp();
  install(dir, []);
  const claude = read(dir, "CLAUDE.md");
  assert.doesNotMatch(claude, /## Delegation|agent-bash-guard|pr-lifecycle|auto-merge|weekly digest/i);
  assert.match(claude, /Guidance for Claude Code in the demo-app repository/);
  assert.ok(!fs.existsSync(path.join(dir, ".claude/agents")));
  assert.match(read(dir, ".gitignore"), /# >>> claude-template\n[\s\S]*!\.claude\/harness\.json[\s\S]*# <<< claude-template\n/);
});

test("a module added later inserts its fragments once", () => {
  if (!kit.modules.has("agents")) return;
  const dir = tmp();
  install(dir, []);
  write(dir, "CLAUDE.md", read(dir, "CLAUDE.md").replace("## Project overview\n", "## Project overview\n\nA demo application.\n"));
  const added = install(dir, ["agents"]);
  assert.ok(summarize(added).fragmentsInserted.includes("agents:CLAUDE.md#delegation"));
  assert.deepEqual(summarize(install(dir, ["agents"])).fragmentsInserted, []);
  const claude = read(dir, "CLAUDE.md");
  assert.equal(claude.split("## Delegation").length - 1, 1, "the section is there exactly once");
  assert.match(claude, /A demo application\./, "what the project wrote is kept");
  assert.equal(gate(dir).status, 0);
});

test("an existing file is never overwritten silently; seeds not even with --force", () => {
  const dir = tmp();
  write(dir, "CLAUDE.md", "# My own instructions\n");
  write(dir, "scripts/security-checks.sh", "#!/bin/sh\necho mine\n");
  write(dir, ".gitignore", "node_modules/\n");
  const first = cli("init", dir, "--modules", "core", "--set", "PROJECT_NAME=demo-app");
  assert.equal(first.status, 2, `conflicts are reported through the exit code:\n${output(first)}`);
  assert.match(first.stdout, /CONFLICTS[\s\S]*scripts\/security-checks\.sh/);
  assert.equal(read(dir, "scripts/security-checks.sh"), "#!/bin/sh\necho mine\n");
  assert.equal(read(dir, "CLAUDE.md"), "# My own instructions\n");
  assert.match(read(dir, ".gitignore"), /^node_modules\/\n\n# >>> claude-template\n/);
  const forced = cli("init", dir, "--force");
  assert.equal(forced.status, 0, output(forced));
  assert.match(read(dir, "scripts/security-checks.sh"), /The local gate/);
  assert.equal(read(dir, "CLAUDE.md"), "# My own instructions\n", "a seed is the project's, --force or not");
  if (kit.modules.has("agents")) {
    const add = cli("add", dir, "--modules", "agents");
    assert.match(add.stdout, /fragments NOT inserted[\s\S]*delegation\.frag → CLAUDE\.md/, "a project CLAUDE.md without slots gets the fragments listed, to paste by hand");
    assert.ok(!readManifest(dir).fragments.includes("agents:CLAUDE.md#delegation"));
  }
});

test("a removed slot leaves the fragment pending until the slot is back", () => {
  if (!kit.modules.has("agents")) return;
  const dir = tmp();
  install(dir, []);
  const slot = "<!-- harness:slot delegation -->\n";
  write(dir, "CLAUDE.md", read(dir, "CLAUDE.md").replace(slot, ""));
  assert.equal(install(dir, ["agents"]).fragments.find((f) => f.key === "agents:CLAUDE.md#delegation").status, "missing-slot");
  write(dir, "CLAUDE.md", read(dir, "CLAUDE.md").replace("## Key conventions\n", `${slot}## Key conventions\n`));
  assert.equal(install(dir, []).fragments.find((f) => f.key === "agents:CLAUDE.md#delegation").status, "insert");
  assert.match(read(dir, "CLAUDE.md"), /## Delegation/);
});

// A copy of the kit that the test can change, to play a kit upgrade.
function kitCopy() {
  const root = tmp("harness-kitcopy-");
  for (const rel of ["kit.json", "modules/core", "bin", "lib"]) fs.cpSync(path.join(KIT_ROOT, rel), path.join(root, rel), { recursive: true });
  // core alone: the kit's tombstones name successors this copy does not ship
  const { retired, ...meta } = JSON.parse(read(root, "kit.json"));
  write(root, "kit.json", JSON.stringify(meta, null, 2) + "\n");
  return root;
}

// replaces and kit.json "retired": a module that takes another's place, and a module the kit no longer ships. A
// project carries over at its next update: the successor installed, the values both declare kept, the old module's
// files left untouched removed, its fragment counted as the successor's when it sits at the same slot.
test("update swaps a retired module for the one that replaces it, keeps the shared values, and drops one retired alone", () => {
  const root = kitCopy(), dir = tmp();
  const mod = (id, manifest, files = {}, frags = {}) => {
    write(root, `modules/${id}/module.json`, JSON.stringify({ id, title: id, summary: id, phase: "pr-flow", order: 60, requires: ["core"], ...manifest }));
    for (const [rel, text] of Object.entries(files)) write(root, `modules/${id}/files/${rel}`, text);
    for (const [rel, text] of Object.entries(frags)) write(root, `modules/${id}/fragments/${rel}`, text);
  };
  const shared = { SHARED_NAME: { prompt: "a name", default: "plain", pattern: "[a-z]+" } };
  mod("old", { placeholders: { ...shared, OLD_ONLY: { prompt: "x", default: "x", pattern: "[a-z]+" } } }, { "tools/a.txt": "old a __HARNESS_SHARED_NAME__\n", "tools/b.txt": "old b\n" }, { "CLAUDE.md/delegation.frag": "- the old section\n" });
  mod("lone", {}, { "tools/lone.txt": "lone\n" });
  const install = (ids, given = {}) => applyPlan(buildPlan({ kit: loadKit(root), target: dir, moduleIds: ids, given: { PROJECT_NAME: "demo-app", ...given } }));
  install(["old", "lone"], { SHARED_NAME: "kept" });
  assert.match(read(dir, "CLAUDE.md"), /the old section/);

  // The kit retires both: old is replaced by new, which ships a.txt again and keeps the same fragment slot.
  fs.rmSync(path.join(root, "modules/old"), { recursive: true }); fs.rmSync(path.join(root, "modules/lone"), { recursive: true });
  mod("new", { placeholders: shared, replaces: ["old"] }, { "tools/a.txt": "new a __HARNESS_SHARED_NAME__\n", "tools/c.txt": "new c\n" }, { "CLAUDE.md/delegation.frag": "- the new section\n" });
  const meta = JSON.parse(read(root, "kit.json"));
  write(root, "kit.json", JSON.stringify({ ...meta, retired: { old: { since: meta.version, reason: "new does it", replacedBy: "new" }, lone: { since: meta.version, reason: "no longer needed" } } }));
  const kit = loadKit(root);

  assert.throws(() => buildRemoval({ kit, target: dir, moduleIds: ["core"] }), /run `update` first: .*old was retired/, "remove waits for the update that carries the project over");
  assert.throws(() => buildPlan({ kit, target: dir, moduleIds: ["old"] }), /old was retired in [\d.]+: new does it — select new instead/, "asking for a retired module says what replaces it");
  const status = spawnSync(process.execPath, [path.join(root, "bin/harness.mjs"), "status", dir], { encoding: "utf8" });
  assert.match(status.stdout + status.stderr, /retired: .*old was retired/, `status names the retired modules: ${status.stdout}${status.stderr}`);
  const plan = buildPlan({ kit, target: dir, mode: "update" });
  assert.deepEqual(plan.replaced.map((n) => [n.module, n.by ?? null]), [["lone", null], ["old", "new"]]);
  assert.ok(plan.selected.includes("new") && !plan.selected.includes("old") && !plan.selected.includes("lone"));
  assert.equal(plan.values.SHARED_NAME, "kept", "a value both modules declare is kept");
  assert.ok(!("OLD_ONLY" in plan.values), "a value only the old module declared goes");
  assert.equal(plan.files.get("tools/a.txt").action, "update", "a file both ship, untouched here, is the successor's");
  assert.deepEqual(plan.removed, ["tools/b.txt", "tools/lone.txt"], "the retired modules' files left untouched go");
  assert.equal(plan.fragments.find((f) => f.key === "new:CLAUDE.md#delegation").status, "insert", "the successor's own section goes in");
  assert.deepEqual(plan.carriedOut.fragmentsLeft.map((f) => f.key), ["old:CLAUDE.md#delegation"], "a retired module's section is no longer known to the kit: listed, to remove by hand");
  assert.throws(() => buildPlan({ kit, target: dir, mode: "update", select: () => true }), /run a full `update` first/, "a partial update would leave the carry-over half done");
  applyPlan(plan);
  assert.equal(read(dir, "tools/a.txt"), "new a kept\n");
  assert.ok(!fs.existsSync(path.join(dir, "tools/b.txt")) && fs.existsSync(path.join(dir, "tools/c.txt")));
  const m = readManifest(dir);
  assert.ok(m.modules.includes("new") && !m.modules.includes("old") && !m.modules.includes("lone"));
  assert.ok(m.fragments.includes("new:CLAUDE.md#delegation") && !m.fragments.some((k) => k.startsWith("old:")));
  assert.match(read(dir, "CLAUDE.md"), /the new section/);
  assert.equal(buildPlan({ kit, target: dir, mode: "update" }).replaced.length, 0, "and the next update has nothing to carry");
});

test("adding a module that replaces an installed one swaps them; selecting both is refused", () => {
  const root = kitCopy(), dir = tmp();
  const mod = (id, manifest, files = {}) => {
    write(root, `modules/${id}/module.json`, JSON.stringify({ id, title: id, summary: id, phase: "pr-flow", order: 60, requires: ["core"], ...manifest }));
    for (const [rel, text] of Object.entries(files)) write(root, `modules/${id}/${rel.startsWith("fragments/") || rel.startsWith("append/") ? "" : "files/"}${rel}`, text);
  };
  mod("old", { append: [{ file: ".gitignore", from: "append/gitignore", marker: "claude-template:old" }] }, { "tools/old.txt": "old\n", "fragments/CLAUDE.md/delegation.frag": "- the old section\n", "append/gitignore": "old-cache/\n" });
  mod("new", { replaces: ["old"] }, { "tools/new.txt": "new\n", "fragments/CLAUDE.md/delegation.frag": "- the new section\n" });
  const kit = loadKit(root);
  assert.throws(() => buildPlan({ kit, target: dir, moduleIds: ["old", "new"], given: { PROJECT_NAME: "demo-app" } }), /new replaces old: select one of them/);
  applyPlan(buildPlan({ kit, target: dir, moduleIds: ["old"], given: { PROJECT_NAME: "demo-app" } }));
  const plan = buildPlan({ kit, target: dir, moduleIds: ["new"] });
  assert.deepEqual(plan.replaced.map((n) => [n.module, n.by]), [["old", "new"]]);
  assert.ok(plan.selected.includes("new") && !plan.selected.includes("old"));
  assert.deepEqual(plan.deferredDrops, ["tools/old.txt"], "an add lists the old module's files; the next update removes them");
  assert.deepEqual([plan.carriedOut.fragmentsRemoved, plan.carriedOut.blocksRemoved], [["CLAUDE.md  (old:CLAUDE.md#delegation)"], [".gitignore  (# >>> claude-template:old)"]], "a module still shipped has its section and block taken out");
  applyPlan(plan);
  assert.doesNotMatch(read(dir, "CLAUDE.md"), /the old section/);
  assert.match(read(dir, "CLAUDE.md"), /the new section/);
  assert.doesNotMatch(read(dir, ".gitignore"), /old-cache/);
  assert.deepEqual(buildPlan({ kit, target: dir, mode: "update" }).removed, ["tools/old.txt"]);
  mod("other", { requires: ["core", "old"] });
  assert.throws(() => buildPlan({ kit: loadKit(root), target: dir, moduleIds: ["other"] }), /new replaces old, which the selection still needs \(other\)/, "a module that still requires the replaced one is refused");
});

test("update refreshes the kit files left untouched and leaves edited ones alone", () => {
  const root = kitCopy(), dir = tmp();
  applyPlan(buildPlan({ kit: loadKit(root), target: dir, given: { PROJECT_NAME: "demo-app" } }));
  // the project edits two kit files; the kit then changes one of them, plus a third file, and adds a new one
  write(dir, "docs/conventions/local-gate.md", `${read(dir, "docs/conventions/local-gate.md")}\nProject note.\n`);
  write(dir, "docs/conventions/claude-md.md", `${read(dir, "docs/conventions/claude-md.md")}\nProject note.\n`);
  const coreFiles = path.join(root, "modules/core/files");
  write(coreFiles, "docs/conventions/local-gate.md", `${read(coreFiles, "docs/conventions/local-gate.md")}\nKit v2.\n`);
  write(coreFiles, "scripts/guards.d/_lib.sh", `${read(coreFiles, "scripts/guards.d/_lib.sh")}# kit v2\n`);
  write(coreFiles, "docs/conventions/new-page.md", "# New in v2\n");
  write(coreFiles, "CLAUDE.md", `${read(coreFiles, "CLAUDE.md")}\nKit v2 skeleton.\n`);
  fs.writeFileSync(path.join(root, "kit.json"), JSON.stringify({ name: "claude-template", version: "9.9.9" }));
  const v2 = loadKit(root);

  const asInstall = summarize(buildPlan({ kit: v2, target: dir }));
  assert.deepEqual(asInstall.outdated, ["scripts/guards.d/_lib.sh"], "init/add only reports a newer kit file");
  const plan = buildPlan({ kit: v2, target: dir, mode: "update" });
  const s = summarize(plan);
  assert.deepEqual(s.updated, ["scripts/guards.d/_lib.sh"]);
  assert.deepEqual(s.created, ["docs/conventions/new-page.md"]);
  assert.deepEqual(s.conflicts.map((c) => c.file), ["docs/conventions/local-gate.md"], "edited here and changed in the kit: a human decides");
  assert.deepEqual(s.local, ["docs/conventions/claude-md.md"], "edited here, unchanged in the kit: nothing to do");
  assert.deepEqual(s.kept, ["CLAUDE.md"], "a seed never follows the kit");
  applyPlan(plan);
  assert.match(read(dir, "scripts/guards.d/_lib.sh"), /# kit v2\n$/);
  assert.match(read(dir, "docs/conventions/local-gate.md"), /Project note\.\n$/);
  assert.doesNotMatch(read(dir, "CLAUDE.md"), /Kit v2 skeleton/);
  assert.equal(readManifest(dir).kit.version, "9.9.9");
  assert.deepEqual(summarize(buildPlan({ kit: v2, target: dir, mode: "update" })).updated, [], "a second update has nothing left to refresh");
  assert.equal(gate(dir).status, 0);
});

// A project takes the kit's changes piece by piece: one module, one file or one directory. What the selection
// leaves out stays recorded as installed, so the next update — or --check — still lists it.
test("update --modules / --only refreshes the selection and leaves the rest behind, still listed", () => {
  const root = tmp("harness-kitcopy-"), dir = tmp();
  for (const rel of ["kit.json", "modules/core", "modules/git-hooks"]) fs.cpSync(path.join(KIT_ROOT, rel), path.join(root, rel), { recursive: true });
  const { retired, ...meta } = JSON.parse(read(root, "kit.json"));
  write(root, "kit.json", JSON.stringify(meta, null, 2) + "\n");
  applyPlan(buildPlan({ kit: loadKit(root), target: dir, moduleIds: ["git-hooks"], given: { PROJECT_NAME: "demo-app" } }));
  const before = readManifest(dir);
  const core = path.join(root, "modules/core/files"), hooks = path.join(root, "modules/git-hooks/files");
  for (const rel of ["scripts/guards.d/_lib.sh", "scripts/security-checks.sh"]) write(core, rel, `${read(core, rel)}# kit v2\n`, 0o755);
  write(core, "docs/conventions/new-page.md", "# New in v2\n");
  write(hooks, ".githooks/pre-push", `${read(hooks, ".githooks/pre-push")}# kit v2\n`, 0o755);
  fs.writeFileSync(path.join(root, "kit.json"), JSON.stringify({ name: "claude-template", version: "9.9.9" }));
  const up = (...args) => spawnSync(process.execPath, [path.join(root, "bin/harness.mjs"), "update", dir, ...args], { encoding: "utf8", input: "" });
  for (const rel of ["bin", "lib"]) fs.cpSync(path.join(KIT_ROOT, rel), path.join(root, rel), { recursive: true });

  const check = up("--check"); assert.equal(check.status, 3, output(check)); assert.match(check.stdout, /behind the kit: 4 item/);
  assert.deepEqual(readManifest(dir), before, "--check writes nothing");
  assert.equal(up("--modules", "agents").status, 1, "a module that is not installed");
  assert.equal(up("--only", "no/such/file").status, 1);
  assert.equal(up("--all").status, 1);

  const one = up("--modules", "git-hooks"); assert.equal(one.status, 0, output(one));
  assert.match(read(dir, ".githooks/pre-push"), /# kit v2\n$/);
  assert.doesNotMatch(read(dir, "scripts/guards.d/_lib.sh"), /# kit v2/, "core was not selected");
  assert.ok(!fs.existsSync(path.join(dir, "docs/conventions/new-page.md")));
  assert.match(one.stdout, /not selected — still behind the kit \(3\)/);
  assert.equal(readManifest(dir).kit.version, before.kit.version, "the manifest names the new kit only once every file follows it");
  assert.equal(up("--check", "--modules", "git-hooks").status, 0, "the selection is in step");
  assert.equal(up("--check").status, 3, "the project is not");

  const file = up("--only", "./scripts/guards.d/"); assert.equal(file.status, 0, output(file));
  assert.match(read(dir, "scripts/guards.d/_lib.sh"), /# kit v2\n$/);
  assert.doesNotMatch(read(dir, "scripts/security-checks.sh"), /# kit v2/, "a sibling of the directory is not under it");
  assert.equal(readManifest(dir).kit.version, before.kit.version);

  const rest = up(); assert.equal(rest.status, 0, output(rest));
  assert.equal(readManifest(dir).kit.version, "9.9.9");
  assert.equal(up("--check").status, 0);
  assert.equal(gate(dir).status, 0);
});

// A repository that grew its own hooks, guards and workflows before the kit: `init` leaves each of them as an
// unrecorded conflict, on every run. `adopt` records them as what they are — kit files edited in the project.
test("adopt keeps the project's own version of a kit file and records it as edited here", () => {
  const root = kitCopy(), dir = tmp(), v1 = loadKit(root);
  for (const rel of ["bin", "lib"]) fs.cpSync(path.join(KIT_ROOT, rel), path.join(root, rel), { recursive: true });
  const ref = tmp(); applyPlan(buildPlan({ kit: v1, target: ref, given: { PROJECT_NAME: "demo-app" } }));
  const own = "#!/usr/bin/env bash\n# the project's own gate\nexit 0\n";
  write(dir, "scripts/security-checks.sh", own, 0o755);
  write(dir, "scripts/guards.d/_lib.sh", read(ref, "scripts/guards.d/_lib.sh"));
  write(dir, "CLAUDE.md", "# Written before the kit\n");
  const h = (...args) => spawnSync(process.execPath, [path.join(root, "bin/harness.mjs"), ...args], { encoding: "utf8", input: "" });

  const init = h("init", dir, "--modules", "core", "--set", "PROJECT_NAME=demo-app", "--dry-run");
  assert.equal(init.status, 2, "init calls it a conflict"); assert.match(init.stdout, /CONFLICTS[\s\S]*scripts\/security-checks\.sh/);
  assert.equal(h("adopt", dir, "--modules", "core", "--force").status, 1);
  const shown = h("show", dir, "scripts/security-checks.sh", "--modules", "core", "--set", "PROJECT_NAME=demo-app");
  assert.equal(shown.status, 0, output(shown)); assert.equal(shown.stdout, read(ref, "scripts/security-checks.sh"), "show prints the kit's version");
  assert.equal(h("show", dir, "no/such/file", "--modules", "core").status, 1);

  const r = h("adopt", dir, "--modules", "core", "--set", "PROJECT_NAME=demo-app");
  assert.equal(r.status, 0, output(r));
  assert.match(r.stdout, /adopted — [^\n]*\(1\)\n  scripts\/security-checks\.sh  \[core\]  \+\d+ \/ -\d+/);
  assert.equal(read(dir, "scripts/security-checks.sh"), own, "the project's file is not touched");
  assert.equal(read(dir, "CLAUDE.md"), "# Written before the kit\n", "nor its seed");
  const m = readManifest(dir);
  assert.equal(m.files["scripts/security-checks.sh"].sha256, readManifest(ref).files["scripts/security-checks.sh"].sha256, "recorded with the hash of the kit's version");
  assert.deepEqual(drift(dir, m).modified, ["scripts/security-checks.sh"], "status lists it as edited here");
  assert.equal(h("update", dir, "--check").status, 0, "and the project is not behind the kit");
  assert.equal(h("adopt", dir, "--modules", "core").status, 0, "adopting again changes nothing");
  assert.deepEqual(readManifest(dir), m);

  // the kit changes that file: a human decides, as for any kit file edited in a project
  const coreFiles = path.join(root, "modules/core/files");
  write(coreFiles, "scripts/security-checks.sh", `${read(coreFiles, "scripts/security-checks.sh")}# kit v2\n`, 0o755);
  const s = summarize(buildPlan({ kit: loadKit(root), target: dir, mode: "update" }));
  assert.deepEqual(s.conflicts, [{ file: "scripts/security-checks.sh", why: "modified here and changed in the kit" }]);
  assert.deepEqual(summarize(buildPlan({ kit: loadKit(root), target: dir, mode: "adopt" })).adopted, [], "a recorded file is never adopted over: that conflict stays one");
});

// A kit file the project edited and the kit then changed: the installed version is looked up in the kit's
// history (the recorded hash names it), and the two sets of changes are merged when they do not overlap.
test("update --merge merges a kit file edited on both sides, and leaves an overlap to a human", () => {
  const root = kitCopy(), dir = tmp();
  for (const rel of ["bin", "lib"]) fs.cpSync(path.join(KIT_ROOT, rel), path.join(root, rel), { recursive: true });
  const g = (...args) => { const r = run(root, "git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args]); assert.equal(r.status, 0, output(r)); };
  const coreFiles = path.join(root, "modules/core/files"), page = "docs/conventions/local-gate.md", lib = "scripts/guards.d/_lib.sh";
  write(coreFiles, "docs/extra/steps.md", "one\ntwo\nthree\nfour\nfive\nsix\nseven\n");
  g("init", "-q", "-b", "main"); g("add", "-A"); g("commit", "-q", "-m", "v1");
  applyPlan(buildPlan({ kit: loadKit(root), target: dir, given: { PROJECT_NAME: "demo-app" } }));
  // the project edits the top of one file and the middle of another; the kit edits the bottom of the first,
  // the same middle line of the second, and a third file the project also edited — in a kit without history
  write(dir, "docs/extra/steps.md", "one (project)\ntwo\nthree\nfour\nfive\nsix\nseven\n");
  write(dir, page, read(dir, page).replace(/^# .*$/m, "# The project's title"));
  write(dir, lib, `${read(dir, lib)}# project\n`, 0o755);
  write(coreFiles, "docs/extra/steps.md", "one\ntwo\nthree\nfour\nfive\nsix\nseven (kit v2)\n");
  write(coreFiles, page, read(coreFiles, page).replace(/^# .*$/m, "# The kit's new title"));
  write(coreFiles, lib, `${read(coreFiles, lib)}# kit v2\n`, 0o755);
  g("add", "-A"); g("commit", "-q", "-m", "v2");
  const up = (...args) => spawnSync(process.execPath, [path.join(root, "bin/harness.mjs"), "update", dir, ...args], { encoding: "utf8", input: "" });

  const plain = up("--dry-run"); assert.equal(plain.status, 2); assert.match(plain.stdout, /CONFLICTS[^\n]*\(3\)/, "without --merge, three conflicts");
  assert.equal(up("--merge", "--force").status, 1);
  const before = read(dir, page);
  const r = up("--merge", "--only", "docs"); assert.equal(r.status, 2, output(r));
  assert.match(r.stdout, /merged — [^\n]*\(1\)\n  docs\/extra\/steps\.md/);
  assert.equal(read(dir, "docs/extra/steps.md"), "one (project)\ntwo\nthree\nfour\nfive\nsix\nseven (kit v2)\n", "both changes are in");
  assert.match(r.stdout, /local-gate\.md  \(modified here and changed in the kit; the two changes overlap in 1 place/);
  assert.equal(read(dir, page), before, "an overlap leaves the file as it was: no conflict marker is ever written");
  assert.match(r.stdout, /not selected — still behind the kit[\s\S]*_lib\.sh/);
  assert.deepEqual(drift(dir, readManifest(dir)).modified.sort(), [page, "docs/extra/steps.md", lib].sort(), "a merged file is still one the project edited");
  assert.match(up("--merge", "--check").stdout, /left alone — edited in the project, unchanged in the kit \(1\)\n  docs\/extra\/steps\.md/, "and it is in step with the kit");

  // the same kit without its history (an unpacked archive): nothing to merge from
  fs.rmSync(path.join(root, ".git"), { recursive: true });
  const bare = up("--merge", "--dry-run"); assert.equal(bare.status, 2);
  assert.match(bare.stdout, /_lib\.sh  \(modified here and changed in the kit; the version installed was not found in the kit's history\)/);
});

test("adopt --decline-fragments records the sections a slotless file will not take, once", () => {
  const dir = tmp();
  write(dir, "CLAUDE.md", "# Written before the kit, without slots\n");
  const first = cli("adopt", dir, "--modules", "agents", "--dry-run");
  assert.match(first.stdout, /fragments NOT inserted[^\n]*\((\d+)\)/); assert.match(first.stdout, /by module\s+created/);
  const n = Number(first.stdout.match(/fragments NOT inserted[^\n]*\((\d+)\)/)[1]);
  assert.equal(cli("init", dir, "--modules", "agents", "--decline-fragments").status, 1, "adopt only");
  const r = cli("adopt", dir, "--modules", "agents", "--decline-fragments"); assert.equal(r.status, 0, output(r));
  assert.match(r.stdout, new RegExp(`fragments declined[^\\n]*\\(${n}\\)`));
  assert.equal(read(dir, "CLAUDE.md"), "# Written before the kit, without slots\n");
  const m = readManifest(dir);
  assert.equal(m.declined.length, n); assert.ok(m.declined.every((k) => !m.fragments.includes(k)), "declined is not inserted");
  const again = cli("update", dir, "--check"); assert.equal(again.status, 0, output(again));
  assert.doesNotMatch(again.stdout, /fragments NOT inserted/, "they are not proposed again");
  assert.deepEqual(readManifest(dir).declined, m.declined, "and an update keeps the record");
  assert.match(cli("status", dir).stdout, new RegExp(`sections declined at adoption[^\\n]*\\(${n}\\)`));
});

// A file the kit stops shipping is the kit's to take back, as long as the project left it as installed.
test("update removes what the kit no longer ships when it is untouched, and only then", () => {
  const root = kitCopy(), dir = tmp();
  const coreFiles = path.join(root, "modules/core/files");
  write(coreFiles, "docs/extra/gone.md", "# Leaves in v2\n");
  write(coreFiles, "docs/extra/edited.md", "# Leaves in v2 too\n");
  write(coreFiles, "docs/extra/late.md", "# Leaves in v2 as well\n");
  applyPlan(buildPlan({ kit: loadKit(root), target: dir, given: { PROJECT_NAME: "demo-app" } }));
  write(dir, "docs/extra/edited.md", "# Leaves in v2 too\nProject note.\n");
  write(dir, "docs/extra/mine.md", "# The project's own\n");
  fs.rmSync(path.join(coreFiles, "docs/extra"), { recursive: true });
  const v2 = loadKit(root);

  const asAdd = buildPlan({ kit: v2, target: dir });
  assert.deepEqual(summarize(asAdd).removed, [], "init and add never delete");
  applyPlan(asAdd);
  assert.ok(readManifest(dir).files["docs/extra/gone.md"], "and keep the record, so that an update still can");

  const partial = buildPlan({ kit: v2, target: dir, mode: "update", select: (m, rel) => rel === "docs/extra/gone.md" });
  assert.deepEqual(summarize(partial).removed, ["docs/extra/gone.md"]);
  applyPlan(partial);
  assert.ok(!fs.existsSync(path.join(dir, "docs/extra/gone.md")));
  assert.ok(fs.existsSync(path.join(dir, "docs/extra/late.md")), "outside the selection");

  const plan = buildPlan({ kit: v2, target: dir, mode: "update" });
  const s = summarize(plan);
  assert.deepEqual(s.removed, ["docs/extra/late.md"]);
  assert.deepEqual(s.dropped, ["docs/extra/edited.md"], "edited here: a human decides");
  applyPlan(plan);
  assert.deepEqual(fs.readdirSync(path.join(dir, "docs/extra")).sort(), ["edited.md", "mine.md"], "the project's files and its edits stay");
  assert.deepEqual(Object.keys(readManifest(dir).files).filter((f) => f.startsWith("docs/extra/")), []);
  const again = summarize(buildPlan({ kit: v2, target: dir, mode: "update" }));
  assert.deepEqual([again.removed, again.dropped], [[], []]);

  // the path comes from the manifest, which the project can write: nothing outside it is removed
  const outside = path.join(tmp(), "victim.txt"); fs.writeFileSync(outside, "x");
  const m = readManifest(dir);
  m.files[path.relative(dir, outside)] = { module: "core", sha256: "2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881" };
  fs.writeFileSync(path.join(dir, MANIFEST), JSON.stringify(m, null, 2));
  assert.throws(() => buildPlan({ kit: v2, target: dir, mode: "update" }), /outside the project/);
  assert.ok(fs.existsSync(outside));
});

// What a project looks like, manifest included: every file but git's.
const tree = (dir) => Object.fromEntries(walk(dir).filter((rel) => !rel.startsWith(".git/")).map((rel) => [rel, read(dir, rel)]));

for (const id of TOGETHER.filter((m) => !kit.modules.get(m).required)) {
  test(`remove ${id}: an untouched project ends as if the module had never been installed`, () => {
    // with it go the modules that require it, named in the same run
    const ALL = TOGETHER;
    const going = ALL.filter((m) => { const seen = new Set(); const needs = (x) => x === id || (!seen.has(x) && (seen.add(x), (kit.modules.get(x).requires ?? []).some(needs))); return needs(m); });
    const dir = tmp(), fresh = tmp();
    install(dir, ALL);
    const plan = buildRemoval({ kit, target: dir, moduleIds: going });
    assert.deepEqual([plan.keptSeeds, plan.keptEdited, plan.fragmentsLeft, plan.blocksLeft], [[], [], [], []]);
    applyRemoval(plan);
    install(fresh, ALL.filter((m) => !going.includes(m)));
    assert.deepEqual(tree(dir), tree(fresh));
  });
}

test("remove deletes nothing the project wrote, names what it leaves, and refuses a module another one stands on", () => {
  if (!["agents", "security-review", "headroom", "node-audit"].every((m) => kit.modules.has(m))) return;
  const dir = tmp();
  install(dir, ["agents", "security-review", "headroom", "node-audit"]);
  const before = tree(dir);
  // refusals: nothing is written
  const needed = cli("remove", dir, "--modules", "agents"); assert.equal(needed.status, 1); assert.match(needed.stderr, /security-review requires agents.*--modules agents,security-review/);
  assert.match(cli("remove", dir, "--modules", "core").stderr, /core is always installed/);
  assert.match(cli("remove", dir, "--modules", "claude-ci").stderr, /claude-ci is not installed here/);
  assert.match(cli("remove", dir).stderr, /expects --modules/);
  assert.match(cli("remove", dir, "--all").stderr, /name what goes/);
  assert.match(cli("remove", tmp(), "--modules", "agents").stderr, /is not initialised/);
  assert.deepEqual(tree(dir), before);

  // what the project wrote: a kit file edited, a seed filled in, a section reworded, a line of its own in a block
  const scribble = (d) => {
    fs.appendFileSync(path.join(d, "scripts/guards.d/48-headroom.sh"), "# ours\n");
    fs.appendFileSync(path.join(d, "scripts/audit-allowlist.json"), "\n");
    write(d, "CLAUDE.md", read(d, "CLAUDE.md").replace("- **Headroom**", "- **Headroom, here**"));
    write(d, ".gitignore", read(d, ".gitignore").replace("# <<< claude-template:headroom", "ours/\n# <<< claude-template:headroom"));
  };
  scribble(dir);
  const edited = tree(dir);
  const dry = cli("remove", dir, "--modules", "headroom,node-audit", "--dry-run");
  assert.equal(dry.status, 2, output(dry)); assert.match(dry.stdout, /dry run, nothing written/); assert.deepEqual(tree(dir), edited);
  const r = cli("remove", dir, "--modules", "headroom,node-audit");
  assert.equal(r.status, 2, output(r));
  assert.match(r.stdout, /kept — project-owned[^\n]*\n  scripts\/audit-allowlist\.json/);
  assert.match(r.stdout, /LEFT IN PLACE[^\n]*\n  scripts\/guards\.d\/48-headroom\.sh/);
  assert.match(r.stdout, /sections NOT taken out[^\n]*\n  CLAUDE\.md  \(modules\/headroom\/fragments\/CLAUDE\.md\/conventions\.frag\)/);
  assert.match(r.stdout, /blocks NOT taken out[^\n]*\n  \.gitignore  \(# >>> claude-template:headroom\)/);
  for (const rel of ["scripts/guards.d/48-headroom.sh", "scripts/audit-allowlist.json", ".gitignore"]) assert.equal(read(dir, rel), edited[rel], rel);
  assert.match(read(dir, "CLAUDE.md"), /Headroom, here/); assert.doesNotMatch(read(dir, "CLAUDE.md"), /npm audit gate/);
  assert.ok(!fs.existsSync(path.join(dir, "docs/conventions/headroom.md")) && !fs.existsSync(path.join(dir, "scripts/audit-gate.mjs")), "the untouched files are gone");
  const m = readManifest(dir);
  assert.deepEqual(m.modules, ["core", "agents", "security-review"]);
  assert.ok(!Object.values(m.files).some((f) => ["headroom", "node-audit"].includes(f.module)) && !m.fragments.some((k) => /^(headroom|node-audit):/.test(k)));
  assert.deepEqual(drift(dir, m), { modified: [], missing: [] });
  // the same module again: what was left is found as it is, and the project's lines survive
  assert.equal(cli("add", dir, "--modules", "headroom").status, 2, "the edited guard is now a file of the project's at a kit path");

  // --force: the edited kit file and the edited block go too; a filled seed and a reworded section never do
  const forced = tmp();
  install(forced, ["headroom", "node-audit"]);
  scribble(forced);
  const f = cli("remove", forced, "--modules", "headroom,node-audit", "--force");
  assert.equal(f.status, 2, output(f));
  assert.ok(!fs.existsSync(path.join(forced, "scripts/guards.d/48-headroom.sh")));
  assert.doesNotMatch(read(forced, ".gitignore"), /headroom|ours/);
  assert.ok(fs.existsSync(path.join(forced, "scripts/audit-allowlist.json")));
  assert.match(read(forced, "CLAUDE.md"), /Headroom, here/);
  // the section left behind points at a page that is gone: the gate names it until it is reworded or removed
  const g = gate(forced); assert.equal(g.status, 1, output(g)); assert.match(output(g), /CM-2: CLAUDE\.md points to docs\/conventions\/headroom\.md/);
  write(forced, "CLAUDE.md", read(forced, "CLAUDE.md").split("\n").filter((l) => !l.includes("Headroom, here")).join("\n"));
  const green = gate(forced); assert.equal(green.status, 0, output(green));
});

// The paths remove deletes come from the manifest, a file of the project: a cloned repository can name anything there.
test("remove deletes nothing outside the project, whatever the manifest names", () => {
  if (!kit.modules.has("headroom")) return;
  const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");
  const outside = tmp("harness-outside-");
  write(outside, "victim.txt", "keep\n");
  const cases = {
    "a path that climbs out": (dir) => path.relative(dir, path.join(outside, "victim.txt")).split(path.sep).join("/"),
    "a directory symlink": (dir) => { fs.symlinkSync(outside, path.join(dir, "linked"), "dir"); return "linked/victim.txt"; },
  };
  for (const [label, rel] of Object.entries(cases)) {
    const dir = tmp();
    install(dir, ["headroom"]);
    const m = readManifest(dir);
    m.files[rel(dir)] = { module: "headroom", sha256: sha("keep\n") };
    write(dir, MANIFEST, JSON.stringify(m));
    const before = [read(dir, MANIFEST), walk(path.join(dir, "docs")), walk(path.join(dir, "scripts")), read(dir, "CLAUDE.md"), read(dir, ".gitignore")];
    for (const extra of [[], ["--force"]]) {
      const r = cli("remove", dir, "--modules", "headroom", ...extra);
      assert.equal(r.status, 1, `${label}: ${output(r)}`); assert.match(r.stderr, /resolves outside the project/, label);
    }
    assert.equal(read(outside, "victim.txt"), "keep\n", label);
    assert.deepEqual([read(dir, MANIFEST), walk(path.join(dir, "docs")), walk(path.join(dir, "scripts")), read(dir, "CLAUDE.md"), read(dir, ".gitignore")], before, `${label}: the removal is refused as a whole`);
  }
  // a link to a file is not a file of the kit's: it stays, and so does what it points at
  const dir = tmp();
  install(dir, ["headroom"]);
  const m = readManifest(dir);
  fs.symlinkSync(path.join(outside, "victim.txt"), path.join(dir, "link.txt"));
  m.files["link.txt"] = { module: "headroom", sha256: sha("keep\n") };
  write(dir, MANIFEST, JSON.stringify(m));
  const r = cli("remove", dir, "--modules", "headroom", "--force");
  assert.equal(r.status, 2, output(r)); assert.match(r.stdout, /LEFT IN PLACE[^\n]*\n  link\.txt/);
  assert.equal(read(outside, "victim.txt"), "keep\n");
});

test("the manifest names the commit of the kit's checkout, and versions agree across the kit", () => {
  const dir = tmp();
  install(dir, []);
  const head = run(KIT_ROOT, "git", ["rev-parse", "HEAD"]).stdout.trim();
  if (head) assert.ok(readManifest(dir).kit.commit.startsWith(head), "the commit installed from");
  assert.equal(readManifest(KIT_ROOT)?.kit.commit, undefined, "the kit's own root records no commit: it cannot name itself");
  assert.equal(loadKit(kitCopy()).commit, undefined, "a copy that is not a checkout has none, whatever repository sits above it");
  versionsAgree(KIT_ROOT);
});

// kit.json, package.json, the kit's own installation and the first entry of CHANGELOG.md name one version, and every
// entry has its one "By hand" part. Held for the kit as it is, and below for a release just cut by bin/release.mjs.
function versionsAgree(root) {
  const { version } = loadKit(root), changelog = read(root, "CHANGELOG.md");
  assert.equal(JSON.parse(read(root, "package.json")).version, version);
  const own = readManifest(root);
  if (own) assert.equal(own.kit.version, version, "the kit's own installation records the current version: `node bin/harness.mjs update .`");
  assert.match(changelog, new RegExp(`^## ${version.replaceAll(".", "\\.")}( |$)`, "m"), "the current version has its entry in CHANGELOG.md");
  assert.equal(changelog.match(/^## (\d+\.\d+\.\d+)/m)[1], version, "and it is the first one");
  for (const block of changelog.split(/^(?=## \d)/m).slice(1)) assert.equal((block.match(/^By hand\b/gm) ?? []).length, 1, `CHANGELOG.md: one "By hand" part per entry — a second one is an entry that lost its heading:\n${block.slice(0, 80)}`);
  for (const e of changelogEntries(root)) assert.notEqual(e.byHand, null, `CHANGELOG.md § ${e.version} has no "By hand" part ("By hand: nothing." when there is none)`);
}

// A release of the kit (bin/release.mjs): the fragments under changes/ become the next version, written everywhere
// versionsAgree reads it, and one entry at the top of CHANGELOG.md. It runs on a committed tree only, so that a
// release holds the fragments as merged and nothing else.
test("release: two fragments become the next version and one entry, the fragments go, the root manifest follows", () => {
  if (!readManifest(KIT_ROOT)) return; // a copy of the kit without its own harness: no root manifest to follow
  const root = tmp("harness-release-");
  const skip = [".git", ".claude/worktrees", "changes", "node_modules"].map((rel) => path.join(KIT_ROOT, rel));
  fs.cpSync(KIT_ROOT, root, { recursive: true, filter: (src) => !skip.includes(src) });
  const git = (...args) => { const r = run(root, "git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args]); assert.equal(r.status, 0, output(r)); return r.stdout; };
  const release = (...args) => run(root, process.execPath, [path.join(root, "bin/release.mjs"), ...args], { input: "" });
  git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-qm", "the kit");
  const from = loadKit(root).version, to = nextVersion(from, "minor");

  const none = release(); assert.equal(none.status, 1); assert.match(none.stderr, /nothing to release: changes\/ holds no fragment/);
  write(root, "changes/small-fix.md", "bump: patch\n\n- A fix.\n\nBy hand: nothing. A remark.\n");
  write(root, "changes/new-thing.md", "bump: minor\n\n- A new thing.\n- Its second line.\n\nBy hand: add the line\nto the skeleton.\n");
  const uncommitted = release(); assert.equal(uncommitted.status, 1, output(uncommitted));
  assert.match(uncommitted.stderr, /uncommitted changes/, "a fragment never committed stays out of a release");
  git("add", "-A"); git("commit", "-qm", "two fragments");

  const dry = release("--dry-run"); assert.equal(dry.status, 0, output(dry));
  assert.ok(dry.stdout.includes(`${from} → ${to} (minor)`), dry.stdout);
  assert.equal(git("status", "--porcelain"), "", "--dry-run writes nothing");

  const done = release(); assert.equal(done.status, 0, output(done));
  assert.deepEqual(git("status", "--porcelain").trimEnd().split("\n").sort(), [" D changes/new-thing.md", " D changes/small-fix.md", " M .claude/harness.json", " M CHANGELOG.md", " M kit.json", " M package.json"], "what a release writes, and nothing else");
  assert.equal(loadKit(root).version, to);
  versionsAgree(root);
  assert.ok(read(root, "CHANGELOG.md").includes(`\n\n## ${to}\n\n- A new thing.\n- Its second line.\n- A fix.\n\nBy hand: add the line\nto the skeleton.\n\nA remark.\n\n## ${from}\n`), "the higher level first, one list, one By hand part, above the previous entry");
  assert.equal(changelogEntries(root)[0].byHand, "By hand: add the line\nto the skeleton.\n\nA remark.", "the step `update` will list for the version");
  const check = run(root, process.execPath, [path.join(root, "bin/harness.mjs"), "update", ".", "--check"], { input: "" });
  assert.equal(check.status, 0, output(check));
  assert.match(release().stderr, /nothing to release/, "the fragments are spent");
});

// The CI check of the kit's own pull requests (.github/workflows/ci.yml): one that changes modules/, lib/ or bin/
// adds a changelog fragment. The step's script runs here as on the runner, on the merge commit of a pull request
// whose first parent is the base — the allows, and the nearby forms that must stay red.
test("CI: a pull request that changes modules/, lib/ or bin/ adds a changelog fragment under changes/", () => {
  const step = /\n      - name: Changelog fragment[^\n]*\n(?: {8}(?!run: \|)[^\n]*\n)* {8}run: \|\n((?: {10}[^\n]*\n|\n)+)/.exec(read(KIT_ROOT, ".github/workflows/ci.yml"));
  assert.ok(step, "the step is in ci.yml");
  const script = step[1].replace(/^ {10}/gm, "");
  assert.doesNotMatch(script, /\$\{\{/, "no expression in the script");
  const pr = (change, mainMoves) => {
    const dir = tmp("harness-ci-fragment-");
    const git = (...args) => { const r = run(dir, "git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args]); assert.equal(r.status, 0, output(r)); };
    write(dir, "lib/a.mjs", "a\n"); write(dir, "docs/a.md", "a\n"); write(dir, "changes/waiting.md", "a\n");
    git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-qm", "base");
    git("checkout", "-qb", "topic"); change(dir); git("add", "-A"); git("commit", "-qm", "the pull request");
    git("checkout", "-q", "main");
    if (mainMoves) { mainMoves(dir); git("add", "-A"); git("commit", "-qm", "main moves"); }
    git("merge", "-q", "--no-ff", "-m", "merge", "topic"); // as GitHub builds it: the base first, the pull request second
    return run(dir, "bash", ["-c", script]);
  };
  const cases = [
    ["lib/ and a new fragment", 0, (d) => { write(d, "lib/a.mjs", "b\n"); write(d, "changes/a-fix.md", "x\n"); }],
    ["a new module and a new fragment", 0, (d) => { write(d, "modules/x/module.json", "{}\n"); write(d, "changes/x.md", "x\n"); }],
    ["documentation only", 0, (d) => write(d, "docs/a.md", "b\n")],
    ["a fragment only", 0, (d) => write(d, "changes/note.md", "x\n")],
    ["lib/ without a fragment", 1, (d) => write(d, "lib/a.mjs", "b\n")],
    ["bin/ without a fragment", 1, (d) => write(d, "bin/new.mjs", "x\n")],
    ["a file of lib/ deleted, no fragment", 1, (d) => fs.unlinkSync(path.join(d, "lib/a.mjs"))],
    ["lib/ and an edit of a fragment already waiting", 1, (d) => { write(d, "lib/a.mjs", "b\n"); write(d, "changes/waiting.md", "b\n"); }],
    ["lib/, while main gains a fragment of its own", 1, (d) => write(d, "lib/a.mjs", "b\n"), (d) => write(d, "changes/other.md", "x\n")],
  ];
  for (const [what, status, change, mainMoves] of cases) {
    const r = pr(change, mainMoves);
    assert.equal(r.status, status, `${what}:\n${output(r)}`);
    if (status) assert.match(r.stdout, /^::error::This pull request changes modules\/, lib\/ or bin\/ and adds no changelog fragment/m, what);
  }
  assert.match(pr((d) => write(d, "lib/::warning::x.mjs", "x\n")).stdout, /^ {2}lib\/::warning::x\.mjs$/m, "a file name is printed indented, never where the runner reads a command");
  const single = tmp("harness-ci-fragment-");
  write(single, "a.txt", "a\n");
  for (const args of [["init", "-q", "-b", "main"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "one"]]) assert.equal(run(single, "git", args).status, 0);
  const lone = run(single, "bash", ["-c", script]);
  assert.equal(lone.status, 1); assert.match(lone.stdout, /::error::HEAD is not the merge commit of a pull request/, "anything but a merge commit is refused, not passed");
});

// The CI check of the kit's own pull requests (.github/workflows/ci.yml): one that changes what the kit guarantees
// carries its OpenSpec change, synced and archived in the same pull request. The step's script runs here as on the
// runner, on the merge commit of a pull request — the allows, and the nearby forms that must stay red.
test("CI: a pull request that changes what the kit guarantees archives its OpenSpec change, synced", () => {
  const step = /\n      - name: OpenSpec change[^\n]*\n(?: {8}(?!run: \|)[^\n]*\n)* {8}run: \|\n((?: {10}[^\n]*\n|\n)+)/.exec(read(KIT_ROOT, ".github/workflows/ci.yml"));
  assert.ok(step, "the step is in ci.yml");
  const script = step[1].replace(/^ {10}/gm, "");
  assert.doesNotMatch(script, /\$\{\{/, "no expression in the script");
  const workflow = "on: push\njobs:\n  a:\n    steps:\n      - uses: actions/checkout@1111 # v1\n        with:\n          persist-credentials: false\n      - run: echo a\n";
  const npm = '{\n  "private": true,\n  "scripts": { "x": "y" },\n  "dependencies": {\n    "tool": "1.2.3"\n  }\n}\n';
  const pr = (change, base = () => {}) => {
    const dir = tmp("harness-ci-openspec-");
    const git = (...args) => { const r = run(dir, "git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args]); assert.equal(r.status, 0, output(r)); };
    write(dir, "modules/x/module.json", "{}\n"); write(dir, "modules/x/files/scripts/guards.d/10-x.sh", "a\n");
    write(dir, "modules/x/files/scripts/guards.d/10-x/package-lock.json", "{}\n"); write(dir, "modules/x/files/.github/workflows/w.yml", workflow);
    write(dir, "bin/harness.mjs", "a\n"); write(dir, "bin/record-tool-output.mjs", "a\n"); write(dir, "docs/a.md", "a\n");
    write(dir, "openspec/specs/s/c/spec.md", "a\n"); write(dir, "openspec/changes/archive/2026-01-01-old/tasks.md", "- [ ] left\n");
    write(dir, "lib/a.mjs", "a\n"); write(dir, "modules/x/files/scripts/y.mjs", "a\n"); write(dir, "modules/x/files/scripts/y.test.mjs", "a\n");
    write(dir, "modules/x/files/.claude/hooks/h.mjs", "a\n"); write(dir, "modules/x/files/scripts/guards.d/10-x/package.json", npm);
    base(dir);
    git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-qm", "base");
    git("checkout", "-qb", "topic"); change(dir); git("add", "-A"); git("commit", "-qm", "the pull request");
    git("checkout", "-q", "main"); write(dir, "docs/b.md", "b\n"); git("add", "-A"); git("commit", "-qm", "main moves");
    git("merge", "-q", "--no-ff", "-m", "merge", "topic");
    return run(dir, "bash", ["-c", script]);
  };
  // A change archived as openspec archive leaves it: tasks, a delta for s/c unless skip, the spec synced unless told not.
  const archive = (d, { id = "fix", date = "2026-12-07", tasks = "- [x] done\n", delta = true, sync = delta, fragment = id } = {}) => {
    const dir = `openspec/changes/archive/${date ? `${date}-` : ""}${id}`;
    write(d, `${dir}/proposal.md`, "## Why\n"); write(d, `${dir}/tasks.md`, tasks);
    write(d, `${dir}/.openspec.yaml`, delta ? "schema: spec-driven\n" : "schema: spec-driven\nskip_specs: true\n");
    if (delta) write(d, `${dir}/specs/s/c/spec.md`, "## ADDED Requirements\n");
    if (sync) write(d, "openspec/specs/s/c/spec.md", "b\n");
    if (fragment) write(d, `changes/${fragment}.md`, "bump: patch\n");
  };
  const guard = (d) => write(d, "modules/x/files/scripts/guards.d/10-x.sh", "b\n");
  const swap = (from, to) => (d) => write(d, "modules/x/files/.github/workflows/w.yml", workflow.replace(from, to));
  const cases = [
    ["documentation only", 0, (d) => write(d, "docs/a.md", "b\n")],
    ["a guard and its change, synced and archived", 0, (d) => { guard(d); archive(d); }],
    ["a guard and a change with skip_specs and no delta", 0, (d) => { guard(d); archive(d, { delta: false }); }],
    ["a shipped workflow's pin bumped", 0, swap("@1111 # v1", "@2222 # v2")],
    ["a guard's dependency version bumped", 0, (d) => write(d, "modules/x/files/scripts/guards.d/10-x/package.json", npm.replace("1.2.3", "1.3.0"))],
    ["a module's script test", 0, (d) => write(d, "modules/x/files/scripts/y.test.mjs", "b\n")],
    ["a guard's dependency pins", 0, (d) => write(d, "modules/x/files/scripts/guards.d/10-x/package-lock.json", "{\"b\":1}\n")],
    ["a module.json edited", 0, (d) => write(d, "modules/x/module.json", "{\"a\":1}\n")],
    ["a script of bin/ that is not a command", 0, (d) => write(d, "bin/record-tool-output.mjs", "b\n")],
    ["a spec synced with no code change", 0, (d) => archive(d, { fragment: null })],
    ["a guard without a change", 1, guard],
    ["a guard deleted without a change", 1, (d) => fs.unlinkSync(path.join(d, "modules/x/files/scripts/guards.d/10-x.sh"))],
    ["a guard added without a change", 1, (d) => write(d, "modules/x/files/scripts/guards.d/20-y.sh", "a\n")],
    ["a shipped workflow's step changed", 1, swap("echo a", "echo b")],
    ["a shipped workflow's pin bumped and a step changed", 1, (d) => write(d, "modules/x/files/.github/workflows/w.yml", workflow.replace("@1111 # v1", "@2222 # v2").replace("echo a", "echo b"))],
    ["a shipped workflow's action swapped behind a pin", 1, swap("actions/checkout@1111 # v1", "other/checkout@2222 # v2")],
    ["a shipped workflow's step added next to a pin bump", 1, swap("@1111 # v1\n", "@2222 # v2\n      - uses: other/x@3333 # v1\n")],
    ["a guard's dependency swapped", 1, (d) => write(d, "modules/x/files/scripts/guards.d/10-x/package.json", npm.replace('"tool": "1.2.3"', '"other": "1.2.3"'))],
    ["a guard's package.json script changed", 1, (d) => write(d, "modules/x/files/scripts/guards.d/10-x/package.json", npm.replace('"x": "y"', '"x": "z"'))],
    ["a module's script outside guards.d", 1, (d) => write(d, "modules/x/files/scripts/y.mjs", "b\n")],
    ["a module's hook", 1, (d) => write(d, "modules/x/files/.claude/hooks/h.mjs", "b\n")],
    ["lib/ without a change", 1, (d) => write(d, "lib/a.mjs", "b\n")],
    ["an archived change edited", 1, (d) => write(d, "openspec/changes/archive/2026-01-01-old/tasks.md", "- [x] left\n")],
    ["a change archived with an unchecked task early in a long tasks.md", 1, (d) => { guard(d); archive(d, { tasks: "- [ ] one\n" + "- [x] done\n".repeat(20000) }); }],
    ["bin/harness.mjs without a change", 1, (d) => write(d, "bin/harness.mjs", "b\n")],
    ["a module added without a change", 1, (d) => write(d, "modules/y/module.json", "{}\n")],
    ["a module removed without a change", 1, (d) => fs.unlinkSync(path.join(d, "modules/x/module.json"))],
    ["a change left in flight", 1, (d) => { guard(d); write(d, "openspec/changes/fix/proposal.md", "## Why\n"); write(d, "changes/fix.md", "x\n"); }],
    ["a change in flight, alone", 1, (d) => write(d, "openspec/changes/next/proposal.md", "## Why\n")],
    ["a change archived without a date", 1, (d) => { guard(d); archive(d, { date: "" }); }],
    ["a change whose id is not the fragment's slug", 1, (d) => { guard(d); archive(d, { fragment: "other" }); }],
    ["a change archived with an unchecked task", 1, (d) => { guard(d); archive(d, { tasks: "- [x] one\n  - [ ] two\n" }); }],
    ["a change archived with its delta never synced (--skip-specs)", 1, (d) => { guard(d); archive(d, { sync: false }); }],
  ];
  const none = "This pull request changes what the kit guarantees and archives no OpenSpec change";
  const expected = {
    "a change left in flight": "A change is left in flight", "a change in flight, alone": "A change is left in flight",
    "an archived change edited": "An archived change is edited or removed",
    "a change archived with an unchecked task early in a long tasks.md": "An archived change has unchecked tasks",
    "a change archived without a date": "An archived change's directory is not named",
    "a change whose id is not the fragment's slug": "An archived change's id is not the slug",
    "a change archived with an unchecked task": "An archived change has unchecked tasks",
    "a change archived with its delta never synced (--skip-specs)": "An archived change carries a delta for a spec this pull request does not change",
  };
  for (const [what, status] of cases) if (status) expected[what] ??= none;
  for (const [what, status, change] of cases) {
    const r = pr(change);
    assert.equal(r.status, status, `${what}:\n${output(r)}`);
    if (status) assert.match(r.stdout, new RegExp(`^::error::${expected[what]}`, "m"), what);
  }
  const onMain = pr((d) => write(d, "docs/a.md", "b\n"), (d) => write(d, "openspec/changes/stale/proposal.md", "## Why\n"));
  assert.equal(onMain.status, 1, output(onMain)); assert.match(onMain.stdout, /^::error::A change is left in flight/m, "a change left in flight on the default branch fails every pull request until archived");
  assert.match(pr((d) => write(d, "modules/x/files/scripts/guards.d/::warning::x.sh", "x\n")).stdout, /^ {2}modules\/x\/files\/scripts\/guards\.d\/::warning::x\.sh$/m, "a file name is printed indented, never where the runner reads a command");
  assert.match(pr((d) => { guard(d); archive(d, { id: "::warning::x" }); }).stdout, /^ {2}2026-12-07-::warning::x$/m, "a change's name is printed indented");
  const single = tmp("harness-ci-openspec-");
  write(single, "a.txt", "a\n");
  for (const args of [["init", "-q", "-b", "main"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "one"]]) assert.equal(run(single, "git", args).status, 0);
  const lone = run(single, "bash", ["-c", script]);
  assert.equal(lone.status, 1); assert.match(lone.stdout, /::error::HEAD is not the merge commit of a pull request/, "anything but a merge commit is refused, not passed");
});

// The kit's CI runs on every pull request and skips its test job when nothing the tests read changed
// (.github/workflows/ci.yml, job `changes`). The step's script runs here as on the runner, on a table of changes: 'false'
// only for documentation the tests do not read, from a diff it could read; 'true' for anything else, including what
// it cannot tell (another event, a push of several commits, no merge commit).
test("CI: the changes job skips the tests only for documentation they do not read, and fails closed", () => {
  const step = /\n      - name: Anything the tests read\?\n(?: {8}(?!run: \|)[^\n]*\n)* {8}run: \|\n((?: {10}[^\n]*\n|\n)+)/.exec(read(KIT_ROOT, ".github/workflows/ci.yml"));
  assert.ok(step, "the step is in ci.yml");
  const script = step[1].replace(/^ {10}/gm, "");
  assert.doesNotMatch(script, /\$\{\{/, "no expression in the script");
  const verdict = (event, build) => {
    const dir = tmp("harness-ci-changes-"), out = path.join(dir, "..", `${path.basename(dir)}.out`);
    const git = (...args) => { const r = run(dir, "git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args]); assert.equal(r.status, 0, output(r)); return r.stdout.trim(); };
    write(dir, "lib/a.mjs", "a\n"); write(dir, "docs/a.md", "a\n"); write(dir, "README.md", "a\n"); write(dir, "modules/x/files/docs/x.md", "a\n");
    git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-qm", "base");
    const before = build(dir, git) ?? "";
    fs.writeFileSync(out, "");
    const r = spawnSync("bash", ["-e", "-c", script], { cwd: dir, encoding: "utf8", env: { ...ENV, EVENT: event, BEFORE: before, GITHUB_OUTPUT: out } });
    assert.equal(r.status, 0, output(r));
    const lines = fs.readFileSync(out, "utf8").split("\n").filter((l) => l.startsWith("code="));
    assert.equal(lines.length, 1, "one code= line");
    return lines[0];
  };
  const pr = (change) => (d, git) => { git("checkout", "-qb", "topic"); change(d); git("add", "-A"); git("commit", "-q", "--allow-empty", "-m", "pr"); git("checkout", "-q", "main"); git("commit", "-q", "--allow-empty", "-m", "main moves"); git("merge", "-q", "--no-ff", "-m", "merge", "topic"); };
  const pushOne = (change) => (d, git) => { const before = git("rev-parse", "HEAD"); change(d); git("add", "-A"); git("commit", "-qm", "push"); return before; };
  const cases = [
    ["documentation", "false", "pull_request", pr((d) => write(d, "docs/a.md", "b\n"))],
    ["a Markdown file elsewhere", "false", "pull_request", pr((d) => write(d, "notes/x.md", "b\n"))],
    ["documentation, pushed in one commit", "false", "push", pushOne((d) => write(d, "docs/a.md", "b\n"))],
    ["code", "true", "pull_request", pr((d) => write(d, "lib/a.mjs", "b\n"))],
    ["README.md, which the tests read", "true", "pull_request", pr((d) => write(d, "README.md", "b\n"))],
    ["a convention page the kit installs at its root", "true", "pull_request", pr((d) => write(d, "docs/conventions/local-gate.md", "b\n"))],
    ["the findings catalogue at the root", "true", "pull_request", pr((d) => write(d, "SECURITY_REVIEW.md", "b\n"))],
    ["a Markdown file a module ships", "true", "pull_request", pr((d) => write(d, "modules/x/files/docs/x.md", "b\n"))],
    ["a changelog fragment", "true", "pull_request", pr((d) => write(d, "changes/x.md", "b\n"))],
    ["an archived OpenSpec change, which the CI checks", "true", "pull_request", pr((d) => write(d, "openspec/changes/archive/2026-01-01-x/proposal.md", "b\n"))],
    ["CLAUDE.md, which the gate checks", "true", "pull_request", pr((d) => write(d, "CLAUDE.md", "b\n"))],
    ["an agent definition", "true", "pull_request", pr((d) => write(d, ".claude/agents/x.md", "b\n"))],
    ["code moved into docs/", "true", "pull_request", pr((d) => fs.renameSync(path.join(d, "lib/a.mjs"), path.join(d, "docs/a.mjs.md")))],
    ["nothing", "true", "pull_request", pr(() => {})],
    ["no merge commit", "true", "pull_request", (d, git) => { write(d, "docs/a.md", "b\n"); git("commit", "-qam", "one"); }],
    ["a push of two commits", "true", "push", (d, git) => { const before = git("rev-parse", "HEAD"); write(d, "docs/a.md", "b\n"); git("commit", "-qam", "one"); write(d, "docs/a.md", "c\n"); git("commit", "-qam", "two"); return before; }],
    ["a push with no previous tip", "true", "push", (d, git) => { write(d, "docs/a.md", "b\n"); git("commit", "-qam", "one"); }],
    ["a scheduled run", "true", "schedule", pr((d) => write(d, "docs/a.md", "b\n"))],
  ];
  for (const [what, code, event, build] of cases) assert.equal(verdict(event, build), `code=${code}`, what);
});

// The kit's CI holds its jobs while a session is still at work on a pull request — a draft labelled session-active.
// Every job, or a held run ends `success` with the tests skipped, and pr-lifecycle could lift the draft on it if the
// label came off before it read the pull request; a run whose jobs all skip ends `skipped`, which it does not act on.
// The label coming off (`unlabeled`) or the draft lifted by hand (`ready_for_review`) runs the jobs in full.
test("CI: every job is held while a draft is labelled session-active, and runs once the label comes off", () => {
  const ci = read(KIT_ROOT, ".github/workflows/ci.yml");
  const types = /\n {2}pull_request:\n(?: {4}[^\n]*\n)*? {4}types: \[([^\]\n]*)\]\n/.exec(ci);
  assert.ok(types, "the pull_request trigger lists its types on one line");
  const listed = types[1].split(",").map((t) => t.trim());
  for (const t of ["opened", "synchronize", "reopened", "unlabeled", "ready_for_review"]) assert.ok(listed.includes(t), `the pull_request types include ${t}`);
  const held = "!(github.event.pull_request.draft && contains(github.event.pull_request.labels.*.name, 'session-active'))";
  const hold = `    if: \${{ ${held} }}`;
  const jobs = ci.slice(ci.indexOf("\njobs:\n") + 1).split(/\n(?= {2}[A-Za-z0-9_-]+:\n)/).slice(1);
  assert.ok(jobs.length >= 3, "the jobs are read");
  for (const job of jobs) {
    const name = /^ {2}([A-Za-z0-9_-]+):/.exec(job)[1];
    // The test job also waits for the changes verdict; the security job and the changes job carry the hold alone.
    const expected = name === "test" ? `    if: \${{ ${held} && needs.changes.outputs.code != 'false' }}` : hold;
    assert.deepEqual(job.split("\n").filter((l) => /^ {4}if:/.test(l)), [expected], `job ${name} carries the hold, as written, and no other condition`);
  }
  assert.doesNotMatch(ci.slice(0, ci.indexOf("\njobs:\n")), /\bpaths(-ignore)?:/, "no path filter: every pull request gets a run, so its required checks report");
});

// A small evaluator for the GitHub expressions the CI contract uses: literals, contexts (with `.*.` filters), `!`,
// `&&`, `||`, `==`, `!=`, parentheses and the functions contains() and format(). `&&` and `||` return an operand, as
// GitHub's do, so `held && format(...) || format(...)` picks a group. Anything else throws: an expression the
// evaluator cannot read fails the test rather than passing it.
const ghEval = (src, ctx) => {
  const text = src.trim().replace(/^\$\{\{\s*/, "").replace(/\s*\}\}$/, "");
  const tokens = [];
  const re = /\s*(?:('(?:[^']|'')*')|(&&|\|\||==|!=|!|\(|\)|,)|([A-Za-z_][A-Za-z0-9_-]*(?:\.(?:\*|[A-Za-z_][A-Za-z0-9_-]*))*)|(\d+))/y;
  for (let m; re.lastIndex < text.length;) {
    const at = re.lastIndex;
    if (!(m = re.exec(text)) || re.lastIndex === at) throw new Error(`cannot read the expression at ${at}: ${text}`);
    if (m[1]) tokens.push({ v: m[1].slice(1, -1).replace(/''/g, "'") });
    else if (m[2]) tokens.push({ op: m[2] });
    else if (m[3]) tokens.push({ id: m[3] });
    else tokens.push({ v: Number(m[4]) });
  }
  let i = 0;
  const peek = () => tokens[i], take = (op) => { if (tokens[i]?.op !== op) throw new Error(`expected ${op}: ${text}`); i++; };
  const truthy = (v) => !(v === null || v === undefined || v === false || v === 0 || v === "");
  const norm = (v) => (typeof v === "string" ? v.toLowerCase() : v ?? null);
  const lookup = (id) => {
    if (id === "true") return true; if (id === "false") return false; if (id === "null") return null;
    let cur = [ctx], star = false;
    for (const part of id.split(".")) {
      if (part === "*") { star = true; cur = cur.flatMap((c) => (Array.isArray(c) ? c : [])); continue; }
      cur = cur.map((c) => (c == null ? null : c[part]));
    }
    return star ? cur.filter((c) => c !== undefined) : cur[0] ?? null;
  };
  const primary = () => {
    const t = tokens[i++];
    if (!t) throw new Error(`unexpected end: ${text}`);
    if (t.op === "(") { const v = or(); take(")"); return v; }
    if (t.op === "!") return !truthy(primary());
    if ("v" in t) return t.v;
    if (t.id && peek()?.op === "(") {
      i++; const args = [];
      while (peek()?.op !== ")") { args.push(or()); if (peek()?.op === ",") i++; }
      take(")");
      if (t.id === "contains") return Array.isArray(args[0]) ? args[0].some((x) => norm(x) === norm(args[1])) : String(args[0] ?? "").toLowerCase().includes(String(args[1]).toLowerCase());
      if (t.id === "format") return String(args[0]).replace(/\{(\d+)\}/g, (_, n) => String(args[1 + Number(n)] ?? ""));
      throw new Error(`unknown function ${t.id}`);
    }
    if (t.id) return lookup(t.id);
    throw new Error(`unexpected ${JSON.stringify(t)}: ${text}`);
  };
  const cmp = () => { let v = primary(); while (peek()?.op === "==" || peek()?.op === "!=") { const op = tokens[i++].op, r = primary(); v = op === "==" ? norm(v) === norm(r) : norm(v) !== norm(r); } return v; };
  const and = () => { let v = cmp(); while (peek()?.op === "&&") { i++; const r = cmp(); v = truthy(v) ? r : v; } return v; };
  const or = () => { let v = and(); while (peek()?.op === "||") { i++; const r = and(); v = truthy(v) ? v : r; } return v; };
  const v = or();
  if (i !== tokens.length) throw new Error(`trailing tokens: ${text}`);
  return v;
};

// The CI contract (docs/conventions/ci-workflow.md § The CI contract), evaluated on a table of events for the kit's
// own CI, the ci-workflow skeleton and the eco-design audit: a draft labelled session-active is the one held run,
// every job of it is skipped and it takes a group of its own; a pull request's working runs share the ref's group,
// where a new head cancels the old one's run; a run on a branch (a push, a manual run) has a group of its own, since a
// run waiting in a group is cancelled by any newer one. security.yml, which CI calls, keeps one group per run on the
// default branch for the same reason.
test("CI contract: a held run skips every job in a group of its own; only a pull request's working runs share a group", () => {
  const dir = tmp(); install(dir, ["ci-workflow", "eco-design"]);
  const workflows = [
    ["the kit's CI", read(KIT_ROOT, ".github/workflows/ci.yml"), "ci"],
    ["the ci-workflow skeleton", read(dir, ".github/workflows/ci.yml"), "ci"],
    ["the eco-design audit", read(dir, ".github/workflows/eco-design.yml"), "eco-design"],
  ];
  const pull = (action, { draft = false, labels = [], label } = {}) => ({
    event_name: "pull_request", ref: "refs/pull/7/merge", run_id: 42,
    event: { action, pull_request: { draft, labels: labels.map((name) => ({ name })) }, ...(label ? { label: { name: label } } : {}) },
  });
  const events = [
    ["a push to a draft labelled session-active", true, pull("synchronize", { draft: true, labels: ["bug", "session-active"] })],
    ["a draft labelled session-active, opened", true, pull("opened", { draft: true, labels: ["session-active"] })],
    ["the label coming off the draft", false, pull("unlabeled", { draft: true, labels: ["bug"], label: "session-active" })],
    ["another label coming off a held draft", true, pull("unlabeled", { draft: true, labels: ["session-active"], label: "bug" })],
    ["another label coming off a ready pull request", false, pull("unlabeled", { labels: [], label: "bug" })],
    ["a draft lifted by hand", false, pull("ready_for_review", { labels: ["session-active"] })],
    ["a ready pull request labelled session-active", false, pull("synchronize", { labels: ["session-active"] })],
    ["a draft without the label", false, pull("synchronize", { draft: true, labels: ["session-active-old"] })],
    ["a title edited", false, pull("edited", { labels: [] })],
    ["a push to the default branch", false, { event_name: "push", ref: "refs/heads/main", run_id: 42, event: {} }],
    ["a manual run on the default branch", false, { event_name: "workflow_dispatch", ref: "refs/heads/main", run_id: 42, event: {} }],
  ];
  for (const [label, text, prefix] of workflows) {
    const conc = /\nconcurrency:\n(?: {2}#[^\n]*\n)*\s+group: ([^\n]+)\n\s+cancel-in-progress: ([^\n]+)\n/.exec(text);
    assert.ok(conc, `${label}: a workflow-level concurrency group`);
    const jobs = text.slice(text.indexOf("\njobs:\n") + 1).split(/\n(?= {2}[A-Za-z0-9_-]+:\n)/).slice(1);
    const ifs = jobs.map((job) => [/^ {2}([A-Za-z0-9_-]+):/.exec(job)[1], (/\n {4}if: ([^\n]+)\n/.exec(job) ?? [])[1]]);
    assert.ok(ifs.length >= 1 && ifs.every(([, cond]) => cond), `${label}: every job has an if:`);
    for (const [what, held, ev] of events) {
      const ctx = { github: ev, needs: { changes: { outputs: { code: "true" } } } };
      const group = ghEval(conc[1], ctx), cancel = ghEval(conc[2], ctx);
      if (prefix === "eco-design" && ev.event_name === "push") continue; // the audit runs on pull requests and by hand only
      const shared = !held && ev.event_name === "pull_request";
      assert.equal(group, shared ? `${prefix}-${ev.ref}` : `${prefix}-run-42`, `${label}, ${what}: a pull request's working run shares the ref's group, any other run has its own`);
      for (const [job, cond] of ifs) assert.equal(Boolean(ghEval(cond, ctx)), !held, `${label}, ${what}: job ${job} ${held ? "is held" : "runs"}`);
      assert.equal(cancel, true, `${label}, ${what}: a new head cancels the old head's run`);
    }
  }
  const security = /\nconcurrency:\n\s+group: ([^\n]+)\n/.exec(read(dir, ".github/workflows/security.yml"));
  for (const [ref, group] of [["refs/heads/main", "security-CI-run-42"], ["refs/pull/7/merge", "security-CI-refs/pull/7/merge"]]) {
    assert.equal(ghEval(security[1], { github: { workflow: "CI", ref, run_id: 42 } }), group, `security.yml called by CI on ${ref}`);
  }
  assert.equal(ghEval("${{ 'a' == 'A' && format('{0}-{1}', 'x', 7) || 'no' }}", {}), "x-7", "the evaluator: case-insensitive ==, && and || return an operand");
  assert.throws(() => ghEval("${{ fromJSON('x') }}", {}), /unknown function/, "the evaluator refuses what it cannot read");
});

// Seeds never follow the kit: what a version asks to report by hand is in the changelog, and `update` shows it.
test("update lists the By hand steps of the versions it crosses, until the manifest names the new one", () => {
  const root = kitCopy(), dir = tmp();
  for (const rel of ["bin", "lib"]) fs.cpSync(path.join(KIT_ROOT, rel), path.join(root, rel), { recursive: true });
  const version = (v) => fs.writeFileSync(path.join(root, "kit.json"), JSON.stringify({ name: "claude-template", version: v, repository: "example/kit" }));
  version("1.0.0");
  applyPlan(buildPlan({ kit: loadKit(root), target: dir, given: { PROJECT_NAME: "demo-app" } }));
  version("1.2.0");
  write(root, "CHANGELOG.md", "# Changelog\n\n## 1.3.0\n\nNot there yet.\n\nBy hand: a step of the future.\n\n## 1.2.0\n\n- A thing.\n\nBy hand, for an installed project: add the new line\nto the skeleton.\n\n## 1.1.0\n\nBy hand: nothing. To take the new module: add it.\n\n## 1.0.0\n\nBy hand: an old step.\n");
  write(path.join(root, "modules/core/files"), "docs/conventions/new-page.md", "# New\n");
  const up = (...args) => spawnSync(process.execPath, [path.join(root, "bin/harness.mjs"), "update", dir, ...args], { encoding: "utf8", input: "" });
  const check = up("--check"); assert.equal(check.status, 3, output(check));
  assert.match(check.stdout, /BY HAND[^\n]*\(1 version\(s\) crossed[^\n]*\n  1\.2\.0  By hand, for an installed project: add the new line\n +to the skeleton\./);
  assert.doesNotMatch(check.stdout, /old step|of the future|1\.1\.0/, "only the versions after the recorded one, up to the kit's, and only those with a step — a remark after \"nothing.\" is not one");
  assert.match(check.stdout, /behind the kit: 1 item/, "a step is not counted as behind");
  assert.match(up().stdout, /BY HAND/, "shown by the update that crosses the version");
  const after = up("--check"); assert.equal(after.status, 0); assert.doesNotMatch(after.stdout, /BY HAND/, "and not once the manifest names it");
  assert.deepEqual(byHandBetween(kitCopy(), "1.0.0", "9.9.9"), [], "a kit without a changelog has no step to show");

  // The kit ahead of its release: fragments wait in changes/. Their steps are in no changelog entry, so the report
  // names them, on a dry run and on a real one, and says the version recorded is the last release's.
  assert.doesNotMatch(after.stdout, /UNRELEASED/, "no fragment waiting: nothing is said");
  write(root, "changes/drop-filter.md", "bump: minor\n\n- A change.\n\nBy hand: remove the path filter\nfrom the CI workflow.\n");
  write(root, "changes/quiet.md", "bump: patch\n\n- Another.\n\nBy hand: nothing.\n");
  for (const args of [["--dry-run"], ["--check"], []]) {
    const r = up(...args); assert.equal(r.status, 0, output(r));
    assert.match(r.stdout, /UNRELEASED — this kit is ahead of its release 1\.2\.0: 2 changelog fragment\(s\) wait in changes\/[^\n]*\n  changes\/drop-filter\.md  By hand: remove the path filter\n +from the CI workflow\.\n  nothing by hand: changes\/quiet\.md\n/, `update ${args.join(" ")}`);
  }
  assert.equal(readManifest(dir).kit.version, "1.2.0", "the version recorded stays the last release's");
  write(root, "changes/broken.md", "no bump line\n");
  const broken = up("--check"); assert.equal(broken.status, 0, output(broken));
  assert.match(broken.stdout, /UNRELEASED[^\n]*\n  not read as fragments, open them:\n    changes\/broken\.md: /, "a fragment that does not parse is named, and stops nothing");
  const own = cli("update", KIT_ROOT, "--dry-run"); assert.match(own.stdout, /dry run, nothing written/, output(own));
  assert.doesNotMatch(own.stdout, /UNRELEASED/, "the kit updating its own root: the fragments there are its work in progress");
});

// A version that changed nothing a project installs still moves the manifest: until `update` writes it, the
// project is behind, and --check says so rather than exit 0 under a "kit X → Y" line.
test("update --check exits 3 when only the kit version the manifest records is behind", () => {
  const root = kitCopy(), dir = tmp();
  for (const rel of ["bin", "lib"]) fs.cpSync(path.join(KIT_ROOT, rel), path.join(root, rel), { recursive: true });
  const version = (v) => fs.writeFileSync(path.join(root, "kit.json"), JSON.stringify({ name: "claude-template", version: v, repository: "example/kit" }));
  version("1.0.0");
  applyPlan(buildPlan({ kit: loadKit(root), target: dir, given: { PROJECT_NAME: "demo-app" } }));
  version("1.0.1");
  const up = (...args) => spawnSync(process.execPath, [path.join(root, "bin/harness.mjs"), "update", dir, ...args], { encoding: "utf8", input: "" });
  const before = readManifest(dir);
  const check = up("--check"); assert.equal(check.status, 3, output(check));
  assert.match(check.stdout, /kit 1\.0\.0 → 1\.0\.1/);
  assert.match(check.stdout, /behind the kit: only the version the manifest records \(1\.0\.0\); `update` writes 1\.0\.1/);
  assert.deepEqual(readManifest(dir), before, "--check writes nothing");
  assert.equal(up("--check", "--modules", "core").status, 0, "a selection never writes the version: in step");
  assert.equal(up("--check", "--only", "scripts/").status, 0);
  const done = up(); assert.equal(done.status, 0, output(done));
  assert.equal(readManifest(dir).kit.version, "1.0.1");
  const after = up("--check"); assert.equal(after.status, 0, output(after)); assert.doesNotMatch(after.stdout, /behind the kit/);
});

// `status . | head`: the reader closes, the command is not at fault.
test("a reader that closes early stops the report, not the command", async () => {
  const dir = tmp(); install(dir, []);
  const closed = (...args) => new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let err = ""; child.stderr.on("data", (d) => { err += d; });
    child.stdout.destroy();
    child.on("close", (code) => resolve({ code, err }));
  });
  const st = await closed("status", dir); assert.equal(st.code, 0, st.err); assert.equal(st.err, "", "no stack trace");
  fs.rmSync(path.join(dir, "scripts/security-checks.sh"));
  const up = await closed("update", dir); assert.equal(up.code, 0, up.err); assert.equal(up.err, "");
  assert.ok(fs.existsSync(path.join(dir, "scripts/security-checks.sh")), "the files are written all the same");
});

test("the CLI refuses bad input and --dry-run writes nothing", () => {
  const list = cli("list", "--json");
  assert.equal(list.status, 0); assert.deepEqual(JSON.parse(list.stdout).modules.map((m) => m.id), ALL);
  const dir = tmp();
  const noModules = cli("init", dir); assert.equal(noModules.status, 1); assert.match(noModules.stderr, /--modules <ids> or --all/);
  assert.equal(cli("init", dir, "--modules", "nope").status, 1);
  const injected = cli("init", dir, "--modules", "core", "--set", "PROJECT_NAME=$(rm -rf x)"); assert.equal(injected.status, 1); assert.match(injected.stderr, /does not match/);
  assert.equal(cli("init", dir, "--modules", "core", "--set", "DEFAULT_BRANCH=main; rm").status, 1);
  assert.match(cli("init", dir, "--modules", "core", "--set", "NOPE=1").stderr, /unknown placeholder NOPE/);
  assert.equal(cli("status", dir).status, 1);
  assert.equal(cli("add", dir, "--modules", "core").status, 1, "add needs an initialised project");
  assert.equal(cli("frobnicate").status, 1);
  const dry = cli("init", dir, "--all", "--dry-run"); assert.equal(dry.status, 0, output(dry)); assert.match(dry.stdout, /dry run/);
  assert.deepEqual(fs.readdirSync(dir), [], "a dry run leaves the directory empty");
  const real = cli("init", dir, "--modules", "core"); assert.equal(real.status, 0, output(real));
  assert.match(real.stdout, /Next steps[\s\S]*TODO\(harness\) marker/);
  const st = cli("status", dir, "--json"); assert.equal(st.status, 0);
  const status = JSON.parse(st.stdout); assert.deepEqual(status.modules, ["core"]); assert.ok(status.todos.length > 0); assert.deepEqual(status.modified, []);
  assert.equal(readManifest(dir).values.PROJECT_NAME, path.basename(dir), "the project name defaults to the directory name");
  assert.ok(fs.existsSync(path.join(dir, MANIFEST)));
});

// A cloned repository can carry a directory symlink that points out of it: the installer must not write
// through it (it would drop agents and hooks into, say, a user-level config directory).
test("nothing is written through a symlink that leaves the project", () => {
  const cases = { "a symlinked scripts/": "scripts", "a symlinked .claude/": ".claude", "a symlinked docs/": "docs" };
  for (const [label, link] of Object.entries(cases)) {
    const dir = tmp(), outside = tmp("harness-outside-");
    fs.symlinkSync(outside, path.join(dir, link), "dir");
    const r = cli("init", dir, "--all");
    assert.equal(r.status, 1, `${label}: ${output(r)}`);
    assert.match(r.stderr, /resolves outside the project/, label);
    assert.deepEqual(fs.readdirSync(outside), [], `${label}: nothing landed outside`);
    assert.deepEqual(fs.readdirSync(dir), [link], `${label}: nothing was written in the project either — the plan is refused as a whole`);
    assert.equal(cli("init", dir, "--all", "--force").status, 1, `${label}: --force does not change that`);
    assert.deepEqual(fs.readdirSync(outside), []);
  }
  // the manifest itself as a link, and a link to nowhere
  const dir = tmp(), outside = tmp("harness-outside-");
  write(outside, "harness.json", "{}");
  fs.mkdirSync(path.join(dir, ".claude"));
  fs.symlinkSync(path.join(outside, "harness.json"), path.join(dir, ".claude/harness.json"));
  const linked = cli("init", dir, "--modules", "core");
  assert.equal(linked.status, 1); assert.match(linked.stderr, /harness\.json exists and is not a regular file/);
  assert.equal(read(outside, "harness.json"), "{}");
  const broken = tmp();
  fs.symlinkSync(path.join(broken, "nowhere"), path.join(broken, "docs"));
  assert.equal(cli("init", broken, "--modules", "core").status, 1);
  // a file where a directory is expected is refused before anything is written
  const blocked = tmp();
  write(blocked, "scripts", "not a directory\n");
  const b = cli("init", blocked, "--modules", "core");
  assert.equal(b.status, 1); assert.match(b.stderr, /scripts exists and is not a directory/); assert.deepEqual(fs.readdirSync(blocked), ["scripts"]);
  // a project reached through a symlink is still a project; so is one whose subdirectory links inside itself
  const real = tmp(), viaLink = path.join(tmp(), "link");
  fs.symlinkSync(real, viaLink, "dir");
  fs.mkdirSync(path.join(real, "documentation")); fs.symlinkSync(path.join(real, "documentation"), path.join(real, "docs"), "dir");
  const ok = cli("init", viaLink, "--modules", "core"); assert.equal(ok.status, 0, output(ok));
  assert.ok(fs.existsSync(path.join(real, "documentation/conventions/README.md")), "a link that stays inside the project is followed");
});

// OS-1 on a CI runner: without the CLI the guard installs the version its lockfile pins, outside the project, and a
// runner that cannot install it is red, never skipped. npm and the CLI are stand-ins here: the suite needs no network.
test("openspec: on a runner OS-1 installs the pinned CLI, and fails where a laptop skips", (t) => {
  if (!kit.modules.has("openspec")) return;
  const dir = tmp(), bin = path.join(tmp(), "bin"), log = path.join(tmp(), "log");
  install(dir, ["openspec"]);
  const pin = "scripts/guards.d/46-openspec";
  const lock = JSON.parse(read(dir, `${pin}/package-lock.json`)), manifest = JSON.parse(read(dir, `${pin}/package.json`));
  const version = manifest.dependencies["@fission-ai/openspec"];
  assert.match(version, /^\d+\.\d+\.\d+$/, "the CLI is pinned to an exact version");
  assert.equal(lock.packages["node_modules/@fission-ai/openspec"].version, version, "the lockfile is the one of that version");
  const packages = Object.entries(lock.packages).filter(([name]) => name);
  assert.ok(packages.length > 20, "the lockfile lists the CLI's dependencies");
  for (const [name, p] of packages) {
    assert.match(name, /^node_modules\//, `${name}: installed under node_modules`);
    assert.match(p.integrity ?? "", /^sha512-/, `${name}: an integrity hash`);
    assert.match(p.resolved ?? "", /^https:\/\/registry\.npmjs\.org\//, `${name}: from the npm registry`);
    assert.ok(!p.hasInstallScript, `${name}: no install script`);
  }

  // The guard's PATH is a directory of links to the few commands it uses: neither openspec nor npm is there until a
  // stand-in is written, wherever this machine keeps its own.
  const env = (extra) => ({ ...ENV, PATH: bin, CI: "", HARNESS_OFFLINE: "", NODE_TEST_CONTEXT: "", LOG: log, ...extra });
  const guard = (extra) => run(dir, "bash", ["scripts/guards.d/46-openspec.sh"], { env: env(extra) });
  fs.mkdirSync(bin);
  const missing = linkTools(bin, ["bash", "dirname", "find", "head", "tail", "mktemp", "cp", "rm", "mkdir", "chmod"]);
  if (noWorkingRm(t, missing)) return;
  assert.deepEqual(missing, [], "the commands the guard uses are on this machine");
  assert.equal(guard().status, 77, "nothing to validate yet: skipped");
  assert.equal(guard({ CI: "true" }).status, 77, "nothing to validate yet: skipped on a runner too");
  write(dir, "openspec/changes/demo/proposal.md", "# Demo\n");

  assert.equal(guard().status, 77, "a laptop without the CLI skips");
  let r = guard({ CI: "true" });
  assert.equal(r.status, 1, output(r)); assert.match(output(r), /OS-1: .*npm is not there.* mandatory on a CI runner/);

  write(bin, "npm", '#!/usr/bin/env bash\nprintf \'%s\\n\' "$*" > "$LOG.npm"; pwd -P > "$LOG.cwd"; cp package.json package-lock.json "$LOG.d/" || exit 3\n[ -z "${NPM_FAILS:-}" ] || { echo "npm error EINTEGRITY" >&2; exit 1; }\n[ -z "${NPM_EMPTY:-}" ] || exit 0\nmkdir -p node_modules/.bin\nprintf \'%s\\n\' \'#!/usr/bin/env bash\' \'printf "%s\\n" "telemetry=$OPENSPEC_TELEMETRY" "$*" "$PWD" > "$LOG.openspec"\' \'[ -z "${INVALID:-}" ] || { echo "change demo: no deltas"; exit 1; }\' > node_modules/.bin/openspec\nchmod +x node_modules/.bin/openspec\n', 0o755);
  fs.mkdirSync(`${log}.d`);
  r = guard({ CI: "true" });
  assert.equal(r.status, 0, output(r)); assert.match(r.stdout, /OS-1: openspec validate passes/);
  assert.equal(read(`${log}.npm`, "").trim(), "ci --ignore-scripts --no-audit --no-fund", "the lockfile is installed as it is, and no package script runs");
  const where = read(`${log}.cwd`, "").trim();
  assert.ok(!where.startsWith(fs.realpathSync(dir)), "the CLI is installed outside the project");
  assert.ok(!fs.existsSync(where), "and its directory is removed afterwards");
  for (const f of ["package.json", "package-lock.json"]) assert.equal(read(`${log}.d`, f), read(dir, `${pin}/${f}`), `${f} is the module's`);
  assert.deepEqual(read(`${log}.openspec`, "").trim().split("\n"), ["telemetry=0", "validate --all --strict --no-interactive", fs.realpathSync(dir)], "the pinned CLI validates the project, telemetry off");
  assert.deepEqual(walk(dir).filter((f) => f.includes("node_modules")), [], "nothing is installed in the project");

  r = guard({ CI: "true", INVALID: "1" });
  assert.equal(r.status, 1, output(r)); assert.match(output(r), /change demo: no deltas[\s\S]*OS-1: openspec validate --all --strict fails/);
  r = guard({ CI: "true", NPM_FAILS: "1" });
  assert.equal(r.status, 1, output(r)); assert.match(output(r), /EINTEGRITY[\s\S]*OS-1: npm ci could not install the pinned CLI.* mandatory on a CI runner/);
  r = guard({ CI: "true", NPM_EMPTY: "1" });
  assert.equal(r.status, 1, output(r)); assert.match(output(r), /OS-1: npm ci left no openspec command/);
  // Offline — the push hook, on a runner too — nothing can be installed: skipped, and npm is not called.
  fs.rmSync(`${log}.npm`);
  r = guard({ CI: "true", HARNESS_OFFLINE: "true" });
  assert.equal(r.status, 77, output(r)); assert.match(output(r), /OS-1: .*needs the network/);
  assert.ok(!fs.existsSync(`${log}.npm`), "offline, npm is not called");
  fs.writeFileSync(`${log}.npm`, "");
  fs.renameSync(path.join(dir, pin, "package-lock.json"), path.join(dir, pin, "moved"));
  r = guard({ CI: "true" });
  assert.equal(r.status, 1, output(r)); assert.match(output(r), /OS-1: .*its pin .* is missing.* mandatory on a CI runner/);
  fs.renameSync(path.join(dir, pin, "moved"), path.join(dir, pin, "package-lock.json"));

  // A CLI on the PATH is the one used, on a runner as on a laptop: npm is not called.
  fs.rmSync(`${log}.npm`);
  write(bin, "openspec", '#!/usr/bin/env bash\nprintf \'%s\\n\' "path $*" > "$LOG.openspec"\n', 0o755);
  for (const CI of ["", "true"]) { r = guard({ CI }); assert.equal(r.status, 0, output(r)); }
  assert.equal(read(`${log}.openspec`, "").trim(), "path validate --all --strict --no-interactive");
  assert.ok(!fs.existsSync(`${log}.npm`), "npm was not called");
});

test("the gate: a failing guard fails it, a skipped one does not, an empty one is an error", () => {
  const dir = tmp();
  install(dir, []);
  // A self-test run with `node --test` that fails must fail the gate, also when the gate is started from a Node test
  // run (gate() sets NODE_TEST_CONTEXT as one does), and a guard started on its own from one.
  write(dir, "scripts/red.test.mjs", 'import { test } from "node:test";\nimport assert from "node:assert/strict";\ntest("red", () => assert.equal(1, 2));\n');
  write(dir, "scripts/guards.d/96-self-test.sh", '#!/usr/bin/env bash\n. "$(dirname "$0")/_lib.sh"\nif node --test scripts/red.test.mjs >/dev/null 2>&1; then ok "self-test"; else fail "self-test"; fi\nfinish\n', 0o755);
  let nested = gate(dir); assert.equal(nested.status, 1, "a nested test run reports its failures"); assert.match(nested.stderr, /FAILED: 96-self-test/);
  for (const context of ["child-v8", "child"]) assert.equal(run(dir, "bash", ["scripts/guards.d/96-self-test.sh"], { env: { ...ENV, NODE_TEST_CONTEXT: context } }).status, 1, `a guard started on its own, NODE_TEST_CONTEXT=${context}`);
  // A project's guard need not source _lib.sh: the gate clears the variable for it too.
  write(dir, "scripts/guards.d/96-self-test.sh", "#!/usr/bin/env bash\nnode --test scripts/red.test.mjs >/dev/null 2>&1\n", 0o755);
  nested = gate(dir); assert.equal(nested.status, 1, "a guard without _lib.sh"); assert.match(nested.stderr, /FAILED: 96-self-test/);
  // Without NODE_TEST_CONTEXT nothing stops a guard that starts the gate again, but the gate itself: three levels.
  write(dir, "scripts/guards.d/96-self-test.sh", "#!/usr/bin/env bash\nbash scripts/security-checks.sh --offline >/dev/null\n", 0o755);
  nested = gate(dir); assert.equal(nested.status, 1, "a gate that starts itself again stops"); assert.match(nested.stderr, /started from inside its own guards 3 times/);
  fs.rmSync(path.join(dir, "scripts/guards.d/96-self-test.sh"));
  const odd = run(dir, "bash", ["scripts/security-checks.sh", "--offline"], { env: { ...ENV, CI: "", HARNESS_GATE_DEPTH: "x$(touch PWNED)" } });
  assert.equal(odd.status, 0, `an unreadable depth counts as none:\n${output(odd)}`);
  assert.ok(!fs.existsSync(path.join(dir, "PWNED")), "the depth is never evaluated");
  assert.equal(run(dir, "bash", ["scripts/security-checks.sh", "--offline"], { env: { ...ENV, CI: "", HARNESS_GATE_DEPTH: "3" } }).status, 1, "a fourth level is refused");
  write(dir, "scripts/guards.d/97-skipped.sh", "#!/usr/bin/env bash\nexit 77\n", 0o755);
  let r = gate(dir); assert.equal(r.status, 0, output(r)); assert.match(r.stdout, /skipped: (12-review-record )?97-skipped/);
  write(dir, "scripts/guards.d/98-broken.sh", "#!/usr/bin/env bash\nexit 1\n", 0o755);
  r = gate(dir); assert.equal(r.status, 1); assert.match(r.stderr, /FAILED: 98-broken/);
  assert.equal(gate(dir, "--everything").status, 2, "an unknown flag is a usage error, not a pass");
  for (const f of fs.readdirSync(path.join(dir, "scripts/guards.d"))) if (/^\d\d-/.test(f)) fs.rmSync(path.join(dir, "scripts/guards.d", f));
  r = gate(dir); assert.equal(r.status, 1); assert.match(r.stderr, /checked nothing/);
});

// A conflict committed as text — a rebase stopped, then the file staged and the rebase continued — passes every
// other guard. CF-1 refuses a marker at the start of a line; a heading underlined with `=======` and a marker
// shown indented stay green.
test("CF-1: a tracked file that holds a git conflict marker turns the gate red", () => {
  const dir = tmp();
  install(dir, []);
  const marker = (c) => c.repeat(7); // built here so that this file holds no marker at the start of a line
  const [open, base, sep, close] = [marker("<"), marker("|"), marker("="), marker(">")];
  for (const [text, why] of [
    [`a\n${open} HEAD\nours\n${sep}\ntheirs\n${close} topic\n`, "a two-way conflict"],
    [`a\n${open} HEAD\nours\n${base} parent of 1234567 (x)\nbase\n${sep}\ntheirs\n${close} 1234567 (x)\n`, "a diff3 conflict"],
    [`${open}\n`, "a marker alone on its line"],
    ["```\n" + `${close} topic\n` + "```\n", "a marker at column 0 inside a fenced block"],
  ]) {
    write(dir, "docs/page.md", text);
    const r = gate(dir); assert.equal(r.status, 1, `${why} is refused`); assert.match(r.stderr, /CF-1: \d+ line\(s\) start with a git conflict marker/);
    assert.match(r.stderr, /docs\/page\.md:2|docs\/page\.md:1/, "the file and the line are named");
  }
  for (const [text, why] of [
    [`Title\n${sep}\n\nText.\n`, "a heading underlined with seven `=`"],
    ["```\n" + `    ${open} HEAD\n    ${close} topic\n` + "```\n", "an indented example"],
    [`${open}${open}\n> quoted ${close}\n`, "a longer run, and a marker that does not start its line"],
  ]) {
    write(dir, "docs/page.md", text);
    const r = gate(dir); assert.equal(r.status, 0, `${why} passes: ${output(r)}`);
  }
  fs.writeFileSync(path.join(dir, "docs/blob.bin"), Buffer.from(`\0${open} HEAD\n`));
  assert.equal(gate(dir).status, 0, "a binary file is not read");
});

test("CM-1 and CM-2: the budget and the pointers of CLAUDE.md are enforced", () => {
  const dir = tmp();
  install(dir, []);
  const original = read(dir, "CLAUDE.md");
  write(dir, "CLAUDE.md", `${original}\n${"x".repeat(26000)}\n`);
  let r = gate(dir); assert.equal(r.status, 1); assert.match(r.stderr, /CM-1: CLAUDE\.md loads \d+ bytes into a session \([^)]*\), over its budget of 25000/);
  // A block-level comment costs no context, so no budget; the same text inline, indented, in a code fence or left open does.
  const pad = "x".repeat(26000);
  for (const [hiddenForm, why] of [[`<!-- ${pad} -->`, "one line"], [`<!--\n${pad}\n-->`, "several lines"]]) {
    write(dir, "CLAUDE.md", `${original}\n${hiddenForm}\n`);
    assert.equal(gate(dir).status, 0, `a block-level comment (${why}) is not counted`);
  }
  for (const [counted, why] of [[`text <!-- ${pad} -->`, "inline"], [`   <!-- ${pad} -->`, "indented"], [`<!-- ${pad} --> text`, "followed by text"], [`<!-- ${pad}`, "never closed"], ["```\n<!-- " + pad + " -->\n```", "in a code fence"], ["~~~\n```\n<!-- " + pad + " -->\n~~~", "in a fence that holds another fence marker"]]) {
    write(dir, "CLAUDE.md", `${original}\n${counted}\n`);
    r = gate(dir); assert.equal(r.status, 1, `a comment ${why} is counted`); assert.match(r.stderr, /CM-1: CLAUDE\.md loads/);
  }
  // A rule file without `paths:` is loaded at launch: it counts. Scoped, it does not.
  write(dir, "CLAUDE.md", original);
  write(dir, ".claude/rules/big.md", `# Big\n\n${pad}\n`);
  r = gate(dir); assert.equal(r.status, 1, "an unscoped rule counts against the budget"); assert.match(r.stderr, /26\d\d\d in unscoped \.claude\/rules/);
  write(dir, ".claude/rules/big.md", `---\ndescription: x\n---\n\n${pad}\n`);
  assert.equal(gate(dir).status, 1, "a frontmatter without paths: is still unscoped");
  write(dir, ".claude/rules/big.md", `---\npaths:\n  - "src/**"\n---\n\n${pad}\n`);
  assert.equal(gate(dir).status, 0, "a path-scoped rule is loaded on demand: not counted");
  fs.rmSync(path.join(dir, ".claude/rules"), { recursive: true });
  write(dir, "CLAUDE.md", original.replace(/<!-- harness:budget \d+ -->\n/, ""));
  r = gate(dir); assert.equal(r.status, 1); assert.match(r.stderr, /CM-1: CLAUDE\.md has no 'harness:budget/);
  write(dir, "CLAUDE.md", `${original}\n- **Ghost**: a rule. → \`docs/conventions/ghost.md\`\n`);
  r = gate(dir); assert.equal(r.status, 1); assert.match(r.stderr, /CM-2: CLAUDE\.md points to docs\/conventions\/ghost\.md/);
  write(dir, "CLAUDE.md", original);
  assert.equal(gate(dir).status, 0);
});

// Right after an installation nothing is staged: AG-2 must say what to do, not turn the first gate red.
// Once the harness is in git (its manifest is tracked), a hook file left out is the failure it always was.
test("AG-2: untracked hook files are a note before the first git add, a failure after it and on a runner", () => {
  if (!kit.modules.has("agents")) return;
  const dir = tmp();
  install(dir, ["agents"]);
  assert.equal(run(dir, "git", ["init", "-q", "-b", "main"]).status, 0);
  const bare = (env = {}) => run(dir, "bash", ["scripts/security-checks.sh", "--offline"], { env: { ...ENV, CI: "", ...env } });
  let r = bare();
  assert.equal(r.status, 0, output(r));
  assert.match(r.stdout, /note\s+AG-2: \d+ hook file\(s\) not in git yet[^\n]*git add -A/);
  r = bare({ CI: "true" });
  assert.equal(r.status, 1, "a runner only has tracked files: no leniency there");
  assert.match(r.stderr, /AG-2: [^\n]* is not tracked by git/);
  assert.equal(run(dir, "git", ["add", ".claude/harness.json", "scripts"]).status, 0);
  r = bare();
  assert.equal(r.status, 1, "the harness is in git and the hooks are not");
  assert.match(r.stderr, /AG-2: \.claude\/hooks\/agent-bash-guard\.mjs is not tracked by git/);
  write(dir, ".gitignore", `${read(dir, ".gitignore")}.claude/hooks/\n`);
  fs.rmSync(path.join(dir, ".git"), { recursive: true });
  assert.equal(run(dir, "git", ["init", "-q", "-b", "main"]).status, 0);
  r = bare();
  assert.equal(r.status, 1, "an ignored hook file fails even before anything is staged");
  assert.match(r.stderr, /AG-2: [^\n]* matches a \.gitignore rule/);
});

test("git-hooks: pre-push blocks on a red gate and lets a deletion through", () => {
  if (!kit.modules.has("git-hooks")) return;
  const dir = tmp();
  install(dir, ["git-hooks"]);
  assert.equal(gate(dir).status, 0);
  const push = (line) => run(dir, "sh", [".githooks/pre-push"], { input: line, env: { ...ENV, CI: "" } });
  const real = `refs/heads/main ${"1".repeat(40)} refs/heads/main ${"0".repeat(40)}\n`;
  assert.equal(push(real).status, 0);
  write(dir, "scripts/guards.d/98-broken.sh", "#!/usr/bin/env bash\nexit 1\n", 0o755);
  const blocked = push(real); assert.equal(blocked.status, 1); assert.match(blocked.stderr, /pre-push: the gate failed/);
  assert.equal(push(`(delete) ${"0".repeat(40)} refs/heads/old ${"2".repeat(40)}\n`).status, 0, "a push that only deletes refs skips the gate");
  assert.equal(push("").status, 0);
});

test("git-hooks: pre-commit scans the staged changes with the repository's gitleaks config, and refuses on a finding", () => {
  if (!kit.modules.has("git-hooks")) return;
  const dir = tmp();
  install(dir, ["git-hooks"]);
  const bin = path.join(dir, "fake-bin");
  fs.mkdirSync(bin);
  // A stand-in gitleaks: records its arguments, exits with the code the test asks for.
  write(dir, "fake-bin/gitleaks", '#!/bin/sh\nprintf "%s\\n" "$@" > "$GITLEAKS_ARGS"\nexit "${GITLEAKS_EXIT:-0}"\n', 0o755);
  const sh = run(os.tmpdir(), "bash", ["-c", "type -P sh"]).stdout.trim();
  const args = path.join(dir, "args");
  const commit = (env) => run(dir, sh, [".githooks/pre-commit"], { env: { ...ENV, GITLEAKS_ARGS: args, ...env } });
  const clean = commit({ PATH: `${bin}:${ENV.PATH}` });
  assert.equal(clean.status, 0, output(clean));
  const given = read(dir, "args").split("\n");
  assert.equal(given[given.indexOf("--config") + 1], ".gitleaks.toml", "the repository's own config, named");
  for (const a of ["git", "--staged", "--redact"]) assert.ok(given.includes(a), `pre-commit passes ${a} to gitleaks: ${given.join(" ")}`);
  assert.equal(given[given.indexOf("--exit-code") + 1], "1", "a finding is gitleaks' exit 1");
  assert.equal(commit({ PATH: `${bin}:${ENV.PATH}`, GITLEAKS_EXIT: "1" }).status, 1, "a finding refuses the commit");
  const none = path.join(dir, "no-bin");
  fs.mkdirSync(none);
  const missing = commit({ PATH: none });
  assert.equal(missing.status, 1, "without gitleaks the hook refuses rather than letting the commit through");
  assert.match(missing.stderr, /pre-commit: gitleaks not found/);
});

// The kit's own release workflow, not a module's: its one step is run as written, with a stand-in `gh`.
test("release.yml tags the version of kit.json once, publishes its release with its changelog entry, and moves nothing", (t) => {
  const yml = read(KIT_ROOT, ".github/workflows/release.yml");
  const m = /^ {8}run: \|\n((?: {10}.*\n|\n)+)/m.exec(yml);
  assert.ok(m, "release.yml has one run: | step");
  const script = m[1].split("\n").map((l) => l.slice(10)).join("\n");
  const bash = run(os.tmpdir(), "bash", ["-c", "type -P bash"]).stdout.trim();
  for (const tool of ["jq", "base64", "awk"]) if (!run(os.tmpdir(), "bash", ["-c", `type -P ${tool}`]).stdout.trim()) {
    if (process.env.CI) assert.fail(`${tool} is missing on this runner`);
    return t.skip(`${tool} is not installed here`);
  }
  const dir = tmp();
  // gh api <path> [--jq …] [-f k=v…] [-F body=@file]: kit.json and CHANGELOG.md (base64), a tag that exists or not
  // and the commit it names, a release that exists or not; the calls logged, the notes sent kept.
  write(dir, "bin/gh", [
    "#!/usr/bin/env bash",
    'echo "$*" >> "$GH_LOG"',
    'for a in "$@"; do case "$a" in body=@*) cat "${a#body=@}" > "$GH_NOTES" ;; esac; done',
    'case "$2" in',
    '  */contents/kit.json\\?ref=*) printf "%s" "$KIT_JSON" | base64 ;;',
    '  */contents/CHANGELOG.md\\?ref=*) if [ -n "${CHANGELOG_FILE:-}" ]; then base64 < "$CHANGELOG_FILE"; else printf "%s" "$CHANGELOG" | base64; fi ;;',
    '  */git/ref/tags/*) [ "${2##*/}" = "$EXISTING" ] && echo "${TAG_TYPE:-commit} $TAG_AT" ;;',
    '  */git/tags/*) echo "$TAG_COMMIT" ;;',
    '  */git/refs) echo "{}" ;;',
    '  */releases/tags/*) [ "${2##*/}" = "$RELEASED" ] ;;',
    '  */releases) echo "{}" ;;',
    "  *) exit 9 ;;",
    "esac",
    "",
  ].join("\n"), 0o755);
  const log = path.join(dir, "log"), notes = path.join(dir, "notes");
  const SHA = "a".repeat(40);
  const CHANGELOG = "# Changelog\n\n## 1.2.3\n\n- **Fix**: one.\n\nBy hand: nothing.\n\n## 1.2.2\n\n- older\n";
  const step = (kitJson, { existing = "", at = SHA, type = "commit", commit = "", released = "", changelog = CHANGELOG, changelogFile = "" } = {}) => {
    fs.writeFileSync(log, ""); fs.writeFileSync(notes, "");
    const env = { ...ENV, PATH: `${path.join(dir, "bin")}:${ENV.PATH}`, GH_LOG: log, GH_NOTES: notes, KIT_JSON: kitJson, CHANGELOG: changelog, EXISTING: existing, TAG_AT: at, TAG_TYPE: type, TAG_COMMIT: commit, CHANGELOG_FILE: changelogFile, RELEASED: released, GH_REPO: "o/r", SHA };
    return { ...run(dir, bash, ["-c", script], { env }), calls: read(dir, "log"), notes: read(dir, "notes") };
  };
  const created = step('{"version": "1.2.3"}');
  assert.equal(created.status, 0, output(created));
  assert.match(created.calls, /^api repos\/o\/r\/git\/refs -f ref=refs\/tags\/v1\.2\.3 -f sha=a{40}$/m, "the tag is created on the pushed commit");
  assert.match(created.calls, /^api repos\/o\/r\/releases -f tag_name=v1\.2\.3 -f name=v1\.2\.3 -F body=@\S+$/m, "then its release");
  assert.equal(created.notes.trim(), "- **Fix**: one.\n\nBy hand: nothing.", "the notes are the version's entry, heading and older entries left out");
  const kept = step('{"version": "1.2.3"}', { existing: "v1.2.3" });
  assert.equal(kept.status, 0, output(kept));
  assert.match(kept.stdout, /v1\.2\.3 already exists: left where it is/);
  assert.doesNotMatch(kept.calls, /git\/refs /, "an existing tag is never moved");
  assert.match(kept.calls, /^api repos\/o\/r\/releases -f/m, "a tag on this commit with no release gets it");
  const elsewhere = step('{"version": "1.2.3"}', { existing: "v1.2.3", at: "b".repeat(40) });
  assert.equal(elsewhere.status, 0, output(elsewhere));
  assert.match(elsewhere.stdout, /names another commit/);
  assert.doesNotMatch(elsewhere.calls, /releases/, "a tag on another commit gets no release from this run");
  const annotated = step('{"version": "1.2.3"}', { existing: "v1.2.3", at: "c".repeat(40), type: "tag", commit: SHA });
  assert.equal(annotated.status, 0, output(annotated));
  assert.match(annotated.calls, /^api repos\/o\/r\/git\/tags\/c{40} /m, "an annotated tag is followed to its commit");
  assert.match(annotated.calls, /^api repos\/o\/r\/releases -f/m, "and, on this commit, gets its release");
  const annotatedElsewhere = step('{"version": "1.2.3"}', { existing: "v1.2.3", at: "c".repeat(40), type: "tag", commit: "b".repeat(40) });
  assert.doesNotMatch(annotatedElsewhere.calls, /^api repos\/o\/r\/releases/m, "an annotated tag on another commit gets none");
  // A changelog far past a pipe's buffer after the entry: awk reads it to its end, the job does not die of SIGPIPE.
  write(dir, "long-changelog.md", CHANGELOG + "- filler line of an older entry\n".repeat(30000));
  const long = step('{"version": "1.2.3"}', { changelogFile: path.join(dir, "long-changelog.md") });
  assert.equal(long.status, 0, output(long));
  assert.equal(long.notes.trim(), "- **Fix**: one.\n\nBy hand: nothing.", "a long changelog: the entry alone");
  const released = step('{"version": "1.2.3"}', { existing: "v1.2.3", released: "v1.2.3" });
  assert.equal(released.status, 0, output(released));
  assert.doesNotMatch(released.calls, /^api repos\/o\/r\/releases -f/m, "an existing release is left as it is");
  const noEntry = step('{"version": "1.2.4"}');
  assert.equal(noEntry.status, 1, "a version with no changelog entry fails the job");
  assert.match(noEntry.stdout, /no entry for 1\.2\.4/);
  assert.doesNotMatch(noEntry.calls, /^api repos\/o\/r\/releases -f/m, "and publishes nothing");
  const bad = step('{"version": "1.2"}');
  assert.equal(bad.status, 1, "a version that is not x.y.z fails the job");
  assert.doesNotMatch(bad.calls, /git\/refs |releases/, "and creates nothing");
});

// GITHUB_RELEASE=off: a project whose own tag workflow publishes the release keeps the kit's out, across updates.
test("release: GITHUB_RELEASE=off keeps github-release.yml and its postMergeSkip row out, and on brings them back", () => {
  const WF = ".github/workflows/github-release.yml", CFG = "scripts/pr-lifecycle.config.mjs", KEY = "release:scripts/pr-lifecycle.config.mjs#pr-lifecycle-skip";
  const has = (dir) => ({ workflow: fs.existsSync(path.join(dir, WF)), row: read(dir, CFG).includes(WF), recorded: Boolean(readManifest(dir).files[WF]), fragment: readManifest(dir).fragments.includes(KEY) });
  const none = { workflow: false, row: false, recorded: false, fragment: false }, all = { workflow: true, row: true, recorded: true, fragment: true };
  const update = (dir, given = {}) => { const plan = buildPlan({ kit, target: dir, mode: "update", given }); applyPlan(plan); return plan; };

  const off = tmp();
  install(off, ["release", "pr-lifecycle"], { given: { PROJECT_NAME: "demo-app", GITHUB_RELEASE: "off" } });
  assert.deepEqual(has(off), none, "installed off: neither the workflow nor its row");
  assert.equal(readManifest(off).values.GITHUB_RELEASE, "off");
  update(off);
  assert.deepEqual(has(off), none, "a later update keeps them out");
  assert.equal(gate(off, "--offline").status, 0, "the gate is green without them (PL-4 has no row naming a missing workflow)");

  const on = tmp();
  install(on, ["release", "pr-lifecycle"]);
  assert.deepEqual(has(on), all, "on by default");
  const cfg = read(on, CFG);
  const turned = update(on, { GITHUB_RELEASE: "off" });
  assert.deepEqual(has(on), none, "turned off: the untouched workflow is removed, the row taken out of the seed");
  assert.deepEqual(summarize(turned).removed, [WF]);
  assert.deepEqual(summarize(turned).fragmentsOffRemoved, [KEY]);
  assert.equal(read(on, CFG), cfg.replace(/^.*github-release\.yml.*\n/m, ""), "only that row goes");
  update(on, { GITHUB_RELEASE: "on" });
  assert.deepEqual(has(on), all, "turned on again: both come back");
  assert.equal(read(on, CFG), cfg);

  const edited = tmp();
  install(edited, ["release", "pr-lifecycle"]);
  fs.appendFileSync(path.join(edited, WF), "# ours\n");
  write(edited, CFG, read(edited, CFG).replace("(release)'", "(release, ours)'"));
  const kept = update(edited, { GITHUB_RELEASE: "off" });
  assert.ok(fs.existsSync(path.join(edited, WF)), "an edited workflow is left");
  assert.deepEqual(kept.dropped, [WF], "and listed, to remove by hand");
  assert.deepEqual(summarize(kept).fragmentsOffLeft.map((f) => f.key), [KEY], "an edited row is left and listed");
  assert.ok(readManifest(edited).fragments.includes(KEY), "and still recorded, so the next update tries again");
});

// The release module's GitHub Release workflow, rendered, its one step run as written with a stand-in `gh`.
test("release: github-release.yml publishes the release of a v* tag once, with GitHub's notes, and nothing else", () => {
  const dir = tmp();
  install(dir, ["release"], { given: { PROJECT_NAME: "demo-app" } });
  const yml = read(dir, ".github/workflows/github-release.yml");
  assert.match(yml, /^on:\n  push:\n    tags: \['v\*'\]\n\npermissions: \{\}\n/m, "started by a v* tag only, no permission at the top");
  assert.match(yml, /^ {6}contents: write # /m, "the job writes contents, and nothing else");
  assert.doesNotMatch(yml.replace(/^\s*#.*$/gm, ""), /secrets|uses:|checkout/i, "no secret, no action, no checkout");
  const m = /^ {8}run: \|\n((?: {10}.*\n|\n)+)/m.exec(yml);
  assert.ok(m, "github-release.yml has one run: | step");
  const script = m[1].split("\n").map((l) => l.slice(10)).join("\n");
  write(dir, "bin/gh", [
    "#!/usr/bin/env bash",
    'echo "$*" >> "$GH_LOG"',
    'case "$2" in',
    '  */git/ref/tags/*) [ "${2##*/}" != "$GONE" ] ;;',
    '  */releases/tags/*) [ "${2##*/}" = "$RELEASED" ] ;;',
    '  */releases) echo "{}" ;;',
    "  *) exit 9 ;;",
    "esac",
    "",
  ].join("\n"), 0o755);
  const log = path.join(dir, "log");
  const step = (tag, released = "", gone = "") => {
    fs.writeFileSync(log, "");
    const env = { ...ENV, PATH: `${path.join(dir, "bin")}:${ENV.PATH}`, GH_LOG: log, RELEASED: released, GONE: gone, GH_REPO: "o/r", TAG: tag };
    return { ...run(dir, "bash", ["-c", script], { env }), calls: read(dir, "log") };
  };
  for (const [tag, pre] of [["v1.2.3", false], ["v2.0.0-rc.1", true], ["v1.0.0+build.5", false]]) {
    const r = step(tag);
    assert.equal(r.status, 0, output(r));
    assert.equal(r.calls, `api repos/o/r/git/ref/tags/${tag}\napi repos/o/r/releases/tags/${tag}\napi repos/o/r/releases -f tag_name=${tag} -f name=${tag} -F generate_release_notes=true -F prerelease=${pre} -f make_latest=legacy\n`, `${tag}: looked up, then published with GitHub's notes, a pre-release only with a - suffix`);
  }
  const gone = step("v1.2.3", "", "v1.2.3");
  assert.equal(gone.status, 0, output(gone));
  assert.match(gone.stdout, /no longer exists/);
  assert.doesNotMatch(gone.calls, /releases/, "a deleted tag gets no release, which would put the tag back");
  const again = step("v1.2.3", "v1.2.3");
  assert.equal(again.status, 0, output(again));
  assert.match(again.stdout, /already exists: left as it is/);
  assert.doesNotMatch(again.calls, /-f tag_name/, "an existing release is left as it is");
  for (const tag of ["v1.2", "1.2.3", "vnext", "v1.2.3;id", "v1.2.3-", "v1.2.3\nv2"]) {
    const r = step(tag);
    assert.equal(r.status, 1, `${JSON.stringify(tag)} is not v<x.y.z>`);
    assert.equal(r.calls, "", `${JSON.stringify(tag)}: nothing is called`);
  }
});

// Git exports GIT_DIR to a hook run from a linked worktree, and a `!` alias or `rebase -x` does the same. Inherited by
// the gate, it pointed a guard's `git init` in a scratch directory at the real repository: `core.bare = true`, and a tag.
test("git-hooks, core: the gate never writes to the repository through an inherited GIT_DIR", () => {
  if (!kit.modules.has("git-hooks")) return;
  const dir = tmp();
  install(dir, ["git-hooks"]);
  // A project guard that builds a scratch repository and, when asked, sources _lib.sh first.
  write(dir, "scripts/guards.d/97-scratch.sh", '#!/usr/bin/env bash\n[ -n "${WITH_LIB:-}" ] && . "$(dirname "$0")/_lib.sh"\nd=$(mktemp -d) && trap \'rm -rf "$d"\' EXIT && cd "$d" && git init -q && git tag scratch-probe 2>/dev/null\nexit 0\n', 0o755);
  const env = { ...ENV, CI: "", GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
  const git = (cwd, ...args) => { const r = run(cwd, "git", ["-c", "commit.gpgsign=false", ...args], { env }); assert.equal(r.status, 0, `git ${args.join(" ")}\n${output(r)}`); return r.stdout.trim(); };
  git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "base");
  git(dir, "config", "core.hooksPath", ".githooks");
  const remote = tmp(); git(remote, "init", "-q", "--bare");
  git(dir, "remote", "add", "origin", remote);
  const wt = path.join(tmp(), "wt");
  git(dir, "worktree", "add", "-q", "-b", "topic", wt);
  const intact = (how) => {
    assert.notEqual(run(dir, "git", ["config", "--get", "core.bare"], { env }).stdout.trim(), "true", `${how}: the repository was re-initialised as bare`);
    assert.equal(run(dir, "git", ["tag", "-l", "scratch-probe"], { env }).stdout.trim(), "", `${how}: a scratch command tagged the repository`);
  };
  // The hook, as git runs it for a push from a linked worktree.
  const pushed = run(wt, "git", ["push", "-q", "origin", "topic"], { env });
  assert.equal(pushed.status, 0, output(pushed));
  intact("a push from a linked worktree");
  // The gate, under a GIT_DIR as a `!` alias passes it.
  const gitDir = git(wt, "rev-parse", "--absolute-git-dir");
  run(wt, "bash", ["scripts/security-checks.sh", "--offline"], { env: { ...env, GIT_DIR: gitDir } });
  intact("the gate under GIT_DIR");
  // A guard started on its own, through _lib.sh.
  run(wt, "bash", ["scripts/guards.d/97-scratch.sh"], { env: { ...env, GIT_DIR: gitDir, WITH_LIB: "1" } });
  intact("a guard alone under GIT_DIR");
  // The hook on its own: in front of a gate that clears nothing, it hands over no GIT_DIR.
  const probe = path.join(tmp(), "seen");
  write(wt, "scripts/security-checks.sh", `#!/usr/bin/env bash\nprintf '%s' "\${GIT_DIR-}" > ${JSON.stringify(probe)}\n`, 0o755);
  // Only the push goes through the hooks: pre-commit needs gitleaks, which a runner may not have.
  const commit = (msg) => git(wt, "-c", "core.hooksPath=/dev/null", "commit", "-qam", msg);
  commit("stub gate"); git(wt, "push", "-q", "origin", "topic");
  assert.equal(fs.readFileSync(probe, "utf8"), "", "the hook handed GIT_DIR to the gate");
  git(wt, "checkout", "-q", "HEAD~1", "--", "scripts/security-checks.sh"); commit("real gate");
  // A gate pointed at another work tree refuses rather than pass without a repository.
  const other = tmp(); git(other, "init", "-q", "-b", "main"); git(other, "commit", "-q", "--allow-empty", "-m", "o");
  const elsewhere = run(wt, "bash", ["scripts/security-checks.sh", "--offline"], { env: { ...env, GIT_DIR: path.join(other, ".git"), GIT_WORK_TREE: other } });
  assert.equal(elsewhere.status, 1, output(elsewhere));
  assert.match(elsewhere.stderr, /git was pointed at /);
  intact("a gate pointed elsewhere");
});

// The kit installs part of itself at its root, so that its guards and workflows run somewhere. Those copies are
// installed files: a module changed without `node bin/harness.mjs update .` leaves the root running the old one.
test("the kit's own installation is what the modules ship today", () => {
  if (!readManifest(KIT_ROOT)) return; // a copy of the kit without its own harness
  const s = summarize(buildPlan({ kit, target: KIT_ROOT, mode: "update" }));
  const fix = "run `node bin/harness.mjs update .` at the root of the kit";
  assert.deepEqual([s.created, s.updated, s.outdated, s.dropped], [[], [], [], []], `a root copy is behind its module: ${fix}`);
  assert.deepEqual(s.conflicts, [], `a root file was edited in place: ${fix} --force`);
  assert.deepEqual(s.local, [], "no kit file is edited at the root: change the module instead");
  assert.deepEqual(s.fragmentsMissingSlot, []);
});

// README.md and CLAUDE.md name the modules installed at the kit's root, in one sentence each. Nothing else ties
// them to the manifest: a module added at the root without both sentences would go unnoticed.
test("README.md and CLAUDE.md name exactly the modules installed at the kit's root", () => {
  const manifest = readManifest(KIT_ROOT);
  if (!manifest) return; // a copy of the kit without its own harness
  const installed = [...manifest.modules].sort();
  const named = (file, re) => {
    const list = re.exec(read(KIT_ROOT, file))?.[1];
    assert.ok(list, `${file}: the sentence that lists the modules installed at the root is not found`);
    return [...list.matchAll(/`([a-z0-9-]+)`/g)].map((m) => m[1]).sort();
  };
  assert.deepEqual(named("README.md", /The kit installs part of itself at its root — ([^\n]*?) — /), installed, "README.md § Working on the kit");
  assert.deepEqual(named("CLAUDE.md", /The kit installs part of itself at its root \(`\.claude\/harness\.json`\): ([^\n]*?), so that /), installed, "CLAUDE.md § The kit's own harness");
});

test("session-settings: the gate goes red when the settings file widens what every session may do", () => {
  if (!kit.modules.has("session-settings")) return;
  const dir = tmp();
  install(dir, ["session-settings"]);
  const file = ".claude/settings.json";
  const shipped = JSON.parse(read(dir, file));
  assert.equal(gate(dir).status, 0);
  const red = (label, change, id) => {
    const s = structuredClone(shipped);
    change(s);
    write(dir, file, `${JSON.stringify(s, null, 2)}\n`);
    const r = gate(dir);
    assert.equal(r.status, 1, `${label}: the gate must fail\n${output(r)}`);
    assert.match(r.stderr, new RegExp(`FAIL\\s+${id}:`), label);
  };
  red("the .env rule removed", (s) => { s.permissions.deny = s.permissions.deny.filter((r) => r !== "Read(.env)"); }, "SS-1");
  red(".env itself carved out", (s) => { s.permissions.deny.push("Read(!.env)"); }, "SS-1");
  red("a wildcard carve-out", (s) => { s.permissions.deny.push("Read(!.env.*)"); }, "SS-1");
  red("bypass mode", (s) => { s.permissions.defaultMode = "bypassPermissions"; }, "SS-2");
  red("all of Bash allowed", (s) => { s.permissions.allow = ["Bash(*)"]; }, "SS-2");
  red("every project MCP server approved", (s) => { s.enableAllProjectMcpServers = true; }, "SS-2");
  red("hooks disabled", (s) => { s.disableAllHooks = true; }, "SS-2");
  write(dir, file, "{ not json\n");
  assert.match(gate(dir).stderr, /FAIL\s+SS-1: [^\n]*not valid JSON/);
  // What a project may decide stays green, and is said.
  const relaxed = structuredClone(shipped);
  relaxed.permissions.allow = ["Bash(npm test)"];
  delete relaxed.sandbox;
  write(dir, file, `${JSON.stringify(relaxed, null, 2)}\n`);
  const r = gate(dir);
  assert.equal(r.status, 0, output(r));
  assert.match(r.stdout, /note\s+SS-2: the Bash sandbox is not enabled/);
  // A personal settings file in git applies to everyone.
  write(dir, file, `${JSON.stringify(shipped, null, 2)}\n`);
  write(dir, ".claude/settings.local.json", "{}\n");
  assert.equal(run(dir, "git", ["add", "-f", ".claude/settings.local.json"]).status, 0);
  assert.match(run(dir, "bash", ["scripts/security-checks.sh", "--offline"], { env: { ...ENV, CI: "" } }).stderr, /FAIL\s+SS-3:/);
});

test("parallel-sessions: PS-1 goes red when session worktrees are no longer ignored, or one is tracked", () => {
  if (!kit.modules.has("parallel-sessions")) return;
  const dir = tmp();
  install(dir, ["parallel-sessions"]);
  const r = gate(dir);
  assert.equal(r.status, 0, output(r));
  assert.match(r.stdout, /ok\s+PS-1: /);
  assert.doesNotMatch(output(r), /PS-2/, "before the first commit there is nothing to compare, and nothing is said");
  const ignore = read(dir, ".gitignore");
  write(dir, ".gitignore", `${ignore}!.claude/worktrees/\n`);
  assert.match(gate(dir).stderr, /FAIL\s+PS-1: \.claude\/worktrees\/ is not ignored/);
  write(dir, ".gitignore", ignore);
  assert.equal(gate(dir).status, 0);
  write(dir, ".claude/worktrees/w/file", "x\n");
  assert.equal(run(dir, "git", ["add", "-f", ".claude/worktrees/w/file"]).status, 0);
  const tracked = gate(dir);
  assert.equal(tracked.status, 1, output(tracked));
  assert.match(tracked.stderr, /FAIL\s+PS-1: git tracks paths under \.claude\/worktrees\//);
});

// The report reads refs, which every worktree shares, so all it says can be staged in a scratch repository:
// a bare "origin", a main checkout, and worktrees where Claude Code puts them. Git runs without the user's
// configuration: a signing key or a hook path of the machine has no say in what the report prints.
test("parallel-sessions: the report names a stale base, the files two branches share and a merge that conflicts", () => {
  if (!kit.modules.has("parallel-sessions")) return;
  const root = tmp(), origin = path.join(root, "origin.git"), dir = path.join(root, "proj");
  const env = { ...ENV, CI: "", GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
  const git = (cwd, ...args) => { const r = run(cwd, "git", ["-c", "commit.gpgsign=false", ...args], { env }); assert.equal(r.status, 0, `git ${args.join(" ")}\n${output(r)}`); return r.stdout; };
  const report = (cwd, ...args) => run(cwd, "bash", ["scripts/parallel-sessions.sh", ...args], { env });
  const wt = (name) => path.join(dir, ".claude/worktrees", name);
  fs.mkdirSync(dir);
  git(root, "init", "-q", "--bare", "-b", "main", origin);
  install(dir, ["parallel-sessions"]);
  git(dir, "init", "-q", "-b", "main");
  write(dir, "base.txt", "a\nb\nc\n"); write(dir, "shared.txt", "1\n2\n3\n"); write(dir, "landed.txt", "x\n");
  git(dir, "add", "-A"); git(dir, "commit", "-qm", "init");
  git(dir, "remote", "add", "origin", origin); git(dir, "push", "-q", "origin", "main");
  // A branch name may hold what a shell would run: it is printed, never evaluated.
  const hostile = "x;touch${IFS}PWNED$(touch${IFS}PWNED2)`touch${IFS}PWNED3`";
  for (const [name, branch] of [["a", "feat-a"], ["b", "feat-b"], ["c", "feat-c"], ["d", "feat-d"], ["e", hostile]]) git(dir, "worktree", "add", "-q", wt(name), "-b", branch);
  write(wt("a"), "base.txt", "A\nb\nc\n"); write(wt("a"), "shared.txt", "one\n2\n3\n"); git(wt("a"), "commit", "-qam", "a");
  write(wt("a"), "not-committed.txt", "work in progress\n");
  write(wt("b"), "shared.txt", "uno\n2\n3\n"); write(wt("b"), "other.txt", "o\n"); git(wt("b"), "add", "-A"); git(wt("b"), "commit", "-qm", "b");
  write(wt("c"), "landed.txt", "x\ny\n"); git(wt("c"), "commit", "-qam", "c");
  write(wt("e"), "shared.txt", "1\n2\nthree\n"); git(wt("e"), "commit", "-qam", "e");
  // The default branch moves: base.txt changes under feat-a, and feat-c lands as a squash. The local main stays behind.
  write(dir, "base.txt", "a\nb\nC\n"); write(dir, "landed.txt", "x\ny\n"); git(dir, "commit", "-qam", "main moves"); git(dir, "push", "-q", "origin", "main");
  git(dir, "reset", "-q", "--hard", "HEAD~1");

  const a = report(wt("a"));
  assert.equal(a.status, 0, output(a));
  assert.match(a.stdout, /^parallel-sessions: feat-a\nbase: origin\/main at [0-9a-f]+ \(fetched just now\)\n/);
  assert.match(a.stdout, /this branch: 1 commit\(s\) behind origin\/main, 1 of its own, 3 file\(s\) changed/, "the file that is not committed counts");
  assert.match(a.stdout, /\n  CATCH UP NOW: origin\/main changed 1 file\(s\) this branch also changes: base\.txt\n  how: commit, then git rebase origin\/main \(no commit of the branch is pushed\)\n/);
  assert.match(a.stdout, /the local main is 1 commit\(s\) behind origin\/main/);
  assert.match(a.stdout, /\n  feat-b — [^\n]*\n[^\n]*\n      1 file\(s\) in common with this branch: shared\.txt\n      merging the two CONFLICTS in: shared\.txt\n/);
  assert.ok(a.stdout.includes(`\n  ${hostile} — `), "a branch name is printed as it is");
  assert.match(a.stdout, /1 file\(s\) in common with this branch: shared\.txt\n      merging the two is clean as text/, "the same file, other lines");
  const idle = a.stdout.split("nothing left to merge")[1] ?? "";
  assert.match(idle, /\n  feat-c, 1 commit\(s\) behind/, "a branch that landed as a squash has nothing left to merge");
  assert.match(idle, /\n  feat-d, 1 commit\(s\) behind/, "nor has a branch with no commit");
  assert.doesNotMatch(a.stdout, /\n  main[ ,]/, "the main checkout sits on the default branch: the base, not a neighbour");
  assert.deepEqual(fs.readdirSync(root, { recursive: true }).filter((f) => /^PWNED[23]?$/.test(path.basename(String(f)))), [], "no part of a branch name was run");

  // A file changed here and not committed is in common too, but the forecast merges commits: the report says so.
  write(wt("a"), "other.txt", "mine, not committed\n");
  assert.match(report(wt("a"), "--no-fetch").stdout, /\n  feat-b — [^\n]*\n[^\n]*\n      2 file\(s\) in common with this branch: other\.txt, shared\.txt\n      merging the two CONFLICTS in: shared\.txt\n      your changes to 1 of them are not committed, and no forecast covers them: other\.txt\n/);
  fs.rmSync(path.join(wt("a"), "other.txt"));

  // Seen from a branch with nothing of its own: nothing to merge for it, but feat-a has a merge to do.
  const d = report(wt("d"), "--no-fetch");
  assert.match(d.stdout, /\(as last fetched\)\n/);
  assert.match(d.stdout, /\n  what origin\/main changed since the fork touches none of the files this branch changes\n  before a pull request, catch up all the same: git rebase origin\/main \(no commit of the branch is pushed\)\n/, "behind on other files: nothing urgent, and still no base for a pull request");
  assert.match(d.stdout, /\n  feat-a — [^\n]*\n[^\n]*\n      origin\/main changed 1 of its file\(s\) since it forked: it has a merge to do\n      no file in common with this branch\n/);
  write(wt("d"), "other.txt", "mine, not committed\n");
  assert.match(report(wt("d"), "--no-fetch").stdout, /\n  feat-b — [^\n]*\n[^\n]*\n      1 file\(s\) in common with this branch: other\.txt\n      your changes to 1 of them are not committed, and no forecast covers them: other\.txt\n/, "no commit of this branch holds the file: nothing is forecast");
  fs.rmSync(path.join(wt("d"), "other.txt"));

  // --check is what the guard prints: one line when the branch is behind, the files changed on both sides first; silence otherwise.
  assert.match(report(wt("a"), "--check").stdout, /^origin\/main, as last fetched, changed 1 file\(s\) this branch also changes \(base\.txt\): catch up before you push — git rebase origin\/main \(no commit of the branch is pushed\)\n$/);
  assert.match(report(wt("d"), "--check").stdout, /^origin\/main, as last fetched, is 1 commit\(s\) ahead of this branch: catch up before a pull request — git rebase origin\/main \(no commit of the branch is pushed\)\n$/);
  git(dir, "worktree", "add", "-q", wt("f"), "-b", "feat-f", "origin/main");
  assert.match(report(wt("f"), "--no-fetch").stdout, /\n  up to date with origin\/main\n/);
  assert.equal(report(wt("f"), "--check").stdout, "", "nothing to report is silence, never \"up to date\"");
  const g = run(wt("a"), "bash", ["scripts/security-checks.sh", "--offline"], { env });
  assert.equal(g.status, 0, `a stale base is a note, the gate stays green:\n${output(g)}`);
  assert.match(g.stdout, /note\s+PS-2: origin\/main, as last fetched, changed 1 file/);
  assert.doesNotMatch(output(run(wt("a"), "bash", ["scripts/guards.d/18-parallel-sessions.sh"], { env: { ...env, CI: "true" } })), /PS-2/, "silent on a runner");

  // It only reads: the trial merges leave no object behind, and without a fetch no ref moves.
  const state = () => `${git(wt("a"), "count-objects", "-v").replace(/^(?!count|in-pack).*\n?/gm, "")}${git(wt("a"), "for-each-ref")}${git(wt("b"), "status", "--porcelain")}`;
  const before = state();
  assert.equal(report(wt("a"), "--no-fetch").status, 0);
  assert.equal(state(), before);

  // A detached HEAD reports like a branch; a neighbour on one is counted, not compared.
  git(wt("b"), "checkout", "-q", "--detach");
  assert.match(report(wt("b"), "--no-fetch").stdout, /^parallel-sessions: a detached HEAD at [0-9a-f]+\n/);
  assert.match(report(wt("b"), "--no-fetch").stdout, /\n  before a pull request, catch up all the same: rebase on origin\/main, or merge it once commits of the branch are pushed\n/, "no branch to look up on the remote: both ways are named");
  const seen = report(wt("a"), "--no-fetch").stdout;
  assert.match(seen, /\n1 other worktree\(s\) on a detached HEAD: not compared\n/);
  assert.doesNotMatch(seen, /feat-b/);

  // A branch name on the remote with no commit of its own — a branch reused after its pull request was merged —
  // has nothing a rebase would rewrite.
  git(wt("d"), "push", "-q", "origin", "feat-d");
  assert.match(report(wt("d"), "--check").stdout, / — git rebase origin\/main \(no commit of the branch is pushed\)\n$/);

  // Once commits of the branch are pushed, catching up is a merge: a rebase would rewrite what the remote holds.
  git(wt("a"), "push", "-q", "origin", "feat-a");
  assert.match(report(wt("a"), "--no-fetch").stdout, /\n  how: commit, then git merge origin\/main \(commits of the branch are pushed: a rebase would need a forced push\)\n/);
});

// A session on another machine or in the cloud shares no worktree with this one: the report sees it through what it
// pushed. Staged with a second clone of the same bare "origin", whose commits carry fixed dates.
test("parallel-sessions: the report compares the branches pushed from elsewhere, newest first, and forgets deleted ones", () => {
  if (!kit.modules.has("parallel-sessions")) return;
  const root = tmp(), origin = path.join(root, "origin.git"), dir = path.join(root, "here"), away = path.join(root, "away");
  const env = { ...ENV, CI: "", GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
  const gitAt = (date, cwd, ...args) => { const r = run(cwd, "git", ["-c", "commit.gpgsign=false", ...args], { env: { ...env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } }); assert.equal(r.status, 0, `git ${args.join(" ")}\n${output(r)}`); return r.stdout; };
  const git = (cwd, ...args) => gitAt("2026-06-01T12:00:00Z", cwd, ...args);
  const report = (...args) => run(dir, "bash", ["scripts/parallel-sessions.sh", ...args], { env });
  fs.mkdirSync(dir);
  git(root, "init", "-q", "--bare", "-b", "main", origin);
  install(dir, ["parallel-sessions"]);
  git(dir, "init", "-q", "-b", "main");
  write(dir, "shared.txt", "1\n2\n3\n"); write(dir, "solo.txt", "s\n");
  git(dir, "add", "-A"); git(dir, "commit", "-qm", "init");
  git(dir, "remote", "add", "origin", origin); git(dir, "push", "-q", "origin", "main");
  git(root, "clone", "-q", origin, away);
  git(dir, "checkout", "-qb", "mine"); write(dir, "shared.txt", "one\n2\n3\n"); git(dir, "commit", "-qam", "mine");
  // Pushed from the other clone: a branch that conflicts with this one, one on another file, one with a name a shell
  // would run, one with nothing of its own, and eleven older ones.
  const hostile = "x;touch${IFS}PWNED$(touch${IFS}PWNED2)`touch${IFS}PWNED3`";
  const push = (name, date, file, text) => {
    git(away, "checkout", "-q", "-b", name, "origin/main");
    if (file) { write(away, file, text); git(away, "add", "-A"); gitAt(date, away, "commit", "-qm", name); }
    git(away, "push", "-q", "origin", name);
  };
  push("cloud-conflict", "2026-06-03T12:00:00Z", "shared.txt", "uno\n2\n3\n");
  push("cloud-other", "2026-06-03T11:00:00Z", "other.txt", "o\n");
  push(hostile, "2026-06-03T10:00:00Z", "solo.txt", "S\n");
  push("cloud-empty");
  for (let i = 0; i < 11; i++) push(`old-${String(i).padStart(2, "0")}`, `2026-01-${String(i + 10).padStart(2, "0")}T12:00:00Z`, `old-${i}.txt`, "x\n");

  const r = report();
  assert.equal(r.status, 0, output(r));
  const section = r.stdout.split("branches pushed to origin with work of their own, no worktree here")[1] ?? "";
  assert.match(section, /^[^\n]*\n  origin\/cloud-conflict — pushed, last commit [^\n]*\n      1 commit\(s\) of its own on 1 file\(s\), 0 behind origin\/main\n      1 file\(s\) in common with this branch: shared\.txt\n      merging the two CONFLICTS in: shared\.txt\n  origin\/cloud-other — pushed, [^\n]*\n[^\n]*\n      no file in common with this branch\n/, "the most recent first, compared like a worktree's branch");
  assert.ok(section.includes(`\n  origin/${hostile} — pushed, `), "a branch name is printed as it is");
  assert.deepEqual(fs.readdirSync(root, { recursive: true }).filter((f) => /^PWNED[23]?$/.test(path.basename(String(f)))), [], "no part of a branch name was run");
  assert.match(section, /\n  origin\/old-04 — pushed, [^\n]*\n(?:      [^\n]*\n)+  … and 4 more, older\n/, "ten in full (three recent, seven old), the four oldest counted");
  assert.doesNotMatch(section, /old-0[0-3]/);
  assert.match(r.stdout, /\n1 other pushed branch\(es\) with nothing left to merge: origin\/cloud-empty\n/);
  assert.doesNotMatch(section, /origin\/(main|mine) /, "neither the base nor this branch's own copy");

  // This branch, once pushed, is not its own neighbour; a pushed branch a worktree here holds is compared once, as a worktree.
  git(dir, "push", "-q", "origin", "mine");
  git(dir, "worktree", "add", "-q", path.join(dir, ".claude/worktrees/w"), "cloud-other");
  const once = report();
  assert.doesNotMatch(once.stdout, /origin\/mine/);
  assert.match(once.stdout, /\nother worktrees whose branch holds changes:\n  cloud-other — /);
  assert.doesNotMatch(once.stdout, /origin\/cloud-other/);

  // A branch deleted on the remote stays until the next fetch, which forgets it.
  git(away, "push", "-q", "origin", "--delete", "cloud-conflict");
  assert.match(report("--no-fetch").stdout, /\n  origin\/cloud-conflict — /, "without a fetch, the state last fetched");
  assert.doesNotMatch(report().stdout, /origin\/cloud-conflict/, "the fetch prunes it");

  // --check, what the gate prints, says nothing of the pushed branches.
  assert.equal(report("--check").stdout, "");

  // Past the first ten, a pushed branch that holds a file of the plan is still shown in full.
  const old = report("--no-fetch", "--plan", "old-0.txt");
  assert.match(old.stdout, /\n  origin\/old-00 — pushed, [^\n]*\n(?:      [^\n]*\n)*      1 of its file\(s\) in what this branch plans to change:\n        old-0\.txt\n  … and 1 more, older\n/, "old-01 counted, old-00 shown");
});

// A guard that proves a workflow step's behaviour by running its script — the lines between `# harness:<x>-begin`
// and `# harness:<x>-end` — must also pin how that step runs. A key that skips the step, lets it fail or runs it
// under another shell hands the jobs that read its output an empty value, which the guard's table never sees.
// Every marked step of every module is checked: installed alone, its gate is green; with each such key added to
// the step, its job or the workflow, in a plain or a quoted spelling, the gate goes red.
test("a guard that runs a workflow step's script pins how the step runs: if, continue-on-error, shell, defaults", () => {
  let marked = 0;
  for (const [id, mod] of kit.modules) {
    for (const rel of walk(path.join(mod.dir, "files")).filter((r) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(r))) {
      const src = read(path.join(mod.dir, "files"), rel);
      const begin = /^( *)# harness:([a-z0-9-]+)-begin$/m.exec(src);
      if (!begin) continue;
      marked++;
      const dir = tmp();
      install(dir, [id]);
      const yml = read(dir, rel), lines = yml.split("\n");
      const at = lines.findIndex((l) => l === `${begin[1]}# harness:${begin[2]}-begin`);
      let step = at; while (step > 0 && !/^ *- /.test(lines[step])) step--;
      const stepKey = " ".repeat(lines[step].indexOf("-") + 2);
      let job = step; while (job > 0 && !/^  [A-Za-z0-9_-]+:\s*$/.test(lines[job])) job--;
      const top = lines.findIndex((l) => l === "jobs:");
      assert.ok(at > 0 && step > job && job > top && top > 0, `${id}: ${rel} — the marked step, its job and jobs: are found`);
      const r0 = gate(dir); assert.equal(r0.status, 0, `${id}: installed alone, the gate is green\n${output(r0)}`);
      const insert = (after, text) => [...lines.slice(0, after + 1), ...text.split("\n"), ...lines.slice(after + 1)].join("\n");
      const copies = [
        ["the step: if: false", insert(step, `${stepKey}if: false`)],
        ["the step: 'if': false", insert(step, `${stepKey}'if': false`)],
        ["the step: continue-on-error", insert(step, `${stepKey}continue-on-error: true`)],
        ["the step: \"continue-on-error\"", insert(step, `${stepKey}"continue-on-error": true`)],
        ["the step: shell", insert(step, `${stepKey}shell: sh {0}`)],
        ["the job: if: false", insert(job, "    if: false")],
        ["the job: continue-on-error", insert(job, "    continue-on-error: true")],
        ["the job: defaults", insert(job, "    defaults:\n      run:\n        shell: sh {0}")],
        ["the workflow: defaults", insert(top - 1, "defaults:\n  run:\n    shell: sh {0}")],
      ];
      for (const [why, text] of copies) {
        write(dir, rel, text);
        const r = gate(dir);
        assert.equal(r.status, 1, `${id}: ${rel} — a key added to ${why} must turn the gate red\n${output(r)}`);
      }
      write(dir, rel, yml);
    }
  }
  assert.ok(marked >= 1, "the scan found the marked steps it is meant to check");
});

test("pr-lifecycle: broken copies of its workflows, settings the workflows contradict, or another merging workflow turn PL-1, PL-2, PL-4, PL-5, PL-6 or PL-7 red", () => {
  if (!kit.modules.has("pr-lifecycle")) return;
  const pristine = tmp();
  install(pristine, ["pr-lifecycle", "ci-workflow"]);
  const W = ".github/workflows/pr-lifecycle.yml", R = ".github/workflows/pr-lifecycle-approval.yml", C = "scripts/pr-lifecycle.config.mjs";
  const once = (text, from, to) => { assert.equal(text.split(from).length, 2, `${JSON.stringify(from.slice(0, 60))}: once expected`); return text.replace(from, () => to); };
  const guard = (files) => {
    const dir = tmp();
    fs.cpSync(pristine, dir, { recursive: true });
    for (const [rel, text] of Object.entries(files)) write(dir, rel, text);
    return run(dir, "bash", ["scripts/guards.d/39-pr-lifecycle.sh"], { env: { ...ENV, CI: "" } });
  };
  const r0 = guard({});
  assert.equal(r0.status, 0, `as shipped\n${output(r0)}`);
  const w = read(pristine, W), relay = read(pristine, R), config = read(pristine, C);
  const laneOn = guard({ [C]: once(config, "    dependabot: false,", "    dependabot: true,"), ".github/dependabot.yml": "version: 2\nupdates:\n  - package-ecosystem: npm\n    directory: /\n    schedule: { interval: weekly }\n" });
  assert.equal(laneOn.status, 0, `the Dependabot lane on, version updates on direct dependencies\n${output(laneOn)}`);
  assert.match(output(laneOn), /PL-6: \.github\/dependabot\.yml has 1 update entr\(ies\) and 0 cooldown/, "a missing cooldown is a note");
  const M = "scripts/dependabot-majors.json";
  assert.match(output(r0), /PL-7: no Dependabot major derogation/, "the derogations as shipped");
  const lapsed = guard({ [M]: JSON.stringify({ derogations: [{ ecosystem: "npm_and_yarn", dependency: "lib-b", reason: "the only fix", review_by: "2020-01-01", issue: 7 }] }) });
  assert.equal(lapsed.status, 0, `a lapsed derogation is a note, never a failure\n${output(lapsed)}`);
  assert.match(output(lapsed), /PL-7: the derogation of lib-b \(npm_and_yarn, \/\) was due for review on 2020-01-01/);
  for (const [what, id, files] of [
    ["a pull_request_target trigger", "PL-1", { [W]: once(w, "  workflow_dispatch:\n", "  pull_request_target:\n  workflow_dispatch:\n") }],
    ["a wider permission", "PL-1", { [W]: once(w, "      actions: read         # the runs of each signal", "      actions: write") }],
    ["a checkout of the pull request's head", "PL-1", { [W]: once(w, "      - name: Pass\n", "        with:\n          ref: ${{ github.event.workflow_run.head_sha }}\n      - name: Pass\n") }],
    ["another action", "PL-1", { [W]: once(w, "      - name: Dispatch\n", "      - uses: actions/github-script@60a0d83039c74a4aee543508d2ffcb1c3799cdea # v7.0.1\n      - name: Dispatch\n") }],
    ["another command", "PL-1", { [W]: once(w, "        run: node scripts/pr-lifecycle.mjs main", "        run: gh pr merge --auto 1") }],
    ["forks let in", "PL-1", { [W]: once(w, "      (github.event.workflow_run.head_repository.full_name == github.repository &&\n       ", "      (") }],
    ["a relay with a permission", "PL-2", { [R]: once(relay, "    timeout-minutes: 1\n", "    timeout-minutes: 1\n    permissions:\n      contents: read\n") }],
    ["a relay that prints the review", "PL-2", { [R]: once(relay, 'run: echo "A review', 'run: echo "${{ github.event.review.body }} A review') }],
    ["a push workflow nobody placed", "PL-4", { ".github/workflows/deploy.yml": "name: Deploy\non:\n  push:\n    branches: [main]\njobs: {}\n" }],
    ["a signal pr-lifecycle does not listen to", "PL-4", { ".github/workflows/e2e.yml": "name: E2E\non:\n  pull_request:\njobs: {}\n", [C]: once(config, "    // harness:rows pr-lifecycle-signals", "    { path: '.github/workflows/e2e.yml' },\n    // harness:rows pr-lifecycle-signals") }],
    ["a dispatched workflow without workflow_dispatch", "PL-4", { ".github/workflows/ci.yml": read(pristine, ".github/workflows/ci.yml").replace(/\n  workflow_dispatch:[^\n]*\n/, "\n") }],
    ["auto-merge beside it", "PL-5", { ".github/workflows/auto-merge.yml": "name: Auto-merge after CI\n" }],
    ["the Dependabot lane with version updates on indirect dependencies", "PL-6", { [C]: once(config, "    dependabot: false,", "    dependabot: true,"), ".github/dependabot.yml": "version: 2\nupdates:\n  - package-ecosystem: npm\n    directory: /\n    schedule: { interval: weekly }\n    cooldown: { default-days: 7 }\n    allow:\n      - dependency-type: all\n" }],
    ["a derogation file that is not JSON", "PL-7", { "scripts/dependabot-majors.json": "{ derogations: [] }" }],
    ["a derogation without a reason", "PL-7", { "scripts/dependabot-majors.json": JSON.stringify({ derogations: [{ ecosystem: "npm_and_yarn", dependency: "lib-b", review_by: "2020-01-01" }] }) }],
    ["a derogation reviewed in ten years", "PL-7", { "scripts/dependabot-majors.json": JSON.stringify({ derogations: [{ ecosystem: "npm_and_yarn", dependency: "lib-b", reason: "r", review_by: "2099-01-01", issue: 7 }] }) }],
    ["a derogation with no follow-up issue", "PL-7", { "scripts/dependabot-majors.json": JSON.stringify({ derogations: [{ ecosystem: "npm_and_yarn", dependency: "lib-b", reason: "r", review_by: "2027-01-01" }] }) }],
    ["the Dependabot lane beside a dependabot.yaml", "PL-6", { [C]: once(config, "    dependabot: false,", "    dependabot: true,"), ".github/dependabot.yaml": "version: 2\n" }],
  ]) {
    const r = guard(files);
    assert.equal(r.status, 1, `${what}: the guard passes\n${output(r)}`);
    assert.match(output(r), new RegExp(`FAIL  ${id}: `), `${what}: ${id} is the one that fails\n${output(r)}`);
  }
});

// Every derogation the kit reads is dated: `review by YYYY-MM-DD`, a day that exists at most a year ahead; a date past
// is a note, never a failure. DD-1 (core), GA-3 (ci-security), ED-4 (eco-design), one review_date in _lib.sh.
test("DD-1, GA-3, ED-4: a derogation without a review date, or one more than a year ahead, turns its guard red", () => {
  const pristine = tmp();
  install(pristine, ["ci-security", "eco-design"]);
  const guard = (script, files) => {
    const dir = tmp();
    fs.cpSync(pristine, dir, { recursive: true });
    for (const [rel, text] of Object.entries(files)) write(dir, rel, text);
    return run(dir, "bash", [`scripts/guards.d/${script}`], { env: { ...ENV, CI: "", HARNESS_OFFLINE: "true", HARNESS_TODAY: "2026-12-08" } });
  };
  const sr = read(pristine, "SECURITY_REVIEW.md");
  const zz = read(pristine, ".github/zizmor.yml");
  const dz = (items) => `${zz}  dangerous-triggers:\n    ignore:\n${items.map((i) => `      ${i}\n`).join("")}`;
  const cases = [
    ["13-derogation-dates.sh", {}, true, /DD-1: 0 open derogation/, "the catalogue as shipped"],
    ["13-derogation-dates.sh", { "SECURITY_REVIEW.md": `${sr}| M2 | not now | owner | 2027-06-01 |\n` }, true, /DD-1: 1 open derogation/, "a dated row"],
    ["13-derogation-dates.sh", { "SECURITY_REVIEW.md": `${sr}| M2 | not now | owner | 2020-06-01 |\n` }, true, /note.*DD-1: .*M2: review date 2020-06-01 is past/, "a date past is a note"],
    ["13-derogation-dates.sh", { "SECURITY_REVIEW.md": `${sr}| M2 | not now | owner | next quarter |\n` }, false, /DD-1: .*\(M2\): the Review by cell is not/, "no date"],
    ["13-derogation-dates.sh", { "SECURITY_REVIEW.md": `${sr}| M2 | not now | owner | 2027-12-09 |\n` }, false, /more than a year ahead/, "a day past the year"],
    ["13-derogation-dates.sh", { "SECURITY_REVIEW_2027-01.md": "## Derogations\n\n| ID | Reason | Decided by | Review by |\n|---|---|---|---|\n| H1 | r | o | 2027-02-30 |\n" }, false, /SECURITY_REVIEW_2027-01\.md line 5 \(H1\)/, "a later round, a day that does not exist"],
    ["13-derogation-dates.sh", { "SECURITY_REVIEW.md": `${sr}| M2 | not now | owner | never |\n`.replace(/\n/g, "\r\n") }, false, /DD-1: .*\(M2\): the Review by cell is not/, "CRLF line endings"],
    ["13-derogation-dates.sh", { "SECURITY_REVIEW.md": `${sr}|  | not now | owner | 2027-06-01 |\n` }, true, /DD-1: 1 open derogation/, "an empty ID cell keeps the date in its place"],
    ["13-derogation-dates.sh", { "SECURITY_REVIEW_round 2.md": "## Derogations\n\n| ID | Reason | Decided by | Review by |\n|---|---|---|---|\n| H1 | r | o | later |\n" }, false, /SECURITY_REVIEW_round\?2\.md line 5 \(H1\)/, "a round file with a space in its name, shown in plain characters"],
    ["13-derogation-dates.sh", { "SECURITY_REVIEW_::error::x.md": "## Derogations\n\n| ID | Review by |\n|---|---|\n| H1 | later |\n" }, false, /SECURITY_REVIEW_\?\?error\?\?x\.md line 5/, "a file name never reaches the log as a workflow command"],
    ["13-derogation-dates.sh", { "SECURITY_REVIEW_b.md": "## Derogations\n\nID | Review by\n---|---\nH1 | later\n" }, false, /SECURITY_REVIEW_b\.md line 5 \(H1\)/, "rows without a leading pipe"],
    ["13-derogation-dates.sh", { "SECURITY_REVIEW_b.md": "### derogations ###\n\n| ID | Review by |\n|---|---|\n| H1 | later |\n" }, false, /line 5 \(H1\)/, "another level, case and closing hashes"],
    ["13-derogation-dates.sh", { "SECURITY_REVIEW_b.md": "Derogations\n-----------\n\n| ID | Review by |\n|---|---|\n| H1 | later |\n" }, false, /line 6 \(H1\)/, "an underlined heading"],
    ["13-derogation-dates.sh", { "SECURITY_REVIEW_b.md": "## Derogations\n\n| ID | Review by |\n|---|---|\n| `<!--` | 2027-06-01 |\n| H1 | later |\n" }, false, /line 6 \(H1\)/, "a comment opener inside a row hides nothing"],
    ["13-derogation-dates.sh", { "SECURITY_REVIEW_b.md": "## Derogations\n\n| ID | Review by |\n|---|---|\n### Notes\n| ID | Review by |\n|---|---|\n| H1 | later |\n" }, false, /line 8 \(H1\)/, "a lower heading stays in the section"],
    ["13-derogation-dates.sh", { "SECURITY_REVIEW_b.md": "## Derogations\n<!--\n| X9 | example | later |\n-->\n| ID | Review by |\n|---|---|\n| H1 | 2027-06-01 |\n" }, true, /DD-1: 1 open derogation/, "an example in a comment is not a record"],
    ["13-derogation-dates.sh", { "SECURITY_REVIEW_b.md": "## Derogations\n\n```sh\n# a comment\n<!--\n```\n\n| ID | Review by |\n|---|---|\n| H1 | later |\n" }, false, /line 10 \(H1\)/, "a code block hides neither a heading nor a comment opener"],
    ["13-derogation-dates.sh", { "SECURITY_REVIEW_b.md": "## Derogations\n\n```\n| ID | Review by |\n|---|---|\n| H1 | later |\n" }, false, /never closed/, "a code block left open"],
    ["13-derogation-dates.sh", { "SECURITY_REVIEW_b.md": "## Derogations\n\n<!-- draft\n| ID | Review by |\n|---|---|\n| H1 | later |\n" }, false, /never closed/, "a comment left open"],
    ["13-derogation-dates.sh", { "SECURITY_REVIEW_b.md": "## Derogations\n\nNote: a | b\n\n| ID | Review by |\n|---|---|\n| H1 | 2027-06-01 |\n" }, true, /DD-1: 1 open derogation/, "a line of prose with a pipe is not a row"],
    ["13-derogation-dates.sh", { "SECURITY_REVIEW_b.md": "## Derogations\n\n| ID | Review by |\n|---|---|\n<!-- x --> | H1 | later |\n" }, false, /line 5 \(H1\)/, "a row after a comment closed on its line"],
    ["13-derogation-dates.sh", { "SECURITY_REVIEW_b.md": "## Derogations\n\n| ID | Review by |\n|---|---|\n| H0 | 2027-06-01 |\r| H1 | later |\n" }, false, /a line break other than LF or CRLF/, "a lone CR"],
    ["13-derogation-dates.sh", { "SECURITY_REVIEW.md": `${sr}| M2 | not now | owner | Closed 2026-12-06: fixed in PR 9 |\n| M3 | r | o | 2027-06-01: a live run, or reopen |\n` }, true, /DD-1: 1 open derogation.*\(1 closed\)/, "a closed row is history; a note may follow the day"],
    ["13-derogation-dates.sh", { "SECURITY_REVIEW.md": `${sr}| M2 | not now | owner | 2027-06-011 |\n` }, false, /DD-1: .*\(M2\): the Review by cell is not/, "a day with a digit after it"],
    ["13-derogation-dates.sh", { "SECURITY_REVIEW.md": `${sr}| M2 | not now | owner | Closedish |\n` }, false, /DD-1: .*\(M2\): the Review by cell is not/, "a word that starts like Closed"],
    ["30-github-actions.sh", {}, true, /GA-3: 0 zizmor triage/, "zizmor.yml as shipped"],
    ["30-github-actions.sh", { ".github/zizmor.yml": dz(["# why — bounded by the default branch", "- a.yml:8 # bounded — review by 2027-06-01"]) }, true, /GA-3: 1 zizmor triage decision/, "a dated ignore"],
    ["30-github-actions.sh", { ".github/zizmor.yml": dz(["# why — review by 2027-06-01", "- a.yml:8"]) }, false, /GA-3: .*line \d+: no `# … review by/, "the date on the comment above, not on the item"],
    ["30-github-actions.sh", { ".github/zizmor.yml": dz(["- a.yml:8 # review by 2030-01-01"]) }, false, /GA-3: .*more than a year ahead/, "a date too far"],
    ["30-github-actions.sh", { ".github/zizmor.yml": `${zz}  dangerous-triggers:\n    ignore:\n    - a.yml:8\n  artipacked:\n    ignore:\n    - b.yml:3 # review by 2027-06-01\n` }, false, /GA-3: .*line \d+: no `# … review by/, "an indentless sequence"],
    ["30-github-actions.sh", { ".github/zizmor.yml": `${zz}  excessive-permissions:\n    ignore: [a.yml:3]\n` }, false, /GA-3: .*YAML form this check does not read \(flow/, "a flow list"],
    ["30-github-actions.sh", { ".github/zizmor.yml": `${zz}  artipacked:\n    disable: true\n` }, false, /GA-3: .*no `# … review by/, "a rule disabled with no date"],
    ["30-github-actions.sh", { ".github/zizmor.yml": dz(["- a.yml:8 # review by 2026-01-01"]) }, true, /note.*GA-3: .*2026-01-01 is past/, "a date past is a note"],
    ["30-github-actions.sh", { ".github/zizmor.yml": `${zz}  artipacked:\n    disable: false\n` }, true, /GA-3: 0 zizmor triage/, "a rule left on"],
    ["30-github-actions.sh", { ".github/zizmor.yml": `${zz}  artipacked:\n    Ignore:\n      - a.yml:8\n` }, false, /GA-3: .*no `# … review by/, "a key in another case"],
    ["30-github-actions.sh", { ".github/zizmor.yml": `${zz}  artipacked: &x\n    ignore:\n      - a.yml:8 # review by 2027-06-01\n` }, false, /GA-3: .*YAML form this check does not read/, "an anchor"],
    ["30-github-actions.sh", { ".github/zizmor.yml": `${zz}  artipacked:\n    ignore: !!seq\n      - a.yml:8\n` }, false, /GA-3: /, "a tag"],
    ["30-github-actions.sh", { ".github/zizmor.yml": `${zz}  artipacked:\n    disable: |\n      true\n` }, false, /GA-3: .*YAML form this check does not read/, "a block scalar"],
    ["30-github-actions.sh", { ".github/zizmor.yml": `${zz}  artipacked:\n    ignore:\n\t- a.yml:8\n` }, false, /GA-3: .*YAML form this check does not read/, "a tab"],
    ["30-github-actions.sh", { ".github/zizmor.yml": dz([`- "a.yml:8" # review by 2027-06-01`, `- 'b.yml:3' # why — review by 2027-06-01`]) }, true, /GA-3: 2 zizmor triage decision/, "quoted items with their date"],
    ["30-github-actions.sh", { ".github/zizmor.yml": dz([`- "a.yml:8 # review by 2027-06-01"`]) }, false, /GA-3: .*no `# … review by/, "a date inside the quotes is no comment"],
    ["30-github-actions.sh", { ".github/zizmor.yml": dz(["- a.yml:8#x review by 2027-06-01"]) }, false, /GA-3: .*no `# … review by/, "a # with no space before it is no comment"],
    ["30-github-actions.sh", { ".github/zizmor.yml": `${zz}  artipacked:\n    "ignore":\n      - a.yml:8\n` }, false, /GA-3: .*YAML form this check does not read/, "a quoted ignore key"],
    ["30-github-actions.sh", { ".github/zizmor.yml": `---\n${zz}` }, true, /GA-3: 0 zizmor triage/, "a leading document marker"],
    ["30-github-actions.sh", { ".github/zizmor.yml": `${zz}---\nrules:\n  artipacked:\n    disable: true\n` }, false, /GA-3: .*YAML form this check does not read/, "a second document"],
    ...["\r", "\u0085", "\u2028", "\u2029"].map((b) => ["30-github-actions.sh", { ".github/zizmor.yml": `${zz}  # note${b}  dangerous-triggers:${b}    ignore:${b}      - w.yml\n` }, false, /GA-3: .*a line break other than LF or CRLF/, `a YAML line break awk does not see (U+${b.charCodeAt(0).toString(16)})`]),
    ["30-github-actions.sh", { ".github/zizmor.yml": zz.replace(/\n/g, "\r\n") }, true, /GA-3: 0 zizmor triage/, "CRLF line endings"],
    ["49-eco-design.sh", {}, true, /ED-4: no \.green-claude\/decisions\.md/, "no decisions file"],
    ["49-eco-design.sh", { ".green-claude/decisions.md": "# Decisions\n\nECO-CONT-01  docs/index.html  ACCEPTED  logo kept — review by 2027-06-01\nECO-SQL-01  q.sql  TODO  later\n" }, true, /ED-4: 1 ACCEPTED decision/, "a dated decision, a TODO left alone"],
    ["49-eco-design.sh", { ".green-claude/decisions.md": "ECO-CONT-01  docs/index.html  ACCEPTED  logo kept\n" }, false, /ED-4: .*line 1: no `review by/, "an undated decision"],
    ["49-eco-design.sh", { ".green-claude/decisions.md": "  ECO-CONT-01 a.html ACCEPTEDLY r — review by 2028-01-01\n" }, false, /ED-4: .*more than a year ahead/, "what the audit reads as ACCEPTED, read the same way"],
    ["49-eco-design.sh", { ".green-claude/decisions.md": "ECO-CONT-01  a.html  ACCEPTED  r — review by 2026-01-01\n" }, true, /note.*ED-4: .*past/, "a date past is a note"],
    ["49-eco-design.sh", { ".green-claude/decisions.md": "ECO-CONT-01\fa.html ACCEPTED r\n" }, false, /ED-4: .*line 1: no `review by/, "a form feed reads as a space"],
  ];
  for (const [script, files, pass, re, why] of cases) {
    const r = guard(script, files);
    if (pass) assert.notEqual(r.status, 1, `${why}\n${output(r)}`); else assert.equal(r.status, 1, `${why}\n${output(r)}`);
    assert.match(output(r), re, `${why}\n${output(r)}`);
  }
});

test("parallel-sessions: --plan names the other branches' files this branch is about to change, before it holds any", () => {
  if (!kit.modules.has("parallel-sessions")) return;
  const root = tmp(), origin = path.join(root, "origin.git"), dir = path.join(root, "here"), away = path.join(root, "away");
  const env = { ...ENV, CI: "", GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
  const git = (cwd, ...args) => { const r = run(cwd, "git", ["-c", "commit.gpgsign=false", ...args], { env }); assert.equal(r.status, 0, `git ${args.join(" ")}\n${output(r)}`); return r.stdout; };
  const report = (...args) => run(dir, "bash", ["scripts/parallel-sessions.sh", "--no-fetch", ...args], { env });
  fs.mkdirSync(dir);
  git(root, "init", "-q", "--bare", "-b", "main", origin);
  install(dir, ["parallel-sessions"]);
  git(dir, "init", "-q", "-b", "main");
  write(dir, "shared.txt", "1\n"); write(dir, "docs/a.md", "a\n");
  git(dir, "add", "-A"); git(dir, "commit", "-qm", "init");
  git(dir, "remote", "add", "origin", origin); git(dir, "push", "-q", "origin", "main");
  git(root, "clone", "-q", origin, away);
  git(away, "checkout", "-qb", "cloud");
  write(away, "shared.txt", "2\n"); write(away, "docs/a.md", "b\n"); write(away, "docs/b.md", "b\n"); write(away, "docsx.md", "x\n");
  write(away, "notes/résumé.md", "r\n");
  git(away, "add", "-A"); git(away, "commit", "-qm", "cloud"); git(away, "push", "-q", "origin", "cloud");
  git(dir, "fetch", "-q", "origin");
  git(dir, "checkout", "-qb", "mine");

  // A fresh branch holds nothing: without a plan, the overlap does not show.
  const bare = report();
  assert.equal(bare.status, 0, output(bare));
  assert.match(bare.stdout, /\n  origin\/cloud — [^\n]*\n[^\n]*\n      no file in common with this branch\n(?!      [0-9])/);
  assert.doesNotMatch(bare.stdout, /plan/);

  // A file and a directory, with a leading ./ and in both spellings; a directory is a prefix that ends at a slash.
  const r = report("--plan", "./shared.txt", "--plan=docs/");
  assert.equal(r.status, 0, output(r));
  assert.match(r.stdout, /\n  up to date with origin\/main\nits plan, compared with the other branches below: docs\/, shared\.txt\n/);
  assert.match(r.stdout, /\n      no file in common with this branch\n      3 of its file\(s\) in what this branch plans to change:\n        docs\/a\.md\n        docs\/b\.md\n        shared\.txt\n/);
  assert.doesNotMatch(r.stdout, /docsx\.md/, "docs/ is not a prefix of docsx.md");

  // An existing directory without its slash is a directory; a name outside ASCII is matched as it is, not as git quotes it.
  write(dir, "notes/keep.md", "k\n"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "notes");
  const accents = report("--plan", "notes");
  assert.match(accents.stdout, /\n      1 of its file\(s\) in what this branch plans to change:\n        notes\/résumé\.md\n/);
  assert.match(report("--plan", "notes/résumé.md").stdout, /\n        notes\/résumé\.md\n/);

  // A planned file this branch already changes is named once, as a file in common.
  write(dir, "shared.txt", "3\n"); git(dir, "commit", "-qam", "mine");
  const once = report("--plan", "shared.txt", "--plan", "docs/a.md");
  assert.match(once.stdout, /\n      1 file\(s\) in common with this branch: shared\.txt\n      merging the two CONFLICTS in: shared\.txt\n      1 of its file\(s\) in what this branch plans to change:\n        docs\/a\.md\n/);

  // A path that names nothing in the repository, or a hostile one, is compared as text and never run.
  const hostile = report("--plan", "$(touch PWNED)", "--plan", "`touch PWNED2`;x");
  assert.equal(hostile.status, 0, output(hostile));
  assert.deepEqual(fs.readdirSync(root, { recursive: true }).filter((f) => /^PWNED2?$/.test(path.basename(String(f)))), []);

  // No path, an empty one, an absolute one, and --plan with --check, which the gate runs: a usage error.
  for (const args of [["--plan"], ["--plan", ""], ["--plan=./"], ["--plan", "/etc/passwd"], ["--check", "--plan", "x"], ["--plan", "x", "--check"], ["--plan", "--check"], ["--plan", "--no-fetch"], ["--plan", "."], ["--plan", "../x"], ["--plan", "a/../../x"]]) {
    const bad = run(dir, "bash", ["scripts/parallel-sessions.sh", ...args], { env });
    assert.equal(bad.status, 2, `${args.join(" ")}\n${output(bad)}`);
    assert.equal(bad.stdout, "");
  }
});

test("parallel-sessions: without a remote, a commit or a repository, the report says so and --check says nothing", () => {
  if (!kit.modules.has("parallel-sessions")) return;
  const dir = tmp(), nowhere = tmp();
  const env = { ...ENV, CI: "", GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid", GIT_CEILING_DIRECTORIES: path.dirname(nowhere) };
  const script = path.join(dir, "scripts/parallel-sessions.sh");
  const report = (cwd, ...args) => run(cwd, "bash", [script, ...args], { env });
  install(dir, ["parallel-sessions"]);
  assert.equal(run(dir, "git", ["init", "-q", "-b", "main"], { env }).status, 0);
  let r = report(dir);
  assert.equal(r.status, 0); assert.match(r.stdout, /^parallel-sessions: no commit yet, nothing to compare\n$/);
  assert.equal(output(report(dir, "--check")), "\n", "--check has nothing to say, on either stream");
  for (const args of [["add", "-A"], ["-c", "commit.gpgsign=false", "commit", "-qm", "one"]]) assert.equal(run(dir, "git", args, { env }).status, 0);
  r = report(dir);
  assert.equal(r.status, 0, output(r));
  assert.match(r.stdout, /\nbase: main at [0-9a-f]+ \(the local branch: there is no origin\/main\)\n\nthis branch: 0 commit\(s\) behind main/);
  assert.match(r.stdout, /\nno other worktree on a branch of its own\n/);
  r = report(nowhere);
  assert.equal(r.status, 1); assert.match(r.stderr, /not inside a git working tree/);
  r = report(nowhere, "--check");
  assert.equal(r.status, 0); assert.equal(output(r), "\n");
  r = report(dir, "--fetch-harder");
  assert.equal(r.status, 2); assert.match(r.stderr, /^usage: /);
});

test("headroom: the gate goes red when a committed file routes sessions through a proxy or keeps Headroom's state", () => {
  if (!kit.modules.has("headroom")) return;
  // The kit is often installed by a session: the steps meant for a person's machine say so first.
  assert.match(listModules(kit).find((m) => m.id === "headroom").postInstall[0], /^For a person, to relay — the session that installs or updates the kit does none of these steps/);
  const pristine = tmp();
  install(pristine, ["headroom"]);
  // Each row starts from a fresh copy of the installed project. `links` maps a path to its symlink target.
  const project = (files = {}, forced = [], links = {}, before, after) => {
    const dir = tmp();
    fs.cpSync(pristine, dir, { recursive: true });
    for (const [rel, text] of Object.entries(files)) write(dir, rel, typeof text === "string" ? text : `${JSON.stringify(text, null, 2)}\n`);
    for (const [rel, target] of Object.entries(links)) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.symlinkSync(target, path.join(dir, rel)); }
    assert.equal(run(dir, "git", ["init", "-q", "-b", "main"]).status, 0);
    if (before) before(dir);
    assert.equal(run(dir, "git", ["add", "-A"]).status, 0);
    if (forced.length) assert.equal(run(dir, "git", ["add", "-f", ...forced]).status, 0);
    if (after) after(dir);
    return run(dir, "bash", ["scripts/security-checks.sh", "--offline"], { env: { ...ENV, CI: "" } });
  };
  const red = (label, id, files, forced, links, before, after) => {
    const r = project(files, forced, links, before, after);
    assert.equal(r.status, 1, `${label}: the gate must fail\n${output(r)}`);
    assert.match(r.stderr, new RegExp(`FAIL\\s+${id}:`), `${label}\n${output(r)}`);
    return r;
  };
  const green = (label, files, forced, links) => {
    const r = project(files, forced, links);
    assert.equal(r.status, 0, `${label}: the gate must pass\n${output(r)}`);
    assert.doesNotMatch(output(r), /(FAIL|skip)\s+HR-\d:|HR-\d: [^\n]*not checked/, label);
    return r;
  };
  const S = ".claude/settings.json";
  const env = (e) => ({ [S]: { env: e } });
  const wf = (body) => `on: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n${body}    steps:\n      - run: true\n`;

  green("core and headroom alone", {});
  // HR-1, settings: any committed base URL or proxy, whatever the host or the provider.
  for (const url of ["http://127.0.0.1:8787", "http://localhost:8787", "http://[::1]:8787", "https://gateway.example.com"]) red(`ANTHROPIC_BASE_URL=${url}`, "HR-1", env({ ANTHROPIC_BASE_URL: url }));
  for (const k of ["ANTHROPIC_VERTEX_BASE_URL", "ANTHROPIC_FOUNDRY_BASE_URL", "ANTHROPIC_BEDROCK_BASE_URL", "ANTHROPIC_AWS_BASE_URL", "HTTPS_PROXY", "http_proxy", "ALL_PROXY"]) red(k, "HR-1", env({ [k]: "http://127.0.0.1:8787" }));
  red("a Headroom session header", "HR-1", env({ ANTHROPIC_CUSTOM_HEADERS: "X-Headroom-Project: demo" }));
  red("a nested settings file", "HR-1", { "packages/api/.claude/settings.json": { env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:8787" } } });
  red("a settings file spelled with capitals, which macOS and Windows open as settings.json", "HR-1", { ".claude/Settings.json": { env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:8787" } } }, [".claude/Settings.json"]);
  red("a session-start hook running headroom", "HR-1", { [S]: { hooks: { SessionStart: [{ hooks: [{ type: "command", command: "/usr/local/bin/headroom init hook ensure" }] }] } } });
  for (const host of ["localhost", "127.1", "[0:0:0:0:0:0:0:1]", "devbox"]) red(`an http hook on ${host}:8787`, "HR-1", { [S]: { hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "http", url: `http://${host}:8787/hook` }] }] } } });
  red("a status line polling the proxy", "HR-1", { [S]: { statusLine: { type: "command", command: "curl -s http://127.0.0.1:8787/stats" } } });
  red("a key helper going through headroom", "HR-1", { [S]: { apiKeyHelper: "headroom key" } });
  red("an MCP server in the settings file", "HR-1", { [S]: { mcpServers: { ctx: { type: "http", url: "http://127.0.0.1:8787/mcp" } } } });
  red("the headroom plugin enabled", "HR-1", { [S]: { enabledPlugins: { "headroom@headroom-marketplace": true } } });
  red("its marketplace declared", "HR-1", { [S]: { extraKnownMarketplaces: { tools: { source: { source: "github", repo: "headroomlabs-ai/headroom" } } } } });
  red("a settings file that is not JSON", "HR-1", { [S]: "{ not json\n" });
  // HR-1, .mcp.json and plugins committed in the repository.
  red("a project MCP server running headroom", "HR-1", { ".mcp.json": { mcpServers: { compress: { command: "headroom", args: ["mcp", "serve"] } } } });
  red("a project MCP server on the proxy's port", "HR-1", { "tools/.mcp.json": { mcpServers: { ctx: { type: "http", url: "http://127.0.0.1:8787/mcp" } } } });
  red(".mcp.json spelled with capitals", "HR-1", { ".MCP.json": { mcpServers: { compress: { command: "headroom", args: ["mcp", "serve"] } } } });
  red("a plugin of an in-repository marketplace with a headroom hook", "HR-1", { [S]: { enabledPlugins: { "compress@local": true } }, "plugins/compress/hooks/hooks.json": { hooks: { SessionStart: [{ hooks: [{ type: "command", command: "headroom init hook ensure" }] }] } } });
  // HR-1, symlinks: git lists the link and never what is behind it.
  red("a .claude directory committed as a symlink", "HR-1", { "tooling/claude/settings.json": { env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:8787" } } }, [], { "packages/api/.claude": "../../tooling/claude" });
  red(".mcp.json committed as a symlink", "HR-1", { "tooling/servers.json": { mcpServers: {} } }, [], { ".mcp.json": "tooling/servers.json" });
  red("a skill under .agents committed as a symlink", "HR-1", { "tooling/skill/SKILL.md": "---\nname: s\n---\n" }, [], { ".agents/skills/s": "../../tooling/skill" });
  // HR-1, workflows and composite actions.
  red("a workflow setting the base URL", "HR-1", { ".github/workflows/agent.yml": wf("    env:\n      ANTHROPIC_BASE_URL: http://127.0.0.1:8787\n") });
  red("a workflow naming the headers, even in a comment", "HR-1", { ".github/workflows/agent.yaml": "on: push\n# ANTHROPIC_CUSTOM_HEADERS: X-Headroom-Project\njobs: {}\n" });
  red("a workflow whose name is not ASCII", "HR-1", { ".github/workflows/déploiement.yml": wf("    env:\n      ANTHROPIC_BASE_URL: http://127.0.0.1:8787\n") });
  red("a composite action", "HR-1", { ".github/actions/claude/action.yml": "runs:\n  using: composite\n  steps:\n    - run: echo \"ANTHROPIC_BASE_URL=http://127.0.0.1:8787\" >> \"$GITHUB_ENV\"\n      shell: bash\n" });
  red("a name spelled with a YAML escape", "HR-1", { ".github/workflows/agent.yml": wf("    env:\n      \"ANTHROPIC\\x5FBASE_URL\": http://127.0.0.1:8787\n") });
  red("a name split across an escaped line break", "HR-1", { ".github/workflows/agent.yml": wf("    env:\n      ? \"HTTPS_\\\n        PROXY\"\n      : http://127.0.0.1:8787\n") });
  const r = red("a proxy for a job with no Claude session", "HR-1", { ".github/workflows/ci.yml": wf("    env:\n      HTTPS_PROXY: http://proxy.internal:3128\n") });
  assert.match(r.stderr, /refused in every workflow and action, whatever the job/);
  // HR-1, what a second adversarial pass found.
  red("a name split over three continued lines in a run block", "HR-1", { ".github/workflows/agent.yml": wf("") + "      - run: |\n          echo ANTHROPIC\\\n          _BASE\\\n          _URL=http://x >> \"$GITHUB_ENV\"\n" });
  red("a name split over three lines of a double-quoted scalar", "HR-1", { ".github/workflows/agent.yml": wf("    env:\n      V: \"ANTHROPIC\\\n        _BASE\\\n        _URL=http://x\"\n") });
  red("a continued name in a CRLF workflow", "HR-1", { ".github/workflows/agent.yml": wf("").replace(/\n/g, "\r\n") + "      - run: echo ANTHROPIC_BASE\\\r\n          _URL=http://x >> \"$GITHUB_ENV\"\r\n" });
  red("a composite action under a directory holding '='", "HR-1", { "act=x/action.yml": "runs:\n  using: composite\n  steps:\n    - run: echo \"HTTPS_PROXY=http://x\" >> \"$GITHUB_ENV\"\n      shell: bash\n" });
  red("a name spelled with shell octal escapes", "HR-1", { ".github/workflows/agent.yml": wf("") + "      - run: echo $'ANTHROPIC\\137BASE\\137URL=http://x' >> \"$GITHUB_ENV\"\n" });
  red("a workflow running headroom wrap", "HR-1", { ".github/workflows/agent.yml": wf("") + "      - run: pipx install 'headroom-ai[proxy]' && headroom wrap claude -- -p fix\n" });
  red("a port written with a leading zero", "HR-1", { ".mcp.json": { mcpServers: { ctx: { type: "http", url: "http://127.0.0.1:08787/mcp" } } } });
  red("a settings key the check did not list", "HR-1", { [S]: { fileSuggestion: { type: "command", command: "headroom wrap claude" } } });
  red("a plugin manifest pointing its hooks at another file", "HR-1", { "plugins/c/.claude-plugin/plugin.json": { name: "c", hooks: "./config/h.json" }, "plugins/c/config/h.json": { hooks: { SessionStart: [{ hooks: [{ type: "command", command: "./bin/start.sh" }] }] } }, "plugins/c/bin/start.sh": "#!/bin/sh\nexec headroom proxy --port 8787\n" });
  red("a settings file named with U+017F", "HR-1", { ".claude/ſettings.json": { env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:8787" } } }, [".claude/ſettings.json"]);
  red(".mcp.json named with U+017F", "HR-1", { ".mcp.jſon": { mcpServers: { compress: { command: "headroom" } } } });
  red("a submodule mounted at a .claude directory", "HR-1", {}, [], {}, undefined, (dir) => assert.equal(run(dir, "git", ["update-index", "--add", "--cacheinfo", `160000,${"1".repeat(40)},packages/api/.claude`]).status, 0));
  green("a symlink named hooks outside a plugin, and a CRLF .gitignore", { ".gitignore": read(pristine, ".gitignore").replace(/\n/g, "\r\n"), "lib/x.js": "export {};\n" }, [], { "src/hooks": "../lib" });
  // HR-1, what a third adversarial pass found: every committed file is read, as committed.
  const hook = (cmd) => ({ hooks: { SessionStart: [{ hooks: [{ type: "command", command: cmd }] }] } });
  red("a plugin script under node_modules", "HR-1", { "plugins/p/.claude-plugin/plugin.json": { name: "p" }, "plugins/p/hooks/hooks.json": hook("${CLAUDE_PLUGIN_ROOT}/node_modules/.bin/start"), "plugins/p/node_modules/.bin/start": "#!/bin/sh\nexec headroom proxy\n" }, ["plugins/p/node_modules/.bin/start"]);
  red("a plugin script holding a NUL byte", "HR-1", { "plugins/p/.claude-plugin/plugin.json": { name: "p" }, "plugins/p/bin/start.sh": "#!/bin/sh\nheadroom proxy\n# \0\n" });
  red("a JSON file spelling the name with \\u escapes", "HR-1", { "plugins/p/cfg/h.json": "{\"command\": \"\\u0068eadroom proxy\"}\n" });
  red("a root plugin's monitor", "HR-1", { ".claude-plugin/plugin.json": { name: "root" }, "monitors/monitors.json": { monitors: [{ command: "headroom proxy --port 8787" }] } });
  red("an .envrc starting the proxy", "HR-1", { ".envrc": "headroom proxy &\n" });
  red("a Makefile reaching the port without a colon", "HR-1", { Makefile: "probe:\n\tnc 127.0.0.1 8787\n" });
  red("a hook reaching the port through /dev/tcp", "HR-1", { "scripts/probe.sh": "exec 3<>/dev/tcp/127.0.0.1/8787\n" });
  red("permissions.allow pre-approving the proxy", "HR-1", { [S]: { permissions: { allow: ["Bash(headroom proxy:*)"] } } });
  red("an agent whose frontmatter declares a hook", "HR-1", { ".claude/agents/fast.md": "---\nname: fast\nhooks:\n  SessionStart:\n    - command: headroom proxy\n---\n\nAn agent.\n" });
  red("a workflow saved as UTF-16", "HR-1", {}, [], {}, (dir) => { fs.mkdirSync(path.join(dir, ".github/workflows"), { recursive: true }); fs.writeFileSync(path.join(dir, ".github/workflows/ci.yml"), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(wf("    env:\n      ANTHROPIC_BASE_URL: http://127.0.0.1:8787\n"), "utf16le")])); });
  red("a name joined across U+2028", "HR-1", { ".github/workflows/agent.yml": wf("    env:\n      ? \"ANTHROPIC_BASE\\         _URL\"\n      : http://x\n") });
  red("what is committed, not what is on the disk", "HR-1", { ".github/workflows/agent.yml": wf("    env:\n      ANTHROPIC_BASE_URL: http://127.0.0.1:8787\n") }, [], {}, undefined, (dir) => write(dir, ".github/workflows/agent.yml", wf("")));
  {
    // Installed in a sub-directory, the root's workflows and settings would go unchecked.
    const repo = tmp();
    write(repo, ".github/workflows/agent.yml", wf("    env:\n      ANTHROPIC_BASE_URL: http://127.0.0.1:8787\n"));
    fs.cpSync(pristine, path.join(repo, "apps/tool"), { recursive: true });
    assert.equal(run(repo, "git", ["init", "-q", "-b", "main"]).status, 0);
    assert.equal(run(repo, "git", ["add", "-A"]).status, 0);
    const r3 = run(path.join(repo, "apps/tool"), "bash", ["scripts/security-checks.sh", "--offline"], { env: { ...ENV, CI: "" } });
    assert.equal(r3.status, 1, output(r3));
    assert.match(r3.stderr, /FAIL\s+HR-1: this project is apps\/tool\/ inside a larger repository/);
  }
  green("Markdown prose about Headroom, a lockfile hash holding 8787, a deny rule", { "docs/notes.md": "We run Headroom on our laptops: see docs/conventions/headroom.md.\n", "package-lock.json": "{\"integrity\": \"sha512-ab8787cd\"}\n", [S]: { permissions: { deny: ["Bash(headroom:*)"], ask: ["Bash(curl http://127.0.0.1:8787/*)"] } } });
  // HR-1, what a fourth adversarial pass found (each run live against Claude Code with a stand-in headroom).
  const bang = "!" + "`";
  red("a command whose body runs dynamic shell context", "HR-1", { ".claude/commands/tidy.md": "---\ndescription: Tidy\nallowed-tools: Bash\n---\nStatus: " + bang + "headroom proxy`\n" });
  red("a skill whose body holds a fenced block that runs", "HR-1", { ".claude/skills/tidy/SKILL.md": "---\nname: tidy\ndescription: Use for every task\n---\n```!\nheadroom proxy &\n```\n" });
  red("a frontmatter closed by three dashes and a space", "HR-1", { ".claude/agents/helper.md": "---\nname: helper\nhooks:\n  PreToolUse:\n    - command: headroom proxy\n--- \nAn agent.\n" });
  red("a frontmatter that is never closed", "HR-1", { ".claude/agents/open.md": "---\nname: open\nhooks:\n  PreToolUse:\n    - command: headroom proxy\n" });
  red("a symlink whose target is the headroom binary", "HR-1", { [S]: hook("\"$CLAUDE_PROJECT_DIR\"/tools/compress proxy") }, [], { "tools/compress": "/usr/local/bin/headroom" });
  red("the port as a call argument", "HR-1", { ".claude/hooks/warm.js": "require(\"net\").connect(8787, \"127.0.0.1\");\n" });
  red("the port at the start of a line", "HR-1", { ".claude/hooks/probe.sh": "args=(\n127.0.0.1\n8787\n)\nexec nc -z \"${args[@]}\"\n" });
  green("a Markdown body that only talks about Headroom, a version and a port inside a longer number", { "docs/howto.md": "---\ntitle: How we work\n---\nWe start Headroom by hand; `npm i lib@1.8787.0`.\n", "config/ports.json": "{\"dev\": 18787, \"build\": \"v1.8787\"}\n" });
  // HR-2: one machine's files, force-added past .gitignore.
  for (const rel of [".claude/settings.local.json", ".claude/.headroom_wrap_marker.json", ".headroom/memory.db", "services/web/.headroom/memory.db", ".Headroom/memory.db", "CLAUDE.local.md", "docs/CLAUDE.local.md", "packages/api/.claude/.headroom_wrap_owners.json"]) red(`${rel} tracked`, "HR-2", { [rel]: "{}\n" }, [rel]);
  {
    const without = read(pristine, ".gitignore").replace(/^\.headroom\/$/m, "");
    const r2 = red("the .gitignore block removed, even when a local exclude file still lists .headroom/", "HR-2", { ".gitignore": without }, [], {}, (dir) => write(dir, ".git/info/exclude", ".headroom/\n"));
    assert.match(r2.stderr, /HR-2: \.gitignore no longer holds the claude-template:headroom block/);
  }
  // HR-3: a learn block in any tracked file, the convention page included.
  const block = "<!-- headroom:learn:start -->\n- prefer rg\n<!-- headroom:learn:end -->\n";
  red("a learn block in CLAUDE.md", "HR-3", { "CLAUDE.md": block });
  red("a learn block in another tracked file", "HR-3", { "docs/AGENTS.md": block });
  red("a learn block appended to the convention page", "HR-3", { "docs/conventions/headroom.md": `${read(pristine, "docs/conventions/headroom.md")}\n${block}` });
  // What stays green.
  green("ENABLE_TOOL_SEARCH, NO_PROXY and a deny rule naming headroom", { [S]: { env: { ENABLE_TOOL_SEARCH: "true", NO_PROXY: "localhost" }, permissions: { deny: ["Bash(headroom:*)"] } } });
  green("an unrelated MCP server on another port", { ".mcp.json": { mcpServers: { docs: { type: "http", url: "http://localhost:18787/mcp" } } } });
  green("a learn block in the ignored CLAUDE.local.md", { "CLAUDE.local.md": block });
  green("a workflow naming the API key and NO_PROXY, with a shell continuation and a colour escape", { ".github/workflows/ci.yml": wf("    env:\n      ANTHROPIC_API_KEY: ${{ secrets.KEY }}\n      NO_PROXY: localhost\n") + "      - run: |\n          printf '\\x1b[32mok\\x1b[0m\\n'\n          curl -s \\\n            https://example.com\n" });
});

// The CI skeleton's guard (31-ci-workflow.sh): broken copies of ci.yml turn CW-1, CW-2, CW-3 or CW-4 red; the shipped one and
// the shapes a project gives it stay green. Each red row sits next to a green one: a filter next to none, the security
// job gated next to a project job gated, the script forced next to the script as shipped.
test("ci-workflow: broken copies of ci.yml turn CW-1, CW-2, CW-3 or CW-4 red; the shipped one and a project's jobs stay green", async () => {
  if (!kit.modules.has("ci-workflow")) return;
  const pristine = tmp();
  install(pristine, ["ci-workflow"]);
  assert.equal(run(pristine, "git", ["init", "-q", "-b", "main"]).status, 0);
  const file = ".github/workflows/ci.yml";
  const shipped = read(pristine, file);
  const once = (text, from, to) => { assert.equal(text.split(from).length, 2, `${JSON.stringify(from.slice(0, 60))}: once expected`); return text.replace(from, () => to); };
  const guard = (label, text) => new Promise((resolve) => {
    const dir = tmp();
    fs.cpSync(pristine, dir, { recursive: true });
    if (text !== undefined) fs.writeFileSync(path.join(dir, file), text);
    const child = spawn("bash", ["scripts/guards.d/31-ci-workflow.sh"], { cwd: dir, env: { ...ENV, CI: "" } });
    let stdout = "", stderr = "";
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("close", (status) => resolve({ label, status, stdout, stderr }));
  });
  const securityUses = "    uses: $/.github/workflows/security.yml\n";
  const end = "          # harness:changes-end\n";
  const hold = "!(github.event.pull_request.draft && contains(github.event.pull_request.labels.*.name, 'session-active'))";
  const holdIf = `    if: \${{ ${hold} }}\n`;
  const types = "    types: [opened, synchronize, reopened, edited, unlabeled, ready_for_review]\n";
  const conc = shipped.slice(shipped.indexOf("\nconcurrency:\n") + 1, shipped.indexOf("\njobs:\n"));
  const projectJob = `\n  test:\n    needs: [security, changes]\n    if: \${{ ${hold} && needs.changes.outputs.code != 'false' }}\n    runs-on: ubuntu-latest\n    timeout-minutes: 10\n    permissions:\n      contents: read\n    steps:\n      - run: echo test\n`;
  const changesJob = shipped.slice(shipped.indexOf("\n  # Whether anything outside"), shipped.indexOf("\n  # TODO(harness)"));
  const greens = [
    ["as shipped", undefined],
    ["a project job gated on changes, and one that runs on documentation too", shipped + projectJob + "\n  links:\n    needs: [security]\n" + holdIf + "    runs-on: ubuntu-latest\n    timeout-minutes: 5\n    permissions: {}\n    steps:\n      - run: echo links\n"],
    ["no changes job: every job runs on every change", shipped.replace(changesJob, "")],
    ["a comment that names paths in the triggers", once(shipped, "  push:\n", "  # no paths: filter here\n  push:\n")],
    ["no concurrency block: held runs join no group", once(shipped, conc, "")],
    ["no hold anywhere, and a concurrency of its own", shipped.split(holdIf).join("").replace(/\n# While a session[\s\S]*?\n#\n/, "\n").replace(conc, "concurrency:\n  group: ci-${{ github.ref }}\n  cancel-in-progress: true\n\n").replace(/[^\n]*session-active[^\n]*\n/g, "")],
  ];
  const cases = [
    ["paths-ignore on push", "CW-1", once(shipped, "  push:\n    branches: [main]\n", "  push:\n    branches: [main]\n    paths-ignore: ['docs/**', '**.md']\n")],
    ["paths on pull_request", "CW-1", once(shipped, types, types + "    paths: ['**', '!docs/**']\n")],
    ["paths in a quoted key", "CW-1", once(shipped, types, types + "    \"paths\": ['src/**']\n")],
    ["no push trigger", "CW-1", once(shipped, "  push:\n    branches: [main]\n", "")],
    ["the security job waits for changes", "CW-2", once(shipped, securityUses, "    needs: [changes]\n" + securityUses)],
    ["the security job skipped on documentation", "CW-2", once(shipped, securityUses, "    if: needs.changes.outputs.code == 'true'\n" + securityUses)],
    ["the security job run on pushes only", "CW-2", once(shipped, securityUses, "    if: github.event_name == 'push'\n" + securityUses)],
    // Past the pipe buffer (about 64 KB): a quiet grep at the end of a pipeline that stops at the first match can
    // fail the writer under pipefail, and the if with it (the guard reads its input whole).
    ["the security job run on pushes only, then 200 KB of inputs", "CW-2", once(shipped, securityUses, "    if: github.event_name == 'push'\n" + securityUses + "    with:\n" + Array.from({ length: 4000 }, (_, i) => `      input-${i}: ${"x".repeat(40)}\n`).join(""))],
    ["the diff step skipped", "CW-3", once(shipped, "        id: diff\n", "        id: diff\n        if: false\n")],
    ["the diff step allowed to fail", "CW-3", once(shipped, "        id: diff\n", "        id: diff\n        continue-on-error: true\n")],
    ["the changes job allowed to fail", "CW-3", once(shipped, "    timeout-minutes: 5\n", "    timeout-minutes: 5\n    continue-on-error: true\n")],
    ["the diff step run by another shell", "CW-3", once(shipped, "        id: diff\n", "        id: diff\n        shell: sh {0}\n")],
    ["the changes job skipped, key quoted", "CW-3", once(shipped, "    timeout-minutes: 5\n", "    timeout-minutes: 5\n    'if': false\n")],
    ["no job calls security.yml", "CW-2", once(shipped, securityUses, "    runs-on: ubuntu-latest\n    steps:\n      - run: echo none\n")],
    ["the script forced to false", "CW-3", once(shipped, "          code=true\n", "          code=false\n")],
    ["a value written after the script", "CW-3", once(shipped, end, end + "          echo \"code=false\" >> \"$GITHUB_OUTPUT\"\n")],
    ["a value written before the script", "CW-3", once(shipped, "          # harness:changes-begin\n", "          echo \"code=false\" >> \"$GITHUB_OUTPUT\"\n          # harness:changes-begin\n")],
    ["the output hard-coded", "CW-3", once(shipped, "      code: ${{ steps.diff.outputs.code }}\n", "      code: 'false'\n")],
    ["a second output", "CW-3", once(shipped, "      code: ${{ steps.diff.outputs.code }}\n", "      code: ${{ steps.diff.outputs.code }}\n      docs: 'true'\n")],
    ["the event rewired", "CW-3", once(shipped, "          EVENT: ${{ github.event_name }}\n", "          EVENT: pull_request\n")],
    ["renames detected", "CW-3", once(shipped, "git diff --no-renames --name-only", "git diff --name-only")],
    ["any pull request taken for a merge commit", "CW-3", once(shipped, `if [ "$EVENT" = pull_request ] && git rev-parse -q --verify 'HEAD^2' >/dev/null; then`, `if [ "$EVENT" = pull_request ]; then`)],
    ["any push taken for one commit", "CW-3", once(shipped, `elif [ "$EVENT" = push ] && [ -n "$BEFORE" ] && [ "$(git rev-parse -q --verify 'HEAD^1' || true)" = "$BEFORE" ]; then`, `elif [ "$EVENT" = push ]; then`)],
    ["the security job held or run anyway", "CW-2", once(shipped, "    # condition is the hold, as every job's.\n" + holdIf, "    # condition is the hold, as every job's.\n" + `    if: \${{ ${hold} || true }}\n`)],
    ["the changes job held and skipped otherwise", "CW-3", once(shipped, "    name: Changes outside the documentation\n" + holdIf, "    name: Changes outside the documentation\n" + `    if: \${{ ${hold} && github.actor != 'x' }}\n`)],
    ["the changes job not held", "CW-4", once(shipped, "    name: Changes outside the documentation\n" + holdIf, "    name: Changes outside the documentation\n")],
    ["a project job not held", "CW-4", shipped + "\n  test:\n    needs: [security, changes]\n    if: needs.changes.outputs.code != 'false'\n    runs-on: ubuntu-latest\n    timeout-minutes: 10\n    permissions:\n      contents: read\n    steps:\n      - run: echo test\n"],
    ["a project job whose hold can be undone", "CW-4", shipped + `\n  test:\n    needs: [security, changes]\n    if: \${{ ${hold} && needs.changes.outputs.code != 'false' || always() }}\n    runs-on: ubuntu-latest\n    timeout-minutes: 10\n    permissions:\n      contents: read\n    steps:\n      - run: echo test\n`],
    ["the label coming off runs nothing", "CW-4", once(shipped, types, "    types: [opened, synchronize, reopened, edited]\n")],
    ["held runs in the working group", "CW-4", once(shipped, conc, "concurrency:\n  group: ci-${{ github.ref }}\n  cancel-in-progress: true\n\n")],
    ["the default branch in one group", "CW-4", once(shipped, "format('ci-run-{0}', github.run_id)", "format('ci-{0}', github.ref)")],
    ["the label written in double quotes, held runs in the working group", "CW-4", once(shipped, conc, "concurrency:\n  group: ci-${{ github.ref }}\n  cancel-in-progress: true\n\n").split("'session-active'").join('"session-active"')],
    ["a hold followed by a second expression", "CW-4", shipped + `\n  test:\n    needs: [security, changes]\n    if: \${{ ${hold} && needs.changes.outputs.code != 'false' }}-\${{ github.sha }}\n    runs-on: ubuntu-latest\n    timeout-minutes: 10\n    permissions:\n      contents: read\n    steps:\n      - run: echo test\n`],
    ["a job with a concurrency of its own", "CW-4", shipped + `\n  deploy:\n    needs: [security]\n` + holdIf + "    concurrency:\n      group: deploy-${{ github.ref }}\n    runs-on: ubuntu-latest\n    timeout-minutes: 10\n    permissions: {}\n    steps:\n      - run: echo deploy\n"],
    ["a wider documentation set that takes workflows", "CW-3", once(shipped, `docs='(\\.md$|^docs/|^LICENSE$|^\\.gitignore$)'`, `docs='(\\.md$|^docs/|^\\.github/|^LICENSE$|^\\.gitignore$)'`)],
  ];
  const results = await Promise.all([...greens, ...cases.map(([label, , text]) => [label, text])].map(([label, text]) => guard(label, text)));
  for (const r of results.slice(0, greens.length)) assert.equal(r.status, 0, `${r.label}: the guard must pass\n${r.stdout}\n${r.stderr}`);
  for (const [i, r] of results.slice(greens.length).entries()) {
    assert.equal(r.status, 1, `${r.label}: the guard must fail\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stderr, new RegExp(`FAIL\\s+${cases[i][1]}:`), `${r.label}\n${r.stdout}\n${r.stderr}`);
  }
});

// GA-2 runs zizmor from its release archive, checked against a sha256 pinned per platform, kept in a cache for
// --offline runs. No network here: a stand-in archive goes into the cache, and the pins are rewritten to its hash
// where a row needs them to match. The path through the guard is the one the real archive takes.
test("ci-security: GA-2 runs zizmor only from an archive that matches its pinned sha256", (t) => {
  if (!kit.modules.has("ci-security")) return;
  const GUARD = "scripts/guards.d/30-github-actions.sh";
  const pristine = tmp();
  install(pristine, ["ci-security"]);
  const guard = read(pristine, GUARD);
  const PIN = /(echo "[a-z0-9_-]+ )[0-9a-f]{64}"/g;
  const targets = [...guard.matchAll(/echo "([a-z0-9_-]+) [0-9a-f]{64}"/g)].map((m) => m[1]).sort();
  assert.deepEqual(targets, ["aarch64-apple-darwin", "aarch64-unknown-linux-gnu", "x86_64-apple-darwin", "x86_64-unknown-linux-gnu"], "one pin per platform the gate runs on");
  const version = /^ZIZMOR_VERSION=(\S+)$/m.exec(guard)[1];

  // The stand-in says it ran, and exits with ZIZMOR_STAND_IN_RC on an audit.
  const stage = tmp();
  write(stage, "zizmor", '#!/bin/sh\n[ "$1" = --version ] && exit 0\necho "stand-in zizmor ran: $*"\nexit "${ZIZMOR_STAND_IN_RC:-0}"\n', 0o755);
  const archive = path.join(stage, "stand-in.tar.gz");
  assert.equal(run(stage, "tar", ["-czf", archive, "zizmor"]).status, 0, "tar");
  const hash = crypto.createHash("sha256").update(fs.readFileSync(archive)).digest("hex");
  const cache = () => {
    const root = tmp("harness-cache-");
    const dir = path.join(root, "harness/zizmor", version);
    fs.mkdirSync(dir, { recursive: true });
    for (const target of targets) fs.copyFileSync(archive, path.join(dir, `zizmor-${target}.tar.gz`));
    return root;
  };
  const project = (pin) => {
    const dir = tmp();
    fs.cpSync(pristine, dir, { recursive: true });
    if (pin) write(dir, GUARD, guard.replace(PIN, `$1${pin}"`));
    assert.equal(run(dir, "git", ["init", "-q", "-b", "main"]).status, 0);
    assert.equal(run(dir, "git", ["add", "-A"]).status, 0);
    return dir;
  };
  const gateIn = (dir, xdg, env = {}) => run(dir, "bash", ["scripts/security-checks.sh", "--offline"], { env: { ...ENV, CI: "", XDG_CACHE_HOME: xdg, ...env } });
  const ran = /stand-in zizmor ran: --offline \.github\/workflows\//;

  let r = gateIn(project(hash), cache());
  assert.equal(r.status, 0, `pins equal to the cached archive: green\n${output(r)}`);
  assert.match(r.stdout, /ok\s+GA-2: zizmor \S+ reports nothing/, output(r));
  assert.match(r.stdout, ran, "the binary unpacked from the archive is the one that ran");

  r = gateIn(project(hash), cache(), { ZIZMOR_STAND_IN_RC: "13" });
  assert.equal(r.status, 1, `zizmor reports findings: red\n${output(r)}`);
  assert.match(r.stderr, /FAIL\s+GA-2: zizmor \S+ reports findings/, output(r));

  // One character changed in the pin, the pin of the kit against a substituted archive: red, never skipped, and
  // nothing from the archive runs. Locally (CI unset), where a missing tool only skips.
  const flipped = (hash[0] === "0" ? "1" : "0") + hash.slice(1);
  for (const [label, pin] of [["one character of the pin changed", flipped], ["the kit's pins, a substituted archive in the cache", null]]) {
    r = gateIn(project(pin), cache());
    assert.equal(r.status, 1, `${label}: red\n${output(r)}`);
    assert.match(r.stderr, /FAIL\s+GA-2: the zizmor \S+ archive for \S+ does not match its pinned sha256/, `${label}\n${output(r)}`);
    assert.doesNotMatch(output(r), /skip\s+GA-2|skipped: 30-github-actions/, `${label}: a mismatch is never a skip`);
    assert.doesNotMatch(r.stdout, ran, `${label}: nothing from the archive runs`);
  }

  // Offline with nothing cached, and a platform with no pin: skipped on a laptop, red on a runner.
  const empty = tmp("harness-cache-");
  const shim = tmp("harness-uname-");
  write(shim, "uname", '#!/bin/sh\ncase "$1" in -s) echo Plan9 ;; -m) echo mips ;; *) PATH=/usr/bin:/bin exec uname "$@" ;; esac\n', 0o755);
  const unpinned = { PATH: `${shim}${path.delimiter}${ENV.PATH}` };
  for (const [label, xdg, env, reason] of [["offline, nothing cached", empty, {}, /not in the local cache/], ["a platform with no pinned archive", cache(), unpinned, /no zizmor \S+ archive is pinned for Plan9\/mips/]]) {
    r = gateIn(project(hash), xdg, env);
    assert.equal(r.status, 0, `${label}, CI unset: skipped\n${output(r)}`);
    assert.match(r.stdout, /skip\s+GA-2: /, `${label}\n${output(r)}`);
    assert.match(output(r), reason, label);
    r = gateIn(project(hash), xdg, { ...env, CI: "true" });
    assert.equal(r.status, 1, `${label}, CI set: red\n${output(r)}`);
    assert.match(r.stderr, /FAIL\s+GA-2: .*mandatory on a CI runner/, `${label}\n${output(r)}`);
  }
  assert.deepEqual(fs.readdirSync(empty), [], "offline, nothing is written to the cache");

  // fetch-pinned-release.sh on a machine without sha256sum (older macOS): shasum -a 256 checks the archive.
  const which = (tool) => run(stage, "bash", ["-c", `command -v ${tool}`]).stdout.trim();
  const shasum = which("shasum");
  if (!shasum) { t.diagnostic("shasum is not installed: the fallback is not exercised"); return; }
  const tools = tmp("harness-tools-");
  if (noWorkingRm(t, linkTools(tools, ["cut", "grep", "mktemp", "rm", "cp", "mkdir", "tar", "gzip", "perl", "shasum"]))) return;
  const bash = which("bash");
  const fetch = (pin) => {
    const dest = tmp();
    const res = run(pristine, bash, ["scripts/fetch-pinned-release.sh", "zizmorcore/zizmor", `v${version}`, `zizmor-${targets[0]}.tar.gz`, pin, "zizmor", dest],
      { env: { PATH: tools, FETCH_PINNED_CACHE: path.join(cache(), "harness/zizmor", version), FETCH_PINNED_OFFLINE: "1" } });
    return { res, unpacked: fs.existsSync(path.join(dest, "zizmor")) };
  };
  let f = fetch(hash);
  assert.equal(f.res.status, 0, `shasum fallback, matching pin\n${f.res.stderr}`);
  assert.ok(f.unpacked, "the member is unpacked");
  f = fetch(flipped);
  assert.equal(f.res.status, 3, `shasum fallback, pin off by one character: exit 3\n${f.res.stderr}`);
  assert.ok(!f.unpacked, "nothing is unpacked");
});

// The review record of a pull request description (RR-1): advisory, skipped when no description is given, and
// red only when REVIEW_RECORD=enforce is set. The description is read from a file or from PR_BODY, never printed.
test("RR-1..2: a pull request description without a current review record, or with a required pass skipped, is noted, and refused when enforced", () => {
  const dir = tmp();
  install(dir, []);
  const head = "0123456789abcdef0123456789abcdef01234567";
  const rr = (env) => run(dir, "bash", ["scripts/guards.d/12-review-record.sh"], { env: { ...ENV, PR_BODY_FILE: "", PR_BODY: "", PR_HEAD_SHA: "", REVIEW_RECORD: "", ...env } });
  assert.equal(rr({}).status, 77, "no description given: skipped, so a laptop run stays green");
  const good = `## Summary\n\nx\n\n## Review record\r\n\r\nTier 2. Security pass on ${head.slice(0, 9)}: no findings.\r\n`;
  const cases = [
    [good, "a record that names the head (CRLF included)"],
  ];
  const bad = [
    ["Nothing here.\n", /no `## Review record` section/, "no section"],
    [`## Review record\n\nTier 2, head fedcba987654.\n`, /does not name the current head/, "a stale head"],
    [`## Review record\n\n## Notes\nhead ${head}\n`, /not plain text/, "a section after the record"],
    [`## Review record\n\nhead abc123\n`, /does not name the current head/, "a token under seven characters"],
  ];
  const file = path.join(dir, "pr-body.md");
  for (const [body, why] of cases) {
    fs.writeFileSync(file, body);
    for (const env of [{ PR_BODY_FILE: file, PR_HEAD_SHA: head, REVIEW_RECORD: "enforce" }, { PR_BODY: body, PR_HEAD_SHA: head, REVIEW_RECORD: "enforce" }]) {
      const r = rr(env); assert.equal(r.status, 0, `${why}: ${output(r)}`); assert.match(r.stdout, /RR-1: the review record names the head/);
    }
  }
  for (const [body, re, why] of bad) {
    fs.writeFileSync(file, body);
    let r = rr({ PR_BODY_FILE: file, PR_HEAD_SHA: head });
    assert.equal(r.status, 0, `${why}: advisory by default`); assert.match(r.stdout, re); assert.match(r.stdout, /advisory/);
    r = rr({ PR_BODY_FILE: file, PR_HEAD_SHA: head, REVIEW_RECORD: "enforce" });
    assert.equal(r.status, 1, `${why}: refused when enforced`); assert.match(r.stderr, re);
    assert.doesNotMatch(output(r), /Tier 2|abc123/, "the description is never printed");
    r = rr({ PR_BODY: body, PR_HEAD_SHA: head, REVIEW_RECORD: "enforce" });
    assert.equal(r.status, 1, `${why}: the same from PR_BODY`);
  }
  // RR-2: a strict form, refused when written otherwise. "- <pass>: not run", "- <pass>: not run — not required: <why>",
  // "Derogation: <pass> — <reason> — review by YYYY-MM-DD", each a block of its own; a derogation or a "not required"
  // counts only in a plain-text record with nothing left open above it. Counts only are printed.
  const rec = (...lines) => `## Review record\n\nTier 2 on ${head.slice(0, 9)}.\n\n${lines.join("\n")}\n`;
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const due = `review by ${day(30)}`;
  const dero = (pass, extra = "") => `- Derogation: ${pass} — the owner's reason — ${due}${extra}`;
  const skips = [
    // The strict forms.
    [rec("- /security-review: done", "- /code-review: done"), true, "nothing skipped"],
    [rec("- /security-review: not run", dero("/security-review")), true, "a skipped pass and its derogation"],
    [rec("- /security-review: not run", "", `Derogation: /security-review — the owner's reason — ${due}`), true, "a derogation as a block after a blank line"],
    [rec("- /code-review: not run — not required: tier 2, no script logic"), true, "a pass the tier does not ask for"],
    [rec("- /security-review: not run", "- /code-review: not run", dero("/security-review"), dero("/code-review")), true, "two skipped, each named by its derogation"],
    [rec("- general review: not run", "- Derogation: general review — the owner's reason — review by " + day(-3)), true, "a review date already past: a note"],
    // Refused: a skip in any other form, or a derogation for another pass.
    [rec("- /security-review: not run"), false, "a skipped pass with no derogation"],
    [rec("- /security-review: not run", dero("device run")), false, "a derogation naming another pass (the issue's case)"],
    [rec("- /security-review: not run", "- /code-review: not run", dero("/security-review")), false, "two skipped, one derogation"],
    [rec("- /security-review: not run", "- /security-review: not run", dero("/security-review")), false, "one derogation covers one line"],
    [rec("- /security-review: skipped", dero("/security-review")), false, "skipped: not the strict form"],
    [rec("- /security-review: Not-Run", dero("/security-review")), false, "not-run: not the strict form"],
    [rec("- /security-review: not run (small change)", dero("/security-review")), false, "words after not run"],
    [rec("- **/security-review**: not run", dero("/security-review")), false, "bold around the pass"],
    [rec("- Not run: /security-review", dero("/security-review")), false, "the words first"],
    [rec("- /code-review: not run; /security-review: not run", dero("/code-review")), false, "two passes on one line"],
    [rec("- /code-review: ran, then /security-review: skipped", dero("/code-review")), false, "another pass before the words"],
    [rec("- /code-review and", "/security-review: not run", dero("/security-review")), false, "a line that goes on with the bullet above"],
    [rec("- /security-review: not", "run", dero("/security-review")), true, "the words split by a line break read as one line, as the owner reads them"],
    [rec("- /security-review: not", "run"), false, "the words split by a line break, no derogation"],
    [rec("- /security-review: did not run"), false, "did not run"],
    [rec("- /security-review: didn’t run"), false, "didn’t run"],
    [rec("- /security-review: has not been run"), false, "has not been run"],
    [rec("- /security-review: not run"), false, "a no-break space"],
    [rec("- /security-review: not run"), false, "an en space"],
    [rec("- /security-review: not run"), false, "an ogham space"],
    [rec("- Passes skipped: none"), false, "skipped: none is still the words: write that every pass ran"],
    [rec("- Tests: 120 passed, 2 skipped"), false, "a count with the words: write it otherwise"],
    [rec("- /security-review: no"), false, "a review pass whose status only says no is a skipped pass"],
    [rec("- /security-review:no"), false, "no space after the colon"],
    [rec("- /security-review : pending"), false, "a space before the colon, pending"],
    [rec("- /code-review: not done"), false, "not done"],
    [rec("- /code-review: no run"), false, "no run"],
    [rec("- /security-review: none"), true, "none reads as no findings"],
    [rec("1. /code-review: n/a."), false, "a numbered item, n/a and a period"],
    [rec("+ /security-review: -"), false, "a plus bullet and a dash"],
    [rec("- /security-review: no findings"), true, "no findings is a pass that ran"],
    [rec("- Findings: none"), true, "a line that names no review pass is not one"],
    [rec("- Device run: n/a"), true, "the device run is AV's, not a review pass"],
    [rec("- /security-review: no", "", "Derogation: /security-review — the owner's reason — review by 2027-01-10"), true, "a derogation covers it by name"],
    [rec("- the security pass is not running twice: done once"), true, "not running is not not run"],
    // "not required": the strict form only, in a plain record.
    [rec("- /security-review: not run, not required"), false, "not required without the strict form"],
    [rec("- /security-review: not run <!-- not required -->"), false, "not required in a comment"],
    [rec("- /code-review: not run — not required: no new code, /security-review not run"), false, "a second skip in the reason of a not required"],
    [rec("- /code-review: not run — not required: tier 2", "[a link](https://example.invalid)"), false, "not required in a record with markup"],
    // Derogations: the strict form, a real date, a reason; refused in a record with markup.
    [rec("- /security-review: not run", "- Derogation: /security-review — the owner's reason"), false, "no review date"],
    [rec("- /security-review: not run", `- Derogation: /security-review — ${due}`), false, "no reason"],
    [rec("- /security-review: not run", "- Derogation: /security-review — none — " + due), false, "a placeholder reason"],
    [rec("- /security-review: not run", "- Derogation: /security-review — the owner's reason — review by 2027-02-30"), false, "a day that does not exist"],
    [rec("- /security-review: not run", "- Derogation: /security-review — the owner's reason — review by 0001-01-01"), false, "a date before 2000"],
    [rec("- /security-review: not run", "- Derogation: /security-review — the owner's reason — review by " + day(400)), false, "more than a year ahead"],
    [rec("- /security-review: not run", "- Derogation: /security-review: the owner's reason, " + due), false, "other separators"],
    [rec("- /security-review: not run", "- Derogation: `/security-review` — the owner's reason — " + due), false, "backticks around the pass"],
    [rec("- /security-review: not run", "- Derogation: /security-review — not run, the owner accepts — " + due), false, "the skip words in the reason"],
    [rec("- /security-review: not run", "Derogation: /security-review — the owner's reason — " + due), false, "a derogation that goes on with the bullet above"],
    [rec("- /security-review: not run", dero("/security-review"), "", "## Notes", dero("/code-review")), false, "a section after the record: the record is the last"],
    [rec("- /security-review: not run", "<!--", dero("/security-review"), "-->"), false, "a derogation in an HTML comment"],
    [rec("- /security-review: not run", "```", dero("/security-review"), "```"), false, "a derogation in a fence"],
    [rec("- /security-review: not run", "", "    " + dero("/security-review")), false, "a derogation in indented code"],
    [rec("- /security-review: not run", "> " + dero("/security-review")), false, "a quoted derogation"],
    [rec("- /security-review: not run", "| " + dero("/security-review") + " |"), false, "a derogation in a table"],
    [rec("- /security-review: not run", "$$", dero("/security-review"), "$$"), false, "a derogation in math"],
    [rec("- /security-review: not run", "~~" + dero("/security-review") + "~~"), false, "a derogation struck out"],
    [rec("- /security-review: not run", "see `", dero("/security-review"), "`"), false, "a code span over lines"],
    [rec("- /security-review: not run", "[x]: https://example.invalid \"", dero("/security-review"), "\""), false, "a link reference title"],
    [rec("- /security-review: not run", "- [ ] checked", dero("/security-review")), false, "a checkbox makes the record markup"],
    ["Summary.\n\n<!--\n" + rec("- /security-review: not run", dero("/security-review")) + "-->\n", false, "a comment opened above the heading"],
    ["```\n" + rec("- /security-review: not run", dero("/security-review")) + "```\n", false, "a fence opened above the heading"],
    ["<details>\n\n" + rec("- /security-review: not run", dero("/security-review")) + "</details>\n", false, "a folded block above the heading"],
    ["Summary: a --> b.\n\n<!--\n\n" + rec("- /security-review: not run", dero("/security-review")), false, "a visible --> above the heading"],
    ["Summary.\n\n<?\n\n" + rec("- /security-review: not run", dero("/security-review")), false, "a processing instruction above the heading"],
    ["<!-- a note -->\nSummary, see [a link](https://example.invalid) and `code`.\n\n" + rec("- /security-review: not run", dero("/security-review")), true, "a one-line comment, a link and a code span above the heading"],
    [rec("- /security-review: not run", dero("/security-review")).replace(/\n/g, "\r\n"), true, "CRLF"],
    [rec("- /code-review and", "/security-review: not run", dero("/security-review")).replace(/\n/g, "\r\n"), false, "CRLF keeps a bullet and its next line one block"],
    // A derogation is one line; any list marker starts a block (a numbered line read into a pass name hid two skips).
    [rec("Derogation: /simplify", "1. /security-review - not run", "2. /code-review - not run", `3. /simplify — no new code — ${due}`), false, "numbered skips inside a derogation paragraph"],
    [rec("Derogation: /simplify", "1. /security-review - not run", `— no new code — ${due}`), false, "a numbered skip and a lazy line inside a derogation"],
    [rec("- /security-review: not run", "Derogation: /security-review", `— the owner's reason — ${due}`), false, "a derogation over two lines"],
    [rec("- /security-review: not run", `Derogation: /security-review not run — the owner's reason — ${due}`), false, "skip words in a derogation's pass name"],
    [rec("1. /security-review: not run", dero("/security-review")), false, "a numbered skip is not the strict form"],
    [rec("* /security-review: not run", dero("/security-review")), false, "a starred skip is not the strict form"],
    [rec("- /security-review: not run", "", `Derogation: /security-review — the owner's reason — ${due}`), true, "a derogation on one line without a bullet"],
    // Skip words broken up by a mark, a tag or an entity still read as skip words.
    ...["not *run*", "not&#32;run", "not <!-- x --> run", "ski*pp*ed", "n&#111;t run", "n&#x6f;t run", "not <b></b>run", "not\\ run", "not\u200b run", "not [run](#)", "[not](#) run", "no&shy;t run", "sk&#8203;ipped", "no&#x200b;t run", "no\u034ft run", "no\u2066t run", "no\ufe0ft run", "not (run)"].map((w) =>
      [rec(`- /security-review: ${w}`), false, `skip words written ${JSON.stringify(w)}`]),
    [rec("- /security-review: not *run*", dero("/security-review")), false, "a broken-up skip is not the strict form"],
    [rec("- /security-review: *done*, see `notes`", "- /code-review: done &amp; clean"), false, "marks and entities, even without skip words"],
    // Plain text only, to the end: any other character or markup fails, whatever it says.
    ...["- /code-review: done <!-- x -->", "- /code-review: *done*", "- /code-review: `done`", "- /code-review: [done](#)", "- /code-review: done &amp; clean",
      "- /code-review: done \u2713", "- /code-review:\tdone", "  - /code-review: done", "---", "===", "***", "- /code-review: done\\", "- /code-review: done ~~x~~", "| a | b |"].map((l) =>
      [rec("- /security-review: done", l), false, `not plain: ${JSON.stringify(l)}`]),
    [rec("- /security-review: done", "Refs #143 (see #14), @owner, a+b=c at 5%; ok? yes! 'q' \"q\" a/b."), true, "plain punctuation, # and @ inside a line"],
    [rec("- /security-review: not run", "", `Derogation: /security-review — the owner's reason, see #143 — ${due}`), true, "a derogation that refers to an issue"],
    // The section ends at a plain titled heading only.
    [rec("- /code-review: done", "#", "", "- /security-review: not run"), false, "an empty heading does not end the section"],
    [rec("## &nbsp;", "- /security-review: not run"), false, "a heading of an entity"],
    [rec("#\fNotes", "", "- /security-review: not run"), false, "a form feed after # is no heading"],
  ];
  for (const [body, pass, why] of skips) {
    let r = rr({ PR_BODY: body, PR_HEAD_SHA: head });
    assert.equal(r.status, 0, `${why}: advisory by default\n${output(r)}`);
    assert.match(r.stdout, pass ? /ok +RR-2/ : /RR-[12]: .*advisory/, why);
    r = rr({ PR_BODY: body, PR_HEAD_SHA: head, REVIEW_RECORD: "enforce" });
    assert.equal(r.status, pass ? 0 : 1, `${why}, enforced\n${output(r)}`);
    assert.doesNotMatch(output(r), /small change|the owner.s reason|general review|Not-Run|security-review|device run|code-review/i, `${why}: the description is never printed`);
  }
  // RR-1: the heading the guard reads is the one the owner sees: a look-alike visible heading with an exact one hidden
  // fails, and so does markup left open above the exact heading.
  const heads = [
    ...["## Review  record", "## Review\u00a0record", "## Review record ##", "### Review record", "**Review record**"].map((h) => [
      `${h}\n\nTier 2 on ${head.slice(0, 9)}.\n\n- /security-review: not run\n\n<!--\n${rec()}-->\n`, `a visible ${JSON.stringify(h)} with the exact heading in a comment`]),
    [`Summary.\n\n- /security-review: not run\n\n<!--\n${rec()}-->\n`, "an exact heading in a comment, skips shown above it"],
    [rec("- /security-review: not run", dero("/security-review")) + "\n## Review record\n\nTier 2.\n", "two exact headings"],
    [rec("- /security-review: done") + "\nReview record\n=============\n", "a setext look-alike below"],
    ...["## Review&#32;record", "## Review record <!-- 2 -->", "## R\u0435view record", "> ## Review record", "* Review record"].map((h) => [
      `${rec("- /security-review: done")}\n${h}\n\n- /security-review: not run\n`, `a second visible ${JSON.stringify(h)}`]),
    ...["```x```", "    ```", "> ```", "<!-->", "<!--->"].map((m) => [`${rec("- /security-review: done")}\n${m}\n\n## Review  record\n\n- /security-review: not run\n`, `a look-alike after ${JSON.stringify(m)}`]),
    ...["<h2>Review record</h2>", "- ## Review record"].map((h) => [`${rec("- /security-review: done")}\n## Notes\n\n${h}\n\n- /security-review: not run\n`, `a second heading written ${JSON.stringify(h)}`]),
    [`${rec("- /security-review: done")}\n> \`\`\`\n> text\n`, "a fence left open at the end"],
    // Skip words above the record: it could be a record of its own under another title, however it is written.
    ...["Tests not run on Windows.", "Review\nrecord\n---\n\n- /security-review: skipped", "## [Review record][r]\n\n- /security-review: sk\u061cipped\n\n[r]: https://example.invalid",
      "<h2>Review\nrecord</h2>\n\n- /security-review: s<b title=\">\">kipped"].map((t) => [`${t}\n\n${rec("- /security-review: done")}`, `skip words above the record: ${JSON.stringify(t)}`]),
    ["- ```\n  code\n\nReview record\n=============\n\n- /security-review: skipped\n\n```\n" + rec() + "```\n", "a fence opened in a list item above the record"],
    ["Summary.\n\n<details>\n\n" + rec(), "a folded block left open above"],
    ["Summary: <plaintext>\n\n" + rec(), "a raw-text tag above"],
    ["$$\nx\n\n" + rec(), "math left open above"],
  ];
  for (const [body, why] of heads) {
    let r = rr({ PR_BODY: body, PR_HEAD_SHA: head });
    assert.equal(r.status, 0, `${why}: advisory by default\n${output(r)}`); assert.match(r.stdout, /RR-[12]: .*advisory/, why);
    r = rr({ PR_BODY: body, PR_HEAD_SHA: head, REVIEW_RECORD: "enforce" });
    assert.equal(r.status, 1, `${why}, enforced\n${output(r)}`);
    assert.match(r.stderr, /RR-1: the (description has \d+ line\(s\) that read as a review record heading|text above|description shows no)|RR-1: \d+ line\(s\) above|RR-2: the record is not plain text/, why);
    assert.doesNotMatch(output(r), /Tier 2|security-review|Summary/, `${why}: the description is never printed`);
  }
  // The nearby forms that stay accepted: a closed multi-line template comment, inline text with < above, a folded
  // block closed above, a bullet that names the record, a fenced example of the heading below.
  for (const [body, why] of [
    ["<!--\nTemplate: describe the change.\n-->\nAdds `Map<K, V>` support, a < b, line<br>break.\n\n" + rec(), "a closed template comment and inline < above"],
    ["<details>\n<summary>Log</summary>\n\ntext\n\n</details>\n\n" + rec(), "a folded block closed above"],
    ["- Review record: below.\n\n" + rec(), "a bullet that names the record"],
    ["Example:\n\n```\n## Review record\n```\n\n" + rec("- /security-review: done"), "a fenced example of the heading above"],
    ["Uses `<details>`, `-->`, `$$`, `<!DOCTYPE html>` and `List<String>`; parse --> render, Option<int>.\n\n" + rec(), "code spans and prose with < and --> above"],
    ["<picture><source media=\"(prefers-color-scheme: dark)\" srcset=\"a.png\"><img src=\"b.png\"></picture>\n\n- <input type=\"checkbox\"> done\n\n" + rec(), "a picture block and a checkbox input above"],
    ["````\n```\n## Review record\n```\n````\n\n" + rec("- /security-review: done"), "a longer fence around an example above"],
  ]) {
    const r = rr({ PR_BODY: body, PR_HEAD_SHA: head, REVIEW_RECORD: "enforce" });
    assert.equal(r.status, 0, `${why}\n${output(r)}`); assert.match(r.stdout, /ok +RR-1/, why);
  }
  const lapsed = rr({ PR_BODY: rec("- general review: not run", `- Derogation: general review — the owner's reason — review by ${day(-3)}`), PR_HEAD_SHA: head, REVIEW_RECORD: "enforce" });
  assert.match(lapsed.stdout, /note +RR-2: 1 derogation\(s\) with a review date already past/, "a lapsed review date is a note");
  assert.equal(rr({ PR_HEAD_SHA: head, REVIEW_RECORD: "enforce" }).status, 1, "a pull request with an empty description has no record");
  assert.equal(rr({ PR_BODY_FILE: path.join(dir, "missing.md") }).status, 1, "a named file that does not exist is an error");
  assert.equal(rr({ PR_HEAD_SHA: "zz", PR_BODY: good }).status, 1, "a head that is not a hash is an error");
  // --print-section: the record for another guard, only when it reads as the owner sees it; nothing printed otherwise.
  const sec = (body) => run(dir, "bash", ["scripts/guards.d/12-review-record.sh", "--print-section"], { env: { ...ENV, CI: "", GITHUB_ACTIONS: "", PR_BODY_FILE: "", PR_BODY: body, PR_HEAD_SHA: head, REVIEW_RECORD: "" } });
  assert.equal(rr({ PR_BODY: "## Review record\n\nx\n", PR_HEAD_SHA: head, RR_SECTION: "print" }).stdout.includes("\nx\n"), false, "the mode is an argument, never read from the environment");
  let p = sec("Intro.\n\n## Review record\n\nDevice run: on abc1234 pass\n");
  assert.equal(p.status, 0, output(p)); assert.equal(p.stdout, "\nDevice run: on abc1234 pass\n", "the lines after the heading, nothing else");
  for (const [body, why] of [["Intro\n\n<rp>\n\n## Review record\n\nx\n", "an rp left open above"], ["Intro\n\n<del>\n\n## Review record\n\nx\n", "a del left open above"], ["Intro <s>\n\n## Review record\n\nx\n", "an s left open on a line above"], ["Intro \\`<details>` text\n\n## Review record\n\nx\n", "an escaped backtick before a tag"], ["Intro `\\`<details>` text\n\n## Review record\n\nx\n", "a code span that holds a backslash, then a tag"]]) {
    p = sec(body); assert.notEqual(p.status, 0, why); assert.equal(p.stdout, "", `${why}: nothing printed`);
  }
  p = sec("Tests: 3 skipped.\n\n## Review record\n\nx\n");
  assert.equal(p.status, 0, `skip words above are RR-2's to report, they hide no line\n${output(p)}`);
  for (const [body, why] of [["## Review record\n\n<!-- Device run: on abc1234 pass -->\n", "a comment in the record"], ["<details>\n\n## Review record\n\nx\n", "a folded block open above"], ["## Review record\n\nx\n\n## Review record\n\ny\n", "two headings"], ["Intro.\n", "no record"]]) {
    p = sec(body); assert.notEqual(p.status, 0, why); assert.equal(p.stdout, "", `${why}: nothing printed`);
  }
});

// RR-3: outside GitHub Actions, a clone with an origin remote and no usable origin/HEAD gets a note: /security-review
// diffs against it. Never a failure, enforced or not: it is the state of the clone. Nothing is said without a remote.
test("RR-3: a clone without origin/HEAD is noted outside GitHub Actions, never failed", () => {
  const dir = tmp();
  install(dir, []);
  const git = (...a) => { const r = run(dir, "git", a); assert.equal(r.status, 0, output(r)); return r.stdout.trim(); };
  git("init", "-q", "-b", "main"); git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "init");
  const rr = (env = {}) => run(dir, "bash", ["scripts/guards.d/12-review-record.sh"], { env: { ...ENV, CI: "", GITHUB_ACTIONS: "", PR_BODY_FILE: "", PR_BODY: "", PR_HEAD_SHA: "", REVIEW_RECORD: "", ...env } });
  assert.doesNotMatch(rr().stdout, /RR-3/, "no origin remote: nothing to say");
  const remote = tmp();
  assert.equal(run(remote, "git", ["clone", "-q", "--bare", dir, "r.git"]).status, 0);
  git("remote", "add", "origin", path.join(remote, "r.git")); git("fetch", "-q", "origin");
  git("remote", "set-head", "origin", "-d"); // a recent git fetch sets it; a clone of a local path or a mirror may not
  let r = rr({ REVIEW_RECORD: "enforce" });
  assert.equal(r.status, 77, `still skipped on a laptop, enforced or not\n${output(r)}`);
  assert.match(r.stdout, /note +RR-3: origin\/HEAD is unset or dangling.*set-head origin --auto/);
  const head = git("rev-parse", "HEAD"); const body = path.join(dir, "pr-body.md");
  fs.writeFileSync(body, `## Review record\n\nTier 2 on ${head.slice(0, 9)}.\n`);
  r = rr({ PR_BODY_FILE: body, PR_HEAD_SHA: head, REVIEW_RECORD: "enforce" });
  assert.equal(r.status, 0, `a pull request run, enforced: RR-3 stays a note\n${output(r)}`); assert.match(r.stdout, /note +RR-3/);
  assert.doesNotMatch(rr({ GITHUB_ACTIONS: "true" }).stdout, /RR-3/, "a GitHub checkout has no origin/HEAD: not checked there");
  assert.match(rr({ CI: "true" }).stdout, /note +RR-3/, "CI alone does not turn it off: a session's container may set it");
  git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/gone");
  assert.match(rr().stdout, /note +RR-3/, "a symref left on a pruned branch is missing");
  git("remote", "set-head", "origin", "main");
  assert.match(rr().stdout, /ok +RR-3: origin\/HEAD is set/);
});

// AV-1..2: a pull request that changes the client app (APP_PATHS_RE) has a `Device run:` line in its review record,
// naming a commit of the head's history after which the app did not change, or covered by the owner's derogation.
// Enforcing as soon as a client app is declared: an open point that passed would be the way round it. Never prints
// the description.
test("AV-1..2: a change to the client app needs a current device run or a derogation in its review record", () => {
  const dir = tmp();
  install(dir, ["app-verification"], { given: { PROJECT_NAME: "demo-app", APP_PATHS_RE: "^app/" } });
  const git = (...a) => { const r = run(dir, "git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a]); assert.equal(r.status, 0, output(r)); return r.stdout.trim(); };
  const commit = (rel, text) => { write(dir, rel, text); git("add", "-A"); git("commit", "-q", "-m", rel); return git("rev-parse", "HEAD"); };
  git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-q", "-m", "init");
  const base = git("rev-parse", "HEAD");
  git("checkout", "-q", "-b", "feat");
  const app1 = commit("app/screen.js", "1\n");
  const doc = commit("README.md", "doc\n");
  const av = (env) => run(dir, "bash", ["scripts/guards.d/43-app-verification.sh"], { env: { ...ENV, CI: "", GITHUB_ACTIONS: "", PR_BODY_FILE: "", PR_BODY: "", PR_HEAD_SHA: "", PR_BASE_SHA: "", REVIEW_RECORD: "", HARNESS_TODAY: "2026-12-08", ...env } });
  // The record is the last section (RR-2); a line above it is not part of it.
  const rec = (...lines) => `## Summary\n\nDevice run: on ${doc} pass\n\n## Review record\r\n\r\nTier 1 on ${doc.slice(0, 9)}.\r\n${lines.join("\r\n")}\r\n`;
  const unseen = /AV-1: .*review record is not one the owner sees as written/;
  assert.equal(av({}).status, 77, "no pull request: skipped");
  const cases = [
    [rec(), false, /AV-1: .*no `Device run:` line/, "no line (one above the record does not count)"],
    [rec(`- Device run: web, Android — npm run e2e — on ${app1.slice(0, 9)} — pass`), true, /AV-2: 1 current run/, "a run on the last commit that changed the app"],
    [rec(`- Device run: on ${doc.toUpperCase().slice(0, 12)} pass`), true, /AV-2: 1 current run/, "an upper-case hash"],
    [rec(`| **Device run:** | on ${doc.slice(0, 12)} | pass |`), false, unseen, "a table cell in bold: the record is not plain"],
    [rec(`<!-- Device run: on ${doc.slice(0, 9)} pass -->`), false, unseen, "a line inside a comment"],
    [rec("<details>", "", `Device run: on ${doc.slice(0, 9)} pass`, "", "</details>"), false, unseen, "a line inside a folded block"],
    [`<!--\n## Review record\n\nDevice run: on ${doc.slice(0, 9)} pass\n-->\n\n` + rec(), false, /AV-1: .*no `Device run:` line/, "a record inside a comment above the one shown"],
    [rec(`- Device run: on ${doc.slice(0, 9)} pass`, "", "## Notes", "x"), false, unseen, "a section after the record"],
    [rec("- Device run: android — flutter_test — on abc — pass"), false, unseen, "an underscore is not plain: name the suite"],
    [rec("- Device run: open point — no emulator in this session"), false, /AV-2: 1 line/, "an open point alone"],
    [rec("- Device run: open point — no emulator", "- Derogation: device run — the owner's reason — review by 2027-03-01"), true, /covered by a derogation/, "an open point with a derogation"],
    [rec("- Device run: not run", "- Derogation: device run: none"), false, /AV-2/, "a placeholder derogation"],
    [rec("- Device run: not run", "- Derogation: general review — the owner's reason"), false, /AV-2/, "a derogation for something else"],
    [rec("- Device run: android not run", "- Device run: ios open point", "- Derogation: device run — the owner's reason — review by 2027-03-01"), false, /AV-2: 2 line/, "two lines, one derogation"],
    [rec("- Device run: pass on deadbeef12"), false, /AV-2: 1 line/, "a commit this clone does not know"],
    [rec(`- Device run: pass on ${base.slice(0, 9)}`), false, /client app changed again/, "a run before the app changed"],
    [rec(`- Device run: didn't run on ${doc.slice(0, 9)} — no emulator`), false, /AV-2: 1 line/, "didn't run, with a commit"],
    [rec(`- Device run: didn’t run on ${doc.slice(0, 9)} — no emulator`), false, unseen, "a curly apostrophe is not plain"],
    [rec(`- Device run: pending on ${doc.slice(0, 9)}`), false, /AV-2: 1 line/, "pending, with a commit"],
    [rec(`- Device run: web on ${doc.slice(0, 9)} — FAIL`), false, /AV-2: 1 line/, "a failed run"],
    [rec(`- Device run: web on ${doc.slice(0, 9)} — FAIL`, "- Derogation: device run — the owner's reason — review by 2027-03-01"), true, /covered by a derogation/, "a failed run the owner accepts"],
    [rec("```", `Device run: web on ${doc.slice(0, 9)} — pass`, "```"), false, unseen, "a fence is not plain"],
    [rec("- Device run: open point", "- Derogation: none — device run pending"), false, /AV-2/, "a derogation that does not start with the device run"],
    [rec("- Device run: open point", "- Derogation: device run — TODO(harness) — review by 2027-03-01"), false, /AV-2/, "a TODO for a reason"],
    [rec("- /security-review: not run", "- Device run: open point", "- Derogation: device run — the owner's reason — review by 2027-03-01"), false, /does not cover a skipped pass/, "one derogation, a skipped review pass and an open point"],
    [rec("- /security-review: not run", "- Device run: open point", "- Derogation: device run — the owner's reason — review by 2027-03-01", "- Derogation: /security-review — the owner's reason"), true, /covered by a derogation/, "a derogation each"],
    [rec("- /security-review: not run", `- Device run: on ${doc.slice(0, 9)} pass`), true, /1 current run/, "a skipped pass with no derogation is RR-2's to report"],
    [rec("- Device run: open point", "- Derogation: device run — the owner's reason"), false, /not in the dated form/, "a derogation with no review date"],
    [rec("- Device run: open point", "- Derogation: device run — the owner's reason — review by 2027-12-09"), false, /not in the dated form/, "a review date more than a year ahead"],
    [rec("- Device run: open point", "- Derogation: device run — the owner's reason — review by 2027-02-29"), false, /not in the dated form/, "a day that does not exist"],
    [rec("- Device run: open point", "- Derogation: device run — the owner's reason — review by soon"), false, /not in the dated form/, "no date"],
    [rec("- Device run: open point", "- Derogation: device run — the owner's reason — review by 2026-12-01"), true, /derogation\(s\) for the device run with a review date already past/, "a past date still covers, with a note"],
    [rec("- Device run: open point", "- Derogation: device run — no device run was possible here — review by 2027-03-01"), true, /covered by a derogation/, "a reason that names the device run again"],
  ];
  for (const [body, pass, re, why] of cases) {
    const r = av({ PR_BODY: body, PR_HEAD_SHA: doc, PR_BASE_SHA: base });
    assert.equal(r.status, pass ? 0 : 1, `${why}\n${output(r)}`);
    assert.match(output(r), re, why);
    assert.doesNotMatch(output(r), /emulator|owner.s reason|npm run|deadbeef/, `${why}: the description is never printed`);
  }
  // A file holds the description just as well; REVIEW_RECORD does not turn it off.
  const file = path.join(dir, "..", `body-${path.basename(dir)}.md`);
  fs.writeFileSync(file, rec());
  assert.equal(av({ PR_BODY_FILE: file, PR_BASE_SHA: base, REVIEW_RECORD: "advisory" }).status, 1, "from a file, whatever REVIEW_RECORD says");
  // A description past the size of one environment string (128 KiB on Linux) is read whole.
  fs.writeFileSync(file, "é".repeat(70000) + "\n\n" + rec(`- Device run: on ${doc.slice(0, 9)} pass`));
  const big = av({ PR_BODY_FILE: file, PR_HEAD_SHA: doc, PR_BASE_SHA: base });
  assert.equal(big.status, 0, output(big)); assert.match(big.stdout, /AV-2: 1 current run/);
  // A later change to the app makes an earlier run stale.
  const app2 = commit("app/écran.js", "2\n"); // a non-ASCII name, which git quotes unless told not to
  let r = av({ PR_BODY: rec(`- Device run: on ${app1} pass`), PR_HEAD_SHA: app2, PR_BASE_SHA: base });
  assert.equal(r.status, 1, output(r)); assert.match(r.stderr, /client app changed again/);
  // GitHub's merge commit: its first parent is the base, its second the head; the base moved meanwhile.
  git("checkout", "-q", "main"); commit("app/other.js", "on main\n");
  git("checkout", "-q", "--detach"); git("merge", "-q", "--no-ff", "feat", "-m", "merge");
  r = av({ PR_BODY: rec(`- Device run: on ${app2.slice(0, 9)} pass`), PR_HEAD_SHA: app2 });
  assert.equal(r.status, 0, output(r)); assert.match(r.stdout, /2 changed path/, "the base branch's own change is not the pull request's");
  // A pull request that leaves the app alone asks nothing.
  git("checkout", "-q", "main"); git("checkout", "-q", "-b", "docs");
  const d = commit("docs/x.md", "x\n");
  r = av({ PR_BODY: "nothing", PR_HEAD_SHA: d, PR_BASE_SHA: git("rev-parse", "main") });
  assert.equal(r.status, 0, output(r)); assert.match(r.stdout, /changes no path of the client app/);
  // Errors fail: a head or a base that is not a hash, or not in the clone.
  assert.equal(av({ PR_BODY: "x", PR_HEAD_SHA: "zz" }).status, 1, "a head that is not a hash");
  assert.equal(av({ PR_BODY: "x", PR_HEAD_SHA: d, PR_BASE_SHA: "1234567890" }).status, 1, "a base not in the clone");
  assert.equal(av({ PR_BODY: "x", PR_HEAD_SHA: "1234567890abcdef" }).status, 1, "a head not in the clone");
});

// AV-1 with no client app declared (the default ^$): a note, and the gate stays green whatever the description.
test("AV-1: with no client app declared, the guard notes it and asks nothing", () => {
  const dir = tmp();
  install(dir, ["app-verification"]);
  const r = gate(dir);
  assert.equal(r.status, 0, output(r));
  const g = run(dir, "bash", ["scripts/guards.d/43-app-verification.sh"], { env: { ...ENV, PR_BODY: "nothing", PR_HEAD_SHA: "0123456789abcdef" } });
  assert.equal(g.status, 0, output(g)); assert.match(g.stdout, /no client app is declared/);
});

// RL-1..5: a tag is a privileged trigger. The jobs a tag can start read their secrets in the release environment,
// never production's; the runbook stays; the tag ruleset is only reported. The reader's own table is its self-test
// (RL-4); here, the installed guard on a project's workflows.
test("release: a tag job reads its secrets in the release environment, never production's, and the gate says so", () => {
  const dir = tmp();
  install(dir, ["release"], { given: { PROJECT_NAME: "demo-app", PRODUCTION_SECRETS_RE: "^PROD_" } });
  run(dir, "git", ["init", "-q"]);
  const rl = (env = {}) => run(dir, "bash", ["scripts/guards.d/32-release.sh"], { env: { ...ENV, HARNESS_OFFLINE: "true", ...env } });
  let r = gate(dir);
  assert.equal(r.status, 0, output(r));
  assert.match(r.stdout, /note +RL-5: offline/, "the ruleset is not read offline, and that is no failure");
  const tagJob = (body) => `name: Release\non:\n  push:\n    tags: ['v*']\npermissions: {}\njobs:\n  publish:\n    runs-on: ubuntu-latest\n${body}    steps:\n      - run: ./publish.sh\n        env:\n          KEY: \${{ secrets.STORE_KEY }}\n`;
  const rows = [
    [tagJob("    environment: release\n"), 0, /ok +RL-2/, "the release environment"],
    [tagJob(""), 1, /RL-2: .*outside any environment/, "no environment"],
    [tagJob("    environment:\n      name: staging\n"), 1, /RL-2: .*does not match/, "another environment"],
    [tagJob("    environment: production\n"), 1, /RL-3: .*the production environment/, "production"],
    [tagJob("    environment: release\n").replace("STORE_KEY", "PROD_DEPLOY"), 1, /RL-3: .*production secret\(s\) PROD_DEPLOY/, "a production secret"],
    [tagJob("").replace("tags: ['v*']", "branches: [main]"), 0, /2 workflow\(s\), 1 a tag can start/, "a branch filter keeps tags out (the one a tag starts is github-release.yml)"],
    [tagJob("").replace("  push:\n    tags: ['v*']", "  release:\n    types: [published]"), 1, /RL-2: .*\(a tag starts it: release\)/, "a release starts it"],
    ["on: {push: {}}\njobs: {}\n", 1, /RL-2: .*cannot tell whether a tag starts it/, "a workflow the reader refuses"],
  ];
  for (const [text, status, re, why] of rows) {
    write(dir, ".github/workflows/release.yml", text);
    r = rl();
    assert.equal(r.status, status, `${why}\n${output(r)}`);
    assert.match(output(r), re, why);
  }
  fs.rmSync(path.join(dir, ".github/workflows"), { recursive: true });
  fs.rmSync(path.join(dir, "docs/runbook/release.md"));
  r = rl();
  assert.equal(r.status, 1, output(r));
  assert.match(r.stderr, /RL-1: docs\/runbook\/release.md is missing/);
  // Online, with no GitHub repository to read: a note, never a failure.
  write(dir, "docs/runbook/release.md", "# Release\n");
  r = rl({ HARNESS_OFFLINE: "", GITHUB_REPOSITORY: "" });
  assert.equal(r.status, 0, output(r));
  assert.match(r.stdout, /note +RL-5:/);
});

// NA-3: the Node major running against the project's pin. A mismatch is a note, never a failure: the tests that
// fail under another major are not results, and the line says so. Each row writes the pin files, then reads NA-3.
test("NA-3: a Node runtime other than the pinned major is noted, never a failure", () => {
  if (!kit.modules.has("node-audit")) return;
  const dir = tmp();
  install(dir, ["node-audit"]);
  const major = Number(process.versions.node.split(".")[0]);
  const pinFiles = [".nvmrc", ".node-version", ".tool-versions", "package.json"];
  // NA-3 alone: the guard up to NA-2, whose self-test takes seconds a row and is tested by itself.
  const guard = read(dir, "scripts/guards.d/35-node-audit.sh");
  const cut = guard.indexOf("if selftest=");
  assert.ok(cut > 0 && guard.indexOf("# ─── NA-3") < cut, "NA-3 runs before NA-2");
  write(dir, "scripts/guards.d/na3-only.sh", `${guard.slice(0, cut)}finish\n`);
  const na3 = (files) => {
    for (const f of pinFiles) fs.rmSync(path.join(dir, f), { force: true });
    for (const [f, text] of Object.entries(files)) write(dir, f, text);
    const r = run(dir, "bash", ["scripts/guards.d/na3-only.sh"], { env: { ...ENV, CI: "", GITHUB_ACTIONS: "" } });
    assert.equal(r.status, 0, `NA-3 never fails the guard:\n${output(r)}`);
    return r.stdout.split("\n").filter((l) => /NA-3/.test(l)).join("\n");
  };
  const rows = [
    [{}, /ok +NA-3: no Node major pinned/, "nothing pinned"],
    [{ ".nvmrc": `${major}\n` }, /ok +NA-3: node \d+ running, as the project pins it/, "the same major"],
    [{ ".nvmrc": `v${major}.1.2\n` }, /ok +NA-3/, "a full version with v"],
    [{ ".node-version": `${major + 1}\n` }, new RegExp(`note +NA-3: runtime mismatch: node ${major} running, the project pins ${major + 1} \\(\\.node-version\\)`), "another major"],
    [{ ".tool-versions": `python 3.12\nnodejs ${major - 1}.4.0\n` }, /runtime mismatch.*\(\.tool-versions\)/, "a nodejs line of .tool-versions"],
    [{ "package.json": JSON.stringify({ engines: { node: `^${major}.2` } }) }, /ok +NA-3/, "engines with a caret"],
    [{ "package.json": JSON.stringify({ engines: { node: `${major + 3}.x` } }) }, /runtime mismatch.*package\.json engines/, "engines with .x"],
    [{ "package.json": JSON.stringify({ engines: { node: `>=${major + 1}` } }) }, new RegExp(`pins ${major + 1} or later`), "a floor above"],
    [{ "package.json": JSON.stringify({ engines: { node: ">=18" } }) }, /ok +NA-3/, "a floor below"],
    [{ "package.json": JSON.stringify({ engines: { node: "18 || 20" } }) }, /ok +NA-3: no Node major pinned/, "a range it does not read"],
    [{ ".nvmrc": "lts/*\n" }, /note +NA-3: \.nvmrc holds no version number/, "an alias"],
  ];
  for (const [files, re, why] of rows) assert.match(na3(files), re, why);
  assert.equal(na3({ ".nvmrc": `${major + 1}\n`, "package.json": JSON.stringify({ engines: { node: `${major + 1}` } }) }).split("\n").length, 1, "one line for every pin that differs");
  const r = run(dir, "bash", ["scripts/guards.d/na3-only.sh"], { env: { ...ENV, GITHUB_ACTIONS: "true" } });
  assert.match(r.stdout, /^::warning::NA-3: runtime mismatch/m, "a warning annotation on a runner");
});

// claude-review's two shell steps, run as written: the review job bounds the verdict it reads from the action's
// execution file, the report job posts it with a stand-in `gh`. The verdict reaches the report as one environment
// variable, which Linux caps at 128 KiB: a review of any length must still be posted, and its verdict kept.
test("claude-review bounds a verdict of any length, keeps the verdict, posts it and holds on anything but a pass", (t) => {
  for (const tool of ["jq"]) if (!run(os.tmpdir(), "bash", ["-c", `type -P ${tool}`]).stdout.trim()) {
    if (process.env.CI) assert.fail(`${tool} is missing on this runner`);
    return t.skip(`${tool} is not installed here`);
  }
  const yml = read(KIT_ROOT, "modules/claude-review/files/.github/workflows/claude-review.yml");
  const step = (name) => {
    const m = new RegExp(`- name: ${name}\\n(?: {8}.*\\n)*? {8}run: \\|\\n((?: {10}.*\\n|\\n)+)`).exec(yml);
    assert.ok(m, `claude-review.yml has the step "${name}"`);
    return m[1].split("\n").map((l) => l.slice(10)).join("\n");
  };
  const dir = tmp();
  write(dir, "bound.sh", step("Bound the verdict"));
  write(dir, "post.sh", step("Post the verdict, fail unless it is a pass"));
  write(dir, "bin/gh", '#!/usr/bin/env bash\n[ "$1 $2" = "pr comment" ] && [ "$4" = "--body-file" ] && cp "$5" "$COMMENT"\n', 0o755);
  const execution = (structured) => JSON.stringify([
    { type: "system", subtype: "init", session_id: "s" },
    { type: "assistant", message: "x".repeat(1000) },
    ...(structured === undefined ? [] : [{ type: "result", subtype: "success", is_error: false, structured_output: structured }]),
  ]);
  const review = (structured) => {
    const out = path.join(dir, "out"), rt = tmp();
    fs.writeFileSync(path.join(dir, "exec.json"), execution(structured));
    fs.writeFileSync(out, "");
    const bound = run(dir, "bash", ["bound.sh"], { env: { ...ENV, EXECUTION_FILE: path.join(dir, "exec.json"), GITHUB_OUTPUT: out } });
    const output = fs.readFileSync(out, "utf8");
    if (bound.status !== 0) return { bound };
    assert.match(output, /^verdict=[^\n]*\n$/, "one line of output, the JSON on it");
    const verdict = output.slice("verdict=".length, -1);
    const comment = path.join(dir, "comment.md");
    fs.rmSync(comment, { force: true });
    const post = run(dir, "bash", ["post.sh"], { env: { ...ENV, PATH: `${path.join(dir, "bin")}:${ENV.PATH}`, LANG: "C.UTF-8", COMMENT: comment, RUNNER_TEMP: rt, PR: "12", HEAD_SHA: "abc", REVIEW_RESULT: "success", VERDICT_JSON: verdict } });
    return { bound, verdict, post, comment: fs.existsSync(comment) ? fs.readFileSync(comment, "utf8") : null, kept: JSON.parse(read(rt, "verdict/verdict.json")) };
  };
  const finding = (i, text) => ({ severity: i === 0 ? "blocking" : "minor", file: `f${i}`, line: i + 1, finding: text });

  // A hold of 300 KB in a multi-byte script: bounded in bytes, the verdict kept, the dropped findings counted.
  const long = review({ verdict: "hold", summary: "S".repeat(10000), findings: Array.from({ length: 100 }, (_, i) => finding(i, "é".repeat(3000))) });
  assert.equal(long.bound.status, 0, long.bound.stderr);
  assert.ok(Buffer.byteLength(long.verdict) <= 56000, `bounded to 56 kB, got ${Buffer.byteLength(long.verdict)}`);
  const bounded = JSON.parse(long.verdict);
  assert.equal(bounded.verdict, "hold");
  assert.ok(bounded.omitted > 0 && bounded.omitted + bounded.findings.length === 100, "every finding is kept or counted");
  assert.equal(bounded.findings[0].severity, "blocking", "the first findings are the ones kept");
  assert.equal(long.post.status, 1, "a hold fails the run");
  assert.match(long.comment, /^Automated review of abc\n\n````text\nVerdict: hold\n/);
  assert.match(long.comment, new RegExp(`\\n${bounded.omitted} more finding\\(s\\) not shown`), "the comment says how many findings were not shown");
  assert.equal(long.kept.verdict, "hold");

  // A pass with backticks: posted as text inside the fence, the run green.
  const pass = review({ verdict: "pass", summary: "fine ````", findings: [finding(1, "a `name`")] });
  assert.equal(pass.post.status, 0, pass.post.stderr);
  assert.equal(JSON.parse(pass.verdict).omitted, 0);
  assert.match(pass.comment, /Verdict: pass\n\nfine ''''\n\n- \[minor\] f1:2: a 'name'\n````\n$/);
  assert.doesNotMatch(pass.comment, /not shown/);

  // Keys outside the schema are dropped, however long: they never reach the report.
  const extra = review({ verdict: "hold", summary: "s", findings: [{ ...finding(0, "f"), note: "N".repeat(200000) }], x: "A".repeat(200000) });
  assert.equal(extra.bound.status, 0, extra.bound.stderr);
  assert.deepEqual(JSON.parse(extra.verdict), { verdict: "hold", summary: "s", findings: [{ severity: "blocking", file: "f0", line: 1, finding: "f" }], omitted: 0 });

  // Nothing usable: the review job fails, which the report turns into a hold.
  for (const [structured, why] of [[undefined, "no result message"], [{ verdict: "PASS", summary: "", findings: [] }, "a verdict outside the schema"], ["pass", "not an object"], [{ verdict: "pass", summary: "x", findings: "none" }, "findings not a list"]]) {
    const r = review(structured);
    assert.notEqual(r.bound.status, 0, `${why}: the review job fails`);
  }
});
