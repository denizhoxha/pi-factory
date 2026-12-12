// The repository's layout (issue #211): scripts/check-layout.mjs holds it, and this test makes `npm test` fail when it is broken.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { REPO, project, write } from "../../helpers.ts";
// @ts-ignore: a plain script without types
import { checkRepo, importsOf, layoutFaults, repoFiles, tiersOf } from "../../../scripts/check-layout.mjs";

const LAYOUT = {
  root: ["src", "test", "package.json"], srcFiles: ["index.ts"],
  tiers: [{ folders: { core: "", store: "" } }, { folders: { plan: "" } }, { folders: { run: "", window: "" } }],
  test: ["unit", "helpers.ts"], unitExtra: ["scripts"],
};
/** The faults of a made-up repository: `tree` maps a path to its source text. */
const faults = (tree: Record<string, string>): string[] => layoutFaults(LAYOUT, Object.keys(tree), (f: string) => tree[f]);
const OK = {
  "package.json": "{}", "src/index.ts": 'import { run } from "./run/run.ts";\nimport { a } from "./core/a.ts";',
  "src/core/a.ts": 'import { join } from "node:path";\nimport { b } from "./b.ts";', "src/core/b.ts": "",
  "src/plan/p.ts": 'import { a } from "../core/a.ts";', "src/run/run.ts": 'import { p } from "../plan/p.ts";\nimport type { Plan } from "../index.ts";',
  "test/helpers.ts": "", "test/unit/core/a.test.ts": "", "test/unit/scripts/x.test.ts": "",
};

test("this repository keeps its layout", () => {
  assert.deepEqual(checkRepo(REPO), []);
});

