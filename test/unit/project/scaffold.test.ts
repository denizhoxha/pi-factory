import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BASE, BUILTIN, bundleFaults, catalog, bundleDirs, installBundles, installedBundles, manifestFaults, selfTest } from "../../../src/project/bundles.ts";
import { DERIVED_REF, SCAFFOLD_RECORD, deriveBundle, deriveFaults, layerReadme, leftovers, runScaffold, scaffoldFaults, scaffoldFiles, scaffoldPlan, scaffoldView } from "../../../src/project/scaffold.ts";
import { REPO, project } from "../../helpers.ts";

const exec = async (cmd: string, cwd: string) => { const r = spawnSync("bash", ["-c", cmd], { cwd, encoding: "utf8" }); return { code: r.status ?? 1, out: `${r.stdout}${r.stderr}` }; };
const TOOLS = join(REPO, ".cache/bundle-tools/ts-three-tier/node_modules");
const TS = "ts-three-tier@1.1.0";
/** An empty project as planning leaves it: the factory folder, the starter linter, the bundle's tools. */
function empty(plan: any, files: Record<string, string> = {}, cat = catalog()) {
  const d = project({ "factory/plan.json": JSON.stringify(plan), ...files });
  mkdirSync(join(d, "tools"), { recursive: true }); cpSync(join(BUILTIN, BASE, "lint.mjs"), join(d, "tools/lint.mjs"));
  assert.ok(existsSync(TOOLS), "run `node scripts/bundle-tools.mjs` first");
  symlinkSync(TOOLS, join(d, "node_modules"), "dir");
  deriveBundle(d, plan, cat); assert.deepEqual(installBundles(d, plan, cat), []);
  return d;
}

test("#135: a scaffold in a manifest names a folder of the bundle, the values its templates take, and nothing else", () => {
  const dir = project({ "s/a-{{name}}.txt": "{{name}} {{other}}", "bundle.json": "{}" });
  const m = (scaffold: unknown) => manifestFaults({ id: "b", version: "1.0.0", title: "B", scaffold }, dir);
  assert.deepEqual(m({ dir: "s", vars: { name: "the name", other: "another" }, prove: ["true"], probe: { file: "p.ts", target: "x", source: "{rel}" } }), []);
  assert.deepEqual(m({ dir: "s", vars: { name: "the name", other: "o" }, probe: { file: "p.py", target: "x", source: "from {dotted} import x" } }), []);
  assert.deepEqual(m({ dir: "s", vars: { name: "the name" } }), ['b: scaffold: s/a-{{name}}.txt uses {{other}}, which "vars" does not name']);
  assert.deepEqual(m({ dir: "s" }), ['b: scaffold: s/a-{{name}}.txt uses {{name}}, which "vars" does not name', 'b: scaffold: s/a-{{name}}.txt uses {{name}}, which "vars" does not name', 'b: scaffold: s/a-{{name}}.txt uses {{other}}, which "vars" does not name']);
  for (const bad of [null, {}, { dir: 7 }, { dir: "" }, { dir: "nowhere" }]) assert.deepEqual(m(bad), ['b: scaffold needs "dir", a folder of the bundle that holds the starting files'], JSON.stringify(bad));
  for (const vars of [null, [], { Name: "x" }, { name: 7 }, { name: "" }]) assert.deepEqual(m({ dir: "s", vars }), ['b: scaffold: "vars" must map a lower-case name to a sentence that says what the value is'], JSON.stringify(vars));
  for (const prove of ["x", [7], [""]]) assert.ok(m({ dir: "s", vars: { name: "n", other: "o" }, prove }).includes('b: scaffold: "prove" must be a list of commands that pass on the starting files'));
  assert.deepEqual(m({ dir: "s", vars: { name: "n", other: "o" }, prepare: "x" }), ['b: scaffold: "prepare" must be a list of commands that pass on the starting files']);
  for (const probe of [null, { file: "a/b.ts", target: "x", source: "{rel}" }, { file: "p.ts", target: 1, source: "{rel}" }, { file: "p.ts", target: "x", source: "nothing" }, { file: "p.ts", target: "x", source: 3 }, { file: 9 }])
    assert.equal(m({ dir: "s", vars: { name: "n", other: "o" }, probe }).length, 1, JSON.stringify(probe));
});

