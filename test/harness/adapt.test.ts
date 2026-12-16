// AI adapt (#50, journey J4 of #43): a model maps a framework (BMad Method) and a company's way of shipping onto a pack,
// the engine checks the mapping and the pack, a person approves, and from then on the pack is plain files. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { bmadSource, project, read } from "../helpers.ts";
import { events, loadHarness, useFakeWorker } from "./fake-pi.ts";
import { ADAPT_STATE, MAPPING, adaptView, draftDir } from "../../src/adapt/adapt.ts";
import { RESOLVED } from "../../src/flow/flow.ts";
import { TESTED } from "../../src/flow/packs.ts";
import { MAPPING_BMAD, packFiles, under } from "../fixtures/adapt/sample.ts";

const FIX = join(import.meta.dirname, "../fixtures/adapt");
const lastNote = (f: any) => f.notes.at(-1)!.text;

test("J4: BMad docs and Acme's way of shipping become acme-bmad@1.0.0; skipping review for hotfixes is refused under R7", async () => {
  const dir = project({ "src/app.js": "keep\n" });
  // #279: the pack it builds on is an example outside the factory; the person's settings name where it comes from.
  writeFileSync(join(process.env.PI_FACTORY_HOME!, "config.json"), JSON.stringify({ flowSources: { bmad: bmadSource() } }));
  cpSync(join(FIX, "bmad-method.md"), join(dir, "docs/bmad-method.md")); cpSync(join(FIX, "how-we-ship.md"), join(dir, "docs/how-we-ship.md"));
  const w = useFakeWorker([
    { match: "^You are mapping a way of working", text: MAPPING_BMAD },
    // The writer also tries to change the product: the harness puts it back (R6).
    { match: "^You are writing the flow pack", write: { ...under(draftDir("acme-bmad"), packFiles("acme-bmad", "bmad@7.2.1")), "src/app.js": "changed\n" }, text: "DONE" },
  ], dir);
  const f = await loadHarness(); const c = f.ctx(dir);

  await f.factory("adapt standard docs/bmad-method.md", c);
  assert.match(lastNote(f), /"standard" is a flow pi-factory ships/);

  await f.factory("adapt acme-bmad docs/bmad-method.md docs/how-we-ship.md", c);
  assert.match(lastNote(f), /^factory: the pack acme-bmad@1\.0\.0 passed the engine's checks and its self-test/);
  const [reader, writer] = w.log();
  assert.deepEqual([reader.readonly, reader.files], [true, ""], "the read session writes nothing");
  assert.deepEqual([writer.readonly, JSON.parse(writer.files)], [false, ["factory/adapt/pack/acme-bmad/"]], "the writer writes only the draft");
  assert.equal(read(dir, "src/app.js"), "keep\n");
  assert.deepEqual(events(dir, "off-plan-reverted").map((e) => e.paths), [["src/app.js"]]);
  assert.ok(existsSync(join(dir, "factory/adapt/sources/02-how-we-ship.md")));

  const mapping = read(dir, MAPPING);
  assert.ok(mapping.startsWith("# Mapping for acme-bmad"));
  const st = JSON.parse(read(dir, ADAPT_STATE));
  assert.deepEqual(st.chain, ["acme-bmad@1.0.0", "bmad@7.2.1", "standard@1.0.0"]);
  assert.ok(st.changes.some((x: string) => /adds the build stage "BMad code review \(advisory\)"/.test(x)), "the diff against standard shows what bmad adds too");
  assert.ok(st.changes.includes("before each delivery commit, runs node tools/flow/acme-bmad/check.mjs"));

  // What the window and the approval show: the refused step with its rule and what the pack does instead.
  const v = adaptView(dir)!;
  assert.deepEqual(v.refused, [{ step: "Hotfixes skip code review", rule: "R7", title: "Nothing is committed while red", instead: "a hotfix runs the same review; a person can waive a stage, and the waiver is recorded" }]);

  // Only a person approves.
  await f.factory("adapt approve", c);
  assert.match(lastNote(f), /a pack is approved by a person at the keyboard/);
  await f.factory("adapt approve", f.ctx(dir, { hasUI: true }));
  assert.match(lastNote(f), /^factory: acme-bmad@1\.0\.0 is pinned in tools\/flow\/acme-bmad\//);
  assert.equal(JSON.parse(read(dir, "tools/flow/acme-bmad/.origin.json")).source, "adapted");
  assert.ok(JSON.parse(read(dir, TESTED))["acme-bmad@1.0.0"]);
  assert.deepEqual(events(dir, "adapt-pinned").map((e) => e.pack), ["acme-bmad@1.0.0"]);

  // From now on the pack is plain files: planning with it calls no model to decide the flow.
  const before = w.log().length;
  await f.factory("new --product --flow acme-bmad@1.0.0 a shop", c);
  assert.deepEqual(JSON.parse(read(dir, RESOLVED)).chain, ["acme-bmad@1.0.0", "bmad@7.2.1", "standard@1.0.0"]);
  assert.equal(w.log().length, before, "no session ran to decide the flow");
  assert.match(f.sent.at(-1)!.text, /Ask like Acme does\./);
});

test("J4: adapt refuses while planning, says where it stopped, and continues", async () => {
  const dir = project({ "how.md": "x" });
  useFakeWorker([{ match: "^You are mapping", text: "# M\n## Covered\n- a\n" }], dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("adapt", c);
  assert.match(lastNote(f), /no adapt yet/);
  await f.factory("adapt acme how.md", c);
  assert.match(lastNote(f), /^factory: adapt stopped at mapping \(round 3\):\n- MAPPING\.md has no "## Not covered" section[^]*Fix it \(factory\/adapt\/MAPPING\.md\) and run \/factory adapt next/);
  await f.factory("adapt status", c);
  assert.match(lastNote(f), /adapt stopped at mapping/);
  await f.factory("adapt next", c);
  assert.match(lastNote(f), /adapt stopped at mapping/);
  await f.factory("adapt approve", f.ctx(dir, { hasUI: true }));
  assert.match(lastNote(f), /there is no adapted pack waiting for approval/);
  writeFileSync(join(dir, "factory/planning.json"), JSON.stringify({ active: true, idea: "x", stage: "interview", problems: [] }));
  const g = await loadHarness();
  await g.factory("adapt acme how.md", g.ctx(dir));
  assert.match(lastNote(g), /finish or stop the current run or planning first/);
  assert.ok(readFileSync(join(dir, ADAPT_STATE), "utf8"));
});
