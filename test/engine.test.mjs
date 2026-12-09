// node --test test/*.test.mjs — the installer's pure parts, the static rules every module must satisfy
// (docs/module-authoring.md) and the kit's changelog fragments. The end-to-end installs, and a release cut in a
// copy of the kit, are in install.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { loadKit, resolveSelection, carryForward, everyModule, listModules, PHASES, KIT_ROOT } from "../lib/kit.mjs";
import { walk } from "../lib/install.mjs";
import { TOOL_OUTPUT, readToolOutput, loadToolOutputs, pinnedVersion } from "../lib/tool-output.mjs";
import { render, tokensIn, insertAtSlot, removeFromSlot, slotsIn, appendBlock, removeBlock } from "../lib/render.mjs";
import { parseEntries } from "../lib/changelog.mjs";
import { LEVELS, parseFragment, readFragments, highestLevel, nextVersion, composeEntry, insertEntry, setVersion } from "../lib/release.mjs";

const kit = loadKit();
const read = (...p) => fs.readFileSync(path.join(...p), "utf8");
const closureOf = (id) => resolveSelection(kit, [id]);

// ── text operations ─────────────────────────────────────────────────────────
test("render replaces declared placeholders and refuses unknown ones", () => {
  assert.equal(render("a __HARNESS_X__ b __HARNESS_LONG_KEY_2__", { X: "1", LONG_KEY_2: "two" }, "t"), "a 1 b two");
  assert.throws(() => render("__HARNESS_NOPE__", {}, "file.md"), /file\.md: placeholder __HARNESS_NOPE__/);
  assert.equal(render("${{ github.token }} {{ x }} __OTHER__", {}, "t"), "${{ github.token }} {{ x }} __OTHER__", "GitHub expressions and other tokens are left alone");
  assert.deepEqual(tokensIn("__HARNESS_A__ __HARNESS_B_C__ __HARNESS_A__"), ["A", "B_C"]);
});

test("insertAtSlot: a block gets a blank line, rows do not, the marker stays", () => {
  const doc = "# T\n<!-- harness:slot intro -->\n| a |\n|---|\n<!-- harness:rows table -->\nend\n";
  assert.equal(insertAtSlot(doc, "intro", "para\n\n"), "# T\npara\n\n<!-- harness:slot intro -->\n| a |\n|---|\n<!-- harness:rows table -->\nend\n");
  assert.equal(insertAtSlot(doc, "table", "| 1 |\n| 2 |\n"), "# T\n<!-- harness:slot intro -->\n| a |\n|---|\n| 1 |\n| 2 |\n<!-- harness:rows table -->\nend\n");
  assert.equal(insertAtSlot(doc, "absent", "x"), null);
  assert.throws(() => insertAtSlot(doc, "Bad Name", "x"));
});

test("insertAtSlot does not confuse a slot with one whose name it prefixes", () => {
  const doc = "<!-- harness:rows conventions-index -->\n<!-- harness:rows conventions -->\n";
  assert.equal(insertAtSlot(doc, "conventions", "- x"), "<!-- harness:rows conventions-index -->\n- x\n<!-- harness:rows conventions -->\n");
  assert.deepEqual(slotsIn(doc), ["conventions-index", "conventions"]);
  assert.equal(insertAtSlot("# harness:slot a\n", "a", "x: 1"), "x: 1\n\n# harness:slot a\n", "any comment syntax");
});

test("removeFromSlot undoes insertAtSlot, and guesses nothing when the lines are not as inserted", () => {
  const doc = "# T\n<!-- harness:slot intro -->\n| a |\n|---|\n<!-- harness:rows table -->\nend\n";
  for (const [slot, frag] of [["intro", "para\n\nmore\n"], ["table", "| 1 |\n| 2 |\n"]]) {
    const first = insertAtSlot(doc, slot, frag), second = insertAtSlot(first, slot, "other");
    assert.equal(removeFromSlot(first, slot, frag), doc, slot);
    assert.equal(removeFromSlot(second, slot, frag), insertAtSlot(doc, slot, "other"), `${slot}: the fragment inserted after it stays`);
    assert.equal(removeFromSlot(first.replace("| 1 |", "| one |").replace("para", "Para"), slot, frag), null, `${slot}: reworded`);
    assert.equal(removeFromSlot(insertAtSlot(first, slot, frag), slot, frag), null, `${slot}: found twice`);
  }
  assert.equal(removeFromSlot(doc, "intro", "para"), null, "never inserted");
  // the marker is gone: the blank line after the block goes only when one stands above it
  assert.equal(removeFromSlot("a\n\npara\n\nb\n", "intro", "para"), "a\n\nb\n");
  assert.equal(removeFromSlot("a\npara\n\nb\n", "intro", "para"), "a\n\nb\n");
  assert.throws(() => removeFromSlot(doc, "Bad Name", "x"));
});

test("removeBlock undoes appendBlock, and leaves an edited block alone unless forced", () => {
  for (const before of ["", "a\n", "a", "a\n\n"]) {
    const { text } = appendBlock(before, "m", "x\ny\n");
    const back = removeBlock(text, "m", "x\ny\n");
    assert.equal(back.changed, true);
    assert.equal(back.text.replace(/\n*$/, ""), before.replace(/\n*$/, ""), JSON.stringify(before));
  }
  const two = appendBlock(appendBlock("a\n", "m", "x").text, "m:rules", "y").text;
  assert.equal(removeBlock(two, "m", "x").text, appendBlock("a\n", "m:rules", "y").text, "the block of another marker stays");
  assert.deepEqual(removeBlock("a\n", "m", "x"), { text: "a\n", changed: false });
  const edited = appendBlock("a\n", "m", "x").text.replace("\nx\n", "\nx\nmine\n");
  assert.equal(removeBlock(edited, "m", "x"), null);
  assert.equal(removeBlock(edited, "m", "x", true).text, "a\n");
  assert.equal(removeBlock("# >>> m\nx\n", "m", "x", true), null, "no closing line: nothing is cut");
});

test("appendBlock appends once, whatever the file ends with", () => {
  const once = appendBlock("node_modules/\n", "kit", "a\nb\n");
  assert.equal(once.text, "node_modules/\n\n# >>> kit\na\nb\n# <<< kit\n"); assert.equal(once.changed, true);
  assert.deepEqual(appendBlock(once.text, "kit", "different"), { text: once.text, changed: false });
  assert.equal(appendBlock("", "kit", "a").text, "# >>> kit\na\n# <<< kit\n");
  assert.equal(appendBlock("x", "kit", "a").text, "x\n\n# >>> kit\na\n# <<< kit\n");
});

// ── kit loading ─────────────────────────────────────────────────────────────
function fixtureKit(modules, meta = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "harness-kit-"));
  fs.writeFileSync(path.join(root, "kit.json"), JSON.stringify({ name: "fixture", version: "1.0.0", ...meta }));
  for (const [id, manifest] of Object.entries(modules)) {
    fs.mkdirSync(path.join(root, "modules", id), { recursive: true });
    if (manifest !== null) fs.writeFileSync(path.join(root, "modules", id, "module.json"), typeof manifest === "string" ? manifest : JSON.stringify(manifest));
  }
  return root;
}
const base = (id, extra = {}) => ({ id, title: "T", summary: "S", phase: "day-1", order: 10, ...extra });

test("loadKit rejects malformed kits", () => {
  const bad = {
    "unknown key": { a: base("a", { surprise: 1 }) },
    "id is not the directory": { a: base("b") },
    "bad phase": { a: base("a", { phase: "someday" }) },
    "missing module.json": { a: null },
    "invalid JSON": { a: "{" },
    "unknown requirement": { a: base("a", { requires: ["ghost"] }) },
    "cycle": { a: base("a", { requires: ["b"] }), b: base("b", { requires: ["a"] }) },
    "placeholder without pattern": { a: base("a", { placeholders: { X: { prompt: "p", default: "d" } } }) },
    "placeholder key with double underscore": { a: base("a", { placeholders: { A__B: { prompt: "p", default: "d", pattern: "d" } } }) },
    "seed outside the project": { a: base("a", { seed: ["../x"] }) },
    "append outside the project": { a: base("a", { append: [{ file: "../x", from: "append/x", marker: "m" }] }) },
  };
  for (const [why, modules] of Object.entries(bad)) assert.throws(() => loadKit(fixtureKit(modules)), undefined, why);
  assert.equal(loadKit(fixtureKit({ a: base("a"), b: base("b", { requires: ["a"] }) })).modules.size, 2);
});

test("loadKit: an incompatibility is declared on both sides, with one guard, between two modules that do not require each other", () => {
  const inc = (module, guard = "AB-1", reason = "r") => ({ module, guard, reason });
  const bad = {
    "one side only": [{ a: base("a", { incompatible: [inc("b")] }), b: base("b") }, /modules\/b\/module\.json: "incompatible" must name "a" with guard AB-1/],
    "two guards": [{ a: base("a", { incompatible: [inc("b")] }), b: base("b", { incompatible: [inc("a", "AB-2")] }) }, /must name "a" with guard AB-1/],
    "unknown module": [{ a: base("a", { incompatible: [inc("ghost")] }) }, /names unknown module "ghost"/],
    "itself": [{ a: base("a", { incompatible: [inc("a")] }) }, /must be the id of another module/],
    "a requirement": [{ a: base("a", { requires: ["b"], incompatible: [inc("b")] }), b: base("b", { incompatible: [inc("a")] }) }, /names "b", which it requires/],
    "no guard": [{ a: base("a", { incompatible: [{ module: "b", reason: "r" }] }) }, /"guard" must be the ID/],
    "a guard that is not an ID": [{ a: base("a", { incompatible: [inc("b", "HR-1 and more")] }) }, /"guard" must be the ID/],
    "no reason": [{ a: base("a", { incompatible: [inc("b", "AB-1", " ")] }) }, /"reason" must be a non-empty string/],
    "an unknown key": [{ a: base("a", { incompatible: [{ ...inc("b"), since: "2.0" }] }) }, /unknown key "since"/],
    "twice": [{ a: base("a", { incompatible: [inc("b"), inc("b")] }) }, /names a module twice/],
    "not an array": [{ a: base("a", { incompatible: inc("b") }) }, /must be an array/],
  };
  for (const [why, [modules, re]] of Object.entries(bad)) assert.throws(() => loadKit(fixtureKit(modules)), re, why);
  assert.equal(loadKit(fixtureKit({ a: base("a", { incompatible: [inc("b")] }), b: base("b", { incompatible: [inc("a")] }) })).modules.size, 2);
});

test("loadKit: an optional piece is a shipped kit-owned file or fragment, behind an on/off placeholder of its module", () => {
  const sw = (pattern = "on|off", dflt = "on") => ({ SW: { prompt: "p", default: dflt, pattern } });
  const shipping = (extra, files = ["files/w.yml", "fragments/CLAUDE.md/s.frag"]) => {
    const root = fixtureKit({ a: base("a", extra) });
    for (const f of files) { fs.mkdirSync(path.dirname(path.join(root, "modules/a", f)), { recursive: true }); fs.writeFileSync(path.join(root, "modules/a", f), "x\n"); }
    return root;
  };
  const bad = {
    "an undeclared placeholder": [{ optional: { SW: ["w.yml"] } }, /must be a placeholder of this module with the pattern "on\|off"/],
    "another pattern": [{ placeholders: sw("on|off|maybe"), optional: { SW: ["w.yml"] } }, /the pattern "on\|off"/],
    "a default that is neither": [{ placeholders: sw("on|off", "yes"), optional: { SW: ["w.yml"] } }, /a default of "on" or "off"/],
    "no entry": [{ placeholders: sw(), optional: { SW: [] } }, /non-empty array/],
    "a path out of the project": [{ placeholders: sw(), optional: { SW: ["../w.yml"] } }, /bad entry/],
    "twice": [{ placeholders: sw(), optional: { SW: ["w.yml", "w.yml"] } }, /lists "w.yml" twice/],
    "a file not shipped": [{ placeholders: sw(), optional: { SW: ["ghost.yml"] } }, /does not ship \(files\/ghost\.yml\)/],
    "a fragment not shipped": [{ placeholders: sw(), optional: { SW: ["CLAUDE.md#ghost"] } }, /fragments\/CLAUDE\.md\/ghost\.frag/],
    "a seed": [{ placeholders: sw(), seed: ["w.yml"], optional: { SW: ["w.yml"] } }, /a seed/],
    "not an object": [{ placeholders: sw(), optional: ["w.yml"] }, /must be an object/],
  };
  for (const [why, [extra, re]] of Object.entries(bad)) assert.throws(() => loadKit(shipping(extra)), re, why);
  assert.equal(loadKit(shipping({ placeholders: sw(), optional: { SW: ["w.yml", "CLAUDE.md#s"] } })).modules.size, 1);
});

