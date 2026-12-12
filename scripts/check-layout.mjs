#!/usr/bin/env node
// The layout of this repository, held by code (issue #211). scripts/layout.json says what may be where; this check fails when
//   - the repository root holds an entry that is not on the list (so no source file comes back to the root),
//   - a file in src/ is not a .ts file in one of the known folders, one level deep, or two source files share a name,
//   - an import in src/ goes against the tiers: a module may import values only from its own folder or from a folder in an
//     earlier tier. Type-only imports are free (they are gone at run time). Nothing in src/ imports from outside src/,
//   - test/ holds an entry that is not on the list, or test/unit/ has a folder that src/ does not have, or a test file of its own.
// It runs in `npm run lint`, in `npm test` (test/unit/scripts/layout.test.ts) and so in CI.
//   node scripts/check-layout.mjs          check this repository
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The imports of a TypeScript source: `{ from, typeOnly }` for every static import, re-export and dynamic import().
 * An import is type-only when it says `import type` / `export type`, or when every name in its braces is marked `type`.
 */
export function importsOf(source) {
  const out = [];
  const text = source.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/^\s*\/\/.*$/gm, "");
  for (const m of text.matchAll(/^[ \t]*(?:import|export)\b([^;"'`]*?)\bfrom\s*["']([^"']+)["']/gm)) {
    const clause = m[1].trim();
    const braces = /^\{([\s\S]*)\}$/.exec(clause);
    const names = braces ? braces[1].split(",").map((n) => n.trim()).filter(Boolean) : [];
    out.push({ from: m[2], typeOnly: /^type\b/.test(clause) || (names.length > 0 && names.every((n) => /^type\s/.test(n))) });
  }
  for (const m of text.matchAll(/^[ \t]*import\s*["']([^"']+)["']/gm)) out.push({ from: m[1], typeOnly: false });
  for (const m of text.matchAll(/\bimport\(\s*["'`]([^"'`]+)["'`]\s*\)/g)) out.push({ from: m[1], typeOnly: false });
  return out;
}

/** The tier of every folder: `{ core: 0, plan: 1, … }`. */
export const tiersOf = (layout) => Object.fromEntries(layout.tiers.flatMap((t, i) => Object.keys(t.folders).map((f) => [f, i])));

/**
 * What is wrong with the layout, one line each; none when it is in order. `files` are the repository's files as paths
 * from its root (what git tracks, plus what is new and not ignored), `read(path)` gives a source file's text.
 */
export function layoutFaults(layout, files, read) {
  const faults = []; const tier = tiersOf(layout); const folders = Object.keys(tier);
  const top = (f) => f.split("/")[0];

  for (const e of [...new Set(files.map(top))].sort()) {
    if (!layout.root.includes(e)) faults.push(`${e}: not allowed in the repository root. Source belongs in src/<folder>/, tooling in scripts/, tests in test/. The root holds only: ${layout.root.join(", ")}`);
  }

  const src = files.filter((f) => f.startsWith("src/")).sort(); const seen = new Map();
  for (const f of src) {
    const parts = f.split("/").slice(1); const name = parts.at(-1);
    if (!name.endsWith(".ts")) { faults.push(`${f}: src/ holds only .ts files`); continue; }
    if (parts.length === 1) { if (!layout.srcFiles.includes(name)) faults.push(`${f}: a source file belongs in a folder of src/ (${folders.join(", ")}). Only ${layout.srcFiles.join(" and ")} are in src/ itself`); }
    else if (!(parts[0] in tier)) faults.push(`${f}: src/${parts[0]}/ is not a known folder (${folders.join(", ")}). A new folder needs a tier in scripts/layout.json, and a person's yes`);
    else if (parts.length > 2) faults.push(`${f}: folders of src/ are one level deep`);
    if (seen.has(name)) faults.push(`${f}: has the same name as ${seen.get(name)}. Source files have unique names, so that "${name}" means one file`);
    else seen.set(name, f);
  }

  // The tier of a source file: its folder's, and above every folder for the files of src/ itself (the extension wires everything).
  const tierOf = (f) => { const p = f.split("/"); return p.length === 2 ? layout.tiers.length : tier[p[1]]; };
  const srcSet = new Set(src);
  for (const f of src) {
    if (tierOf(f) === undefined) continue;
    for (const im of importsOf(read(f))) {
      if (!im.from.startsWith(".")) continue;
      const to = posix.normalize(posix.join(posix.dirname(f), im.from));
      if (!to.startsWith("src/")) { faults.push(`${f}: imports ${im.from}, which is outside src/`); continue; }
      if (!srcSet.has(to)) { faults.push(`${f}: imports ${im.from}, which is not a file of src/`); continue; }
      if (im.typeOnly || tierOf(to) === undefined) continue;
      const a = f.split("/"), b = to.split("/");
      if (a.length === 3 && b.length === 3 && a[1] === b[1]) continue;
      if (tierOf(to) < tierOf(f)) continue;
      const why = b.length === 2 ? "nothing imports values from the files of src/ itself" : tierOf(to) === tierOf(f) ? `src/${a[1]}/ and src/${b[1]}/ are in the same tier` : `src/${b[1]}/ is in a later tier than src/${a[1]}/`;
      faults.push(`${f}: imports values from ${to}, but ${why}. Order of the tiers: ${layout.tiers.map((t) => Object.keys(t.folders).join(" = ")).join(" < ")} < src/index.ts. Pass what is needed as an argument, or import only a type`);
    }
  }

  for (const e of [...new Set(files.filter((f) => f.startsWith("test/")).map((f) => f.split("/")[1]))].sort()) {
    if (!layout.test.includes(e)) faults.push(`test/${e}: not allowed in test/. It holds only: ${layout.test.join(", ")}`);
  }
  const unitOk = [...folders, ...layout.unitExtra];
  for (const f of files.filter((f) => f.startsWith("test/unit/")).sort()) {
    const parts = f.split("/").slice(2);
    if (parts.length === 1) faults.push(`${f}: a unit test belongs in test/unit/<folder>/, the folder of src/ it tests (${unitOk.join(", ")})`);
    else if (!unitOk.includes(parts[0])) faults.push(`${f}: test/unit/${parts[0]}/ matches no folder of src/ (${unitOk.join(", ")})`);
  }
  return faults;
}

/** The files of the repository at `root`: what git tracks and what is new and not ignored; every file when it is not a git checkout. */
export function repoFiles(root) {
  try {
    const out = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return out.split("\n").filter((f) => f && existsSync(join(root, f)));
  } catch {
    const walk = (d) => readdirSync(join(root, d), { withFileTypes: true }).flatMap((e) => {
      const p = d ? `${d}/${e.name}` : e.name;
      return [".git", "node_modules", ".cache", "coverage"].includes(e.name) ? [] : e.isDirectory() ? walk(p) : [p];
    });
    return walk("");
  }
}

/** Check the repository at `root` against its scripts/layout.json. */
export function checkRepo(root) {
  const layout = JSON.parse(readFileSync(join(root, "scripts/layout.json"), "utf8"));
  return layoutFaults(layout, repoFiles(root), (f) => readFileSync(join(root, f), "utf8"));
}

/* node:coverage disable why: the command line, run by `npm run lint` and by hand; the functions above are what the tests call */
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const faults = checkRepo(join(dirname(fileURLToPath(import.meta.url)), ".."));
  if (faults.length) { console.error(`layout: ${faults.length} problem${faults.length > 1 ? "s" : ""}\n${faults.map((f) => `- ${f}`).join("\n")}`); process.exit(1); }
  console.log("layout: the repository keeps its structure (scripts/layout.json)");
}
/* node:coverage enable */
