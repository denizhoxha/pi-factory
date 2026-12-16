import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DESIGN, DESIGN_DOC, bundleFitFaults, coverFaults, designDoc, designExample, designFaults, designTable, outsideDesign, ownerOf, planFaults, projectFitFaults, readDesign, seamFiles, writeDesignDoc, type Design } from "../../../src/project/design.ts";
import { project, read, write } from "../../helpers.ts";

const mod = (id: string, files: string | string[], uses: string[] = [], requirements: string[] = [], more: Record<string, unknown> = {}) => ({ id, files, does: `does ${id}`, uses, requirements, ...more });
const design = (o: Record<string, unknown> = {}) => ({ modules: [mod("api", ["src/api/**"], ["store"], ["R1", "R3"]), mod("store", ["src/data/**"], [], ["R2"])],
  external: [{ name: "better-sqlite3", usedBy: ["store"], why: "decision 4" }], decisions: [{ id: "D1", decision: "One table per record.", why: "Simple queries.", insteadOf: "One table of keys." }], ...o });
const at = (d: unknown) => project({ [DESIGN]: typeof d === "string" ? d : JSON.stringify(d) });
const faults = (d: unknown) => designFaults(at(d));
const parsed = (o: Record<string, unknown> = {}): Design => readDesign(at(design(o)))!;

