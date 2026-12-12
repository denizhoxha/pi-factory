import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import {
  BASE, BUILTIN, INSTALLED, bundleDirs, bundleFaults, bundlePrompt, bundleView, catalog, catalogText, conflicts, detected, globToRegex, layerDir,
  installBundles, installedBundles, manifestFaults, missingTools, parseRef, selfTest, starterKeys, toolsCommand, withBundles, type Installed,
} from "../../../src/project/bundles.ts";
import { REPO, project, write } from "../../helpers.ts";

const exec = async (cmd: string, cwd: string) => { const r = spawnSync("bash", ["-c", cmd], { cwd, encoding: "utf8" }); return { code: r.status ?? 1, out: `${r.stdout}${r.stderr}` }; };
const TOOLS = join(REPO, ".cache/bundle-tools/ts-three-tier/node_modules");
const PY_TOOLS = join(REPO, ".cache/bundle-tools/py-service/venv");

/** A project with the starter linter, and node_modules linked to the tools the ts-three-tier bundle was tested with. */
function tsProject(files: Record<string, string> = {}) {
  const d = project(files); mkdirSync(join(d, "tools"), { recursive: true }); cpSync(join(BUILTIN, BASE, "lint.mjs"), join(d, "tools/lint.mjs"));
  assert.ok(existsSync(TOOLS), "run `node scripts/bundle-tools.mjs` first: it installs the tools the shipped bundles are tested with");
  symlinkSync(TOOLS, join(d, "node_modules"), "dir");
  assert.ok(existsSync(PY_TOOLS), "run `node scripts/bundle-tools.mjs` first: it installs the Python tools of py-service (needs python3 with venv)");
  symlinkSync(PY_TOOLS, join(d, ".venv"), "dir");
  return d;
}

const good = (over: Record<string, unknown> = {}): any => ({ id: "b", version: "1.0.0", title: "B", ...over });

test("refs are id@x.y.z", () => {
  assert.deepEqual(parseRef("ts-three-tier@1.2.0"), { id: "ts-three-tier", version: "1.2.0" });
  for (const r of ["ts-three-tier", "ts@1.2", "Bad@1.0.0", "a@b@1.0.0", 7, undefined]) assert.equal(parseRef(r), null, String(r));
});

test("glob patterns: ** crosses folders, * does not", () => {
  assert.ok(globToRegex("src/**.ts").test("src/ui/a.ts"));
  assert.ok(!globToRegex("src/*.ts").test("src/ui/a.ts"));
});

test("the shipped bundles are well-formed and listed", () => {
  const cat = catalog();
  assert.deepEqual(cat.map((b) => [b.id, b.source, b.faults]), [["js-plain", "built-in", []], ["py-service", "built-in", []], ["ts-three-tier", "built-in", []]]);
  assert.deepEqual(bundleDirs({}), [{ dir: BUILTIN, source: "built-in" }]);
  assert.deepEqual(starterKeys().commands.lint.description, "Lint every source file");
});