test("loadKit: a module replaces another module or a retired one, and kit.json says where a retired module went", () => {
  const gone = (extra = {}) => ({ since: "1.0.0", reason: "r", ...extra });
  const bad = {
    "itself": [{ a: base("a", { replaces: ["a"] }) }, {}, /"replaces" entry "a" must be the id of another module/],
    "twice": [{ a: base("a", { replaces: ["b", "b"] }), b: base("b") }, {}, /"replaces" names a module twice/],
    "not an array": [{ a: base("a", { replaces: "b" }) }, {}, /"replaces" must be an array/],
    "neither shipped nor retired": [{ a: base("a", { replaces: ["ghost"] }) }, {}, /names "ghost", which is neither a module nor retired/],
    "a requirement": [{ a: base("a", { requires: ["b"], replaces: ["b"] }), b: base("b") }, {}, /names "b", which it requires/],
    "always installed": [{ a: base("a", { replaces: ["b"] }), b: base("b", { required: true }) }, {}, /names "b", which is always installed/],
    "also incompatible": [{ a: base("a", { replaces: ["b"], incompatible: [{ module: "b", guard: "AB-1", reason: "r" }] }), b: base("b", { incompatible: [{ module: "a", guard: "AB-1", reason: "r" }] }) }, {}, /"replaces" and "incompatible" both name "b"/],
    "retired and shipped": [{ a: base("a") }, { retired: { a: gone() } }, /"retired" a: is still shipped/],
    "no since": [{ z: base("z") }, { retired: { old: { reason: "r" } } }, /needs "since"/],
    "no reason": [{ z: base("z") }, { retired: { old: gone({ reason: " " }) } }, /needs a "reason"/],
    "an unknown key": [{ z: base("z") }, { retired: { old: gone({ when: "x" }) } }, /unknown key "when"/],
    "not an object": [{ z: base("z") }, { retired: ["old"] }, /"retired" must be an object/],
    "replacedBy without replaces": [{ a: base("a") }, { retired: { old: gone({ replacedBy: "a" }) } }, /"replacedBy" must name a module whose "replaces" lists old/],
    "replaces without replacedBy": [{ a: base("a", { replaces: ["old"] }) }, { retired: { old: gone() } }, /"replacedBy" must be "a"/],
  };
  for (const [why, [modules, meta, re]] of Object.entries(bad)) assert.throws(() => loadKit(fixtureKit(modules, meta)), re, why);
  const k = loadKit(fixtureKit({ a: base("a", { replaces: ["old", "b"] }), b: base("b"), c: base("c", { requires: ["b"] }) }, { retired: { old: gone({ replacedBy: "a" }), lone: gone() } }));
  assert.deepEqual(carryForward(k, ["old", "lone"]).ids, ["a"], "a retired module gives way to its successor; one retired alone goes");
  assert.deepEqual(carryForward(k, ["b"], ["a"]).ids, ["a"], "adding a module drops the one it replaces");
  assert.throws(() => carryForward(k, [], ["old"]), /old was retired in 1\.0\.0: r — select a instead/);
  assert.throws(() => carryForward(k, [], ["lone"]), /lone was retired in 1\.0\.0: r$/);
  assert.throws(() => carryForward(k, [], ["a", "b"]), /a replaces b: select one of them/);
  assert.throws(() => resolveSelection(k, ["a", "c"]), /a replaces b, which the selection still needs \(c\)/);
  assert.deepEqual(carryForward(k, ["a"]), { ids: ["a"], notes: [] }, "a project already carried over has nothing left to do");
  assert.deepEqual(everyModule(k), ["a", "c"], "`--all` leaves out what another module replaces");
});

test("resolveSelection adds requirements and required modules, in install order", () => {
  const k = loadKit(fixtureKit({ core: base("core", { required: true, order: 10 }), a: base("a", { order: 30, requires: ["core"] }), b: base("b", { order: 20, requires: ["a"] }), c: base("c", { order: 5 }) }));
  assert.deepEqual(resolveSelection(k, []), ["core"]);
  assert.deepEqual(resolveSelection(k, ["b"]), ["core", "b", "a"]);
  assert.deepEqual(resolveSelection(k, ["c", "b", "a"]), ["c", "core", "b", "a"]);
  assert.throws(() => resolveSelection(k, ["nope"]), /unknown module "nope"/);
});

// ── static rules on the real modules ────────────────────────────────────────
test("the kit has a required core and every module declares a known phase", () => {
  assert.equal(kit.modules.get("core")?.required, true);
  for (const m of listModules(kit)) { assert.ok(PHASES.includes(m.phase), m.id); assert.ok((m.requires ?? []).includes("core") || m.id === "core", `${m.id} lists core in "requires"`); }
});

const textFilesOf = (mod) => [
  ...walk(path.join(mod.dir, "files")).map((rel) => path.join(mod.dir, "files", rel)),
  ...walk(path.join(mod.dir, "fragments")).map((rel) => path.join(mod.dir, "fragments", rel)),
  ...(mod.append ?? []).map((a) => path.join(mod.dir, a.from)),
];

test("every placeholder a module uses is declared by it or by a module it requires", () => {
  for (const [id, mod] of kit.modules) {
    const declared = new Set(closureOf(id).flatMap((dep) => Object.keys(kit.modules.get(dep).placeholders ?? {})));
    for (const file of textFilesOf(mod)) for (const key of tokensIn(read(file))) assert.ok(declared.has(key), `${path.relative(kit.root, file)} uses __HARNESS_${key}__, which ${id} and its requirements do not declare`);
  }
});

// A kit-owned file the project has to edit is a conflict at every update. What the project decides is a
// placeholder value (recorded, rendered again by `update --set`) or lives in a seed. A convention page may
// name the marker in its prose.
test("no kit-owned file asks the project to edit it: TODO(harness) markers are in seeds only", () => {
  for (const [id, mod] of kit.modules) for (const rel of walk(path.join(mod.dir, "files"))) {
    const seed = (mod.seed ?? []).some((g) => g === rel || (g.endsWith("/**") && rel.startsWith(g.slice(0, -2))));
    if (!seed && !rel.endsWith(".md")) assert.doesNotMatch(read(mod.dir, `files/${rel}`), /TODO\(harness\)/, `${id}: ${rel} is kit-owned and carries a TODO(harness)`);
  }
});

test("a placeholder declared by several modules has one spec", () => {
  const seen = new Map();
  for (const [id, mod] of kit.modules) for (const [key, spec] of Object.entries(mod.placeholders ?? {})) {
    const json = JSON.stringify(spec);
    if (seen.has(key)) assert.equal(json, seen.get(key).json, `${key} is declared differently by ${seen.get(key).id} and ${id}`);
    else seen.set(key, { json, id });
  }
});

test("no two modules ship the same path, and none ships the manifest", () => {
  const owner = new Map();
  for (const [id, mod] of kit.modules) for (const rel of walk(path.join(mod.dir, "files"))) {
    assert.notEqual(rel, ".claude/harness.json", id);
    assert.ok(!owner.has(rel), `${rel} is shipped by ${owner.get(rel)} and ${id}`);
    owner.set(rel, id);
  }
});

const isSeed = (mod, rel) => (mod.seed ?? []).some((g) => g === rel || (g.endsWith("/**") && rel.startsWith(g.slice(0, -2))));

test("every fragment targets a seed file and a slot that will be there", () => {
  const shipped = new Map(); // rel -> module id
  for (const [id, mod] of kit.modules) for (const rel of walk(path.join(mod.dir, "files"))) shipped.set(rel, id);
  // slots provided by a fragment itself (a table inside an inserted section), by target file
  const nested = new Map();
  for (const [id, mod] of kit.modules) for (const rel of walk(path.join(mod.dir, "fragments"))) for (const s of slotsIn(read(mod.dir, "fragments", rel))) nested.set(`${path.posix.dirname(rel)}#${s}`, id);
  for (const [id, mod] of kit.modules) for (const rel of walk(path.join(mod.dir, "fragments"))) {
    assert.match(rel, /\/[a-z0-9-]+\.frag$/, `${id}/fragments/${rel}: <target path>/<slot>.frag`);
    const target = path.posix.dirname(rel), slot = path.posix.basename(rel, ".frag");
    const owner = shipped.get(target);
    assert.ok(owner, `${id}: fragment targets ${target}, which no module ships`);
    assert.ok(isSeed(kit.modules.get(owner), target), `${id}: fragment targets ${target}, which ${owner} does not declare as a seed`);
    const inFile = slotsIn(read(kit.modules.get(owner).dir, "files", target)).includes(slot);
    const provider = nested.get(`${target}#${slot}`);
    assert.ok(inFile || provider, `${id}: no slot "${slot}" in ${target}`);
    if (!inFile) assert.ok(closureOf(id).includes(provider), `${id}: slot "${slot}" comes from ${provider}'s fragment, so ${id} must require ${provider}`);
    assert.ok(read(mod.dir, "fragments", rel).trim(), `${id}/fragments/${rel} is empty`);
  }
});

// "At most five lines" limits nothing when a bullet is one long line: the cap is in bytes.
const BULLET_MAX = 400;

test("a recorded tool output is that of the version the module pins", () => {
  for (const [id, rec] of loadToolOutputs(kit)) {
    const version = pinnedVersion(kit.modules.get(id).dir, rec);
    assert.ok(version, `modules/${id}/${TOOL_OUTPUT}: ${rec.pin.file} does not depend on ${rec.pin.package}`);
    assert.equal(rec.pin.version, version, `modules/${id}/${TOOL_OUTPUT} was recorded with ${rec.pin.package}@${rec.pin.version}, and the module now pins ${version}: run node bin/record-tool-output.mjs ${id}`);
  }
});

test("an incompatibility is tested through a recording and stated on both convention pages", () => {
  const recorded = loadToolOutputs(kit);
  const pages = (id) => walk(path.join(kit.modules.get(id).dir, "files")).filter((r) => /^docs\/conventions\/[^/]+\.md$/.test(r)).map((r) => read(kit.modules.get(id).dir, "files", r)).join("\n");
  for (const [id, m] of kit.modules) for (const c of m.incompatible ?? []) {
    assert.ok(recorded.has(id) || recorded.has(c.module), `modules/${id}: the incompatibility with ${c.module} is untested: neither module records the output of a tool (docs/module-authoring.md § A pinned tool's output)`);
    for (const [a, b] of [[id, c.module], [c.module, id]]) {
      assert.ok(new RegExp(`\`${b}\``).test(pages(a)), `a convention page of ${a} names \`${b}\`, with which it is incompatible`);
      assert.ok(new RegExp(`\\b${c.guard}\\b`).test(pages(a)), `a convention page of ${a} names ${c.guard}, the check that fails when ${a} and ${b} are installed together`);
    }
  }
});

test("readToolOutput refuses what the replay would skip or could not write", () => {
  const ok = { pin: { file: "scripts/guards.d/46-x/package.json", package: "x", version: "1.0.0" }, run: ["x", "init"], env: { X_TELEMETRY: "0" }, entries: { ".claude/skills/x/SKILL.md": { file: "---\n" }, "bin/x": { file: "", executable: true }, ".claude/skills/y": { link: "../../.agents/skills/y" } } };
  assert.deepEqual(readToolOutput(JSON.stringify(ok)).entries, ok.entries);
  const bad = {
    "not JSON": ["{", /invalid JSON/],
    "an unknown key": [{ ...ok, extra: 1 }, /unknown key "extra"/],
    "no pin": [{ ...ok, pin: undefined }, /missing "pin"/],
    "a pin file outside the module": [{ ...ok, pin: { ...ok.pin, file: "../package.json" } }, /"pin\.file" must be a path inside/],
    "an empty command": [{ ...ok, run: [] }, /"run" must be a non-empty array/],
    "a path as command": [{ ...ok, run: ["/bin/sh", "-c", "x"] }, /"run\[0\]" must be the name of a command/],
    "an env value that is not a string": [{ ...ok, env: { X: 1 } }, /"env\.X" must be/],
    "no entries": [{ ...ok, entries: {} }, /"entries" is empty/],
    "an absolute path": [{ ...ok, entries: { "/etc/x": { file: "" } } }, /not a path inside the project/],
    "a path that climbs": [{ ...ok, entries: { "a/../../x": { file: "" } } }, /not a path inside the project/],
    "a path under .git": [{ ...ok, entries: { ".Git/hooks/pre-commit": { file: "" } } }, /not a path inside the project/],
    "a backslash": [{ ...ok, entries: { "a\\b": { file: "" } } }, /not a path inside the project/],
    "an entry neither file nor link": [{ ...ok, entries: { a: { dir: true } } }, /unknown key "dir"|missing "file"/],
    "a file and a link at once": [{ ...ok, entries: { a: { link: "b", file: "" } } }, /unknown key "file"/],
    "a mode spelled otherwise": [{ ...ok, entries: { a: { file: "", executable: "yes" } } }, /"executable" is true or absent/],
    "an entry that is the directory of another": [{ ...ok, entries: { a: { link: "b" }, "a/c": { file: "" } } }, /entry "a" is also the directory of "a\/c"/],
  };
  for (const [why, [rec, re]] of Object.entries(bad)) assert.throws(() => readToolOutput(typeof rec === "string" ? rec : JSON.stringify(rec)), re, why);
});