test("#135: the files of a scaffold are the templates with the plan's values, and a README in every layer folder", () => {
  const plan = { bundles: [TS], scaffold: { name: "orders" } }; const d = empty(plan);
  const [b] = installedBundles(d, plan); const files = scaffoldFiles(b, plan.scaffold);
  assert.deepEqual(files.map((f) => f.path), ["src/api/greeting.ts", "src/data/store.ts", "src/ui/main.ts", "test/scaffold.test.ts", "tsconfig.json", "src/ui/README.md", "src/api/README.md", "src/data/README.md"]);
  assert.match(files[1].text, /const names: string\[\] = \["orders"\];/);
  assert.equal(layerReadme(b.m, "ui"), "# The ui layer\n\nFiles: `src/ui/**`.\n\nIt may use: api.\nIt may not use: data.\n\nThe architecture check of the bundle ts-three-tier enforces this at every gate.\n");
  assert.match(layerReadme(b.m, "data"), /It uses no other layer\.\nIt may not use: ui, api\./);
  assert.doesNotMatch(layerReadme({ ...b.m, layers: { only: "src/**" }, allow: [] }, "only"), /may not use/);
  // A template may bring a layer's README itself, and a bundle without layers has none.
  const own = { ...b, m: { ...b.m, layers: { api: "src/api/**" } }, dir: project({ "scaffold/src/api/README.md": "mine" }) };
  assert.deepEqual(scaffoldFiles(own, {}), [{ path: "src/api/README.md", text: "mine", bundle: "ts-three-tier" }]);
  assert.deepEqual(scaffoldFiles({ ...own, m: { ...b.m, layers: undefined } }, {}).length, 1);
});

test("#135: what counts as an empty folder: the factory's own folders, dot files and the files the plan approves do not", () => {
  const d = project({ "factory/plan.json": "{}", "tools/x.mjs": "", ".gitignore": "", "package.json": "{}", "internal/a_test.go": "", "internal/deep/b.go": "", "z.txt": "" });
  assert.deepEqual(leftovers(d, { approved: ["internal/a_test.go"] }), ["internal/deep/b.go", "z.txt"]);
  assert.deepEqual(leftovers(d, null), ["internal/a_test.go", "internal/deep/b.go", "z.txt"]);
  const many = project(Object.fromEntries("abcdefgh".split("").map((n) => [`${n}/${n}.txt`, ""])));
  assert.equal(leftovers(many, {}).length, 5, "it says a few, it does not walk a whole project");
  assert.deepEqual(leftovers(project({ "factory/x": "" }), {}), []);
});

test("#135: the plan check asks for the scaffold's values in an empty folder, and says why nothing is written elsewhere", () => {
  const d = empty({ bundles: [TS] });
  assert.deepEqual(scaffoldFaults(d, { bundles: [TS] }), ['the folder is empty, so the scaffold of ts-three-tier is written before the first milestone. It needs "scaffold": { "name": "…" } in the plan (a short lower-case name of the product, like orders)']);
  assert.deepEqual(scaffoldFaults(d, { bundles: [TS], scaffold: { name: "orders" } }), []);
  assert.deepEqual(scaffoldFaults(d, { bundles: [TS], scaffold: { name: "orders", color: "red" } }), ['"scaffold" has "color", which no scaffold of the plan\'s bundles uses (they use: name)']);
  for (const bad of [null, [], "x", { name: 7 }, { name: "a b" }, { name: "$(rm)" }]) assert.deepEqual(scaffoldFaults(d, { bundles: [TS], scaffold: bad }), ['"scaffold" must map a name to a plain value (letters, digits, and . / - _), like { "name": "orders" }'], JSON.stringify(bad));
  assert.deepEqual(scaffoldFaults(d, { scaffold: { name: "x" } }), ['"scaffold" is set, but no bundle of the plan has a scaffold']);
  assert.deepEqual(scaffoldFaults(d, {}), []);
  // A change never scaffolds.
  assert.deepEqual(scaffoldFaults(d, { mode: "change", bundles: [TS], scaffold: { name: "x" } }), ['"scaffold" is for a new product in an empty folder. A change never scaffolds: remove it']);
  assert.deepEqual(scaffoldFaults(d, { mode: "change", bundles: [TS] }), []);
  // A folder with one source file: no scaffold, and the plan check says why.
  writeFileSync(join(d, "index.ts"), "export {};\n");
  assert.deepEqual(scaffoldFaults(d, { bundles: [TS], scaffold: { name: "orders" } }), ['"scaffold" is set, but the folder already holds product files (index.ts). A scaffold is only written into an empty project, so nothing would be written: remove "scaffold" from the plan']);
  assert.deepEqual(scaffoldFaults(d, { bundles: [TS] }), []);
  assert.equal(scaffoldPlan(d, { bundles: [TS], scaffold: { name: "orders" } }), null);
  assert.equal(scaffoldView(d, { bundles: [TS] }), null);
  // A bundle whose scaffold takes no value, and a value no scaffold uses.
  const ext = project({ "bare/bundle.json": JSON.stringify({ id: "bare", version: "1.0.0", title: "Bare", scaffold: { dir: "s" } }), "bare/s/README.md": "hi\n" });
  const cat = catalog(bundleDirs({ PI_FACTORY_BUNDLES: ext })); const p2 = { bundles: ["bare@1.0.0"], scaffold: { name: "x" } }; const e2 = empty(p2, {}, cat);
  assert.deepEqual(scaffoldFaults(e2, p2), ['"scaffold" has "name", which no scaffold of the plan\'s bundles uses']);
  assert.deepEqual(scaffoldView(e2, { bundles: ["bare@1.0.0"] }), { done: false, bundles: ["bare@1.0.0"], files: ["README.md"], kept: [], checks: [], layers: [] });
  assert.equal(scaffoldView(e2, p2), null, "a plan with a scaffold fault shows none");
  assert.equal(scaffoldPlan(e2, {}), null, "no bundle with a scaffold");
  assert.deepEqual(scaffoldPlan(e2, { bundles: ["bare@1.0.0"] }), { files: [{ path: "README.md", text: "hi\n", bundle: "bare" }], prepare: [], prove: [], bundles: ["bare@1.0.0"] });
});