test("manifest faults: every key is checked, and every rule needs an example", () => {
  const dir = project({ "p.md": "x", "examples/bad/a.ts": "", "examples/good/a.ts": "" });
  assert.deepEqual(manifestFaults(good(), dir), []);
  assert.deepEqual(manifestFaults(null, dir), ["bundle.json is missing or not valid JSON"]);
  assert.deepEqual(manifestFaults({}, dir), ["bundle: id must be lower-case letters, digits and dashes", "bundle: version must be x.y.z", "bundle: title is missing"]);
  const f = manifestFaults(good({
    detect: "package.json", layers: { ui: 1 }, allow: [["ui", "nope"]], lint: [{ files: "**.ts" }], lintRules: "missing.mjs",
    architecture: { run: "x", after: "edit" }, rules: [{ id: "r" }, { id: "re", decision: "deny", reason: "why", match: "(" }], commands: { c: { run: "x" } },
    pipeline: [{ id: "p" }], stages: { "review.md": "nope.md" }, tryout: { kind: "x" }, requires: { devDependencies: { eslint: "^9" } },
    examples: [{ check: "x" }, { check: "lint", rule: "l", bad: "", good: "" }, { check: "architecture", rule: "a", bad: "examples/bad", good: "nope" }],
  }), dir);
  assert.deepEqual(f, [
    "b: detect must be a list of file names", "b: layers must map a layer name to a file pattern", 'b: allow: ["ui","nope"] must be a pair of layer names, [from, to]',
    'b: lint: every entry needs "files" and "run"', "b: lintRules names missing.mjs, which is not in the bundle",
    'b: architecture needs "run" (and "after": "milestone", the only moment there is)', "b: rules: every rule needs id, decision (allow | deny) and a reason",
    'b: rules: rule "re" has an invalid regex', 'b: commands: "c" needs run and description', "b: pipeline: a stage lacks id, title or kind (agent | command)",
    "b: stages.review.md names nope.md, which is not in the bundle", 'b: "tryout.kind" must be web, api, cli or none',
    "b: requires: eslint must name an exact version (x.y.z), the one the bundle was tested with", "b: tested is missing: say which tool versions the bundle was tested with",
    "b: examples: every example needs check (lint | architecture | command), rule, bad and good", 'b: examples: lint example "l" needs the "file" it is written to',
    "b: examples.a.good names nope, which is not in the bundle", 'b: examples: architecture example "a" needs "expect", the message it must print',
    'b: examples: rule "r" has no bad and good example', 'b: examples: rule "re" has no bad and good example',
  ]);
  // Not lists where lists belong; allow without a check; a check, lint and rules with no example at all.
  assert.deepEqual(manifestFaults(good({ allow: "ui>api", lint: "x", rules: "x", pipeline: "x", commands: null, layers: [] }), dir), [
    "b: layers must map a layer name to a file pattern", 'b: allow: null must be a pair of layer names, [from, to]', 'b: allow has no "architecture" check to enforce it',
    'b: lint: every entry needs "files" and "run"', "b: rules: every rule needs id, decision (allow | deny) and a reason", 'b: commands: "" needs run and description',
    "b: pipeline: a stage lacks id, title or kind (agent | command)", "b: lint has no bad and good example".replace("lint has", "examples: the lint has"),
  ]);
  assert.deepEqual(manifestFaults(good({ architecture: { run: "x" }, lintRules: "p.md", rules: [{ id: "r", decision: "allow", reason: "y", match: "x" }], tryout: { kind: "none" }, requires: { devDependencies: { a: "1.0.0" } }, tested: {} }), dir), [
    'b: examples: rule "r" has no bad and good example', "b: examples: the architecture check has no bad and good example", "b: examples: the lint has no bad and good example",
  ]);
});