test("CLAUDE.md bullets stay short and point to a page the module installs", () => {
  for (const line of read(kit.modules.get("core").dir, "files/CLAUDE.md").split("\n").filter((l) => /^- \*\*[^*]+\*\*: /.test(l)))
    assert.ok(Buffer.byteLength(line) <= BULLET_MAX, `core: the seed's bullet "${line.slice(0, 40)}…" is ${Buffer.byteLength(line)} bytes, keep it under ${BULLET_MAX}`);
  for (const [id, mod] of kit.modules) {
    const file = path.join(mod.dir, "fragments/CLAUDE.md/conventions.frag");
    if (!fs.existsSync(file)) continue;
    const available = new Set(closureOf(id).flatMap((dep) => walk(path.join(kit.modules.get(dep).dir, "files"))));
    for (const line of read(file).trim().split("\n")) {
      assert.match(line, /^- \*\*[^*]+\*\*: /, `${id}: a conventions bullet starts with "- **Name**: "`);
      assert.ok(Buffer.byteLength(line) <= BULLET_MAX, `${id}: conventions bullet is ${Buffer.byteLength(line)} bytes, keep it under ${BULLET_MAX} (CLAUDE.md has a budget) — or scope the rule to its files in files/.claude/rules/`);
      const pointers = [...line.matchAll(/`(docs\/[A-Za-z0-9_./-]+\.md)`/g)].map((m) => m[1]);
      assert.ok(/→ `docs\//.test(line) && pointers.length, `${id}: a conventions bullet ends with → \`docs/conventions/<slug>.md\``);
      for (const p of pointers) assert.ok(available.has(p), `${id}: bullet points to ${p}, which the module does not install`);
    }
  }
});

// A rule in .claude/rules/ without a `paths:` list is loaded at launch like CLAUDE.md: shipped by a module it would
// spend the project's budget from outside the file the budget is written in. So a module's rule is always scoped,
// kit-owned (so that `update` refreshes it), short, and points to the page that holds the detail.
test("a rule a module ships under .claude/rules/ is path-scoped, short and points to a page the module installs", () => {
  let seen = 0;
  for (const [id, mod] of kit.modules) {
    const available = new Set(closureOf(id).flatMap((dep) => walk(path.join(kit.modules.get(dep).dir, "files"))));
    for (const rel of walk(path.join(mod.dir, "files")).filter((r) => r.startsWith(".claude/rules/"))) {
      seen++;
      assert.match(rel, /^\.claude\/rules\/[a-z0-9-]+\.md$/, `${id}: ${rel} — one flat file per topic, <slug>.md`);
      assert.ok(!isSeed(mod, rel), `${id}: ${rel} is machinery, not a seed`);
      const text = read(mod.dir, "files", rel);
      const fm = /^---\npaths:\n((?:  - "[^"\n]+"\n)+)---\n\n([\s\S]+)$/.exec(text);
      assert.ok(fm, `${id}: ${rel} starts with a frontmatter holding only \`paths:\` and a list of double-quoted globs, then a blank line`);
      for (const g of fm[1].trim().split("\n").map((l) => l.slice(5, -1))) {
        assert.doesNotMatch(g, /^(\*\*(\/\*)?|\*|\*\*\/\*\.md)$/, `${id}: ${rel} — the glob "${g}" matches everything: that is a bullet of CLAUDE.md, with its budget`);
        assert.doesNotMatch(g, /^\/|\.\.|\\/, `${id}: ${rel} — "${g}" is relative to the project root, with forward slashes`);
      }
      assert.ok(Buffer.byteLength(fm[2]) <= 1200, `${id}: ${rel} carries ${Buffer.byteLength(fm[2])} bytes of rule, keep it under 1200 — the detail goes to the convention page`);
      const pointers = [...fm[2].matchAll(/`(docs\/[A-Za-z0-9_./-]+\.md)`/g)].map((m) => m[1]);
      assert.ok(/→ `docs\/[^`]+`\n$/.test(fm[2]) && pointers.length, `${id}: ${rel} ends with → \`docs/conventions/<slug>.md\``);
      for (const p of pointers) assert.ok(available.has(p), `${id}: ${rel} points to ${p}, which the module does not install`);
    }
  }
  assert.ok(seen > 0, "no module ships a rule any more: drop this test or the contract section");
});

// CLAUDE.md § Before pushing grades the review by tier: a pass that does not say which tiers it belongs to
// would run on every diff, which is the cost the tiers exist to avoid.
test("a review pass added to \"Before pushing\" names its tiers, and the slot keeps the list whole", () => {
  for (const [id, mod] of kit.modules) {
    const file = path.join(mod.dir, "fragments/CLAUDE.md/before-pushing.frag");
    if (!fs.existsSync(file)) continue;
    for (const line of read(file).trim().split("\n")) assert.match(line, /^1\. \*\*[^*]+\*\* \((tier [23]|tiers 2, 3)[,)]/, `${id}: a before-pushing row is "1. **<pass>** (tier 3)" or "(tiers 2, 3)"`);
  }
  // A comment at the left margin would end the numbered list; indented to the items' text it stays inside it.
  const lines = read(kit.modules.get("core").dir, "files/CLAUDE.md").split("\n");
  const at = lines.findIndex((l) => l.includes("harness:rows before-pushing"));
  assert.match(lines[at], /^ {3}<!-- harness:rows before-pushing -->$/);
  assert.match(lines[at + 1], /^1\. /, "the built-in passes follow the marker directly");
});

