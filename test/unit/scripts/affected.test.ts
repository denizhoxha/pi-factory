// Which tests a change has to run (issue #249): scripts/affected.mjs picks them from what files name, scripts/affected.json holds the rest.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { REPO, project, write } from "../../helpers.ts";
// @ts-ignore: a plain script without types
import { affected, affectedIn, changesSince, namedEntry, namesOf, report, under } from "../../../scripts/affected.mjs";
// @ts-ignore: a plain script without types
import { repoFiles } from "../../../scripts/check-layout.mjs";

const RULES = {
  suites: { unit: ["test/unit/", "test/harness/"], e2e: ["test/e2e/"] },
  everything: { "package.json": "every test runs with it", "stages/": "read by name at run time", "bundles/base/": "every project gets it" },
  named: { folders: ["bundles/", "scripts/locks/"] },
  docs: ["docs/"], text: ["*.md", "LICENSE"], untested: { folders: ["scripts/"] },
};
const TREE: Record<string, string> = {
  "package.json": "{}", "README.md": "", "docs/index.html": "", "stages/worker.md": "",
  "src/index.ts": 'import { a } from "./core/a.ts";\nimport { run } from "./run/run.ts";',
  "src/core/a.ts": "export const a = 1;", "src/core/b.ts": "export const b = 1;",
  "src/run/run.ts": 'import { b } from "../core/b.ts";\nimport type { A } from "../core/a.ts";',
  "src/lost.ts": "",
  "test/helpers.ts": "", "test/harness/fake.ts": 'export const load = () => import("../../src/index.ts");',
  "test/unit/core/a.test.ts": 'import { a } from "../../../src/core/a.ts";',
  "test/unit/core/b.test.ts": 'import { b } from "../../../src/core/b.ts";\nimport { h } from "../../helpers.ts";',
  "test/unit/run/run.test.ts": 'import { run } from "../../../src/run/run.ts";',
  "test/unit/scripts/tool.test.ts": 'const TOOL = join(REPO, "scripts/tool/run.mjs"); const DATA = join(here, "../../fixtures/data"); const P = project({ "../test/x": "", "factory/plan.json": "" });',
  "test/harness/whole.test.ts": 'import { load } from "./fake.ts";',
  "test/e2e/go.test.ts": 'import { load } from "../harness/fake.ts";\n// installs the bundle go-service with tools from bundle-tools',
  "test/fixtures/data/one.json": "{}", "test/fixtures/alone.txt": "",
  "factory/plan.json": "{}",
  "scripts/tool/run.mjs": 'import { lib } from "./lib.mjs";', "scripts/tool/lib.mjs": "", "scripts/shots.mjs": "",
  "scripts/locks/go-service.json": "{}", "scripts/locks/py.txt": "",
  "bundles/go-service/bundle.json": "{}", "bundles/go-service/arch.mjs": "", "bundles/py/bundle.json": "{}", "bundles/base/lint.mjs": "",
};
const pick = (changes: Record<string, string>, tree = TREE) => affected(RULES, Object.keys(tree), (f: string) => tree[f], Object.entries(changes).map(([path, status]) => ({ path, status })));
const tests = (changes: Record<string, string>, tree = TREE) => { const a = pick(changes, tree); assert.equal(a.full, "", a.full); return [...a.tests.unit, ...a.tests.e2e]; };

test("a file depends on what it names: imports, and paths of repository files and folders in its text", () => {
  const n = namesOf(Object.keys(TREE), (f: string) => TREE[f]);
  assert.deepEqual([...n.get("src/index.ts")], ["src/core/a.ts", "src/run/run.ts"]);
  assert.deepEqual([...n.get("src/run/run.ts")], ["src/core/b.ts"], "a type-only import is gone at run time");
  assert.deepEqual([...n.get("test/harness/fake.ts")], ["src/index.ts"], "a dynamic import counts");
  assert.deepEqual([...n.get("test/unit/scripts/tool.test.ts")].sort(), ["factory/plan.json", "scripts/tool/run.mjs", "test/fixtures/data/"],
    "a path from the root, a folder from the file's own place; not test/ as a whole, which a test project's ../test would mean");
  assert.equal(n.has("README.md"), false, "only code names things");
});

