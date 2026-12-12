// #134: a new product in Go or TypeScript. Its tests are listed in factory/tests.json with the command that runs one, the
// tests stage checks that they fail first, the gates command runs the list, and the test check builds a reference, runs
// the tests on it with that runner and plants bugs in its .go or .ts code. A planted bug that does not compile is not counted.
// Run: npm test   (the Go test is skipped where no Go toolchain is installed)
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { project, write } from "../helpers.ts";
import { events, loadHarness, useFakeWorker } from "./fake-pi.ts";
import { testsCommands } from "../../src/project/brownfield.ts";

const exec = async (cmd: string, cwd: string) => { try { return { code: 0, out: execFileSync("bash", ["-c", cmd], { cwd, stdio: "pipe" }).toString() }; } catch (e: any) { return { code: e.status ?? 1, out: String(e.stdout || "") + String(e.stderr || "") }; } };
const tc = (dir: string) => JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).testcheck;
const planning = (stage: string) => JSON.stringify({ active: true, idea: "clamp", mode: "new", stage, problems: [] });

test("a new Go product: the listed test fails first, the gates run it with go test, the test check plants bugs in .go and counts only the ones that compile", { timeout: 300_000 }, async (t) => {
  try { execFileSync("go", ["version"], { stdio: "pipe" }); } catch { return t.skip("go is not installed"); }
  const GOTEST = '// [R1] [R2]\npackage m1_test\n\nimport (\n\t"testing"\n\n\t"clamp/internal/calc"\n)\n\nfunc TestClamp(t *testing.T) {\n\tt.Run("[R1] raises -1 to 0", func(t *testing.T) {\n\t\tif got := calc.Clamp(-1); got != 0 {\n\t\t\tt.Fatalf("FAIL internal/calc/calc.go: [R1] got %d", got)\n\t\t}\n\t})\n\tt.Run("[R2] keeps 5 and names it", func(t *testing.T) {\n\t\tif got := calc.Clamp(5); got != 5 {\n\t\t\tt.Fatalf("FAIL internal/calc/calc.go: [R2] got %d", got)\n\t\t}\n\t\tif got := calc.Name(5); got != "n5" {\n\t\t\tt.Fatalf("FAIL internal/calc/calc.go: [R2] got %s", got)\n\t\t}\n\t})\n}\n';
  const dir = project({ "factory/CONTRACT.md": "# Contract: clamp\n\n## Requirements\n- R1. Clamp(-1) returns 0\n- R2. Clamp(5) returns 5, and Name(5) returns \"n5\"\n",
    "factory/tests.json": JSON.stringify({ run: "go test -count=1 ./$(dirname {file})", acceptance: ["factory/acceptance/m1/clamp_test.go"] }),
    "factory/acceptance/m1/clamp_test.go": GOTEST, "factory/planning.json": planning("testcheck") });
  const { checkStage, testFiles } = await import("../../src/planning/planning.ts");
  assert.deepEqual(testFiles(dir), ["factory/acceptance/m1/clamp_test.go"]);
  assert.deepEqual(await checkStage(dir, "tests", exec), [], "it is listed, names R1 and R2, and fails while nothing is built");
  // The reference: a module, and code where one planted bug (+ → - between strings) cannot compile.
  const CALC = 'package calc\n\nimport "strconv"\n\n// Clamp raises x to 0.\nfunc Clamp(x int) int {\n\tif x < 0 {\n\t\treturn 0\n\t}\n\treturn x\n}\n\n// Name names a number.\nfunc Name(x int) string {\n\treturn "n" + strconv.Itoa(x)\n}\n';
  useFakeWorker([{ match: "^You are writing a reference implementation", write: { "go.mod": "module clamp\n\ngo 1.21\n", "internal/calc/calc.go": CALC }, text: "DONE" }], join(dir, "..", "scratch-go"));
  const f = await loadHarness(); const c = f.ctx(dir, { hasUI: true });
  await f.factory("testcheck", c);
  const r = tc(dir);
  assert.deepEqual(r.failing, [], JSON.stringify(r).slice(0, 600));
  assert.equal(r.reach, "all", "Node's coverage cannot see Go: every line of the reference's code is a candidate");
  // x < 0 → x >= 0 and return 0 → return 1 are caught; x < 0 → x < 1 changes nothing for whole numbers; "n" + … → "n" - … does not compile and is not counted.
  assert.deepEqual([r.mutants, r.killed, r.survivors.length], [3, 2, 1], JSON.stringify(r).slice(0, 900));
  assert.match(r.survivors[0], /^internal\/calc\/calc\.go:7 n → n\+1/);
  // The gates command of the plan's starter runs the list with its runner.
  write(dir, { "go.mod": "module clamp\n\ngo 1.21\n", "internal/calc/calc.go": CALC });
  assert.equal((await exec(testsCommands(dir).gates.run, dir)).out.trim(), "factory/acceptance/m1/clamp_test.go: pass");
});