test("#135: the scaffold step writes the files, proves them with the bundle's lint, architecture check and commands, and records it", async () => {
  const plan = { bundles: [TS], scaffold: { name: "orders" } }; const d = empty(plan, { "tsconfig.json": "{ \"mine\": true }" });
  // tsconfig.json is not a product file to the emptiness rule only when the plan approves it.
  assert.equal(scaffoldPlan(d, plan), null);
  const p = { ...plan, approved: ["tsconfig.json"] };
  assert.deepEqual(scaffoldView(d, p), { done: false, bundles: [TS], files: ["src/api/greeting.ts", "src/data/store.ts", "src/ui/main.ts", "test/scaffold.test.ts", "tsconfig.json", "src/ui/README.md", "src/api/README.md", "src/data/README.md"], kept: [], checks: [], layers: ["ui", "api", "data"] });
  writeFileSync(join(d, "tsconfig.json"), readFileSync(join(BUILTIN, "ts-three-tier/scaffold/tsconfig.json")));
  const r = await runScaffold(d, p, exec, () => "2026-12-12T00:00:00.000Z");
  assert.equal(r!.why, "", JSON.stringify(r!.record.checks));
  assert.deepEqual(r!.record.kept, ["tsconfig.json"], "a file that is there is kept");
  assert.equal(r!.record.files.length, 7);
  assert.ok(r!.record.checks.every((c) => c.ok));
  assert.deepEqual(r!.record.checks.map((c) => c.name).filter((n) => !n.startsWith("lint ")), ["architecture (ts-three-tier)", "node_modules/.bin/tsc --noEmit -p .", "node --experimental-strip-types --no-warnings --test test/scaffold.test.ts"]);
  assert.ok(r!.record.checks.some((c) => c.name === "lint src/ui/main.ts"));
  assert.match((await exec("node tools/bundle/ts-three-tier/arch.mjs", d)).out, /layers ui, api, data, no forbidden import/, "the architecture check sees every layer, not 'nothing to check'");
  assert.deepEqual(JSON.parse(readFileSync(join(d, SCAFFOLD_RECORD), "utf8")), r!.record);
  // Done once: the next run writes nothing, the plan check has nothing to say, and the window shows what was written.
  assert.equal(await runScaffold(d, p, exec), null);
  assert.deepEqual(scaffoldFaults(d, p), []);
  assert.equal(scaffoldView(d, p)!.done, true);
  assert.equal(await runScaffold(d, { ...p, mode: "change" }, exec), null);
  assert.equal(scaffoldPlan(d, null), null);
});