test("a source module runs the unit tests that import it and every test that starts the whole extension", () => {
  assert.deepEqual(tests({ "src/core/a.ts": "M" }), ["test/harness/whole.test.ts", "test/unit/core/a.test.ts", "test/e2e/go.test.ts"]);
  assert.deepEqual(tests({ "src/core/b.ts": "M" }), ["test/harness/whole.test.ts", "test/unit/core/b.test.ts", "test/unit/run/run.test.ts", "test/e2e/go.test.ts"], "through run.ts too");
  const a = pick({ "src/core/b.ts": "M", "src/run/run.ts": "M" });
  assert.deepEqual(a.why["test/unit/run/run.test.ts"], ["src/core/b.ts", "src/run/run.ts"], "each test says which changed files reach it");
  assert.deepEqual(a.why["test/unit/core/b.test.ts"], ["src/core/b.ts"]);
});

test("a test, a helper, a fixture and a script run the tests that name them", () => {
  assert.deepEqual(tests({ "test/unit/core/a.test.ts": "M" }), ["test/unit/core/a.test.ts"]);
  assert.deepEqual(tests({ "test/unit/core/new.test.ts": "A" }, { ...TREE, "test/unit/core/new.test.ts": "" }), ["test/unit/core/new.test.ts"]);
  assert.deepEqual(tests({ "test/helpers.ts": "M" }), ["test/unit/core/b.test.ts"]);
  assert.deepEqual(tests({ "test/harness/fake.ts": "M" }), ["test/harness/whole.test.ts", "test/e2e/go.test.ts"]);
  assert.deepEqual(tests({ "test/fixtures/data/one.json": "M" }), ["test/unit/scripts/tool.test.ts"], "through the folder the test names");
  assert.deepEqual(tests({ "scripts/tool/lib.mjs": "M" }), ["test/unit/scripts/tool.test.ts"], "the test starts run.mjs, which imports lib.mjs");
  assert.deepEqual(tests({ "factory/plan.json": "M" }), ["test/unit/scripts/tool.test.ts"]);
});

test("docs, text and tooling without a test run no test, and say so", () => {
  const a = pick({ "docs/index.html": "M", "README.md": "M", "scripts/shots.mjs": "M", "test/unit/core/gone.test.ts": "D" });
  assert.deepEqual([a.full, a.tests, a.docs], ["", { unit: [], e2e: [] }, true]);
  assert.deepEqual(a.notes, ["docs/index.html: documentation, checked by the docs build", "README.md: text, checked by lint",
    "scripts/shots.mjs: no test names it (tooling without a test)", "test/unit/core/gone.test.ts: a removed test, nothing to run"]);
  assert.equal(pick({ "README.md": "M" }).docs, false);
});

test("everything runs for what all tests hang on, for a removed file, and when nothing shows who uses a file", () => {
  const all = { unit: ["test/harness/whole.test.ts", "test/unit/core/a.test.ts", "test/unit/core/b.test.ts", "test/unit/run/run.test.ts", "test/unit/scripts/tool.test.ts"], e2e: ["test/e2e/go.test.ts"] };
  const a = pick({ "package.json": "M", "src/core/a.ts": "M" });
  assert.deepEqual([a.full, a.tests, a.docs], ["package.json changed: every test runs with it", all, true]);
  assert.equal(pick({ "stages/worker.md": "M" }).full, "stages/worker.md changed: read by name at run time");
  assert.equal(pick({ "bundles/base/lint.mjs": "M" }).full, "bundles/base/lint.mjs changed: every project gets it");
  assert.match(pick({ "src/core/old.ts": "D" }).full, /^src\/core\/old\.ts was removed: a file that still names it would only fail in a test that this change does not point to$/);
  assert.equal(pick({ "test/fixtures/alone.txt": "M" }).full, "test/fixtures/alone.txt: no test names it, so nothing shows who uses it");
  assert.equal(pick({ "src/lost.ts": "M", "docs/index.html": "M" }).full, "src/lost.ts: no test names it, so nothing shows who uses it");
});

