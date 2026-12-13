#!/usr/bin/env node
// Which tests a change has to run (issue #249). Nothing is guessed and no model is asked: the answer follows from the files.
//   - A file depends on what it names: every import (type-only imports aside, they are gone at run time and the type check
//     always runs), and, outside src/, every path of a repository file or folder written in its text (a test that starts a
//     script, reads a fixture, copies a bundle).
//   - A test is affected when a changed file is reachable from it over those names.
//   - What names cannot show is in scripts/affected.json: the files whose change runs everything, the folders whose entries
//     are found by name at run time (bundles, flow packs), docs, plain text, and where an unnamed file needs no test.
//   - When nothing shows who uses a changed file, everything runs. So does it when a file was removed.
// The harness tests start the whole extension (test/harness/fake-pi.ts imports src/index.ts), so a change to a source module
// runs all of them and the end-to-end tests: that is what the imports say. Unit tests are picked module by module.
//   node scripts/affected.mjs [--base origin/main] [--json]     what the change since the base has to run, and why
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { importsOf, repoFiles } from "./check-layout.mjs";

const CODE = /\.(ts|mts|mjs|js|cjs)$/;
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Does `path` fall under the entry `e` of scripts/affected.json: a folder (ends in /), a root file kind (*.ext), or the file itself? */
export const under = (e, path) => (e.endsWith("/") ? path.startsWith(e) : e.startsWith("*.") ? !path.includes("/") && path.endsWith(e.slice(1)) : path === e);
const isTest = (f) => /\.test\.(ts|mjs)$/.test(f);
const suiteOf = (rules, f) => (isTest(f) ? Object.keys(rules.suites).find((s) => rules.suites[s].some((e) => under(e, f))) : undefined);
/** The named entry a path is in: `{ folder: "bundles/", name: "go-service", entry: "bundles/go-service" }`; lock files are named without their extension. */
export function namedEntry(rules, path) {
  const folder = rules.named.folders.find((e) => path.startsWith(e)); if (!folder) return null;
  const [first, ...rest] = path.slice(folder.length).split("/");
  return { folder, name: rest.length ? first : first.replace(/\.[^.]+$/, ""), entry: folder + first, inside: rest.length > 0 };
}

/**
 * What every code file names: `Map(file → Set(target))`. A target is a file of the repository, or a folder written as
 * `dir/` (the file then depends on everything in it). `files` are paths from the repository root, `read(path)` gives the text.
 */
export function namesOf(files, read) {
  const set = new Set(files); const dirs = new Set();
  for (const f of files) for (let d = posix.dirname(f); d !== "."; d = posix.dirname(d)) dirs.add(d);
  const out = new Map();
  for (const f of files) {
    if (!CODE.test(f)) continue;
    const text = read(f); const to = new Set(); const here = posix.dirname(f);
    const add = (p) => { if (p === f) return; if (set.has(p)) to.add(p); else if (p.includes("/") && dirs.has(p)) to.add(`${p}/`); };
    const imports = importsOf(text); let prose = text;
    for (const im of imports) if (!im.typeOnly && im.from.startsWith(".")) add(posix.normalize(posix.join(here, im.from)));
    // What a type-only import names is not a path the file uses at run time.
    for (const im of imports) if (im.typeOnly && !imports.some((o) => !o.typeOnly && o.from === im.from)) prose = prose.replaceAll(`"${im.from}"`, '""').replaceAll(`'${im.from}'`, "''");
    // Paths in the text: from the repository root ("scripts/swebench/run.mjs") or from the file's own folder
    // ("../fixtures/adapt"). A folder directly in the root does not count: the test projects the tests write have a
    // "../test" and a "factory/" of their own, and naming all of src/ or test/ says nothing.
    // Inside src/ only imports count: a module reaches the shipped folders through ROOT (scripts/affected.json covers them),
    // and a path in its text is a project's file ("factory/plan.json") or a pointer for the reader (src/core/rules.ts).
    if (f.startsWith("src/")) { out.set(f, to); continue; }
    for (const m of prose.matchAll(/[\w.@-]+(?:\/[\w.@-]+)+/g)) {
      const p = m[0].replace(/\/+$/, "");
      if (!p.startsWith(".")) add(posix.normalize(p));
      add(posix.normalize(posix.join(here, p)));
    }
    out.set(f, to);
  }
  return out;
}

/**
 * What a change has to run. `changes` are `{ path, status }` with git's letters (A added, M modified, D removed).
 * Gives `{ full, tests: { unit, e2e }, docs, why, notes }`: `full` is the reason everything runs (or ""), `why` maps a test
 * to the changed files that reach it, `notes` says what was left out and for which reason.
 */