test("the check sees this repository's source files and their imports", () => {
  const files: string[] = repoFiles(REPO); const src = files.filter((f) => f.startsWith("src/"));
  assert.ok(src.length > 40, "the source files are found");
  assert.ok(src.includes("src/index.ts") && files.includes("package.json"));
  const index = importsOf(readFileSync(join(REPO, "src/index.ts"), "utf8"));
  assert.ok(index.filter((i: any) => i.from.startsWith("./")).length > 30, "the imports of src/index.ts are read");
  // The host pattern (#149): the parts of a run know the types of src/index.ts, and only the types.
  const up = importsOf(readFileSync(join(REPO, "src/run/workers.ts"), "utf8")).filter((i: any) => i.from === "../index.ts");
  assert.deepEqual(up, [{ from: "../index.ts", typeOnly: true }]);
  // Every folder of the layout exists, and every folder that exists is in the layout.
  const layout = JSON.parse(readFileSync(join(REPO, "scripts/layout.json"), "utf8"));
  assert.deepEqual([...new Set(src.filter((f) => f.split("/").length === 3).map((f) => f.split("/")[1]))].sort(), Object.keys(tiersOf(layout)).sort());
  // package.json names the extension where it is.
  assert.deepEqual(JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")).pi.extensions, ["./src/index.ts"]);
});

test("importsOf: static, re-exported, side-effect and dynamic imports; which are type-only", () => {
  const src = [
    'import { a, type B } from "./a.ts";', 'import type { C } from "./c.ts";', 'import { type D, type E } from "./d.ts";',
    "import {\n  f,\n  g,\n} from './f.ts';", 'export { h } from "./h.ts";', 'export type { I } from "./i.ts";', 'export * from "./j.ts";',
    'import k from "./k.ts";', 'import * as l from "./l.ts";', 'import "./m.ts";', '  const n = await import("./n.ts");', "const o = await import(`./o.ts`);",
    '// import { no } from "./comment.ts";', '/* import { no } from "./block.ts"; */', 'const s = "import { no } from text";',
  ].join("\n");
  assert.deepEqual(importsOf(src).map((i: any) => `${i.from}${i.typeOnly ? " type" : ""}`).sort(),
    ["./a.ts", "./c.ts type", "./d.ts type", "./f.ts", "./h.ts", "./i.ts type", "./j.ts", "./k.ts", "./l.ts", "./m.ts", "./n.ts", "./o.ts"]);
  assert.deepEqual(tiersOf(LAYOUT), { core: 0, store: 0, plan: 1, run: 2, window: 2 });
});

test("a layout in order has no faults", () => { assert.deepEqual(faults(OK), []); });

test("the root: a source file or any entry that is not on the list is refused", () => {
  assert.deepEqual(faults({ ...OK, "build.ts": "", "notes/x.md": "" }).map((f) => f.split(". ")[0]),
    ["build.ts: not allowed in the repository root", "notes: not allowed in the repository root"]);
  assert.match(faults({ ...OK, "build.ts": "" })[0], /Source belongs in src\/<folder>\/.*The root holds only: src, test, package\.json$/);
});

test("src/: only .ts files, in known folders, one level deep, with unique names", () => {
  assert.deepEqual(faults({ ...OK, "src/extra.ts": "" }), ["src/extra.ts: a source file belongs in a folder of src/ (core, store, plan, run, window). Only index.ts are in src/ itself"]);
  assert.deepEqual(faults({ ...OK, "src/misc/x.ts": "" }), ["src/misc/x.ts: src/misc/ is not a known folder (core, store, plan, run, window). A new folder needs a tier in scripts/layout.json, and a person's yes"]);
  assert.deepEqual(faults({ ...OK, "src/core/deep/x.ts": "" }), ["src/core/deep/x.ts: folders of src/ are one level deep"]);
  assert.deepEqual(faults({ ...OK, "src/core/data.json": "{}" }), ["src/core/data.json: src/ holds only .ts files"]);
  assert.deepEqual(faults({ ...OK, "src/store/a.ts": "" }), ['src/store/a.ts: has the same name as src/core/a.ts. Source files have unique names, so that "a.ts" means one file']);
});

test("imports: values only from the same folder or an earlier tier; types from anywhere", () => {
  const one = (file: string, text: string) => faults({ ...OK, [file]: text });
  const order = "Order of the tiers: core = store < plan < run = window < src/index.ts. Pass what is needed as an argument, or import only a type";
  assert.deepEqual(one("src/core/b.ts", 'import { p } from "../plan/p.ts";'), [`src/core/b.ts: imports values from src/plan/p.ts, but src/plan/ is in a later tier than src/core/. ${order}`]);
  assert.deepEqual(one("src/store/s.ts", 'import { a } from "../core/a.ts";'), [`src/store/s.ts: imports values from src/core/a.ts, but src/store/ and src/core/ are in the same tier. ${order}`]);
  assert.deepEqual(one("src/run/run.ts", 'import { start } from "../index.ts";'), [`src/run/run.ts: imports values from src/index.ts, but nothing imports values from the files of src/ itself. ${order}`]);
  assert.deepEqual(one("src/plan/p.ts", 'const m = await import("../run/run.ts");').length, 1, "a dynamic import counts");
  assert.deepEqual(one("src/core/b.ts", 'import type { P } from "../plan/p.ts";\nimport { type Q } from "../run/run.ts";'), []);
  assert.deepEqual(one("src/core/b.ts", 'import { h } from "../../test/helpers.ts";'), ["src/core/b.ts: imports ../../test/helpers.ts, which is outside src/"]);
  assert.deepEqual(one("src/core/b.ts", 'import { h } from "./gone.ts";'), ["src/core/b.ts: imports ./gone.ts, which is not a file of src/"]);
  // A file that is itself misplaced is reported once, for where it is; its imports are not judged.
  assert.equal(faults({ ...OK, "src/misc/x.ts": 'import { run } from "../run/run.ts";' }).length, 1);
  assert.equal(one("src/core/b.ts", 'import { x } from "../misc/x.ts";').length, 1);
});

test("test/: only the listed entries, and test/unit/ mirrors the folders of src/", () => {
  assert.deepEqual(faults({ ...OK, "test/tmp.ts": "" }), ["test/tmp.ts: not allowed in test/. It holds only: unit, helpers.ts"]);
  assert.deepEqual(faults({ ...OK, "test/unit/a.test.ts": "" }), ["test/unit/a.test.ts: a unit test belongs in test/unit/<folder>/, the folder of src/ it tests (core, store, plan, run, window, scripts)"]);
  assert.deepEqual(faults({ ...OK, "test/unit/misc/a.test.ts": "" }), ["test/unit/misc/a.test.ts: test/unit/misc/ matches no folder of src/ (core, store, plan, run, window, scripts)"]);
});

test("the files of a folder: with git what is tracked or new and not ignored, without git every file", () => {
  const dir = project({ "a.ts": "", "src/b.ts": "", ".cache/x": "", "node_modules/m/i.js": "" });
  assert.deepEqual(repoFiles(dir).sort(), ["a.ts", "src/b.ts"]);
  execFileSync("git", ["init", "-q"], { cwd: dir }); write(dir, { ".gitignore": "ignored/\n", "ignored/x.ts": "" });
  assert.deepEqual(repoFiles(dir).sort(), [".cache/x", ".gitignore", "a.ts", "node_modules/m/i.js", "src/b.ts"]);
});

test("the command line: exit 0 and one line for this repository", () => {
  const out = execFileSync(process.execPath, [join(REPO, "scripts/check-layout.mjs")], { encoding: "utf8" });
  assert.match(out, /^layout: the repository keeps its structure/);
});