test("a bundle, a flow pack or a lock file reaches the tests through whoever writes its name", () => {
  assert.deepEqual(namedEntry(RULES, "bundles/go-service/scaffold/main.go"), { folder: "bundles/", name: "go-service", entry: "bundles/go-service", inside: true });
  assert.deepEqual(namedEntry(RULES, "scripts/locks/go-service.json"), { folder: "scripts/locks/", name: "go-service", entry: "scripts/locks/go-service.json", inside: false });
  assert.equal(namedEntry(RULES, "src/core/a.ts"), null);
  assert.deepEqual(tests({ "bundles/go-service/arch.mjs": "M" }), ["test/e2e/go.test.ts"]);
  assert.deepEqual(tests({ "bundles/go-service/new.mjs": "A" }, { ...TREE, "bundles/go-service/new.mjs": "" }), ["test/e2e/go.test.ts"], "a new file in a known bundle");
  assert.deepEqual(tests({ "scripts/locks/go-service.json": "M" }), ["test/e2e/go.test.ts"]);
  // The name is a word: "go-service-old" or "mygo-service" is another bundle.
  assert.equal(pick({ "bundles/go-service/arch.mjs": "M" }, { ...TREE, "test/e2e/go.test.ts": "// go-service-old, mygo-service" }).full, 'bundles/go-service/arch.mjs: no test writes the name "go-service", so nothing shows who uses it');
  assert.equal(pick({ "bundles/py/bundle.json": "M" }).full, 'bundles/py/bundle.json: no test writes the name "py", so nothing shows who uses it');
  // A source module that names the bundle carries it to every test that loads the module.
  assert.deepEqual(tests({ "bundles/py/bundle.json": "M" }, { ...TREE, "src/core/a.ts": 'export const DEFAULT = "py";' }), ["test/harness/whole.test.ts", "test/unit/core/a.test.ts", "test/e2e/go.test.ts"]);
  const fresh = { ...TREE, "bundles/rust/bundle.json": "{}", "bundles/rust/lint.mjs": "", "test/e2e/go.test.ts": "// rust" };
  assert.equal(pick({ "bundles/rust/bundle.json": "A", "bundles/rust/lint.mjs": "A" }, fresh).full,
    "bundles/rust/bundle.json: bundles/rust is new, and the harness lists the entries of bundles/\nbundles/rust/lint.mjs: bundles/rust is new, and the harness lists the entries of bundles/");
});

test("entries of the rules: a folder, a kind of file in the root, a file", () => {
  assert.deepEqual([under("docs/", "docs/a/b.html"), under("docs/", "docs.md"), under("*.md", "README.md"), under("*.md", "docs/README.md"), under("LICENSE", "LICENSE"), under("LICENSE", "x/LICENSE")], [true, false, true, false, true, false]);
});

test("the report names each test with the changed files that reach it", () => {
  const a = { ...pick({ "src/core/b.ts": "M", "README.md": "M" }), base: "origin/main", from: "0123456789abcdef", changes: [{}, {}] };
  assert.equal(report(a, 6), [
    "Changed since origin/main (0123456): 2 files",
    "Affected: 4 of 6 test files (3 unit and harness, 1 end to end)",
    "- test/harness/whole.test.ts  ← src/core/b.ts", "- test/unit/core/b.test.ts  ← src/core/b.ts", "- test/unit/run/run.test.ts  ← src/core/b.ts", "- test/e2e/go.test.ts  ← src/core/b.ts",
    "Without a test of their own:", "- README.md: text, checked by lint"].join("\n"));
  const full = { ...pick({ "package.json": "M" }), base: "main", from: "abcdef0123", changes: [{}] };
  assert.equal(report(full, 6), "Changed since main (abcdef0): 1 file\nEverything runs, because:\n- package.json changed: every test runs with it");
  const many = { ...pick({ "src/core/a.ts": "M" }), base: "b", from: "1234567", changes: [] };
  many.why["test/unit/core/a.test.ts"] = ["a", "b", "c", "d", "e"];
  assert.match(report({ ...many, docs: true }, 6), /and the docs build\n[^]*a\.test\.ts {2}← a, b, c and 2 more/);
});