test("guards follow the contract and scripts are executable", () => {
  for (const [id, mod] of kit.modules) for (const rel of walk(path.join(mod.dir, "files"))) {
    const abs = path.join(mod.dir, "files", rel);
    const executable = (fs.statSync(abs).mode & 0o111) !== 0;
    if (/^scripts\/guards\.d\/[0-9][0-9]-[a-z0-9-]+\.sh$/.test(rel)) {
      const src = read(abs);
      assert.ok(executable, `${id}: ${rel} must be executable`);
      assert.match(src, /^#!\/usr\/bin\/env bash\n/, `${id}: ${rel} starts with #!/usr/bin/env bash`);
      assert.match(src, /^\. "\$\(dirname "\$0"\)\/_lib\.sh"$/m, `${id}: ${rel} sources _lib.sh`);
      assert.match(src, /^finish$/m, `${id}: ${rel} ends with finish`);
    } else if (/^scripts\/guards\.d\/[0-9][0-9]-[a-z0-9-]+\//.test(rel)) {
      // What a guard pins or reads: a directory named after it. The gate runs NN-name.sh only, and the path is held with the guard's.
      const guard = `${rel.split("/").slice(0, 3).join("/")}.sh`;
      assert.ok(fs.existsSync(path.join(mod.dir, "files", guard)), `${id}: ${rel} — a directory under guards.d/ is named after a guard of the same module, and ${guard} is not one`);
    } else if (rel.startsWith("scripts/guards.d/") && rel !== "scripts/guards.d/_lib.sh") assert.fail(`${id}: ${rel} — guards are named NN-name.sh`);
    if (rel.startsWith(".githooks/") || /^scripts\/[^/]+\.sh$/.test(rel) || /^#!/.test(read(abs).slice(0, 2))) assert.ok(executable, `${id}: ${rel} must be executable`);
  }
});

test("guard numbers are unique across modules", () => {
  const seen = new Map();
  for (const [id, mod] of kit.modules) for (const rel of walk(path.join(mod.dir, "files"))) {
    const n = /^scripts\/guards\.d\/([0-9][0-9])-/.exec(rel)?.[1];
    if (!n) continue;
    assert.ok(!seen.has(n) || seen.get(n) === id, `guard number ${n} is used by ${seen.get(n)} and ${id}`);
    seen.set(n, id);
  }
});

// CI runs on every pull request, documentation included: a pull request a path filter skips gets no run, so a
// required check never reports and pr-lifecycle, which waits for its signals, never lifts it — and its files are never
// scanned. The costly jobs skip on the `changes` verdict instead, whose documentation set is the one the weekly
// digest uses for a CI workflow that still filters, and the one the kit's own CI uses.
test("CI runs on every pull request with no path filter, and every merge waits for it", () => {
  const ci = read(kit.modules.get("ci-workflow").dir, "files/.github/workflows/ci.yml");
  const security = read(kit.modules.get("ci-security").dir, "files/.github/workflows/security.yml");
  const lifecycle = read(kit.modules.get("pr-lifecycle").dir, "files/.github/workflows/pr-lifecycle.yml");
  const digest = read(kit.modules.get("weekly-digest").dir, "files/scripts/weekly-digest.mjs");
  const triggers = (text) => text.slice(text.indexOf("\non:\n"), text.indexOf("\npermissions:"));
  assert.doesNotMatch(triggers(ci), /\bpaths(-ignore)?:/, "ci.yml: no path filter");
  assert.match(triggers(ci), /\n  push:\n/, "ci.yml runs on push");
  assert.match(triggers(ci), /\n  pull_request:\n/, "ci.yml runs on pull_request");
  assert.doesNotMatch(triggers(security), /\n  push:/, "security.yml: CI calls it on every push, no trigger of its own");
  assert.doesNotMatch(lifecycle.slice(lifecycle.indexOf("\non:\n"), lifecycle.indexOf("\npermissions:")), /\n  pull_request(_target)?:/, "pr-lifecycle.yml: never started by a pull request, only by the end of a signal");
  const docsOf = (text, what) => { const m = /^ +docs='([^']+)'$/m.exec(text); assert.ok(m, `${what}: docs='…' not found`); return m[1]; };
  const docs = docsOf(ci, "ci.yml");
  assert.equal(docs, "(\\.md$|^docs/|^LICENSE$|^\\.gitignore$)");
  assert.equal(docsOf(read(KIT_ROOT, ".github/workflows/ci.yml"), "the kit's ci.yml"), docs, "the kit's own CI");
  assert.equal(/^export const DEFAULT_DOCS_RE = '(.*)';$/m.exec(digest)[1].replaceAll("\\\\", "\\"), docs, "the weekly digest");
  const review = read(kit.modules.get("claude-review").dir, "files/.github/workflows/claude-review.yml");
  assert.match(review, /\n  workflow_run: # zizmor: ignore\[dangerous-triggers\]\n    workflows: \["__HARNESS_CI_WORKFLOW__"\]\n    types: \[completed\]\n/, "claude-review.yml follows CI, so it reviews the pull requests CI runs on");
  assert.doesNotMatch(review, /\n  pull_request(_target)?:/, "claude-review.yml is never started by a pull request");
});

// zizmor decides what merges: GA-2 runs it from a release archive with a sha256 pinned per platform, never from a
// package index by version alone. The bump procedure names the same version, and no text left says otherwise.
test("ci-security: zizmor is pinned by sha256, one archive per platform, as its bump procedure says", () => {
  const dir = kit.modules.get("ci-security").dir;
  const guard = read(dir, "files/scripts/guards.d/30-github-actions.sh");
  const version = /^ZIZMOR_VERSION=(\d+\.\d+\.\d+)$/m.exec(guard)?.[1];
  assert.ok(version, "ZIZMOR_VERSION is an exact version");
  const pins = new Map([...guard.matchAll(/^ +([A-Za-z]+\/[a-z0-9_]+(?: \| [A-Za-z]+\/[a-z0-9_]+)*)\) +echo "([a-z0-9_-]+) ([^"]*)" ;;$/gm)].map((m) => [m[2], { platforms: m[1], sha256: m[3] }]));
  assert.deepEqual([...pins.keys()].sort(), ["aarch64-apple-darwin", "aarch64-unknown-linux-gnu", "x86_64-apple-darwin", "x86_64-unknown-linux-gnu"]);
  for (const [target, { sha256 }] of pins) assert.match(sha256, /^[0-9a-f]{64}$/, `${target}: a sha256`);
  assert.equal(new Set([...pins.values()].map((p) => p.sha256)).size, pins.size, "one archive, one hash");
  assert.match(pins.get("x86_64-unknown-linux-gnu").platforms, /^Linux\/x86_64$/, "the CI runner");
  assert.doesNotMatch(guard, /\b(uvx|pipx|pip install)\b|zizmor==/, "no install from PyPI left");
  const page = read(dir, "files/docs/conventions/security-workflow.md");
  assert.match(page, new RegExp(`\\nV=${version.replaceAll(".", "\\.")}\\nd=\\$\\(mktemp -d\\)[^]*?gh attestation verify "zizmor-`), "the bump procedure verifies the attestation of the pinned version");
  for (const [rel, text] of [["security.yml", read(dir, "files/.github/workflows/security.yml")], ["security-workflow.md", page], ["the CLAUDE.md fragment", read(dir, "fragments/CLAUDE.md/security-workflow.frag")]]) {
    assert.doesNotMatch(text, /zizmor[^.]*(PyPI|without a hash)/i, `${rel}: zizmor is no longer described as a PyPI pin`);
  }
});

// The guard is the one place zizmor is pinned: a second install (a package index, an action, an image) or a second
// ZIZMOR_VERSION would not follow a bump of the guard and would run without a hash. Every tracked text file of the kit
// is read, modules and the root copies alike; the changelog keeps its history, and the tests name the forms they forbid.
test("ci-security: zizmor is installed and pinned nowhere but the GA-2 guard", () => {
  const guards = new Set(["scripts/guards.d/30-github-actions.sh", "modules/ci-security/files/scripts/guards.d/30-github-actions.sh"]);
  const elsewhere = [
    [/zizmor(==|@)/, "a version pin on a package"],
    [/\b(uvx|pipx|pip3? install|uv (tool|pip) install|cargo b?install|brew install|conda install)\b.*\bzizmor\b/, "an install from a package manager"],
    [/zizmorcore\/zizmor-action|ghcr\.io\/zizmorcore\//, "the zizmor action or its image"],
  ];
  const ls = spawnSync("git", ["-C", KIT_ROOT, "ls-files", "-z"], { encoding: "utf8" });
  assert.equal(ls.status, 0, `git ls-files: ${ls.stderr}`);
  const files = ls.stdout.split("\0").filter((f) => f && f !== "CHANGELOG.md" && !/^(changes|test)\//.test(f));
  assert.ok(files.includes("scripts/guards.d/30-github-actions.sh") && files.includes(".github/workflows/ci.yml"), "the scan reads the kit's tracked files");
  const found = [];
  for (const rel of files) {
    const abs = path.join(KIT_ROOT, rel);
    if (!fs.lstatSync(abs, { throwIfNoEntry: false })?.isFile()) continue;
    const text = fs.readFileSync(abs, "utf8");
    if (text.includes("\0")) continue;
    text.split("\n").forEach((line, i) => {
      for (const [re, what] of elsewhere) if (re.test(line)) found.push(`${rel}:${i + 1}: ${what}`);
      if (/\bZIZMOR_VERSION=/.test(line) && !guards.has(rel)) found.push(`${rel}:${i + 1}: a second ZIZMOR_VERSION`);
    });
  }
  assert.deepEqual(found, [], "zizmor comes from scripts/guards.d/30-github-actions.sh only (docs/conventions/security-workflow.md § Pinned scanners)");
});

// What the kit ships to be run or read — its scripts and what they read, hooks, instruction files, scanner configs —
// decides what the gate, CI and every session do. A pull request that changes one is judged by a CI that runs or
// reads the changed file, so the unattended merge holds it (GATE_RE) and a rework never writes it
// (REWORK_HOLD_RE), whichever module ships it — the next one too. The patterns run as the workflows run them,
// through grep -i -E. A file left out on purpose is named below with its reason.
// The unattended lane never takes a path under .github/ but for a Dependabot bump of an Action's pin there: these
// workflows are held from it by that rule, not by the gate pattern.
const NOT_HELD_BY_MERGE_GATE = new Map([
  [".github/workflows/ci.yml", "a workflow that calls the gate: only a Dependabot pin bump reaches it unattended"],
  [".github/workflows/security.yml", "a workflow that calls the gate: only a Dependabot pin bump reaches it unattended"],
  [".github/workflows/weekly-digest.yml", "a workflow outside the kit's list: only a Dependabot pin bump reaches it unattended"],
  [".github/workflows/pr-lifecycle.yml", "pr-lifecycle's lane holds it (LANE_NEVER)"],
  [".github/workflows/pr-lifecycle-approval.yml", "a relay with no permission; pr-lifecycle's lane holds it (LANE_NEVER)"],
  [".github/workflows/github-release.yml", "a workflow outside the kit's list, with no action for Dependabot to bump; RL-2..3 judge it as a tag job and an install test pins its step"],
  [".github/workflows/eco-design.yml", "a workflow outside the kit's list, its shape pinned by ED-3; the code it fetches and runs is named in scripts/, which is held"],
  [".github/dependabot.yml", "pr-lifecycle's lane holds it (LANE_NEVER); PL-6 checks it"],
  [".github/rulesets/release-tags.json", "a copy of a tag ruleset to import by hand: nothing runs or reads it, and RL-5 reads the live ruleset"],
]);
const NOT_HELD_BY_EITHER = new Map([
  [".worktreeinclude", "the ignored files Claude Code copies into a new worktree on the same machine: it runs nothing"],
]);
const isPage = (rel) => /^docs\/(adr|runbook)\//.test(rel); // read, never executed

test("the merge gate and the rework hold every file the kit ships to be run or read", () => {
  const pattern = (mod, file, name) => new RegExp(`^  ${name}: '(.*)'$`, "m").exec(read(kit.modules.get(mod).dir, "files", file))?.[1];
  const lane = read(kit.modules.get("pr-lifecycle").dir, "files/scripts/pr-lifecycle.mjs");
  const patterns = {
    GATE_RE: /^export const GATE_RE = '(.*)';$/m.exec(lane)?.[1].replaceAll("\\\\", "\\"),
    REWORK_HOLD_RE: pattern("claude-rework", ".github/workflows/claude-rework.yml", "REWORK_HOLD_RE"),
  };
  // grep -v lists the paths a pattern does not match, as the workflows' grep -i -E would read them.
  const unheld = (re, paths) => {
    const r = spawnSync("grep", ["-i", "-E", "-v", "-e", re], { input: `${paths.join("\n")}\n`, encoding: "utf8" });
    assert.ok(r.status === 0 || r.status === 1, `grep failed on the pattern: ${r.stderr}`);
    return r.stdout.split("\n").filter(Boolean);
  };
  const shipped = [...kit.modules.values()].flatMap((mod) => walk(path.join(mod.dir, "files")).map((rel) => ({ id: mod.id, rel })));
  assert.ok(shipped.length > 60, "the scan found the kit's files");
  const owner = new Map(shipped.map(({ id, rel }) => [rel, id]));
  // and the paths pr-lifecycle's self-test holds GATE_RE to, which no module need ship (CLAUDE.local.md, .npmrc…)
  const heldRows = JSON.parse(/^const GATE_HELD = (\[[\s\S]*?\]);$/m.exec(read(kit.modules.get("pr-lifecycle").dir, "files/scripts/pr-lifecycle.test.mjs"))?.[1].replace(/,\n\]$/, "\n]") ?? "[]");
  assert.ok(heldRows.length > 50 && heldRows[0] === "CLAUDE.md" && heldRows.at(-1) === "docs/Conventions/agent-bash-guard.md", "the held rows of pr-lifecycle's self-test are read, first to last");
  for (const [name, re] of Object.entries(patterns)) {
    assert.ok(re, `${name} is defined`);
    assert.deepEqual(unheld(re, heldRows), [], `${name} must hold every row of GATE_HELD in pr-lifecycle.test.mjs`);
    const excused = name === "GATE_RE" ? new Map([...NOT_HELD_BY_MERGE_GATE, ...NOT_HELD_BY_EITHER]) : NOT_HELD_BY_EITHER;
    const mustHold = shipped.map(({ rel }) => rel).filter((rel) => !isPage(rel) && !excused.has(rel));
    assert.deepEqual(unheld(re, mustHold).map((rel) => `${owner.get(rel)}: ${rel}`), [], `${name} must hold these: add them to it (GATE_RE in pr-lifecycle.mjs and DEFAULT_GATE_RE in weekly-digest.mjs; REWORK_HOLD_RE in claude-rework.yml with REWORK_DIGEST), or name them here with the reason`);
    for (const rel of excused.keys()) assert.ok(owner.has(rel), `${rel} is excused from ${name} but no module ships it any more`);
  }
});

// gitleaks reads a .gitleaks.json before .gitleaks.toml when it picks its own config: a commit that adds one with an
// allow-all list would silence the scan judging it. Every call the kit ships names the seed.
test("every gitleaks scan the kit ships names .gitleaks.toml as its config", () => {
  let seen = 0;
  for (const mod of kit.modules.values()) for (const rel of walk(path.join(mod.dir, "files")).filter((r) => !r.endsWith(".md"))) {
    for (const line of read(mod.dir, "files", rel).split("\n").filter((l) => /\bgitleaks"? (git|dir|detect|protect)\b/.test(l) && !/^\s*#/.test(l))) {
      seen++;
      assert.match(line, / --config \.gitleaks\.toml /, `${mod.id}: ${rel} runs gitleaks without --config .gitleaks.toml:\n${line.trim()}`);
    }
  }
  assert.ok(seen >= 2, "the scan found the security workflow's and the pre-commit hook's calls");
});

// The digest's built-in gate pattern is pr-lifecycle's: one list, two files.
test("the weekly digest's built-in gate pattern is the one pr-lifecycle ships", () => {
  const lane = read(kit.modules.get("pr-lifecycle").dir, "files/scripts/pr-lifecycle.mjs");
  const digest = read(kit.modules.get("weekly-digest").dir, "files/scripts/weekly-digest.mjs");
  const of = (text, name) => new RegExp(`^export const ${name} = '(.*)';$`, "m").exec(text)[1];
  assert.equal(of(digest, "DEFAULT_GATE_RE"), of(lane, "GATE_RE"));
});

// An older Node takes `node --test <directory>` for a module to run and fails; a newer one searches the
// directory. Written on the newer, it breaks on a runner: name the files, everywhere.
test("node --test is always given test files, never a directory", () => {
  const kitFiles = ["README.md", "CLAUDE.md", "package.json", "docs/module-authoring.md", ...walk(path.join(kit.root, ".github")).map((f) => `.github/${f}`), ...walk(path.join(kit.root, "test")).map((f) => `test/${f}`), ...walk(path.join(kit.root, "skills")).map((f) => `skills/${f}`)];
  const files = [...kitFiles.map((f) => path.join(kit.root, f)), ...[...kit.modules.values()].flatMap(textFilesOf)];
  let seen = 0;
  for (const file of files) {
    if (file.endsWith("agent-bash-guard.test.mjs")) continue; // its table lists the directory forms on purpose, as commands to block
    if (file.endsWith(path.join("test", "engine.test.mjs"))) continue; // this explanation
    for (const m of read(file).matchAll(/node --test((?: +[^\s`"'|&;)#]+)+)/g)) {
      const first = m[1].trim().split(/ +/).find((a) => !a.startsWith("-"));
      assert.match(first ?? "", /\.(mjs|cjs|js)$/, `${path.relative(kit.root, file)}: "node --test ${first}" does not name a test file`);
      seen++;
    }
  }
  assert.ok(seen >= 5, "the scan found the commands it is meant to check");
});

test("every post-install line and summary is one line of plain text", () => {
  for (const m of listModules(kit)) {
    assert.ok(!m.summary.includes("\n") && m.summary.length <= 320, `${m.id}: summary`);
    for (const line of m.postInstall ?? []) assert.ok(line.trim() && !line.includes("\n"), `${m.id}: postInstall`);
  }
});

// What a piece has been exercised by is stated once, on its page's § Status. A next step that restates it names
// that page, so a status that changes is changed in one place and the next steps follow it.
test("a post-install line that says what was run names its page's § Status", () => {
  const states = /\b(run live|ran live|ran once|run once|run twice|never (been )?run|(not been|been) exercised|unit-tested|in production)\b/i;
  let seen = 0;
  for (const m of listModules(kit)) for (const line of m.postInstall ?? []) {
    if (!states.test(line)) continue;
    seen++;
    const page = /\(([\w./-]+\.md) § Status\)/.exec(line)?.[1];
    assert.ok(page, `${m.id}: "${line.slice(0, 80)}…" states what was run: name its page's § Status, as "(docs/conventions/<page>.md § Status)"`);
    const file = path.join(kit.modules.get(m.id).dir, "files", page);
    assert.ok(fs.existsSync(file), `${m.id}: ${page} is not a file the module ships`);
    assert.match(fs.readFileSync(file, "utf8"), /^## Status$/m, `${m.id}: ${page} has no § Status`);
  }
  assert.ok(seen >= 5, "the scan found the status lines it is meant to check");
});

// ── the kit's releases (bin/release.mjs) ────────────────────────────────────
// A pull request adds changes/<slug>.md; a release turns the fragments into the next version and its entry.
test("every changelog fragment waiting in changes/ is well formed, and together they make the next entry", () => {
  let fragments;
  assert.doesNotThrow(() => { fragments = readFragments(kit.root); }, "changes/<slug>.md: `bump: patch|minor|major`, a blank line, the lines of the entry, then a paragraph that starts with `By hand:` (the top of CHANGELOG.md)");
  for (const f of fragments) {
    assert.ok(LEVELS.includes(f.level), `${f.file}: level`);
    assert.match(f.byHand, /^By hand: \S/, `${f.file}: its "By hand" part`);
  }
  if (!fragments.length) return;
  const version = nextVersion(kit.version, highestLevel(fragments));
  const changelog = insertEntry(read(kit.root, "CHANGELOG.md"), composeEntry(version, fragments), kit.version);
  assert.equal(parseEntries(changelog)[0].version, version, "the release can put them on top of CHANGELOG.md today");
});

test("parseFragment reads a level, the lines of the entry and the By hand part", () => {
  assert.deepEqual(parseFragment("bump: minor\n\nIntro.\n\n- One.\n- Two.\n\nBy hand: nothing. To take the module: add it.\n"),
    { level: "minor", body: "Intro.\n\n- One.\n- Two.", byHand: "By hand: nothing. To take the module: add it.", nothing: true, step: "", remark: "To take the module: add it." });
  const step = parseFragment("bump: patch\r\n\r\n- One.\r\n\r\nBy hand: delete the line\r\nfrom the skeleton.\r\n\r\nThen check it.\r\n");
  assert.deepEqual([step.level, step.nothing, step.step], ["patch", false, "delete the line\nfrom the skeleton.\n\nThen check it."], "CRLF reads as LF, and the part runs to the end of the file");
  assert.equal(parseFragment("bump: major\n\n```bash\n# a comment, not a heading\n```\n\nBy hand: nothing.\n").level, "major", "a # line inside a code fence is code");
});

test("parseFragment refuses what a release could not turn into an entry", () => {
  const bad = {
    "": /first line/,
    "bump: huge\n\n- x\n\nBy hand: nothing.\n": /first line/,
    "Bump: patch\n\n- x\n\nBy hand: nothing.\n": /first line/,
    "- x\n\nbump: patch\n\nBy hand: nothing.\n": /first line/,
    "bump: patch\n- x\n\nBy hand: nothing.\n": /a blank line follows the bump line/,
    "bump: patch\n\n- x\n": /last paragraph starts with "By hand:"/,
    "bump: patch\n\n- x\n\nBy hand, for an installed project: do it.\n": /starts with "By hand: " and a sentence on the same line/,
    "bump: patch\n\n- x\n\nBy hand:\n\n- do it.\n": /starts with "By hand: " and a sentence on the same line/,
    "bump: patch\n\n- x\nBy hand: nothing.\n": /a blank line comes before/,
    "bump: patch\n\nBy hand: nothing.\n": /the lines of the entry go between/,
    "bump: patch\n\n- x\n\nBy hand: nothing.\n\nBy hand: again.\n": /lines 5, 7 start with "By hand"/,
    "bump: patch\n\nBy hand is how it is done.\n\nBy hand: nothing.\n": /lines 3, 5 start with "By hand"/,
    "bump: patch\n\n## 1.2.3\n\n- x\n\nBy hand: nothing.\n": /line 3: no heading/,
    "bump: patch\n\n# Notes\n\n- x\n\nBy hand: nothing.\n": /line 3: no heading/,
    "bump: patch\n\n```\n## 1.2.3\n```\n\nBy hand: nothing.\n": /line 4: no heading/, // CHANGELOG.md is split there, fence or not
  };
  for (const [text, why] of Object.entries(bad)) assert.throws(() => parseFragment(text), why, JSON.stringify(text));
});

test("readFragments: every file of changes/ is a fragment, in the order of the entry", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "harness-changes-"));
  assert.deepEqual(readFragments(root), [], "no changes/ directory: nothing waits");
  const put = (name, text) => { fs.mkdirSync(path.join(root, "changes"), { recursive: true }); fs.writeFileSync(path.join(root, "changes", name), text); };
  const fragment = (level) => `bump: ${level}\n\n- A change.\n\nBy hand: nothing.\n`;
  put("c-fix.md", fragment("patch")); put("a-fix.md", fragment("patch")); put("b-module.md", fragment("major")); put(".DS_Store", "");
  assert.deepEqual(readFragments(root).map((f) => [f.file, f.level]), [["changes/b-module.md", "major"], ["changes/a-fix.md", "patch"], ["changes/c-fix.md", "patch"]], "the highest level first, then by name");
  put("Notes.txt", "x"); put("d-bad.md", "bump: later\n"); fs.mkdirSync(path.join(root, "changes", "sub"));
  assert.throws(() => readFragments(root), (e) => ["changes/Notes.txt: not a fragment", "changes/d-bad.md: the first line", "changes/sub: not a fragment"].every((s) => e.message.includes(s)), "every problem, one line each");
});

test("the next version is the highest level among the fragments", () => {
  assert.deepEqual(LEVELS.map((level) => nextVersion("0.8.3", level)), ["0.8.4", "0.9.0", "1.0.0"]);
  assert.equal(nextVersion("1.9.9", "minor"), "1.10.0");
  assert.throws(() => nextVersion("1.0", "patch"));
  assert.throws(() => nextVersion("1.0.0", "huge"));
  assert.equal(highestLevel([{ level: "patch" }, { level: "minor" }, { level: "patch" }]), "minor");
  assert.equal(highestLevel([{ level: "major" }, { level: "minor" }]), "major");
  assert.equal(highestLevel([{ level: "patch" }]), "patch");
});

// What `update` shows comes from the entry: the steps read back as steps, and a release with none lists none.
test("composeEntry: the fragments' lines, then one By hand part that lib/changelog.mjs reads back", () => {
  const f = (level, body, byHand) => parseFragment(`bump: ${level}\n\n${body}\n\n${byHand}\n`);
  const module = f("minor", "- New module.", "By hand: nothing. To take the module: `add . --modules x`.");
  const fix = f("patch", "- A fix.\n- Another.", "By hand: nothing.");
  const intro = f("patch", "Installer only.\n\n- A change.", "By hand: nothing.");
  const remark = f("patch", "- A third.", "By hand: nothing. A remark.");
  const skeleton = f("patch", "- Skeleton change.", "By hand: add the bullet\nto the skeleton.");
  const rename = f("patch", "- A rename.", "By hand: rename the file.");
  const cases = [
    [[fix], "- A fix.\n- Another.\n\nBy hand: nothing.", ""],
    [[module, fix], "- New module.\n- A fix.\n- Another.\n\nBy hand: nothing. To take the module: `add . --modules x`.", ""],
    [[fix, intro], "- A fix.\n- Another.\n\nInstaller only.\n\n- A change.\n\nBy hand: nothing.", ""],
    [[module, remark], "- New module.\n- A third.\n\nBy hand: nothing. To take the module: `add . --modules x`.\n\nA remark.", ""],
    [[module, skeleton], "- New module.\n- Skeleton change.\n\nBy hand: add the bullet\nto the skeleton.\n\nTo take the module: `add . --modules x`.", "By hand: add the bullet\nto the skeleton.\n\nTo take the module: `add . --modules x`."],
    [[skeleton, rename], "- Skeleton change.\n- A rename.\n\nBy hand:\n\n- add the bullet\n  to the skeleton.\n- rename the file.", "By hand:\n\n- add the bullet\n  to the skeleton.\n- rename the file."],
  ];
  for (const [fragments, text, byHand] of cases) {
    const entry = composeEntry("1.0.0", fragments);
    assert.equal(entry, `## 1.0.0\n\n${text}\n`);
    assert.deepEqual(parseEntries(`# Changelog\n\n${entry}`), [{ version: "1.0.0", byHand }], `read back as one entry:\n${entry}`);
    assert.equal((entry.match(/^By hand\b/gm) ?? []).length, 1, "one line starts with By hand");
  }
  assert.throws(() => composeEntry("1.0.0", []));
});

test("insertEntry puts the entry on top, under the header, and refuses a changelog out of step", () => {
  const log = "# Changelog\n\nHeader.\n\n## 0.8.0\n\n- Old.\n\nBy hand: nothing.\n";
  const entry = "## 0.9.0\n\n- New.\n\nBy hand: nothing.\n";
  assert.equal(insertEntry(log, entry, "0.8.0"), "# Changelog\n\nHeader.\n\n## 0.9.0\n\n- New.\n\nBy hand: nothing.\n\n## 0.8.0\n\n- Old.\n\nBy hand: nothing.\n");
  assert.throws(() => insertEntry(log, entry, "0.7.0"), /starts with 0\.8\.0 and kit\.json says 0\.7\.0/);
  assert.throws(() => insertEntry("# Changelog\n", entry, "0.8.0"), /no entry yet/);
  assert.throws(() => insertEntry(log, "## 0.9.0\n\n- New.\n", "0.8.0"), /would not read back/, "an entry without its By hand part");
  assert.throws(() => insertEntry(log, "## 0.9.0\n\nBy hand: nothing.\n\nBy hand: again.\n", "0.8.0"), /would not read back/);
});

test("setVersion changes the version alone and keeps the file's layout", () => {
  const pkg = '{\n  "name": "x",\n  "version": "0.8.0",\n  "bin": { "harness": "bin/harness.mjs" }\n}\n';
  assert.equal(setVersion(pkg, "0.8.0", "0.9.0", "package.json"), pkg.replace("0.8.0", "0.9.0"));
  assert.throws(() => setVersion(pkg, "0.7.0", "0.9.0", "package.json"), /package\.json says version 0\.8\.0/);
  assert.throws(() => setVersion('{ "engines": { "version": "0.8.0" }, "version": "0.8.0" }', "0.8.0", "0.9.0", "x.json"), /could not be changed alone/, "the first match is not the top-level key");
});

// A line that starts with `::` is a workflow command. A step that prints text it does not control turns them off
// around it (docs/module-authoring.md § Workflows). The steps below print a scanner's report or titles from outside;
// eco-design's own test covers its script.
test("steps that print outside text turn workflow commands off, and back on before their own annotation", () => {
  const security = read(kit.modules.get("ci-security").dir, "files/.github/workflows/security.yml");
  for (const step of ["Run Semgrep (results in log only)", "Scan filesystem (results in log only)"]) {
    const at = security.indexOf(`- name: ${step}`);
    assert.ok(at > 0, `${step}: the step exists`);
    const body = security.slice(at, security.indexOf("\n      - ", at + 10) > 0 ? security.indexOf("\n      - ", at + 10) : undefined);
    const stop = body.indexOf('echo "::stop-commands::${token}"');
    const resume = body.indexOf('echo "::${token}::"');
    const warn = body.indexOf('echo "::warning::');
    assert.match(body, /token=\$\(cat \/proc\/sys\/kernel\/random\/uuid\)/, `${step}: a random token per run`);
    assert.ok(stop > 0 && resume > stop, `${step}: commands off, then back on`);
    assert.ok(warn > resume, `${step}: its own annotation comes after the resume`);
    assert.doesNotMatch(body, /\|\| echo "::warning::/, `${step}: no annotation chained to the scanner, where it would be silenced`);
  }
  const digest = read(kit.modules.get("weekly-digest").dir, "files/scripts/weekly-digest.mjs");
  assert.match(digest, /console\.log\(`::stop-commands::\$\{stop\}\\n\$\{digest\.markdown\}\\n::\$\{stop\}::`\)/, "the digest prints its titles with workflow commands off");
  assert.match(digest, /const stop = randomUUID\(\)/, "under a random token");
});

// YAML reads a plain scalar that starts with a quote as a quoted string, so `if: 'x' != 'off'` is not a condition but a
// parse error: GitHub then refuses the whole workflow, and no step of it runs. An expression with a quote first goes
// inside ${{ }}, or the whole value is one quoted string, or a block scalar (`|`, `>`).
test("no workflow `if:` starts with a quote unless the whole value is that quoted string", () => {
  const files = [
    ...[...kit.modules.values()].flatMap((mod) => walk(path.join(mod.dir, "files")).filter((rel) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(rel)).map((rel) => path.join(mod.dir, "files", rel))),
    ...fs.readdirSync(path.join(KIT_ROOT, ".github/workflows")).filter((f) => /\.ya?ml$/.test(f)).map((f) => path.join(KIT_ROOT, ".github/workflows", f)),
  ];
  let conditions = 0;
  for (const file of files) {
    for (const [i, line] of fs.readFileSync(file, "utf8").split("\n").entries()) {
      const m = /^\s*(?:- )?if:\s*(\S.*?)\s*$/.exec(line);
      if (!m) continue;
      conditions++;
      const v = m[1].replace(/\s+#.*$/, "");
      const ok = !/^['"!&*%@`|>]/.test(v) || /^[|>][-+]?[1-9]?$/.test(v) || /^'(?:[^']|'')*'$/.test(v) || /^"(?:[^"\\]|\\.)*"$/.test(v);
      assert.ok(ok, `${path.relative(KIT_ROOT, file)}:${i + 1}: \`if: ${v}\` is not a condition YAML reads; write it inside \${{ }}`);
    }
  }
  assert.ok(conditions >= 10, "the scan found the workflows' conditions");
});

// A reader of a config file written by hand skips what it does not understand unless it is made to refuse it, and the
// guard built on it then passes on an entry it never saw (docs/module-authoring.md § Guards, "A reader fails closed").
test("every exported read* of a module script fails closed in its self-test, or says why it reads leniently", () => {
  let readers = 0;
  for (const mod of kit.modules.values()) {
    const files = walk(path.join(mod.dir, "files")).filter((rel) => rel.endsWith(".mjs") && !rel.endsWith(".test.mjs"));
    // Commented-out lines prove nothing.
    const liveTests = walk(path.join(mod.dir, "files")).filter((rel) => rel.endsWith(".test.mjs")).map((rel) => read(mod.dir, "files", rel)).join("\n").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
    for (const rel of files) {
      const src = read(mod.dir, "files", rel);
      // Readers exported as a function, a const, or in an export list (the latter without a doc comment).
      const found = [
        ...[...src.matchAll(/((?:\/\*\*(?:(?!\*\/)[\s\S])*\*\/\s*)?)export (?:async )?(?:function (read[A-Z]\w*)\(|const (read[A-Z]\w*) *=)/g)].map((m) => [m[1], m[2] ?? m[3]]),
        ...[...src.matchAll(/^export \{([^}]*)\}/gm)].flatMap((m) => m[1].split(",").map((n) => n.trim().split(/\s+as\s+/).pop()).filter((n) => /^read[A-Z]\w*$/.test(n)).map((n) => ["", n])),
      ];
      for (const [doc, name] of found) {
        readers++;
        const refused = new RegExp(`assert\\.throws\\(\\s*(?:\\([^)]*\\)\\s*=>|function\\s*\\([^)]*\\))[^;]*?\\b${name}\\(`).test(liveTests);
        assert.ok(refused || /Reads leniently: \S/.test(doc), `${mod.id}: ${rel} exports ${name}, and no self-test refuses a shape with it (assert.throws(() => ${name}(…))) nor does its comment say "Reads leniently:" and why`);
      }
    }
  }
  assert.ok(readers >= 5, "the scan found the kit's readers");
});

// ── OpenSpec: every guard check is a feature ────────────────────────────────
// The kit's specs (openspec/specs/) state its features; each requirement ends with an `Enforced by:` line naming the
// guard checks that prove it. A check no requirement names is a guarantee nobody wrote down.
// A guard's IDs: those it prints (`XX-N:`, its prefixes), and those its header defines (`#   XX-N  …`, indented,
// with one of those prefixes), since some guards build the printed ID at run time (`fail "AM-$1: …"`).
const guardIds = (text) => {
  const printed = [...text.matchAll(/\b([A-Z]{2,3})-(\d+):/g)];
  const prefixes = new Set(printed.map((m) => m[1]));
  const defined = [...text.matchAll(/^#\s{2,}([A-Z]{2,3})-(\d+)\s/gm)].filter((m) => prefixes.has(m[1]));
  return new Set([...printed, ...defined].map((m) => `${m[1]}-${m[2]}`));
};
// IDs an `Enforced by:` line names, ranges included (`RG-1..8`, `SS-1..SS-3`).
const enforcedIds = (text) => {
  const ids = new Set();
  for (const line of text.split("\n").filter((l) => l.startsWith("Enforced by:")))
    for (const m of line.matchAll(/\b([A-Z]{2,3})-(\d+)(?:\.\.(?:\1-)?(\d+))?\b/g))
      for (let i = Number(m[2]); i <= Number(m[3] ?? m[2]); i++) ids.add(`${m[1]}-${i}`);
  return ids;
};

test("guardIds and enforcedIds read IDs as the specs and guards write them", () => {
  const guard = '# AM-1, AM-4 — invariants\n#   AM-4  marking ready\n# AM-2 and AM-3 are unused\n#   SHA-1  a hash\nok "AM-1: x"\n';
  assert.deepEqual([...guardIds(guard)].sort(), ["AM-1", "AM-4"], "a header definition counts, a mention or a foreign prefix does not");
  assert.deepEqual([...enforcedIds("Enforced by: RG-1..3, SS-1..SS-2; AV-2.\nRG-9 in prose")].sort(), ["AV-2", "RG-1", "RG-2", "RG-3", "SS-1", "SS-2"]);
});

test("every guard check of every module is named by a requirement of openspec/specs/", () => {
  const specs = path.join(KIT_ROOT, "openspec", "specs");
  if (!fs.existsSync(specs)) return;
  const cited = new Set();
  for (const f of walk(specs).filter((p) => p.endsWith("spec.md"))) for (const id of enforcedIds(read(specs, f))) cited.add(id);
  const missing = [];
  for (const id of kit.modules.keys()) {
    const dir = path.join(KIT_ROOT, "modules", id, "files", "scripts", "guards.d");
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".sh")))
      for (const g of guardIds(read(dir, f))) if (!cited.has(g)) missing.push(`${g} (${id}/${f})`);
  }
  assert.deepEqual(missing, [], "add each to the `Enforced by:` line of the requirement it proves");
});

// The other direction: what an `Enforced by:` line names exists. An ID no guard defines, or a test title no test
// has (renamed, retired), leaves a requirement pointing at nothing while every check stays green.
const HOLE = "\u0000";
// Test titles of a test file: `test("…")`, `test('…')`, and template titles, whose `${…}` parts become holes.
const testTitles = (src) =>
  [...src.matchAll(/\btest\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|`((?:[^`\\]|\\.)*)`)/g)].map(
    (m) => m[1] ?? m[2] ?? m[3].replace(/\$\{[^}]*\}/g, HOLE),
  );
// A cited name matches a title when equal, or a prefix of it when it ends in "…"; a `<word>` in the name stands for
// a hole of a template title (`"<id>: installs with what it requires…"`).
const citesTitle = (name, titles) => {
  const n = name.replace(/<[^<>\s]+>/g, HOLE);
  return n.endsWith("…") ? titles.some((t) => t.startsWith(n.slice(0, -1))) : titles.includes(n);
};
// What each `Enforced by:` line quotes, clause by clause (`;` outside quotes): a quoted name follows the `test/<file>` the clause
// last named, else it may be any test of the kit (a module's self-test, "engine …").
const citedTests = (text) => {
  const out = [];
  for (const line of text.split("\n").filter((l) => l.startsWith("Enforced by:")))
    for (const clause of line.split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/)) {
      let file = null;
      for (const m of clause.matchAll(/`(test\/[\w.-]+\.test\.mjs)`|"([^"]+)"/g))
        if (m[1]) file = m[1];
        else out.push({ file, name: m[2] });
    }
  return out;
};

test("citesTitle and citedTests read test names as the specs write them", () => {
  const titles = testTitles('test("a b c", () => {});\ntest(`${id}: what ${rec.run.join(" ")} writes`, () => {});\n');
  assert.deepEqual(titles, ["a b c", `${HOLE}: what ${HOLE} writes`]);
  assert.ok(citesTitle("a b c", titles) && citesTitle("a b…", titles) && citesTitle("<id>: what <run> writes", titles));
  assert.ok(!citesTitle("a b", titles) && !citesTitle("a c…", titles) && !citesTitle("openspec: what openspec init writes", titles), "a name is the title or its prefix, holes named as holes");
  assert.deepEqual(citedTests('Enforced by: AV-1; `test/install.test.mjs` "x…", "y"; engine "z".\n"w" in prose'), [
    { file: "test/install.test.mjs", name: "x…" },
    { file: "test/install.test.mjs", name: "y" },
    { file: null, name: "z" },
  ]);
  assert.deepEqual(citedTests('Enforced by: `test/install.test.mjs` "a; b"; "c".'), [
    { file: "test/install.test.mjs", name: "a; b" },
    { file: null, name: "c" },
  ], "a semicolon inside a quoted name does not end the clause");
});

test("every guard ID and test an `Enforced by:` line of openspec/specs/ names exists", () => {
  const specs = path.join(KIT_ROOT, "openspec", "specs");
  if (!fs.existsSync(specs)) return;
  const defined = new Set();
  const titles = new Map(); // test file (from the kit's root) -> its titles
  for (const f of walk(path.join(KIT_ROOT, "test")).filter((p) => p.endsWith(".test.mjs")))
    titles.set(`test/${f}`, testTitles(read(KIT_ROOT, "test", f)));
  for (const mod of kit.modules.values())
    for (const f of walk(path.join(mod.dir, "files"))) {
      if (/^scripts\/guards\.d\/[^/]+\.sh$/.test(f)) for (const g of guardIds(read(mod.dir, "files", f))) defined.add(g);
      if (f.endsWith(".test.mjs")) titles.set(`modules/${mod.id}/files/${f}`, testTitles(read(mod.dir, "files", f)));
    }
  const every = [...titles.values()].flat();
  const unknown = [];
  for (const f of walk(specs).filter((p) => p.endsWith("spec.md"))) {
    const text = read(specs, f);
    for (const id of enforcedIds(text)) if (!defined.has(id)) unknown.push(`${f}: ${id}, defined by no guard`);
    for (const { file, name } of citedTests(text))
      if (file && !titles.has(file)) unknown.push(`${f}: ${file}, no such test file`);
      else if (!citesTitle(name, file ? titles.get(file) : every)) unknown.push(`${f}: "${name}", no such test${file ? ` in ${file}` : ""}`);
  }
  assert.ok(defined.size >= 40 && every.length >= 200, `the scan found the kit's guards and tests (${defined.size} IDs, ${every.length} titles)`);
  assert.deepEqual(unknown, [], "name an ID a guard prints or defines, and a test by its title or a prefix of it ending in …; a template title's ${…} is written <word>");
});

// What no test checks says so, in one of two words: `convention` for a rule asked of a session or a person, read in
// review; `untested` for a behaviour of the kit's machinery that no test reaches. Any other `Enforced by:` line names
// a guard ID or a test, so that a requirement cannot pass for checked when nothing checks it.
const UNCHECKED = /^Enforced by: (convention|untested) — \S/;
test("every `Enforced by:` line of openspec/specs/ names a check, or says it is a convention or untested", () => {
  const specs = path.join(KIT_ROOT, "openspec", "specs");
  if (!fs.existsSync(specs)) return;
  const bare = [];
  let marked = 0;
  for (const f of walk(specs).filter((p) => p.endsWith("spec.md")))
    for (const line of read(specs, f).split("\n").filter((l) => l.startsWith("Enforced by:"))) {
      if (UNCHECKED.test(line)) { marked++; continue; }
      if (!enforcedIds(line).size && !citedTests(line).length) bare.push(`${f}: ${line.slice(0, 100)}`);
    }
  assert.ok(marked >= 5, "the scan found the requirements marked convention or untested");
  assert.deepEqual(bare, [], "cite a guard ID or a test, or write `Enforced by: convention — <where the rule lives>` or `Enforced by: untested — <why>`");
});

// The sub-agents cost rule sends bulk work to lighter models: each agent says which model it runs on, and the
// `agents` module, which does the bulk work, ships none on the heaviest one.
test("every agent the kit ships names its model, and the bulk-work agents run on a lighter one than opus", () => {
  let seen = 0;
  for (const [id, mod] of kit.modules)
    for (const rel of walk(path.join(mod.dir, "files")).filter((r) => /^\.claude\/agents\/[^/]+\.md$/.test(r))) {
      seen++;
      const fm = /^---\n([\s\S]*?)\n---\n/.exec(read(mod.dir, "files", rel))?.[1] ?? "";
      const model = /^model: (\S+)$/m.exec(fm)?.[1];
      assert.ok(["haiku", "sonnet", "opus"].includes(model), `${id}: ${rel} declares \`model: haiku|sonnet|opus\` in its front matter (found ${model ?? "none"})`);
      if (id === "agents") assert.notEqual(model, "opus", `${id}: ${rel} does bulk work: a lighter model than opus`);
    }
  assert.ok(seen >= 5, "the scan found the kit's agents");
});

// The installer and the release command run with Node alone (CLAUDE.md § Rules).
test("bin/ and lib/ import only Node's own modules and each other, and package.json declares no dependency", () => {
  const foreign = [];
  for (const dir of ["bin", "lib"])
    for (const rel of walk(path.join(KIT_ROOT, dir)).filter((r) => /\.[cm]?js$/.test(r))) {
      const src = read(KIT_ROOT, dir, rel);
      const specs = [...src.matchAll(/^\s*(?:import\s[^"'`]*?|export\s+(?:\*(?:\s+as\s+\w+)?|\{[^}]*\})\s*from\s*)["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)|\brequire\(\s*["']([^"']+)["']\s*\)/gm)].map((m) => m[1] ?? m[2] ?? m[3]);
      for (const s of specs) if (!s.startsWith("node:") && !s.startsWith("./") && !s.startsWith("../")) foreign.push(`${dir}/${rel}: ${s}`);
    }
  assert.deepEqual(foreign, [], "a module the kit's commands import comes from Node (`node:…`) or from the kit itself");
  const pkg = JSON.parse(read(KIT_ROOT, "package.json"));
  for (const key of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "bundledDependencies"])
    assert.equal(pkg[key], undefined, `package.json declares no ${key}`);
  assert.match(pkg.engines?.node ?? "", /^>=\s*20\b/, "package.json says which Node the kit needs");
});

// Strangers read the kit: what a reader cannot open (a private tracker's numbers) says nothing to them. The findings
// catalogue's example row is the one `#<n>` the kit writes, as the shape a project's own row takes.
test("no tracked file of the kit outside the tests refers to an issue or pull request by its number", (t) => {
  const ls = spawnSync("git", ["ls-files", "-z"], { cwd: KIT_ROOT, encoding: "utf8" });
  if (ls.status !== 0) return t.skip("not a git checkout");
  const EXAMPLE = /^\| H1 \| high \| CSV export cells .* \| #12 \|/;
  const found = [];
  for (const rel of ls.stdout.split("\0").filter(Boolean)) {
    if (/(^|\/)test\/|\.test\.mjs$|\.(png|jpe?g|gif|ico|gz|zip|pdf)$/.test(rel) || !fs.statSync(path.join(KIT_ROOT, rel), { throwIfNoEntry: false })?.isFile()) continue;
    read(KIT_ROOT, rel).split("\n").forEach((line, i) => {
      if (/(?<![\w&/$#{.-])#\d+\b/.test(line) && !(path.basename(rel) === "SECURITY_REVIEW.md" && EXAMPLE.test(line))) found.push(`${rel}:${i + 1}: ${line.trim().slice(0, 100)}`);
    });
  }
  assert.deepEqual(found, [], "state the reason in general terms, without the number of an issue or a pull request");
});

// A piece drawn from a public source names it on its convention page (§ Sources) and in README.md § Sources and
// credits: the two lists name the same pages.
test("the convention pages with a § Sources are exactly those README.md § Sources and credits points to", () => {
  const pages = new Set();
  for (const mod of kit.modules.values())
    for (const rel of walk(path.join(mod.dir, "files")).filter((r) => /^docs\/conventions\/[^/]+\.md$/.test(r)))
      if (/^## Sources$/m.test(read(mod.dir, "files", rel))) pages.add(rel);
  const section = /^## Sources and credits\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(read(KIT_ROOT, "README.md"))?.[1] ?? "";
  const credited = new Set([...section.matchAll(/`(docs\/conventions\/[^`]+\.md)` § Sources/g)].map((m) => m[1]));
  assert.ok(pages.size >= 5 && section, "the scan found the pages with sources and the README section");
  assert.deepEqual([...pages].filter((p) => !credited.has(p)).sort(), [], "a page with a § Sources is credited in README.md § Sources and credits, as `docs/conventions/<page>.md` § Sources");
  assert.deepEqual([...credited].filter((p) => !pages.has(p)).sort(), [], "README.md § Sources and credits points only to pages that have a § Sources");
});

// Jobs of a workflow, read by indentation as the kit writes them: name at two spaces, under `jobs:`.
const jobsOf = (src) => {
  const body = src.split(/^jobs:\n/m)[1] ?? "";
  return new Map([...body.matchAll(/^ {2}([A-Za-z0-9_-]+):\n((?:(?: {4}.*)?\n)*)/gm)].map((m) => [m[1], m[2]]));
};

test("security.yml: the advisory tier runs only on its own, and a finding never fails it", () => {
  if (!kit.modules.has("ci-security")) return;
  const src = read(kit.modules.get("ci-security").dir, "files", ".github/workflows/security.yml");
  const jobs = jobsOf(src);
  const advisory = ["semgrep", "trivy", "sbom"];
  assert.deepEqual([...jobs.keys()].sort(), ["enforcing", ...advisory].sort(), "the jobs of security.yml are the enforcing one and the three advisory ones");
  for (const id of advisory) assert.match(jobs.get(id), /^ {4}if: github\.workflow == 'Security'$/m, `${id}: runs only when security.yml runs on its own, never when CI calls it`);
  assert.doesNotMatch(jobs.get("enforcing"), /^ {4}(if|needs):/m, "the enforcing job runs on every call and waits for no advisory job");
  const scan = /semgrep scan[\s\S]*?\|\| status=\$\?/.exec(jobs.get("semgrep"))?.[0];
  assert.ok(scan, "semgrep: the scan's status is kept, never the step's");
  assert.doesNotMatch(scan, /--error\b/, "semgrep: no --error");
  assert.match(jobs.get("trivy"), /trivy" fs[\s\S]*?--exit-code 0[\s\S]*?\|\| status=\$\?/, "trivy: --exit-code 0, and the status kept");
  assert.match(jobs.get("sbom"), /^ {4}continue-on-error: true$/m, "sbom: the job never turns the run red");
});

test("weekly-digest.yml does not run WD-1, so a red test never silences the digest", () => {
  if (!kit.modules.has("weekly-digest")) return;
  const src = read(kit.modules.get("weekly-digest").dir, "files", ".github/workflows/weekly-digest.yml");
  assert.match(src, /node scripts\/weekly-digest\.mjs\b/, "the workflow runs the digest");
  assert.doesNotMatch(src, /node --test|weekly-digest\.test\.mjs|security-checks\.sh|guards\.d/, "the workflow runs neither the digest's tests nor the gate");
});

// ── The workflow contract (docs/module-authoring.md § Workflows) ────────────
// Read by indentation, in the shape the kit writes its workflows: jobs at two spaces, their keys at four, steps at
// six. What only a reader can judge (the runner a job deserves, a tool installed from a pinned release) stays with
// zizmor (GA-2) and review.
const workflowBreaches = (src) => {
  const out = [];
  const lines = src.split("\n");
  if (!lines.includes("permissions: {}")) out.push("no top-level `permissions: {}`");
  const top = lines.indexOf("jobs:");
  if (top < 0) return [...out, "no jobs:"];
  const jobs = [];
  for (let i = top + 1; i < lines.length; i++) {
    const m = /^  ([A-Za-z0-9_-]+):\s*(#.*)?$/.exec(lines[i]);
    if (m) jobs.push([m[1], i]);
    else if (/^[^\s#]/.test(lines[i])) break; // a comment at column 0 does not end jobs:
  }
  for (const [k, [name, start]] of jobs.entries()) {
    const job = lines.slice(start + 1, jobs[k + 1]?.[1] ?? lines.length);
    if (job.some((l) => /^    runs-on:/.test(l)) && !job.some((l) => /^    timeout-minutes: \d+\s*(#.*)?$/.test(l))) out.push(`${name}: runs-on without timeout-minutes`);
    const pushes = job.some((l) => /^      contents: write\b/.test(l));
    const starts = job.flatMap((l, i) => (/^      - /.test(l) ? [i] : []));
    for (const [s, at] of starts.entries()) {
      const step = job.slice(at, starts[s + 1] ?? job.length);
      if (step.some((l) => /^ {6}(- | {2})uses: actions\/checkout@/.test(l))) {
        const dropped = step.some((l) => /^ {10}persist-credentials: false\b/.test(l));
        // A job that pushes keeps its token, and its checkout says so where zizmor would flag it.
        const kept = /# zizmor: ignore\[artipacked\]/.test(step[0]) && pushes;
        if (!dropped && !kept) out.push(`${name}: a checkout keeps its credential`);
      }
      for (const [i, l] of step.entries()) {
        const m = /^ {6}(?:- | {2})run:\s*(.*)$/.exec(l);
        if (!m) continue;
        const body = [m[1]];
        if (/^[|>]/.test(m[1])) for (let j = i + 1; j < step.length && (step[j] === "" || /^ {10}/.test(step[j])); j++) body.push(step[j]);
        if (body.some((b) => !/^\s*#/.test(b) && b.includes("${{"))) out.push(`${name}: \${{ }} inside run:`);
      }
    }
  }
  return out;
};

test("workflowBreaches reads the workflow contract", () => {
  const ok = "on: push\npermissions: {}\njobs:\n  a:\n    runs-on: x\n    timeout-minutes: 5\n    steps:\n      - uses: actions/checkout@1 # v1\n        with:\n          persist-credentials: false\n      - run: echo \"$X\"\n        env:\n          X: ${{ github.ref }}\n";
  assert.deepEqual(workflowBreaches(ok), []);
  const swap = (a, b) => { assert.ok(ok.includes(a)); return workflowBreaches(ok.replace(a, b)); };
  assert.deepEqual(swap("permissions: {}\n", "permissions: read-all\n"), ["no top-level `permissions: {}`"]);
  assert.deepEqual(swap("    timeout-minutes: 5\n", ""), ["a: runs-on without timeout-minutes"]);
  assert.deepEqual(swap("          persist-credentials: false\n", "          fetch-depth: 1\n"), ["a: a checkout keeps its credential"]);
  assert.deepEqual(swap("      - uses: actions/checkout@1 # v1\n", "      - name: x # zizmor: ignore[artipacked]\n        uses: actions/checkout@1 # v1\n").length, 0, "a named step is read too");
  assert.deepEqual(swap("      - run: echo \"$X\"\n", "      - run: echo ${{ github.ref }}\n"), ["a: ${{ }} inside run:"]);
  assert.deepEqual(swap("      - run: echo \"$X\"\n", "      - name: y\n        run: |\n          echo hi\n          echo ${{ github.ref }}\n"), ["a: ${{ }} inside run:"]);
  const keep = ok.replace("          persist-credentials: false\n", "").replace("      - uses: actions/checkout@1 # v1\n", "      - name: c # zizmor: ignore[artipacked]\n        uses: actions/checkout@1 # v1\n");
  assert.deepEqual(workflowBreaches(keep), ["a: a checkout keeps its credential"], "a kept token needs a job that pushes");
  assert.deepEqual(workflowBreaches(keep.replace("    steps:\n", "    permissions:\n      contents: write\n    steps:\n")), []);
  assert.deepEqual(workflowBreaches(`${ok}\n# a note at column 0\n  b:\n    runs-on: x\n`), ["b: runs-on without timeout-minutes"], "a comment at column 0 does not end jobs:");
});

test("every workflow the kit ships or runs follows the workflow contract", () => {
  const files = [
    ...[...kit.modules.values()].flatMap((mod) => walk(path.join(mod.dir, "files")).filter((r) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(r)).map((r) => path.join(mod.dir, "files", r))),
    ...walk(path.join(KIT_ROOT, ".github", "workflows")).filter((r) => /\.ya?ml$/.test(r)).map((r) => path.join(KIT_ROOT, ".github", "workflows", r)),
  ];
  assert.ok(files.length >= 10, "the scan found the workflows");
  const breaches = files.flatMap((f) => workflowBreaches(read(f)).map((b) => `${path.relative(KIT_ROOT, f)}: ${b}`));
  assert.deepEqual(breaches, [], "docs/module-authoring.md § Workflows");
});

// ── The Dependabot file the kit ships ───────────────────────────────────────
// A seed: the project's once written. What the kit ships keeps the Actions pins current (GA-1 requires SHAs), out
// of a release's first days, with patch and minor apart, and with a slot above them for the groups of actions a
// module pins in a workflow merged by hand.
test("the dependabot.yml the kit ships watches the Actions pins, patch and minor apart, below the modules' groups", () => {
  const mod = kit.modules.get("ci-security");
  const yml = read(mod.dir, "files", ".github/dependabot.yml");
  const actions = /\n  - package-ecosystem: github-actions\n([\s\S]*?)(?=\n  [-#]|\n\S|$)/.exec(yml)?.[1] ?? "";
  assert.match(actions, /^    directory: \/$/m, "the workflows' directory");
  assert.match(actions, /^      interval: weekly$/m);
  assert.match(actions, /^    cooldown:\n      default-days: [1-9]\d*$/m, "a cooldown");
  const slot = actions.indexOf("# harness:rows dependabot-actions-groups"), patch = actions.indexOf("actions-patch:"), minor = actions.indexOf("actions-minor:");
  assert.ok(slot > 0 && slot < patch && patch < minor, "the modules' groups first, then patch, then minor");
  assert.match(actions, /actions-patch:\n {8}patterns: \["\*"\]\n {8}update-types: \[patch\]\n {6}actions-minor:\n {8}patterns: \["\*"\]\n {8}update-types: \[minor\]/);
  assert.doesNotMatch(actions, /^\s*allow:/m, "no allow: (pr-lifecycle's PL-6 refuses one with its lane on)");
  let groups = 0;
  for (const m of kit.modules.values()) {
    const frag = path.join(m.dir, "fragments", ".github", "dependabot.yml", "dependabot-actions-groups.frag");
    if (!fs.existsSync(frag)) continue;
    groups++;
    const body = read(frag).split("\n").filter((l) => l && !/^\s*#/.test(l));
    assert.equal(body.length, 2, `${m.id}: one group, its name and its patterns`);
    assert.match(body[0], /^ {6}actions-[a-z0-9-]+:$/, `${m.id}: a group named actions-…`);
    assert.match(body[1], /^ {8}patterns: \[("[^"*]+", )*"[^"*]+"\]$/, `${m.id}: named actions, no wildcard`);
  }
  assert.ok(groups >= 1, "the scan found the modules' groups");
});

// ── The kit's own CI ────────────────────────────────────────────────────────
test("the kit's CI runs the engine tests on Node 20, every test on Node 24 with factory-test, and zizmor on a full render", () => {
  const ci = read(KIT_ROOT, ".github/workflows/ci.yml");
  const at = (re, what) => { const m = re.exec(ci); assert.ok(m, `ci.yml: ${what}`); return m.index; };
  const factory = at(/\n {6}- uses: actions\/checkout@[0-9a-f]{40} # v[\d.]+\n {8}with:\n {10}repository: DoColl\/factory-test\n {10}ref: \$\{\{ steps\.factory\.outputs\.commit \}\}/, "factory-test checked out at the commit test/factory-test.json pins");
  assert.match(ci, /run: echo "commit=\$\(node -p 'require\("\.\/test\/factory-test\.json"\)\.commit'\)" >> "\$GITHUB_OUTPUT"/, "the pinned commit is read from test/factory-test.json");
  const n20 = at(/\n {10}node-version: 20\n/, "Node 20");
  const engine = at(/\n {10}node --test test\/engine\.test\.mjs\n {10}node bin\/harness\.mjs init "\$RUNNER_TEMP\/rendered-node20" --all\n/, "engine tests and a full render on Node 20");
  const n24 = at(/\n {10}node-version: 24\n/, "Node 24");
  const all = at(/\n {8}env:\n {10}FACTORY_TEST_DIR: \$\{\{ github\.workspace \}\}\/factory-test\n {8}run: node --test test\/\*\.test\.mjs\n/, "every test, factory-test included, on Node 24");
  const render = at(/\n {8}run: node bin\/harness\.mjs init "\$RUNNER_TEMP\/rendered" --all\n/, "a full render");
  const zizmor = at(/\n {10}cd "\$RUNNER_TEMP\/rendered"\n {10}git init -q\n {10}git add -A\n {10}bash scripts\/guards\.d\/30-github-actions\.sh\n/, "GA-2 on the render");
  assert.ok(factory < n20 && n20 < engine && engine < n24 && n24 < all && all < render && render < zizmor, "in that order");
});

// ── The kit's skills ────────────────────────────────────────────────────────
// A skill drives the CLI: every `harness.mjs <command>` it names is one the CLI has, with options it parses.
test("the kit's skills name only commands and options bin/harness.mjs has", () => {
  const cli = read(KIT_ROOT, "bin/harness.mjs");
  const commands = new Set([...cli.matchAll(/case "([a-z]+)":/g)].map((m) => m[1]));
  const options = new Set([...(/options: \{([^\n]*)\},\n/.exec(cli)?.[1] ?? "").matchAll(/(?:"([a-z-]+)"|\b([a-z]+)): \{ type/g)].map((m) => m[1] ?? m[2]));
  assert.ok(commands.has("update") && options.has("dry-run") && options.has("modules"), "the CLI's commands and options are read");
  let seen = 0;
  const unknown = [];
  for (const f of walk(path.join(KIT_ROOT, "skills")).filter((p) => p.endsWith("SKILL.md")))
    for (const m of read(KIT_ROOT, "skills", f).matchAll(/harness\.mjs ([a-z]+)([^`\n|#]*)/g)) {
      seen++;
      if (!commands.has(m[1])) unknown.push(`${f}: harness.mjs ${m[1]}`);
      for (const o of m[2].matchAll(/(?:^|\s)--([a-z-]+)/g)) if (!options.has(o[1])) unknown.push(`${f}: harness.mjs ${m[1]} --${o[1]}`);
    }
  assert.ok(seen >= 10, "the scan found the skills' commands");
  assert.deepEqual(unknown, []);
});

// ── No quiet grep at the end of a pipeline ──────────────────────────────────
// `… | grep -q x` stops reading at its first match; under pipefail (a guard that sets it, a workflow step that runs
// `set -euo pipefail` or `shell: bash`) the writer then dies of SIGPIPE once its output outgrows the pipe buffer, and
// the `if` around it reads false although the match is there. Read the input whole first: `grep -q x <<< "$text"`.
// Lines continued with `\` or after a trailing `|` are joined first; other early readers (`head`, `grep -m`) are not
// looked for.
const quietGrepsAtPipeEnd = (text) =>
  text
    .replace(/\\\n/g, " ")
    .replace(/\|[ \t]*\n/g, "| ")
    .split("\n")
    .filter((line) => !/^\s*#/.test(line) && /(?:^|[^|])\|\s*(?:git\s+)?[ef]?grep\b[^|;&<>\n]*?\s(?:-[A-Za-z]*q[A-Za-z]*|--quiet|--silent)(?=\s|$)/.test(line));

test("quietGrepsAtPipeEnd finds a quiet grep that ends a pipeline, and only that", () => {
  for (const l of ["a | grep -q x", "a|grep -qE x", "a | grep -i -E -q x", "a | egrep --quiet x", "a | grep -xqF x", "a | grep -e x -q", "a | git grep -q x", "a |\n  grep -q x", "a \\\n  | grep -q x"])
    assert.equal(quietGrepsAtPipeEnd(l).length, 1, l);
  for (const l of ["grep -q x <<< \"$a\"", "a || grep -q x f", "# a | grep -q x", "a | grep -c x", "a | grep -E -e '-q'", "a | grep -E x; b -q"])
    assert.equal(quietGrepsAtPipeEnd(l).length, 0, l);
});

test("no script or workflow a module ships ends a pipeline in a quiet grep", () => {
  const found = [];
  let scanned = 0;
  for (const mod of kit.modules.values())
    for (const rel of walk(path.join(mod.dir, "files"))) {
      const text = read(mod.dir, "files", rel);
      const shell = /\.(sh|bash)$/.test(rel) || /^#!.*\b(ba)?sh\b/.test(text) || /^\.github\/workflows\/[^/]+\.ya?ml$/.test(rel);
      if (!shell) continue;
      scanned++;
      for (const line of quietGrepsAtPipeEnd(text)) found.push(`${mod.id}: ${rel}: ${line.trim()}`);
    }
  assert.ok(scanned >= 20, "the scan found the modules' scripts and workflows");
  assert.deepEqual(found, [], "read the input whole first: grep -q … <<< \"$text\"");
});

// ── No early reader at the end of a pipeline under pipefail ─────────────────
// `head` and `grep -m` close the pipe once they have what they want; under pipefail the writer then dies of SIGPIPE
// once its output outgrows the pipe buffer, and the pipeline fails: with `set -e` the step stops there. Only files
// that set pipefail (or a workflow step's `shell: bash`, which runs `bash -eo pipefail`) are looked at: elsewhere the
// pipeline's status is the reader's. Read the input whole, then cut it in bash: `text=${text:0:60000}`. A YAML block
// scalar (`run: |`) is not a pipe and is not joined. Other early readers (`sed …q`, `awk … exit`, `|& head`, a
// command prefix before `head`) are not looked for.
const earlyReadersAtPipeEnd = (text) =>
  text
    .replace(/\\\n/g, " ")
    .replace(/(?<!:[ \t]*)\|[ \t]*\n/g, "| ")
    .split("\n")
    .filter((line) => !/^\s*#/.test(line) && /(?:^|[^|])\|\s*(?:head\b|(?:git\s+)?[ef]?grep\b[^|;&<>\n]*?\s(?:-[A-Za-z]*m[0-9]*|--max-count\b))/.test(line));

test("earlyReadersAtPipeEnd finds head or grep -m that ends a pipeline, and only that", () => {
  for (const l of ["a | head -c 60000", "a|head -n 1", "x=$(a | tr x y | head -1)", "a | grep -m1 x", "a | grep -E -m 1 x", "a | grep --max-count=1 x", "a |\n  head -n 1", "a \\\n  | head"])
    assert.equal(earlyReadersAtPipeEnd(l).length, 1, l);
  for (const l of ["head -c 10 <<< \"$a\"", "a || head f", "# a | head", "a | grep -c x", "a | header", "a | tail -n 1", "a | grep -E x; b -m 1", "run: |\n  head -n 1 f"])
    assert.equal(earlyReadersAtPipeEnd(l).length, 0, l);
});

test("no script or workflow a module ships that sets pipefail ends a pipeline in head or grep -m", () => {
  const found = [];
  let scanned = 0;
  for (const mod of kit.modules.values())
    for (const rel of walk(path.join(mod.dir, "files"))) {
      const text = read(mod.dir, "files", rel);
      const shell = /\.(sh|bash)$/.test(rel) || /^#!.*\b(ba)?sh\b/.test(text) || /^\.github\/workflows\/[^/]+\.ya?ml$/.test(rel);
      if (!shell || !/\bpipefail\b|\bshell:\s*bash\s*$/m.test(text)) continue;
      scanned++;
      for (const line of earlyReadersAtPipeEnd(text)) found.push(`${mod.id}: ${rel}: ${line.trim()}`);
    }
  assert.ok(scanned >= 5, "the scan found the modules' scripts and workflows that set pipefail");
  assert.deepEqual(found, [], "read the input whole, then cut it: text=${text:0:60000}");
});