test("a new TypeScript product: the listed test runs with node's type stripping, and bugs are planted in .ts", { timeout: 200_000 }, async () => {
  const TSTEST = '// [R1]\nimport assert from "node:assert/strict";\nlet bad = 0;\ntry {\n  const { clamp } = await import("../../src/calc.ts");\n  for (const [name, ok] of [["[R1] keeps 5", clamp(5) === 5], ["[R1] raises -1 to 0", clamp(-1) === 0]] as [string, boolean][]) { console.log((ok ? "PASS " : "FAIL src/calc.ts: ") + name); if (!ok) bad++; }\n} catch (e) { console.log("FAIL src/calc.ts: [R1] " + String(e).slice(0, 80)); bad++; }\nassert.equal(typeof bad, "number");\nprocess.exit(bad ? 1 : 0);\n';
  const dir = project({ "factory/CONTRACT.md": "# Contract: clamp\n\n## Requirements\n- R1. clamp(-1) returns 0\n",
    "factory/tests.json": JSON.stringify({ run: "node --experimental-strip-types {file}", acceptance: ["factory/acceptance/m1-clamp.test.ts"] }),
    "factory/acceptance/m1-clamp.test.ts": TSTEST, "factory/planning.json": planning("testcheck") });
  const { checkStage } = await import("../../src/planning/planning.ts");
  assert.deepEqual(await checkStage(dir, "tests", exec), []);
  useFakeWorker([{ match: "^You are writing a reference implementation", write: { "src/calc.ts": "export type Low = number;\nexport const clamp = (x: number, low: Low = 0): number => (x < low ? low : x);\n" }, text: "DONE" }], join(dir, "..", "scratch-ts"));
  const f = await loadHarness(); const c = f.ctx(dir, { hasUI: true });
  await f.factory("testcheck", c);
  const r = tc(dir);
  assert.deepEqual(r.failing, [], JSON.stringify(r).slice(0, 600));
  assert.deepEqual([r.reach, r.mutants, r.killed], ["all", 2, 2], JSON.stringify(r).slice(0, 900));
  assert.equal(events(dir, "testcheck").at(-1).ok, true);
});

// #134 B: dependencies without the network. A bundle says how they are fetched and which variables keep later commands
// offline; the harness fetches once at the start of a run, only from an approved manifest, and then sets the variables.
test("#134 B: the harness fetches dependencies once from the approved manifest, then the run's commands are offline; a failed fetch stops the run", { timeout: 120_000 }, async () => {
  const { approveAndRun, makeProject, plan } = await import("./setup.ts");
  const bundle = (fetch: string) => JSON.stringify({ id: "gosvc", version: "1.0.0", title: "Go service", offline: { fetch, env: { PF_TEST_PROXY: "off" }, manifests: ["go.mod", "go.sum"] } });
  // The gate passes only when the offline variable reached it; the fetch passes only when it did not.
  const p = (over: Record<string, unknown> = {}) => plan({ bundles: ["gosvc@1.0.0"], milestones: [{ id: "M1", goal: "write a and b", gate: 'test "$PF_TEST_PROXY" = off && node factory/acceptance/m1.test.mjs', steps: [{ id: "a", goal: "write a.js", files: ["a.js"] }, { id: "b", goal: "write b.js", files: ["b.js"] }] }], ...over });
  const DONE = [{ match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" }, { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" }];
  const named = { approved: [...plan().approved, "go.mod"], locked: [...plan().locked, "go.mod"] };
  delete process.env.PF_TEST_PROXY;
  try {
    // An approved manifest: fetched by the harness, without the offline variable, then the gate sees it.
    const dir = makeProject(p(named), { "tools/bundle/gosvc/bundle.json": bundle('test -z "$PF_TEST_PROXY" && echo fetched'), "go.mod": "module x\n" });
    useFakeWorker(DONE, dir); const f = await loadHarness();
    await approveAndRun(f, dir);
    assert.deepEqual(events(dir, "deps-fetched").map((e) => [e.command, e.ok, e.manifests]), [['test -z "$PF_TEST_PROXY" && echo fetched', true, ["go.mod"]]], f.notes.at(-1)?.text);
    assert.equal(events(dir, "gate").at(-1).pass, true, "the gate ran with the offline variable set");
    assert.equal(process.env.PF_TEST_PROXY, "off");

    // No manifest yet (a worker writes go.mod later): nothing is fetched, and the run is offline all the same.
    const bare = makeProject(p(), { "tools/bundle/gosvc/bundle.json": bundle("exit 9") });
    useFakeWorker(DONE, bare); const g = await loadHarness();
    await approveAndRun(g, bare);
    assert.deepEqual(events(bare, "deps-fetched").map((e) => e.skipped), ["no go.mod or go.sum yet"]);
    assert.equal(events(bare, "gate").at(-1).pass, true);

    // The fetch fails: the run does not start, and the person is told with the command's own words.
    delete process.env.PF_TEST_PROXY;   // a new pi process
    const red = makeProject(p(named), { "tools/bundle/gosvc/bundle.json": bundle("echo no route to proxy.golang.org; exit 1"), "go.mod": "module x\n" });
    useFakeWorker(DONE, red); const h = await loadHarness();
    await approveAndRun(h, red);
    assert.equal(h.notes.at(-1)!.text, "factory: cannot run. The dependencies the approved go.mod names could not be fetched (`echo no route to proxy.golang.org; exit 1`, exit 1):\nno route to proxy.golang.org");
    assert.equal(events(red, "run").length, 0);
    assert.equal(process.env.PF_TEST_PROXY, undefined, "a run that did not start leaves the person's environment as it was");
  } finally { delete process.env.PF_TEST_PROXY; }
});