test("a design that is whole has no fault, and the example the check shows passes it", () => {
  assert.deepEqual(faults(design()), []);
  assert.deepEqual(faults(designExample()), []);
});
test("a design that is missing, not JSON, or without a module is refused as a whole", () => {
  assert.match(designFaults(project()).join(), /does not exist yet/);
  assert.match(faults("{ no").join(), /not valid JSON/);
  for (const d of ["[]", "{}", { modules: [] }, { modules: "x" }]) assert.match(faults(d).join(), /needs "modules"/);
  assert.equal(readDesign(project()), null);
  assert.equal(readDesign(at("[1]")), null);
});
test("readDesign makes lists of what should be lists", () => {
  const d = readDesign(at({ modules: [{ id: "a", files: "src/a/**" }, 3], external: [{}], decisions: [{}] }))!;
  assert.deepEqual(d.modules, [{ id: "a", files: ["src/a/**"], does: "", uses: [], requirements: [] }]);
  assert.deepEqual(d.external, [{ name: "", usedBy: [], why: "" }]);
  assert.deepEqual(d.decisions, [{ id: "", decision: "", why: "", insteadOf: "" }]);
  assert.deepEqual(readDesign(at({ modules: [{ id: "a", files: [1, "x"] }] }))!.modules[0].files, ["x"]);
  assert.deepEqual(readDesign(at({ modules: [{ id: "a", files: 7 }] }))!.external, []);
});
test("every key is one the design has", () => {
  const f = faults(design({ notes: 1, modules: [mod("api", "src/api/**", [], [], { owner: "x" })], external: [{ name: "a", usedBy: ["api"], why: "w", url: "u" }], decisions: [{ id: "D1", decision: "d", why: "w", insteadOf: "i", cost: 1 }] }));
  assert.equal(f.filter((x) => /which the design does not have/.test(x)).length, 4);
  assert.match(f.join("\n"), /has the key "notes".*its keys are modules, external, decisions/);
});
test("external and decisions must be lists, even empty ones", () => {
  assert.deepEqual(faults({ modules: [mod("a", "src/a/**")], external: [], decisions: [] }), []);
  assert.equal(faults({ modules: [mod("a", "src/a/**")] }).filter((x) => /a list \(an empty one/.test(x)).length, 2);
});
test("a module needs an id of its own, files inside the project, one line of what it does", () => {
  const bad = (m: unknown, re: RegExp) => assert.match(faults(design({ modules: [m, mod("store", "src/data/**")], external: [] })).join("\n"), re);
  bad(mod("Api", "src/api/**"), /needs an id of its own/);
  bad(mod("store", "src/api/**"), /needs an id of its own/);
  bad(mod("api", []), /needs "files"/);
  for (const g of ["/etc/x", "factory/x.json", "tools/**", "src/../x", "a b"]) bad(mod("api", g), /needs "files"/);
  bad({ ...mod("api", "src/api/**"), does: " " }, /needs "does"/);
  bad({ ...mod("api", "src/api/**"), does: "x".repeat(201) }, /needs "does"/);
  bad(mod("api", "src/api/**", ["api"]), /uses "api", which is itself/);
  bad(mod("api", "src/api/**", ["db"]), /uses "db", which is not a module/);
  bad(mod("api", "src/api/**", [], ["one"]), /names the requirement "one"/);
});
test("a file has one owner", () => {
  const both = (a: string, b: string) => faults(design({ modules: [mod("a", a), mod("b", b)], external: [] })).filter((x) => /both own/.test(x)).length;
  assert.equal(both("src/api/**", "src/api/orders/**"), 1);
  assert.equal(both("src/api/orders/**", "src/api/**"), 1);
  assert.equal(both("src/*.ts", "src/a.ts"), 1);
  assert.equal(both("src/a.ts", "src/a.ts"), 1);
  assert.equal(both("src/a/**", "src/ab/**"), 0);
});
test("who uses whom has no circle, and the circle is named", () => {
  const f = faults(design({ modules: [mod("a", "src/a/**", ["b"]), mod("b", "src/b/**", ["c"]), mod("c", "src/c/**", ["b"])], external: [] }));
  assert.deepEqual(f, ["the modules use each other in a circle (b → c → b): say which one the others build on"]);
});
test("what comes from outside names modules of the design, and a decision the way not taken", () => {
  const ext = (e: unknown) => faults(design({ external: [e] })).length;
  assert.equal(ext({ name: "x", usedBy: ["api"], why: "w" }), 0);
  for (const e of [{ name: "", usedBy: ["api"], why: "w" }, { name: "x", usedBy: [], why: "w" }, { name: "x", usedBy: ["db"], why: "w" }, { name: "x", usedBy: ["api"], why: "" }]) assert.equal(ext(e), 1);
  const dec = (x: unknown[]) => faults(design({ decisions: x })).join("\n");
  const ok = { id: "D1", decision: "d", why: "w", insteadOf: "i" };
  assert.equal(dec([ok, { ...ok, id: "D2" }]), "");
  assert.match(dec([ok, ok]), /needs a number of its own/);
  assert.match(dec([{ ...ok, id: "1" }]), /needs a number of its own/);
  for (const k of ["decision", "why", "insteadOf"]) assert.match(dec([{ ...ok, [k]: "" }]), /needs "decision", "why" and "insteadOf"/);
});
test("ownerOf finds the module of a file", () => {
  const d = parsed();
  assert.equal(ownerOf(d, "src/api/orders/total.ts")?.id, "api");
  assert.equal(ownerOf(d, "./src/data/db.ts")?.id, "store");
  assert.equal(ownerOf(d, "src/ui/page.ts"), undefined);
});
test("seamFiles takes the files in backticks, not the code", () => {
  assert.deepEqual(seamFiles("- `src/cube.mjs` exports `turn(state, move)`\n- `./index.html` has `#board`; `cube.rotate`, `Math.max`, `src/cube.mjs` again, `tools/x.py`"), ["src/cube.mjs", "index.html", "tools/x.py"]);
});
test("the design is whole against the contract", () => {
  const c = { requirements: ["R1", "R2", "R3"], seams: "`src/api/orders.ts` exports `total()`", text: "Decisions: 4. better-SQLite3 for storage" };
  assert.deepEqual(coverFaults(parsed(), c), []);
  const f = coverFaults(parsed({ modules: [mod("api", "src/api/**", [], ["R1", "R9"])], external: [{ name: "redis", usedBy: ["api"], why: "w" }] }), { ...c, seams: "`src/data/db.ts`" });
  assert.equal(f.length, 4);
  assert.match(f[0], /no module of the design carries R2, R3/);
  assert.match(f[1], /module "api" carries R9, which the contract does not have/);
  assert.match(f[2], /Seams name src\/data\/db\.ts, and no module/);
  assert.match(f[3], /takes "redis" from outside, and the contract does not name it/);
});
test("#285 the Seams ask for an owner only of what a module may own, and a name can be given from a module's folder", () => {
  const c = { requirements: ["R1", "R2", "R3"], text: "Decisions: 4. better-SQLite3 for storage" };
  const d = parsed({ modules: [mod("api", "src/api/**", [], ["R1", "R2", "R3"]), mod("combine-tests", "tests/delete_combine/**", ["api"], [])] });
  assert.deepEqual(faults(design({ modules: [mod("api", ["src/api/**"], [], ["R1", "R2", "R3"]), mod("combine-tests", ["tests/delete_combine/**"], ["api"], [])], external: [] })), []);
  // The factory's own folders can have no owner (design-valid forbids it), so none is asked for.
  assert.deepEqual(coverFaults(d, { ...c, seams: "`factory/tests.json`, `tools/lint.mjs`, `node_modules/x/index.js`" }), []);
  // A bare name and a path from a folder above the file are found in the module that holds them.
  assert.deepEqual(coverFaults(d, { ...c, seams: "`tests/delete_combine/models.py`, `delete_combine/models.py`, `models.py`, `__init__.py`, `orders.ts`" }), []);
  // What lies in no module's folder is still a fault, and the message says both ways out.
  assert.deepEqual(coverFaults(d, { ...c, seams: "`docs/index.html`, `other/models.py`, `src/data/db.ts`" }).map((x) => x.split(",")[0]), ["the contract's Seams name docs/index.html", "the contract's Seams name other/models.py", "the contract's Seams name src/data/db.ts"]);
  assert.match(coverFaults(d, { ...c, seams: "`docs/index.html`" })[0], /owns it: add it to "files" of the module it belongs to\. If it is not a file the product is built of, ask to have the Seams reworded$/);
  // A module of single files, and one that owns everything.
  assert.deepEqual(coverFaults(parsed({ modules: [mod("api", "src/api/orders.ts", [], ["R1", "R2", "R3"])] }), { ...c, seams: "`orders.ts`, `api/orders.ts`, `total.ts`" }).length, 1);
  assert.deepEqual(coverFaults(parsed({ modules: [mod("all", "**", [], ["R1", "R2", "R3"])] }), { ...c, seams: "`index.html`, `a/b.py`" }), []);
  assert.deepEqual(coverFaults(parsed({ modules: [mod("api", "src/*/orders/**", [], ["R1", "R2", "R3"])] }), { ...c, seams: "`total.ts`, `orders/total.ts`" }).length, 2, "folders behind a star are not guessed");
});
test("a module lies in one layer of the bundle and uses what the layer may use", () => {
  const t = { id: "ts-three-tier", layers: { ui: "src/ui/**", api: "src/api/**", data: "src/data/**" }, allow: [["ui", "api"], ["api", "data"]] as [string, string][] };
  assert.deepEqual(bundleFitFaults(parsed(), t), []);
  // A module outside every layer is not the bundle's, whatever it uses.
  assert.deepEqual(bundleFitFaults(parsed({ modules: [mod("cfg", "config/**", ["store"]), mod("store", "src/data/**", ["cfg"]), mod("same", "src/data/x.ts", ["store"])] }), { ...t, layers: { ...t.layers, data: "src/data/**" } }).filter((x) => !/both/.test(x)), []);
  const f = bundleFitFaults(parsed({ modules: [mod("wide", ["src/ui/a.ts", "src/data/b.ts"], ["store"]), mod("page", "src/ui/**", ["store", "gone"]), mod("store", "src/data/**", ["page"])] }), t);
  assert.equal(f.length, 3);
  assert.match(f[0], /module "wide" lies in the layers ui and data/);
  assert.match(f[1], /module "page" \(layer ui\) uses "store" \(layer data\), and the bundle ts-three-tier allows only: ui → api, api → data/);
  assert.match(f[2], /module "store" \(layer data\) uses "page"/);
  assert.match(bundleFitFaults(parsed({ modules: [mod("a", "src/ui/**", ["b"]), mod("b", "src/api/**")] }), { ...t, allow: [] })[0], /allows only: no direction/);
});
test("the design of a change fits the project", () => {
  const root = project({ "src/export/csv.py": "", "src/totals.py": "", "vendor/node_modules/a.js": "", "vendor/.git/x": "" });
  const d = (mods: unknown[]) => { write(root, { [DESIGN]: JSON.stringify(design({ modules: mods, external: [] })) }); return readDesign(root)!; };
  assert.deepEqual(projectFitFaults(root, d([mod("export", "src/export/**"), mod("totals", "src/totals.py"), mod("screen", ["src/screen/**", "src/screen.py"], [], [], { new: true })]), ["src/export/csv.py", "src/export/", "src/totals.py"]), []);
  const f = projectFitFaults(root, d([mod("export", ["src/export/**", "src/exports/*.py", "lib/**"]), mod("totals", "src/totals.py", [], [], { new: true }), mod("mods", "vendor/**")]), ["src/screen/page.py"]);
  assert.equal(f.length, 4);
  assert.match(f[0], /module "export" is said to exist, and nothing in the project matches src\/exports\/\*\.py, lib\/\*\*/);
  assert.match(f[1], /module "totals" is marked new, and the project already has files under src\/totals\.py/);
  assert.match(f[2], /module "mods" is said to exist/);
  assert.match(f[3], /Discovery names src\/screen\/page\.py as a change area/);
});
test("the modules are a layer table when each is one folder and a direction is forbidden", () => {
  assert.deepEqual(designTable(parsed()), { layers: { api: "src/api/**", store: "src/data/**" }, allow: [["api", "store"]] });
  assert.equal(designTable(parsed({ modules: [mod("api", "src/api/**")], external: [] })), null);
  assert.equal(designTable(parsed({ modules: [mod("api", "src/api/**"), mod("page", "index.html")], external: [] })), null);
  assert.equal(designTable(parsed({ modules: [mod("api", ["src/api/**", "src/x/**"]), mod("store", "src/data/**")] })), null);
  assert.equal(designTable(parsed({ modules: [mod("a", "src/a/**", ["b"]), mod("b", "src/b/**", ["a"])], external: [] })), null);
});
test("the plan follows the design", () => {
  const d = parsed({ modules: [mod("api", "src/api/**", ["store"]), mod("store", "src/data/**"), mod("ui", "src/ui/**", ["api"]), mod("docs", "README.md")] });
  const plan = (steps: unknown[], more: Record<string, unknown> = {}) => ({ milestones: [{ id: "M1", steps }, { id: "M2" }, null], ...more });
  assert.deepEqual(planFaults(d, plan([{ id: "a", files: ["src/api/a.ts", "src/data/b.ts", "src/ui/c.ts"] }, { id: "b", files: ["README.md"] }, { id: "c" }])), []);
  assert.deepEqual(planFaults(d, {}), []);
  assert.deepEqual(planFaults(d, null), []);
  const f = planFaults(d, plan([{ id: "a", files: ["src/api/a.ts", "lib/x.ts"] }, { id: "b", files: ["src/ui/c.ts", "src/data/b.ts", "README.md"] }]));
  assert.equal(f.length, 2);
  assert.match(f[0], /step "a" of M1 writes lib\/x\.ts, which no module of the design owns/);
  assert.match(f[1], /step "b" of M1 writes in the modules ui, store, docs, which do not use each other/);
  const derive = { from: "ts-three-tier@1.1.0", ...designTable(parsed())! };
  assert.deepEqual(planFaults(d, plan([], { derive }), derive), []);
  assert.deepEqual(planFaults(d, plan([]), null), []);
  assert.match(planFaults(d, plan([]), derive)[0], /"derive" must be the design's modules.*Write exactly: "derive": \{"from":"ts-three-tier@1\.1\.0"/);
});
test("a shorter path stays inside an existing design", () => {
  assert.deepEqual(outsideDesign(parsed(), ["src/api/a.ts", "src/new/x.ts"]), ["src/new/x.ts"]);
});
test("DESIGN.md is written from design.json, and again only when it differs", () => {
  const page = designDoc(parsed({ modules: [mod("orders-api", "src/api/**", ["store"], ["R1"], { new: true, does: "a | b" }), mod("store", ["src/data/**", "db.sql"])] }));
  assert.match(page, /\| orders-api \(new\) \| `src\/api\/\*\*` \| a \\\| b \| store \| R1 \|/);
  assert.match(page, /\| store \| `src\/data\/\*\*`, `db\.sql` \| does store \| nothing \| none \|/);
  assert.match(page, /flowchart LR\n {2}orders_api\["orders-api"\]\n {2}store\["store"\]\n {2}orders_api --> store\n```/);
  assert.match(page, /- \*\*better-sqlite3\*\*, used by store: decision 4/);
  assert.match(page, /- \*\*D1\.\*\* One table per record\. Why: Simple queries\. Instead of: One table of keys\./);
  const bare = designDoc(parsed({ external: [], decisions: [] }));
  assert.match(bare, /## From outside\n\nNothing\.\n/); assert.match(bare, /## Decisions\n\nNone\.\n/);
  const root = at(design());
  assert.equal(writeDesignDoc(root), true);
  assert.equal(read(root, DESIGN_DOC), designDoc(readDesign(root)!));
  write(root, { [DESIGN_DOC]: "old" }); assert.equal(writeDesignDoc(root), true); assert.equal(read(root, DESIGN_DOC), designDoc(readDesign(root)!));
  assert.equal(writeDesignDoc(root), true);
  const none = at({ modules: [] });
  assert.equal(writeDesignDoc(none), false); assert.equal(writeDesignDoc(project()), false);
  assert.equal(existsSync(join(none, DESIGN_DOC)), false);
});

test("entries without their keys are read as empty and named, not thrown on", () => {
  const p = faults({ modules: [{}], external: [{}], decisions: [{}] });
  assert.ok(p.some((x) => /^module "" needs an id/.test(x)) && p.some((x) => /^module "" needs "does"/.test(x)), p.join("\n"));
  assert.ok(p.some((x) => /^external "" needs a name/.test(x)) && p.some((x) => /^decision "" needs a number/.test(x)), p.join("\n"));
});

test("a module of files in the project's root is found there", () => {
  const root = project({ "main.py": "" });
  assert.deepEqual(projectFitFaults(root, parsed({ modules: [mod("main", ["*.py"])], external: [] }), []), []);
  assert.match(projectFitFaults(root, parsed({ modules: [mod("main", ["*.go"])], external: [] }), [])[0], /nothing in the project matches \*\.go/);
});
