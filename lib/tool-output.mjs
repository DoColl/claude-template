// A module's recorded tool output: the files a tool the module pins writes into a project when someone runs it, as
// the module's post-install steps say (`openspec init`, for example). A guard of another module may refuse those
// files, and no scratch install shows it, since the installer never runs the tool. The tests replay the recording
// into a project that holds every module and run its gate (test/install.test.mjs). bin/record-tool-output.mjs
// writes it by running the pinned tool. Reads and writes nothing else; no dependency beyond Node.
import fs from "node:fs";
import path from "node:path";

export const TOOL_OUTPUT = "tool-output.json";

const KEYS = ["pin", "run", "env", "entries"];
const PIN_KEYS = ["file", "package", "version"];
const ENV_NAME = /^[A-Z][A-Z0-9_]*$/;

// A path that stays inside its root: relative, no `.` or `..` part, no empty part, nothing under .git.
const insidePath = (p) => typeof p === "string" && p !== "" && !p.startsWith("/") && !p.includes("\\")
  && p.split("/").every((part) => part !== "" && part !== "." && part !== "..") && !p.split("/").some((part) => part.toLowerCase() === ".git");

const exactKeys = (where, obj, allowed, required = allowed) => {
  if (obj === null || typeof obj !== "object" || Array.isArray(obj)) throw new Error(`${where}: must be a JSON object`);
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) throw new Error(`${where}: unknown key "${k}"`);
  for (const k of required) if (!(k in obj)) throw new Error(`${where}: missing "${k}"`);
};

// Parses and checks a recording. Refuses any shape it does not read, rather than skipping it: an entry skipped here
// is a file the test never replays, and the gate would pass without having seen it.
export function readToolOutput(text, where = TOOL_OUTPUT) {
  let rec;
  try { rec = JSON.parse(text); } catch (e) { throw new Error(`${where}: invalid JSON (${e.message})`); }
  exactKeys(where, rec, KEYS);
  exactKeys(`${where}: "pin"`, rec.pin, PIN_KEYS);
  for (const k of PIN_KEYS) if (typeof rec.pin[k] !== "string" || !rec.pin[k]) throw new Error(`${where}: "pin.${k}" must be a non-empty string`);
  if (!insidePath(rec.pin.file)) throw new Error(`${where}: "pin.file" must be a path inside the module's files/: ${rec.pin.file}`);
  if (!Array.isArray(rec.run) || !rec.run.length || !rec.run.every((a) => typeof a === "string" && a)) throw new Error(`${where}: "run" must be a non-empty array of non-empty strings`);
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(rec.run[0])) throw new Error(`${where}: "run[0]" must be the name of a command the pinned package installs: ${rec.run[0]}`);
  exactKeys(`${where}: "env"`, rec.env, Object.keys(rec.env ?? {}), []);
  for (const [k, v] of Object.entries(rec.env)) if (!ENV_NAME.test(k) || typeof v !== "string") throw new Error(`${where}: "env.${k}" must be an UPPER_CASE name with a string value`);
  exactKeys(`${where}: "entries"`, rec.entries, Object.keys(rec.entries ?? {}), []);
  if (!Object.keys(rec.entries).length) throw new Error(`${where}: "entries" is empty: a tool that writes nothing needs no recording`);
  for (const [p, e] of Object.entries(rec.entries)) {
    const w = `${where}: entry "${p}"`;
    if (!insidePath(p)) throw new Error(`${w}: not a path inside the project`);
    if (e === null || typeof e !== "object" || Array.isArray(e)) throw new Error(`${w}: must be an object`);
    if ("link" in e) {
      exactKeys(w, e, ["link"]);
      if (typeof e.link !== "string" || !e.link) throw new Error(`${w}: "link" must be a non-empty string`);
    } else {
      exactKeys(w, e, ["file", "executable"], ["file"]);
      if (typeof e.file !== "string") throw new Error(`${w}: "file" must be a string`);
      if (e.executable !== undefined && e.executable !== true) throw new Error(`${w}: "executable" is true or absent`);
    }
  }
  // One path may not be both an entry and the directory of another: the replay could not write both.
  const paths = new Set(Object.keys(rec.entries));
  for (const p of paths) for (let d = path.posix.dirname(p); d !== "."; d = path.posix.dirname(d)) if (paths.has(d)) throw new Error(`${where}: entry "${d}" is also the directory of "${p}"`);
  return rec;
}

// The recordings of a kit's modules, by module id.
export function loadToolOutputs(kit) {
  const out = new Map();
  for (const [id, m] of kit.modules) {
    const file = path.join(m.dir, TOOL_OUTPUT);
    if (fs.existsSync(file)) out.set(id, readToolOutput(fs.readFileSync(file, "utf8"), `modules/${id}/${TOOL_OUTPUT}`));
  }
  return out;
}

// The version the module pins: the dependency named in the pin's package.json, as an exact version.
export function pinnedVersion(moduleDir, rec) {
  const manifest = JSON.parse(fs.readFileSync(path.join(moduleDir, "files", rec.pin.file), "utf8"));
  return manifest.dependencies?.[rec.pin.package];
}

// Writes the recording into a project, over what is there. Links are written as links, whatever their target.
export function replayToolOutput(rec, dir) {
  for (const [p, e] of Object.entries(rec.entries)) {
    const to = path.join(dir, ...p.split("/"));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.rmSync(to, { force: true, recursive: true });
    if ("link" in e) fs.symlinkSync(e.link, to);
    else fs.writeFileSync(to, e.file, { mode: e.executable ? 0o755 : 0o644 });
  }
}

// Reads what a tool wrote into a directory, .git left out, as recording entries. Refuses what a recording cannot
// hold (a special file, a file that is not UTF-8 text), rather than leaving it out.
export function readTree(dir) {
  const entries = {};
  const visit = (rel) => {
    for (const d of fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (!rel && d.name === ".git") continue;
      const abs = path.join(dir, r);
      const st = fs.lstatSync(abs);
      if (st.isSymbolicLink()) entries[r] = { link: fs.readlinkSync(abs) };
      else if (st.isDirectory()) visit(r);
      else if (st.isFile()) {
        const buf = fs.readFileSync(abs);
        const text = buf.toString("utf8");
        if (!Buffer.from(text, "utf8").equals(buf)) throw new Error(`${r}: not UTF-8 text, which a recording cannot hold`);
        entries[r] = st.mode & 0o111 ? { file: text, executable: true } : { file: text };
      } else throw new Error(`${r}: neither a file, a directory nor a link`);
    }
  };
  visit("");
  return entries;
}