test("catalog: external folders, built-in ids win, broken manifests are skipped", () => {
  const ext = project({ "mine/bundle.json": JSON.stringify(good({ id: "mine", detect: ["go.mod"], description: "Go" })), "js-plain/bundle.json": JSON.stringify(good({ id: "js-plain" })),
    "broken/bundle.json": "{", "loose.txt": "", "noid/bundle.json": JSON.stringify({ version: "x" }) });
  const dirs = bundleDirs({ PI_FACTORY_BUNDLES: [ext, "/no/such/folder"].join(delimiter) });
  const cat = catalog(dirs);
  assert.deepEqual(cat.map((b) => `${b.id}:${b.source}`), ["js-plain:built-in", "py-service:built-in", "ts-three-tier:built-in", "mine:external", "noid:external"]);
  assert.equal(cat.find((b) => b.id === "noid")!.title, "noid");
  const root = project({ "go.mod": "", "package.json": "{}" });
  assert.deepEqual(detected(root, cat), ["mine"]);
  const text = catalogText(root, cat);
  assert.match(text, /`mine@1.0.0` \(external\): B\. Go \*\*The project's files fit this bundle\.\*\*/);
  assert.match(text, /`ts-three-tier@1.0.0`: Three-tier web app in TypeScript\./);
  assert.doesNotMatch(text, /js-plain|noid/, "the base bundle and broken bundles are not offered");
  assert.equal(catalogText(root, []), "- (no bundle besides the starter)");
});

test("install: copies the chosen bundle once, records where it came from, removes what the plan dropped", () => {
  const root = project({ [`${INSTALLED}/old/bundle.json`]: "{}" });
  const plan = { bundles: ["ts-three-tier@1.0.0", "nope@1.0.0", "js-plain@9.9.9", "bad"] };
  assert.deepEqual(installBundles(root, plan), ['bundle "nope" does not exist. Bundles: js-plain, py-service, ts-three-tier', "bundle js-plain is available in version 1.0.0, not 9.9.9"]);
  assert.ok(existsSync(join(root, INSTALLED, "ts-three-tier/arch.mjs")));
  assert.ok(!existsSync(join(root, INSTALLED, "old")));
  assert.deepEqual(JSON.parse(readFileSync(join(root, INSTALLED, "ts-three-tier/.origin.json"), "utf8")), { source: "built-in", from: "pi-factory/bundles/ts-three-tier" });
  // An installed copy with the right version is never replaced: it is what the human approved.
  writeFileSync(join(root, INSTALLED, "ts-three-tier/arch.mjs"), "// edited");
  installBundles(root, { bundles: ["ts-three-tier@1.0.0"] });
  assert.equal(readFileSync(join(root, INSTALLED, "ts-three-tier/arch.mjs"), "utf8"), "// edited");
  // An external bundle records its folder; its node_modules are not copied.
  const ext = project({ "mine/bundle.json": JSON.stringify(good({ id: "mine" })), "mine/node_modules/x/index.js": "" });
  installBundles(root, { bundles: ["mine@1.0.0"] }, catalog(bundleDirs({ PI_FACTORY_BUNDLES: ext })));
  assert.deepEqual(JSON.parse(readFileSync(join(root, INSTALLED, "mine/.origin.json"), "utf8")), { source: "external", from: join(ext, "mine") });
  assert.ok(!existsSync(join(root, INSTALLED, "mine/node_modules")));
  assert.equal(installedBundles(root, { bundles: ["mine@1.0.0"] })[0].source, "external");
  assert.deepEqual(installBundles(project(), null), [], "no plan yet: nothing to do");
  assert.deepEqual(installedBundles(root, { bundles: ["mine@2.0.0", "gone@1.0.0", "x"] }), [], "only installed copies of the listed version count");
});

test("plan faults: refs, installation, conflicts, missing tools", () => {
  assert.deepEqual(bundleFaults(project(), {}), []);
  assert.deepEqual(bundleFaults(project(), { bundles: "x" }), ['"bundles" must be a list like ["ts-three-tier@1.0.0"]']);
  const root = project({ [`${INSTALLED}/a/bundle.json`]: JSON.stringify(good({ id: "a", commands: { go: { run: "x", description: "d" } }, tryout: { kind: "none" }, requires: { devDependencies: { left: "1.0.0" } }, tested: {} })),
    [`${INSTALLED}/b/bundle.json`]: JSON.stringify(good({ id: "b", commands: { go: { run: "y", description: "d" } }, tryout: { kind: "none" }, title: "" })),
    [`${INSTALLED}/c/bundle.json`]: JSON.stringify(good({ id: "c", version: "2.0.0" })) });
  assert.deepEqual(bundleFaults(root, { bundles: ["a@1.0.0", "b@1.0.0", "a@1.0.0", "c@1.0.0", "d@1.0.0", "x"] }), [
    "b: title is missing", "bundle a is listed twice", `${INSTALLED}/c holds version 2.0.0, the plan asks for 1.0.0`,
    `bundle d is not installed in ${INSTALLED}/d (the plan check installs it)`, 'bundle "x" must be written id@x.y.z, with the version, for example "ts-three-tier@1.0.0"',
    "bundles a and b both set commands.go", "bundles a and b both set tryout",
    'the bundles need tools that are not installed: left. Run the project command "bundle-tools" (npm install --save-dev --save-exact --no-audit --no-fund left@1.0.0)',
  ]);
});

test("conflicts name each key two bundles set", () => {
  const b = (id: string, m: any): Installed => ({ id, version: "1.0.0", dir: "", m: good({ id, ...m }), source: "built-in", from: "" });
  assert.deepEqual(conflicts([b("a", { rules: [{ id: "r" }], stages: { "review.md": "x" }, pipeline: [], layers: {} }), b("b", { rules: [{ id: "r" }], stages: { "review.md": "y" }, pipeline: [], layers: {} })]),
    ["bundles a and b both set rules.r", "bundles a and b both set stages.review.md", "bundles a and b both set pipeline", "bundles a and b both set layers"]);
  assert.equal(toolsCommand([b("a", {})]), "");
  assert.deepEqual(missingTools(project(), [b("a", {})]), []);
  // #28: Python tools go into .venv, at exact versions; one is installed when its dist-info folder is there.
  const py = b("p", { requires: { pip: { "import-linter": "2.17", ruff: "0.17.7" }, devDependencies: { t: "1.0.0" } } });
  assert.equal(toolsCommand([py]), "npm install --save-dev --save-exact --no-audit --no-fund t@1.0.0 && python3 -m venv .venv && .venv/bin/python -m pip install --no-input --disable-pip-version-check -q import-linter==2.17 ruff==0.17.7");
  const root = project({ ".venv/lib/python3.12/site-packages/import_linter-2.17.dist-info/METADATA": "", ".venv/lib/python3.12/site-packages/ruff-0.17.6.dist-info/METADATA": "", "node_modules/t/package.json": "{}" });
  assert.deepEqual(missingTools(root, [py]), ["ruff==0.17.7 (pip)"], "the right name, the wrong version");
  assert.deepEqual(missingTools(project(), [b("q", { requires: { pip: { ruff: "0.17.7" } } })]), ["ruff==0.17.7 (pip)"], "no .venv at all");
  assert.deepEqual(manifestFaults(good({ requires: { pip: { ruff: "^0.17", "bad name!": "1.0" } } }), project()), [
    "b: requires: pip package ruff must name an exact version (such as 2.17 or 9.2.0), the one the bundle was tested with",
    "b: requires: pip package bad name! must name an exact version (such as 2.17 or 9.2.0), the one the bundle was tested with",
    "b: tested is missing: say which tool versions the bundle was tested with"]);
});

test("the plan a run uses: the plan's own keys first, then what its bundles add", () => {
  const root = project({ [`${INSTALLED}/a/bundle.json`]: JSON.stringify(good({ id: "a", lint: [{ files: "**.js", run: "same" }, { files: "**.ts", run: "es" }],
    rules: [{ id: "no-network", match: "x", decision: "allow", reason: "r" }, { id: "extra", match: "y", decision: "deny", reason: "r" }],
    commands: { lint: { run: "bundle lint", description: "" }, arch: { run: "a", description: "" } }, architecture: { run: "node arch.mjs" },
    pipeline: [{ id: "review", title: "Review", kind: "agent" }], tryout: { kind: "none" }, requires: { devDependencies: { t: "1.0.0" } }, layers: { ui: "src/ui/**" }, allow: [["ui", "ui"]] })) });
  const plan: any = { name: "p", lint: [{ files: "**.js", run: "same" }], rules: [{ id: "no-network", match: "n", decision: "deny", reason: "r" }], commands: { lint: { run: "own lint", description: "" } }, bundles: ["a@1.0.0"] };
  const eff: any = withBundles(plan, root);
  assert.deepEqual(eff.lint, [{ files: "**.js", run: "same" }, { files: "**.ts", run: "es" }]);
  assert.deepEqual(eff.rules.map((r: any) => `${r.id}:${r.decision}`), ["no-network:deny", "extra:deny"], "the plan's own rule decides first");
  assert.equal(eff.commands.lint.run, "own lint", "the plan overrides a bundle's command");
  assert.equal(eff.commands.arch.run, "a");
  assert.match(eff.commands["bundle-tools"].run, /t@1\.0\.0$/);
  assert.deepEqual(eff.architecture, [{ bundle: "a", run: "node arch.mjs" }]);
  assert.equal(eff.pipeline[0].id, "review"); assert.deepEqual(eff.tryout, { kind: "none" });
  // The plan's own pipeline and try-out win; a plan without bundles is returned as it is.
  const own = withBundles({ ...plan, pipeline: [], tryout: { kind: "cli" } }, root);
  assert.deepEqual([own.pipeline, own.tryout], [[], { kind: "cli" }]);
  const bare = { name: "p" }; assert.equal(withBundles(bare, root), bare);
  const noKeys: any = withBundles({ bundles: ["a@1.0.0"] }, project({ [`${INSTALLED}/a/bundle.json`]: JSON.stringify(good({ id: "a" })) }));
  assert.deepEqual([noKeys.lint, noKeys.rules, noKeys.commands, noKeys.architecture, "pipeline" in noKeys, "tryout" in noKeys], [[], [], {}, [], false, false]);
  // The window's view of it.
  const v = bundleView(root, plan)[0];
  assert.deepEqual([v.id, v.source, v.layers, v.architecture, v.missing, v.examples, v.stages], ["a", "built-in", [{ name: "ui", files: "src/ui/**", uses: ["ui"] }], "node arch.mjs", ["t"], 0, []]);
  const bare2 = bundleView(project({ [`${INSTALLED}/a/bundle.json`]: JSON.stringify(good({ id: "a" })) }), { bundles: ["a@1.0.0"] })[0];
  const half = bundleView(project({ [`${INSTALLED}/a/bundle.json`]: JSON.stringify(good({ id: "a", layers: { ui: "src/ui/**" } })) }), { bundles: ["a@1.0.0"] })[0];
  assert.deepEqual(half.layers, [{ name: "ui", files: "src/ui/**", uses: [] }]);
  assert.deepEqual([bare2.layers, bare2.allow, bare2.architecture, bare2.lint, bare2.rules, bare2.commands, bare2.requires, bare2.tested, bare2.description], [[], [], "", [], [], [], {}, {}, ""]);
});

test("a bundle's prompt replaces the built-in one", () => {
  const root = project({ "factory/plan.json": JSON.stringify({ bundles: ["a@1.0.0"] }),
    [`${INSTALLED}/a/bundle.json`]: JSON.stringify(good({ id: "a", stages: { "review.md": "p/review.md", "fix.md": "p/gone.md" } })), [`${INSTALLED}/a/p/review.md`]: "mine" });
  assert.equal(bundlePrompt(root, "review.md"), join(root, INSTALLED, "a/p/review.md"));
  assert.equal(bundlePrompt(root, "fix.md"), "");
  assert.equal(bundlePrompt(root, "worker.md"), "");
  assert.equal(bundlePrompt(project(), "review.md"), "");
});

test("self-test: a rule that misses its bad example, or flags its good one, is a fault", async () => {
  const root = project({ "tools/lint.mjs": "", [`${INSTALLED}/x/check.sh`]: "grep -q BAD src/a.txt && { echo 'found BAD [arch]'; exit 1; }; exit 0", [`${INSTALLED}/x/ex/bad/src/a.txt`]: "BAD", [`${INSTALLED}/x/ex/good/src/a.txt`]: "fine" });
  symlinkSync(root, join(root, "node_modules"));
  const m = good({ id: "x", lint: [{ files: "**.txt", run: "grep -q '^ok' {file} || { echo 'no-ok'; exit 1; }" }], architecture: { run: `bash ${join(root, INSTALLED, "x/check.sh")}` },
    rules: [{ id: "r", match: "^rm", decision: "deny", reason: "y" }],
    examples: [
      { check: "command", rule: "r", bad: "rm -rf x", good: "ls" }, { check: "command", rule: "r", bad: "ls", good: "rm x" }, { check: "command", rule: "gone", bad: "", good: "" },
      { check: "lint", rule: "no-ok", file: "a.txt", bad: "nope", good: "ok" }, { check: "lint", rule: "no-ok", file: "a.txt", bad: "ok", good: "nope" },
      { check: "lint", rule: "other", file: "a.txt", bad: "nope", good: "ok" }, { check: "lint", rule: "no-ok", file: "a.md", bad: "", good: "" },
      { check: "architecture", rule: "arch", bad: "ex/bad", good: "ex/good", expect: "found BAD" }, { check: "architecture", rule: "arch2", bad: "ex/good", good: "ex/bad", expect: "found BAD" },
    ] });
  const b: Installed = { id: "x", version: "1.0.0", dir: join(root, INSTALLED, "x"), m, source: "external", from: "" };
  assert.deepEqual(await selfTest(root, b, exec), [
    'x example "r": the rule does not match its bad example `ls`', 'x example "r": the rule also matches its good example `rm x`', 'x example "gone": no rule with that id',
    'x example "no-ok": the bad example is not reported: ', 'x example "no-ok": the good example is reported: no-ok',
    'x example "other": the bad example is not reported with "other": no-ok', 'x example "no-ok": no lint entry of the bundle covers a.md',
    'x example "arch2": the bad example is not reported: ', 'x example "arch2": the good example is reported: found BAD [arch]',
  ]);
  assert.deepEqual(await selfTest(project(), { ...b, m: good({ id: "x" }) }, exec), [], "no examples, nothing to run; no tools folder to copy");
  assert.deepEqual(await selfTest(project(), { ...b, m: good({ id: "x", examples: [{ check: "command", rule: "r", bad: "", good: "" }, { check: "lint", rule: "l", file: "a.js", bad: "", good: "" }] }) }, exec),
    ['x example "r": no rule with that id', 'x example "l": no lint entry of the bundle covers a.js'], "a bundle with no rules and no lint");
});

for (const id of ["js-plain", "ts-three-tier", "py-service"]) {
  test(`shipped bundle ${id}: every rule is reported on its bad example and quiet on its good one`, async () => {
    const root = tsProject();
    assert.deepEqual(installBundles(root, { bundles: [`${id}@1.0.0`] }), []);
    assert.deepEqual(bundleFaults(root, { bundles: [`${id}@1.0.0`] }), []);
    const [b] = installedBundles(root, { bundles: [`${id}@1.0.0`] });
    assert.ok((b.m.examples || []).length >= 7);
    assert.deepEqual(await selfTest(root, b, exec), []);
  });
}

test("ts-three-tier: every ESLint rule it turns on has an example", async () => {
  const cfg = readFileSync(join(BUILTIN, "ts-three-tier/eslint.config.mjs"), "utf8");
  const on = [...cfg.matchAll(/'([@\w/-]+)': 'error'/g)].map((m) => m[1]);
  const m = JSON.parse(readFileSync(join(BUILTIN, "ts-three-tier/bundle.json"), "utf8"));
  assert.ok(on.length >= 3);
  for (const r of on) assert.ok(m.examples.some((e: any) => e.check === "lint" && e.rule === r), `${r} has no example`);
  const rules = (await import(join(BUILTIN, "ts-three-tier/lint-rules.mjs"))).default;
  for (const r of rules) {
    const e = m.examples.find((x: any) => x.check === "lint" && x.rule === r.name); assert.ok(e, `${r.name} has no example`);
    assert.ok(r.files.test(e.file)); assert.equal(r.check(e.bad, e.file).length, 1, r.name); assert.deepEqual(r.check(e.good, e.file), [], r.name);
  }
});

test("ts-three-tier at the gate: a UI file importing the data layer fails, naming the allowed directions", () => {
  const root = tsProject(); installBundles(root, { bundles: ["ts-three-tier@1.0.0"] });
  const run = () => spawnSync("bash", ["-c", "node tools/bundle/ts-three-tier/arch.mjs"], { cwd: root, encoding: "utf8" });
  assert.match(run().stdout, /no layer folder exists yet/);
  cpSync(join(BUILTIN, "ts-three-tier/examples/ui-imports-data/good"), root, { recursive: true });
  let r = run(); assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /architecture: 3 files, layers ui, api, data, no forbidden import/);
  write(root, { "src/ui/page.ts": 'import { rows } from "../data/db.ts";\nexport const n = (): number => rows().length;\n' });
  r = run(); assert.equal(r.status, 1);
  assert.equal(r.stdout.trim(), "src/ui/page.ts imports src/data/db.ts [architecture] the ui layer may not use the data layer. Allowed directions: ui → api, api → data. Go through the api layer instead.");
  rmSync(join(root, "src/ui"), { recursive: true });
  write(root, { "src/data/x.ts": 'import { total } from "../api/total.ts";\nexport const y = total;\n' });
  r = run(); assert.match(r.stdout, /the data layer may not use the api layer\. Allowed directions: ui → api, api → data\. Move the code into a layer data may use, or ask the human to change the layer table\./);
});

