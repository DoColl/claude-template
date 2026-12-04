#!/usr/bin/env node
// record-tool-output — run a module's pinned tool in an empty project and write what it generated to
// modules/<id>/tool-output.json, which the tests replay next to every other module (docs/module-authoring.md
// § A pinned tool's output). Needs npm and the npm registry; no dependency beyond Node. Exit codes: 0 written (or
// unchanged), 1 refused or failed.
import { parseArgs } from "node:util";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { loadKit } from "../lib/kit.mjs";
import { TOOL_OUTPUT, readToolOutput, readTree, pinnedVersion } from "../lib/tool-output.mjs";

const USAGE = `record-tool-output — record what a module's pinned tool writes into a project

  node bin/record-tool-output.mjs <module> [--check]

Reads modules/<module>/${TOOL_OUTPUT} for the pin and the command, installs the
pinned package with \`npm ci --ignore-scripts\` from the module's lockfile, runs
the command in an empty git repository with the recorded environment, and
writes the files, links and modes it left there back into "entries", with the
pinned version. Run it after changing the pin.

  --check   write nothing; exit 1 if the recording differs from what the tool writes now`;

function main(argv) {
  const { values: opt, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { check: { type: "boolean" }, help: { type: "boolean", short: "h" } } });
  if (opt.help) { console.log(USAGE); return 0; }
  if (positionals.length !== 1) { console.error(USAGE); return 1; }
  const id = positionals[0];
  const kit = loadKit();
  const m = kit.modules.get(id);
  if (!m) { console.error(`unknown module "${id}"`); return 1; }
  const file = path.join(m.dir, TOOL_OUTPUT);
  if (!fs.existsSync(file)) { console.error(`modules/${id}/${TOOL_OUTPUT} does not exist: write its "pin", "run" and "env" first (docs/module-authoring.md)`); return 1; }
  const rec = readToolOutput(fs.readFileSync(file, "utf8"), `modules/${id}/${TOOL_OUTPUT}`);
  const version = pinnedVersion(m.dir, rec);
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$/.test(version)) { console.error(`${rec.pin.file} must pin ${rec.pin.package} at an exact version, found ${JSON.stringify(version)}`); return 1; }

  const work = fs.mkdtempSync(path.join(os.tmpdir(), "record-tool-output-"));
  try {
    // The pin is installed outside the project, as the module's guard does, without install scripts.
    const pin = path.join(work, "pin");
    fs.mkdirSync(pin);
    const pinDir = path.join(m.dir, "files", path.dirname(rec.pin.file));
    for (const f of ["package.json", "package-lock.json"]) fs.copyFileSync(path.join(pinDir, f), path.join(pin, f));
    const npm = spawnSync("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: pin, encoding: "utf8" });
    if (npm.status !== 0) { console.error(`npm ci failed in a copy of ${path.dirname(rec.pin.file)}:\n${npm.stdout}${npm.stderr}`); return 1; }
    const bin = path.join(pin, "node_modules", ".bin", rec.run[0]);
    if (!fs.existsSync(bin)) { console.error(`${rec.pin.package}@${version} installs no "${rec.run[0]}" command`); return 1; }

    const project = path.join(work, "project");
    fs.mkdirSync(project);
    const git = spawnSync("git", ["init", "-q"], { cwd: project, encoding: "utf8" });
    if (git.status !== 0) { console.error(`git init failed: ${git.stderr}`); return 1; }
    const r = spawnSync(bin, rec.run.slice(1), { cwd: project, encoding: "utf8", input: "", env: { ...process.env, ...rec.env } });
    if (r.status !== 0) { console.error(`${rec.run.join(" ")} exited with ${r.status}:\n${r.stdout}${r.stderr}`); return 1; }

    const next = { pin: { ...rec.pin, version }, run: rec.run, env: rec.env, entries: readTree(project) };
    readToolOutput(JSON.stringify(next), "the new recording"); // what the tests would refuse is not written
    const text = `${JSON.stringify(next, null, 2)}\n`;
    const same = text === fs.readFileSync(file, "utf8");
    if (opt.check) { console.log(same ? `modules/${id}/${TOOL_OUTPUT} matches ${rec.pin.package}@${version}` : `modules/${id}/${TOOL_OUTPUT} differs from what ${rec.pin.package}@${version} writes: run without --check`); return same ? 0 : 1; }
    if (!same) fs.writeFileSync(file, text);
    console.log(`${same ? "unchanged" : "written"}: modules/${id}/${TOOL_OUTPUT} — ${Object.keys(next.entries).length} entries from ${rec.pin.package}@${version}`);
    return 0;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exitCode = 1; }