test("in a git checkout: commits since the base, what is not committed, and new files", () => {
  const dir = project({ "scripts/affected.json": JSON.stringify(RULES), "src/core/a.ts": "export const a = 1;\n", "src/core/b.ts": "", "docs/x.html": "", "old.txt": "",
    "test/unit/core/a.test.ts": 'import { a } from "../../../src/core/a.ts";\n', "test/unit/core/b.test.ts": 'import { b } from "../../../src/core/b.ts";\n' });
  const git = (...a: string[]) => execFileSync("git", a, { cwd: dir, encoding: "utf8", stdio: "pipe", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-q", "-m", "base");
  git("checkout", "-q", "-b", "work");
  write(dir, { "src/core/a.ts": "export const a = 2;\n" }); git("commit", "-q", "-am", "a");
  // main moves on: its commits are not this work's change.
  git("checkout", "-q", "main"); write(dir, { "src/core/b.ts": "export const b = 1;\n" }); git("commit", "-q", "-am", "b"); git("checkout", "-q", "work");
  write(dir, { "docs/x.html": "new" }); rmSync(join(dir, "old.txt")); git("add", "-A");
  write(dir, { "test/unit/core/c.test.ts": "" });
  assert.deepEqual(changesSince(dir, "main").changes, [{ path: "docs/x.html", status: "M" }, { path: "old.txt", status: "D" }, { path: "src/core/a.ts", status: "M" }, { path: "test/unit/core/c.test.ts", status: "A" }]);
  git("checkout", "-q", "HEAD", "--", "old.txt");
  const a = affectedIn(dir, "main");
  assert.deepEqual([a.full, a.tests.unit, a.docs, a.base], ["", ["test/unit/core/a.test.ts", "test/unit/core/c.test.ts"], true, "main"]);
  assert.throws(() => affectedIn(dir, "no-such-branch"));
});

test("this repository: the rules name what exists, and known changes pick what they should", () => {
  const rules = JSON.parse(readFileSync(join(REPO, "scripts/affected.json"), "utf8")); const files: string[] = repoFiles(REPO);
  for (const e of [...Object.keys(rules.everything), ...rules.named.folders, ...rules.docs, ...rules.untested.folders, ...Object.values(rules.suites).flat() as string[]]) {
    assert.ok(e.endsWith("/") ? files.some((f) => f.startsWith(e)) : existsSync(join(REPO, e)), `${e} in scripts/affected.json is not in the repository`);
  }
  const read = (f: string) => readFileSync(join(REPO, f), "utf8");
  const of = (path: string) => affected(rules, files, read, [{ path, status: "M" }]);
  const total = files.filter((f) => /^test\/(unit|harness|e2e)\/.*\.test\.(ts|mjs)$/.test(f)).length;
  const unitOf = (path: string) => of(path).tests.unit.filter((t: string) => t.startsWith("test/unit/"));

  const go = of("bundles/go-service/bundle.json");
  assert.equal(go.full, ""); assert.deepEqual(go.tests.e2e, ["test/e2e/go-service.test.ts"]);
  assert.ok(go.tests.unit.includes("test/unit/project/bundles.test.ts") && go.tests.unit.length < 10, go.tests.unit.join(" "));
  // A source module: its own unit test, not the unit tests of modules that do not use it, and every harness and end-to-end test.
  const graph = of("src/plan/graph.ts");
  assert.ok(unitOf("src/plan/graph.ts").includes("test/unit/plan/graph.test.ts"));
  assert.ok(!unitOf("src/plan/graph.ts").includes("test/unit/core/regulator.test.ts") && !unitOf("src/run/autopilot.ts").includes("test/unit/plan/graph.test.ts"));
  assert.ok(graph.tests.unit.includes("test/harness/pipeline.test.ts")); assert.equal(graph.tests.e2e.length, files.filter((f) => f.startsWith("test/e2e/")).length);
  assert.ok(graph.tests.unit.length + graph.tests.e2e.length < total);
  assert.deepEqual(unitOf("scripts/swebench/lib.mjs").filter((t: string) => !/(layout|affected)\.test\.ts$/.test(t)), ["test/unit/scripts/swebench.test.ts"], "and the two tests that name the paths of this repository");
  assert.deepEqual(of("test/fixtures/fake-pi-rpc.mjs").tests.e2e, []);
  assert.deepEqual(of("docs/_src/index.html").tests, { unit: [], e2e: [] });
  for (const p of ["package.json", "stages/worker.md", "bundles/js-plain/lint.mjs", "scripts/coverage.mjs", ".github/workflows/ci.yml", "web/index.html"]) assert.ok(of(p).full, p);
  // Every source file is reached by a test: none falls through to "nothing shows who uses it".
  for (const f of files.filter((x) => x.startsWith("src/") && x.endsWith(".ts") && !x.endsWith(".d.ts"))) assert.equal(of(f).full, "", f);
});

test("the command line prints the answer, as text and as JSON", () => {
  const r = spawnSync(process.execPath, [join(REPO, "scripts/affected.mjs"), "--base", "HEAD", "--json"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const a = JSON.parse(r.stdout); assert.deepEqual([a.base, typeof a.full, Array.isArray(a.tests.unit)], ["HEAD", "string", true]);
  assert.match(spawnSync(process.execPath, [join(REPO, "scripts/affected.mjs"), "--base", "HEAD"], { encoding: "utf8" }).stdout, /^Changed since HEAD \([0-9a-f]{7}\): \d+ files?\n/);
});