test("detected: a layered bundle fits only a project that has its layer folders (#33)", () => {
  assert.equal(layerDir("src/ui/**"), "src/ui");
  assert.equal(layerDir("**/*.ts"), "");
  assert.equal(layerDir("lib/core"), "lib/core");
  const cat = catalog(bundleDirs({}));
  const flat = project({ "package.json": "{}", "tsconfig.json": "{}", "index.ts": "" });
  assert.deepEqual(detected(flat, cat), [], "a TypeScript project without src/ui, src/api and src/data is not a three-tier app");
  const tiers = project({ "package.json": "{}", "tsconfig.json": "{}", "src/ui/a.ts": "", "src/api/b.ts": "", "src/data/c.ts": "" });
  assert.deepEqual(detected(tiers, cat), ["ts-three-tier"]);
  const ext = project({ "odd/bundle.json": JSON.stringify(good({ id: "odd", detect: ["go.mod"], layers: { all: "**", bad: 3 } })) });
  const odd = catalog(bundleDirs({ PI_FACTORY_BUNDLES: ext })).find((b) => b.id === "odd")!;
  assert.deepEqual(odd.layerDirs, [], "a pattern with no fixed folder, or no pattern at all, adds nothing to detect");
  const str = project({ "s/bundle.json": JSON.stringify(good({ id: "s", detect: ["go.mod"], layers: "src/**" })) });
  assert.deepEqual(catalog(bundleDirs({ PI_FACTORY_BUNDLES: str })).find((b) => b.id === "s")!.layerDirs, [], "layers that are not a map (a manifest fault) add nothing");
  // #187: the tools a bundle installs are named for the interview; a group that is not a map (a manifest fault) names none.
  const req = project({ "r/bundle.json": JSON.stringify(good({ id: "r", requires: { pip: { ruff: "1.0" }, npm: "x", none: null } })), "q/bundle.json": JSON.stringify(good({ id: "q", requires: "ruff" })) });
  const cat2 = catalog(bundleDirs({ PI_FACTORY_BUNDLES: req }));
  assert.deepEqual([cat2.find((b) => b.id === "r")!.tools, cat2.find((b) => b.id === "q")!.tools], [["ruff 1.0"], []]);
});

test("#186: a new project gets a package.json of type module before bundle-tools runs; an existing one is left alone", () => {
  const root = project({});
  installBundles(root, { name: "Cube A!", bundles: ["ts-three-tier@1.0.0"] });
  assert.deepEqual(JSON.parse(readFileSync(join(root, "package.json"), "utf8")), { name: "cube-a", private: true, type: "module" });
  const own = project({ "package.json": '{"name":"mine"}\n' });
  installBundles(own, { bundles: ["ts-three-tier@1.0.0"] });
  assert.equal(readFileSync(join(own, "package.json"), "utf8"), '{"name":"mine"}\n');
  const none = project({}); installBundles(none, { name: "!!!", bundles: ["js-plain@1.0.0"] });
  assert.ok(!existsSync(join(none, "package.json")), "a bundle that needs no tools writes no package.json");
  const odd = project({}); installBundles(odd, { name: "!!!", bundles: ["ts-three-tier@1.0.0"] });
  assert.equal(JSON.parse(readFileSync(join(odd, "package.json"), "utf8")).name, "project");
});