export function affected(rules, files, read, changes) {
  const names = namesOf(files, read);
  const tests = files.filter((f) => suiteOf(rules, f));
  const all = () => Object.fromEntries(Object.keys(rules.suites).map((s) => [s, tests.filter((t) => suiteOf(rules, t) === s).sort()]));
  const texts = new Map(); const textOf = (f) => { if (!texts.has(f)) texts.set(f, read(f)); return texts.get(f); };
  const notes = []; const why = {}; let docs = false; const fulls = [];

  // Who names a file: directly, or through a folder it is in.
  const users = new Map();
  for (const [f, to] of names) for (const t of to) { if (!users.has(t)) users.set(t, new Set()); users.get(t).add(f); }
  const usersOf = (p) => {
    const out = new Set(users.get(p) || []);
    for (let d = posix.dirname(p); d !== "."; d = posix.dirname(d)) for (const u of users.get(`${d}/`) || []) out.add(u);
    return out;
  };
  /** Every file that reaches one of `starts` over names, the starts included. */
  const reach = (starts) => {
    const seen = new Set(starts); const todo = [...starts];
    while (todo.length) for (const u of usersOf(todo.pop())) if (!seen.has(u)) { seen.add(u); todo.push(u); }
    return seen;
  };
  const pick = (path, starts) => {
    const hit = [...reach(starts)].filter((f) => suiteOf(rules, f));
    for (const t of hit) (why[t] ||= []).push(path);
    return hit.length;
  };

  for (const { path, status } of changes) {
    const reason = Object.entries(rules.everything).find(([e]) => under(e, path));
    if (reason) { fulls.push(`${path} changed: ${reason[1]}`); continue; }
    if (rules.docs.some((e) => under(e, path))) { docs = true; notes.push(`${path}: documentation, checked by the docs build`); continue; }
    if (rules.text.some((e) => under(e, path))) { notes.push(`${path}: text, checked by lint`); continue; }
    if (status === "D") {
      if (suiteOf(rules, path)) { notes.push(`${path}: a removed test, nothing to run`); continue; }
      fulls.push(`${path} was removed: a file that still names it would only fail in a test that this change does not point to`); continue;
    }
    const n = namedEntry(rules, path);
    if (n) {
      // A new entry changes what the harness lists; inside a known entry, whoever writes its name uses it.
      const added = new Set(changes.filter((c) => c.status === "A").map((c) => c.path));
      if (n.inside && files.filter((f) => f.startsWith(`${n.entry}/`)).every((f) => added.has(f))) { fulls.push(`${path}: ${n.entry} is new, and the harness lists the entries of ${n.folder}`); continue; }
      const word = new RegExp(`(?<![\\w-])${escape(n.name)}(?![\\w-])`);
      const namers = [...names.keys()].filter((f) => !f.startsWith(`${n.entry}/`) && word.test(textOf(f)));
      if (!pick(path, [path, ...namers])) fulls.push(`${path}: no test writes the name "${n.name}", so nothing shows who uses it`);
      continue;
    }
    if (pick(path, [path])) continue;
    if (rules.untested.folders.some((e) => under(e, path))) { notes.push(`${path}: no test names it (tooling without a test)`); continue; }
    fulls.push(`${path}: no test names it, so nothing shows who uses it`);
  }

  if (fulls.length) return { full: fulls.join("\n"), tests: all(), docs: true, why: {}, notes };
  const picked = Object.fromEntries(Object.keys(rules.suites).map((s) => [s, Object.keys(why).filter((t) => suiteOf(rules, t) === s).sort()]));
  for (const t of Object.keys(why)) why[t] = [...new Set(why[t])].sort();
  return { full: "", tests: picked, docs, why, notes };
}

/** What changed since the commit where this work left `base`: commits, what is not committed yet, and new files. */
export function changesSince(root, base) {
  const git = (...a) => execFileSync("git", a, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const from = git("merge-base", base, "HEAD").trim();
  const out = new Map();
  for (const line of git("diff", "--name-status", "--no-renames", from).split("\n")) { const [status, path] = line.split("\t"); if (path) out.set(path, status); }
  for (const path of git("ls-files", "--others", "--exclude-standard").split("\n")) if (path) out.set(path, "A");
  return { from, changes: [...out].map(([path, status]) => ({ path, status })).sort((a, b) => a.path.localeCompare(b.path)) };
}

/** The answer for the repository at `root`, for its change since `base`. */
export function affectedIn(root, base) {
  const rules = JSON.parse(readFileSync(join(root, "scripts/affected.json"), "utf8"));
  const { from, changes } = changesSince(root, base);
  const files = repoFiles(root);
  return { base, from, changes, ...affected(rules, files, (f) => readFileSync(join(root, f), "utf8"), changes) };
}

/** The answer as text a person reads before the tests start. */
export function report(a, total) {
  const n = a.tests.unit.length + a.tests.e2e.length;
  const lines = [`Changed since ${a.base} (${a.from.slice(0, 7)}): ${a.changes.length} file${a.changes.length === 1 ? "" : "s"}`];
  if (a.full) lines.push("Everything runs, because:", ...a.full.split("\n").map((l) => `- ${l}`));
  else {
    lines.push(`Affected: ${n} of ${total} test files (${a.tests.unit.length} unit and harness, ${a.tests.e2e.length} end to end)${a.docs ? ", and the docs build" : ""}`);
    for (const t of [...a.tests.unit, ...a.tests.e2e]) lines.push(`- ${t}  ← ${a.why[t].slice(0, 3).join(", ")}${a.why[t].length > 3 ? ` and ${a.why[t].length - 3} more` : ""}`);
  }
  if (a.notes.length) lines.push("Without a test of their own:", ...a.notes.map((l) => `- ${l}`));
  return lines.join("\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2); const at = args.indexOf("--base");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const a = affectedIn(root, at >= 0 ? args[at + 1] : "origin/main");
  if (args.includes("--json")) console.log(JSON.stringify(a, null, 2));
  else { const rules = JSON.parse(readFileSync(join(root, "scripts/affected.json"), "utf8")); console.log(report(a, repoFiles(root).filter((f) => suiteOf(rules, f)).length)); }
}