test("#135: a scaffold that fails its own check is taken back, and the run is told that the bundle is broken", async () => {
  const ext = project({ "broken/bundle.json": JSON.stringify({ id: "broken", version: "1.0.0", title: "Broken", scaffold: { dir: "s", prove: ["echo the product does not start; exit 3"] },
    e2e: { run: "node {spec}" } }), "broken/s/app/main.js": "export {};\n", "broken/s/factory/acceptance/e2e/m0-smoke.e2e.mjs": "process.exit(0);\n", "broken/s/top.js": "export {};\n" });
  const cat = catalog(bundleDirs({ PI_FACTORY_BUNDLES: ext })); const plan = { bundles: ["broken@1.0.0"], milestones: [] }; const d = empty(plan, {}, cat);
  const before = readdirSync(d).sort();
  const r = await runScaffold(d, plan, exec);
  assert.equal(r!.why, 'The scaffold of broken@1.0.0 did not pass its own check "echo the product does not start; exit 3", so the bundle is broken, not the project. Nothing of it was kept.\nthe product does not start');
  assert.deepEqual(readdirSync(d).sort(), before);
  assert.equal(existsSync(join(d, "factory/acceptance/e2e/m0-smoke.e2e.mjs")), false);
  assert.equal(existsSync(join(d, SCAFFOLD_RECORD)), false);
  // With the proof repaired, the scaffold's smoke spec runs through the end-to-end runner.
  const m = JSON.parse(readFileSync(join(d, "tools/bundle/broken/bundle.json"), "utf8")); delete m.scaffold.prove; writeFileSync(join(d, "tools/bundle/broken/bundle.json"), JSON.stringify(m));
  const ok = await runScaffold(d, plan, exec);
  assert.equal(ok!.why, "", JSON.stringify(ok));
  assert.deepEqual(ok!.record.checks.map((c) => c.name), ["lint app/main.js", "lint top.js", "end to end: the product starts"].filter((n) => ok!.record.checks.some((c) => c.name === n)));
  assert.ok(ok!.record.checks.some((c) => c.name === "end to end: the product starts"));
});

test("#137: a value as a path, layers that share a folder, commands that prepare the files, and the fetch between writing and proving", async () => {
  const ext = project({ "jv/bundle.json": JSON.stringify({ id: "jv", version: "1.0.0", title: "JV", layers: { domain: "src/**/domain/**", app: "src/**/app/**", web: "web/**" },
    scaffold: { dir: "s", vars: { base: "the base package" }, prepare: ["echo formatted >> src/com/acme/shop/domain/A.txt"], prove: ["grep -q formatted src/com/acme/shop/domain/A.txt"] } }),
    "jv/s/src/{{base_path}}/domain/A.txt": "package {{base}}\n" });
  const cat = catalog(bundleDirs({ PI_FACTORY_BUNDLES: ext }));
  assert.deepEqual(cat.find((b) => b.id === "jv")!.faults, [], "{{base_path}} is the value base, as a path");
  const plan = { bundles: ["jv@1.0.0"], scaffold: { base: "com.acme.shop" } }; const d = empty(plan, {}, cat);
  // domain and app share the folder src, so neither gets a generated README; web has its own.
  assert.deepEqual(scaffoldPlan(d, plan)!.files.map((f) => f.path), ["src/com/acme/shop/domain/A.txt", "web/README.md"]);
  // The fetch sees what was written; when it fails, nothing is kept and nothing is proven.
  const seen: string[][] = [];
  const no = await runScaffold(d, plan, exec, undefined, async (written) => { seen.push(written); return "The dependencies could not be fetched"; });
  assert.deepEqual([no!.why, no!.record.checks, seen, existsSync(join(d, "src")), existsSync(join(d, SCAFFOLD_RECORD))], ["The dependencies could not be fetched", [], [["src/com/acme/shop/domain/A.txt", "web/README.md"]], false, false]);
  const ok = await runScaffold(d, plan, exec);
  assert.equal(ok!.why, "");
  assert.deepEqual(ok!.record.checks.map((c) => c.name), ["echo formatted >> src/com/acme/shop/domain/A.txt", "grep -q formatted src/com/acme/shop/domain/A.txt"]);
  assert.equal(readFileSync(join(d, "src/com/acme/shop/domain/A.txt"), "utf8"), "package com.acme.shop\nformatted\n");
});

