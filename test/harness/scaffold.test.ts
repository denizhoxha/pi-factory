// #135: an empty project gets its starting files from the plan's bundle. The harness writes and proves them before the
// first milestone, as the first commit of the run; a scaffold that fails its own check stops the run and leaves nothing.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { approveAndRun, makeProject, plan } from "./setup.ts";
import { events, loadHarness, openWindow, useFakeWorker } from "./fake-pi.ts";

const DONE = [{ match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" }, { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" }];
const bundle = (prove: string[]) => ({ "tools/bundle/sk/bundle.json": JSON.stringify({ id: "sk", version: "1.0.0", title: "Skeleton", layers: { core: "src/core/**", shell: "src/shell/**" },
  scaffold: { dir: "s", vars: { name: "the product's name" }, prove } }), "tools/bundle/sk/s/src/core/{{name}}.js": "export const name = '{{name}}';\n" });
const git = (dir: string, ...a: string[]) => execFileSync("git", a, { cwd: dir, stdio: "pipe" }).toString();

test("an empty project: the scaffold is written and proven before the first milestone, and is the run's first commit", { timeout: 120_000 }, async () => {
  const dir = makeProject(plan({ bundles: ["sk@1.0.0"], scaffold: { name: "orders" } }), bundle(["test -f src/core/orders.js"]));
  git(dir, "init", "-q"); git(dir, "add", "-A"); git(dir, "-c", "user.email=a@b.c", "-c", "user.name=t", "commit", "-qm", "plan");
  useFakeWorker(DONE, dir); const f = await loadHarness();
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  const win = await openWindow(f, dir);
  try {
  assert.deepEqual(win.state().scaffold, { done: false, bundles: ["sk@1.0.0"], files: ["src/core/orders.js", "src/core/README.md", "src/shell/README.md"], kept: [], checks: [], layers: ["core", "shell"] });
  await f.factory("run", f.ctx(dir));
  const [e] = events(dir, "scaffold");
  assert.deepEqual([e.ok, e.files, e.kept, e.summary], [true, 3, 0, "3 starting files of sk@1.0.0, 2 checks green"], f.notes.at(-1)?.text);
  assert.deepEqual(e.checks, [{ name: "lint src/core/orders.js", ok: true }, { name: "test -f src/core/orders.js", ok: true }]);
  assert.equal(readFileSync(join(dir, "src/core/orders.js"), "utf8"), "export const name = 'orders';\n");
  assert.equal(events(dir, "gate").at(-1).pass, true, "the milestone was built after it");
  const log = git(dir, "log", "--format=%s", "--reverse").trim().split("\n");
  assert.ok(log.indexOf("factory: scaffold of sk@1.0.0") > 0 && log.indexOf("factory: scaffold of sk@1.0.0") < log.findIndex((l) => /M1: /.test(l)), log.join(" | "));
  const sha = git(dir, "log", "--format=%H", "--grep=factory: scaffold of").trim();
  assert.deepEqual(git(dir, "show", "--name-only", "--format=", sha).trim().split("\n").filter((x) => !x.startsWith("factory/")).sort(), ["src/core/README.md", "src/core/orders.js", "src/shell/README.md"]);
  await f.factory("ui", win.ctx); assert.equal(win.state().scaffold.done, true);
  // A second run scaffolds nothing.
  await f.factory("run", f.ctx(dir));
  assert.equal(events(dir, "scaffold").length, 1);
  } finally { win.close(); }
});

test("a scaffold that fails its own check stops the run before any worker, with the failing output, and leaves the folder empty", { timeout: 120_000 }, async () => {
  const dir = makeProject(plan({ bundles: ["sk@1.0.0"], scaffold: { name: "orders" } }), bundle(["echo the product does not start; exit 1"]));
  useFakeWorker(DONE, dir); const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.match(f.notes.at(-1)!.text, /The scaffold of sk@1\.0\.0 did not pass its own check "echo the product does not start; exit 1", so the bundle is broken, not the project\. Nothing of it was kept\.\nthe product does not start/);
  assert.equal(events(dir, "scaffold")[0].ok, false);
  assert.equal(existsSync(join(dir, "src")), false);
  assert.equal(events(dir, "worker").length, 0);
});

test("a folder with a source file: the plan check says why there is no scaffold", async () => {
  const { validatePlan } = await import("../../src/planning/planning.ts");
  const dir = makeProject(plan({ bundles: ["sk@1.0.0"], scaffold: { name: "orders" } }), { ...bundle([]), "main.js": "export {};\n" });
  assert.ok((await validatePlan(dir)).includes('"scaffold" is set, but the folder already holds product files (main.js). A scaffold is only written into an empty project, so nothing would be written: remove "scaffold" from the plan'));
});