test("#135: a plan derives its own layer table from a shipped bundle; the examples are generated and the derived check passes them", async () => {
  const cat = catalog();
  const derive = { from: TS, layers: { domain: "src/domain/**", ports: "src/ports/**", adapters: "src/adapters/**" }, allow: [["adapters", "ports"], ["ports", "domain"]] };
  const plan = { bundles: [DERIVED_REF], derive, scaffold: { name: "hex" } };
  assert.deepEqual(deriveFaults(plan, cat), []);
  assert.deepEqual(deriveFaults({}, cat), []);
  const d = empty(plan);
  const [b] = installedBundles(d, plan);
  assert.deepEqual([b.id, b.source, b.from, b.m.layers, b.m.allow], ["project", "derived", TS, derive.layers, derive.allow]);
  assert.equal(b.m.architecture!.run, "node tools/bundle/project/arch.mjs");
  assert.deepEqual(b.m.examples!.filter((e) => e.check === "architecture").map((e) => e.rule), ["domain-to-ports", "domain-to-adapters", "ports-to-adapters", "adapters-to-domain"]);
  assert.deepEqual(manifestFaults(b.m, b.dir), []);
  assert.deepEqual(bundleFaults(d, plan), []);
  assert.deepEqual(await selfTest(d, b, exec), [], "every generated example: the bad one is reported, the good one passes");
  // The scaffold has the project's three folders, and none of the parent's.
  assert.deepEqual(scaffoldPlan(d, plan)!.files.map((f) => f.path), ["test/scaffold.test.ts", "tsconfig.json", "src/domain/README.md", "src/ports/README.md", "src/adapters/README.md"]);
  // The same derive keeps the copy; another one writes it again.
  writeFileSync(join(b.dir, "marker"), ""); deriveBundle(d, plan, cat); assert.ok(existsSync(join(b.dir, "marker")));
  deriveBundle(d, { ...plan, derive: { ...derive, allow: [["adapters", "ports"]] } }, cat); assert.equal(existsSync(join(b.dir, "marker")), false);
  assert.match(installedBundles(d, plan)[0].m.description!, /Allowed directions: adapters → ports\./);
  // A layer inside another layer's folder is imported by a path that goes down, not up.
  deriveBundle(d, { ...plan, derive: { from: TS, layers: { core: "src/**", edge: "src/edge/**" }, allow: [["core", "edge"]] } }, cat);
  assert.match(readFileSync(join(b.dir, "examples/derived/good/src/uses_edge.ts"), "utf8"), /from "\.\/edge\/probe\.ts"/);
  deriveBundle(d, { ...plan, derive: { ...derive, allow: [] } }, cat);
  assert.match(installedBundles(d, plan)[0].m.description!, /Allowed directions: none\./);
});

test("#135: faults of a derive", () => {
  const cat = catalog(); const layers = { domain: "src/domain/**", adapters: "src/adapters/**" };
  const f = (derive: unknown, bundles: unknown = [DERIVED_REF]) => deriveFaults({ bundles, derive }, cat);
  const from = `"derive" needs "from", the bundle whose tools the project's own layers use. It can be: ${TS}`;
  for (const bad of [null, "x", {}, { from: "py-service@1.0.0" }, { from: "ts-three-tier@9.9.9" }]) assert.deepEqual(f(bad), [from], JSON.stringify(bad));
  assert.deepEqual(deriveFaults({ derive: {} }, []), ['"derive" needs "from", the bundle whose tools the project\'s own layers use. It can be: (no bundle can be derived from)']);
  for (const l of [null, [], { one: "src/one/**" }, { Domain: "src/d/**", b: "src/b/**" }, { a: 7, b: "src/b/**" }, { a: "src/a", b: "src/b/**" }])
    assert.deepEqual(f({ from: TS, layers: l, allow: [] }), ['"derive.layers" must name at least two layers, each with its folder, like { "domain": "src/domain/**", "adapters": "src/adapters/**" }'], JSON.stringify(l));
  for (const allow of [undefined, [["domain"]], [["domain", "domain"]], [["domain", "ui"]], ["x"]]) assert.match(f({ from: TS, layers, allow })[0], /^"derive\.allow": .* must be a pair of two of the layers, \[from, to\]$/, JSON.stringify(allow));
  assert.deepEqual(f({ from: TS, layers, allow: [["domain", "adapters"], ["adapters", "domain"]] }), ['"derive.allow" allows every direction between the layers, so there is nothing to check']);
  const ok = { from: TS, layers, allow: [["adapters", "domain"]] };
  assert.deepEqual(f(ok), []);
  assert.deepEqual(f(ok, null), [`"derive" is set, so "bundles" must list "${DERIVED_REF}", the bundle the harness writes from it`]);
  assert.deepEqual(f(ok, [DERIVED_REF, TS, "nonsense"]), [`"bundles" lists ${TS} and "${DERIVED_REF}", which is derived from it. Keep only "${DERIVED_REF}"`]);
  // A derive with a fault writes nothing.
  const d = project(); deriveBundle(d, { bundles: [DERIVED_REF], derive: {} }, cat); deriveBundle(d, {}, cat);
  assert.equal(existsSync(join(d, "tools/bundle/project")), false);
});
