// Journey J3 of #43 (#49): a team plans with the agile pack. Agile asks (analyst and PM, architect, product owner), a script
// imports the stories, and from there the factory's own checks, test check, approval and build apply unchanged.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { AGILE, agileSource, project, write } from "../helpers.ts";
import { events, loadHarness, useFakeWorker } from "./fake-pi.ts";

const PACK = AGILE;
const SAMPLE = join(PACK, "examples/shop/in/_agile-output");
const DECISIONS = "## Decisions\n1. a cart tool\n2. cents only\n3. codes SAVE1 to SAVE90\n## Out of scope\nNever: payment\n## Anti-goals\nno dependencies\n## Open questions\nNone\n";
const lastNote = (f: any) => f.notes.at(-1)!.text;
const planning = (dir: string) => JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8"));
const json = (dir: string, f: string) => JSON.parse(readFileSync(join(dir, f), "utf8"));
/** A failing acceptance test file that names the given requirements. */
const failing = (ids: string[]) => `${ids.map((r) => `console.log("not ok [${r}] not built yet");`).join("\n")}\nprocess.exit(1);\n`;

test("J3: planning with agile@7.2.1, from Agile's questions to an approved plan the factory checks as its own", async () => {
  const dir = project();
  const w = useFakeWorker([{ match: "^You check acceptance tests|testsanity|CANNOT-PASS", text: "NONE" }], dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  // pi-factory ships no pack. Asked for without a source, the factory says so.
  await f.factory("new --product --flow agile@7.2.1 a cart pricing tool", c);
  assert.match(lastNote(f), /flow "agile" does not exist: pi-factory does not ship it and tools\/flow\/agile does not hold it; name where to fetch it in "flowSources"/);
  assert.ok(!existsSync(join(dir, "tools/flow/agile")) && !existsSync(join(dir, "factory/planning.json")), "nothing started");
  // Named as a source in the person's settings, it is fetched from git at its tag, tested and pinned like any outside pack.
  writeFileSync(join(process.env.PI_FACTORY_HOME!, "config.json"), JSON.stringify({ flowSources: { agile: agileSource() } }));
  await f.factory("new --product --flow agile@7.2.1 a cart pricing tool", c);
  assert.deepEqual([json(dir, "tools/flow/agile/.origin.json").source, json(dir, "tools/flow/agile/.origin.json").from, Object.keys(json(dir, "factory/pack-tests.json"))], ["git", agileSource(), ["agile@7.2.1"]], "fetched from its folder in the repository, and its self-test is on record");

  // The pack is copied into the project and locked; the resolved flow is Agile's stages, then the factory's.
  assert.ok(existsSync(join(dir, "tools/flow/agile/import.mjs")) && existsSync(join(dir, "tools/flow/agile/skills/agile-agent-po/SKILL.md")));
  assert.deepEqual(json(dir, "factory/flow.resolved.json").stages.map((s: any) => s.id), ["interview", "architecture", "stories", "import", "contract", "design", "tests", "testcheck", "plan", "approve"]);
  const call = async (toolName: string, input: any) => (await f.emit("tool_call", { toolName, input }, c))[0];
  assert.ok((await call("write", { path: "tools/flow/agile/import.mjs" }))?.block, "the converter is the human's, not the model's");

  // Clarify: Agile's prompt, with the analyst's and the PM's skills, and only those.
  const clarify = f.sent.at(-1)!.text;
  assert.match(clarify, /^# Planning with Agile: Clarify/);
  assert.match(clarify, /a cart pricing tool/);
  assert.match(clarify, /--- Skill: tools\/flow\/agile\/skills\/agile-agent-analyst\n---\nname: agile-agent-analyst/);
  assert.match(clarify, /--- Skill: tools\/flow\/agile\/skills\/agile-agent-pm\n/);
  assert.deepEqual([...clarify.matchAll(/^--- Skill: (.*)$/gm)].map((m) => m[1]), ["tools/flow/agile/skills/agile-agent-analyst", "tools/flow/agile/skills/agile-agent-pm"]);
  await f.factory("next", c);
  assert.match(lastNote(f), /DECISIONS\.md does not exist yet/, "the interview's engine check still applies");
  write(dir, { "factory/draft/DECISIONS.md": DECISIONS });
  // #107: the pack names _agile-output/ for Clarify, so the brief it writes is accepted with Clarify (and with the decisions).
  write(dir, { "_agile-output/initiative-tiny-shop/brief.md": "# Brief\nA cart pricing tool.\n" });
  assert.equal(await call("write", { path: "_agile-output/initiative-tiny-shop/brief.md" }), undefined, "nothing is locked while planning");
  await f.factory("next", c);
  assert.deepEqual(Object.keys(planning(dir).accepted).sort(), ["_agile-output/initiative-tiny-shop/brief.md", "factory/draft/DECISIONS.md"]);

  // Architecture: the architect's skill; the stage needs an arch….md.
  assert.match(f.sent.at(-1)!.text, /^# Planning with Agile: Architecture[\s\S]*--- Skill: tools\/flow\/agile\/skills\/agile-agent-architect\n/);
  await f.factory("next", c);
  assert.match(lastNote(f), /An architecture document .* failed \(exit 1\): ✗ No architecture document in _agile-output\//);
  cpSync(SAMPLE, join(dir, "_agile-output"), { recursive: true });
  const story = "_agile-output/initiative-tiny-shop/tickets/epic-cart/tickets/story-shoppers-remove-an-item.md";
  const keep = readFileSync(join(dir, story), "utf8");
  rmSync(join(dir, story));
  await f.factory("next", c);

  // Stories: the product owner's skill; an entry without its refined story file is refused by the converter's check.
  assert.match(f.sent.at(-1)!.text, /^# Planning with Agile: Stories[\s\S]*--- Skill: tools\/flow\/agile\/skills\/agile-agent-po\n/);
  await f.factory("next", c);
  assert.match(lastNote(f), /Every story can be imported.* failed \(exit 1\): ✗ .*entry 1\.2 "Shoppers remove an item" has no story file/);
  write(dir, { [story]: keep });
  await f.factory("next", c);

  // Import: a command stage; it wrote the contract and the milestones, and its output is evidence.
  assert.deepEqual([planning(dir).stage, planning(dir).ran.state, planning(dir).problems], ["import", "done", []]);
  assert.match(readFileSync(join(dir, "factory/evidence/planning/import.txt"), "utf8"), /✓ 3 stories → 3 milestones, 6 requirements/);
  assert.equal(readFileSync(join(dir, "factory/CONTRACT.md"), "utf8"), readFileSync(join(PACK, "examples/shop/out/factory/CONTRACT.md"), "utf8"));
  await f.factory("next", c);

  // Contract: the engine's checks pass on the import; changing a requirement by hand is refused.
  assert.match(f.sent.at(-1)!.text, /^# Planning with Agile: Contract/);
  assert.equal(await call("bash", { command: "node tools/flow/agile/import.mjs --check contract" }), undefined, "#86: the model can run the pack's own check right after the import");
  const contract = readFileSync(join(dir, "factory/CONTRACT.md"), "utf8");
  write(dir, { "factory/CONTRACT.md": contract.replace("exit with code 2", "exit with code 3") });
  await f.factory("next", c);
  assert.match(lastNote(f), /The contract's requirements are the ones imported from the stories failed/);
  write(dir, { "factory/CONTRACT.md": contract.replace("## Seams\n", "## Seams\n\n- `node bin/shop.mjs <command>` prints `total <cents>`\n") });
  await f.factory("next", c);

  // Design (#277): the factory's own stage; the modules carry the imported requirements and the plan must stay inside them.
  assert.match(f.sent.at(-1)!.text, /: Design\n/);
  await f.factory("next", c);
  assert.match(lastNote(f), /factory\/design\.json does not exist yet/);
  write(dir, { "factory/design.json": JSON.stringify({ modules: [{ id: "shop", files: ["src/**", "bin/**"], does: "prices a cart", uses: [], requirements: ["R1", "R2", "R3", "R4", "R5", "R6"] }], external: [], decisions: [] }, null, 2) });
  await f.factory("next", c);

  // Tests: one file per imported gate, every requirement named, all failing first: the engine's checks of standard.
  assert.match(f.sent.at(-1)!.text, /^# Planning with Agile: Acceptance tests from the stories' checks/);
  write(dir, { "factory/acceptance/m1-shoppers-add-items-to-the-cart.test.mjs": failing(["R1", "R2"]), "factory/acceptance/m2-shoppers-remove-an-item.test.mjs": failing(["R3"]) });
  await f.factory("next", c);
  assert.match(lastNote(f), /R4 has no test \(put \[R4\] in a test name\)/);
  write(dir, { "factory/acceptance/m2-shoppers-remove-an-item.test.mjs": failing(["R3", "R4"]), "factory/acceptance/m3-shoppers-pay-less-with-a-code.test.mjs": failing(["R5", "R6"]) });
  await f.factory("next", c);
  assert.equal(planning(dir).stage, "testcheck");
  await f.factory("next skip", c);
  assert.equal(events(dir, "testcheck-skipped").length, 1);
  assert.equal(w.log().length, 1, "one read-only quick check, no Agile session");

  // Plan (#61): the starter keys are added around the imported milestones, which the plan stage may not change.
  assert.equal(planning(dir).stage, "plan");
  assert.match(f.sent.at(-1)!.text, /^# Planning with Agile: Plan/);
  const plan = json(dir, "factory/plan.json");
  assert.deepEqual(plan.milestones.map((m: any) => [m.id, m.needs]), [["M1", []], ["M2", ["M1"]], ["M3", ["M1", "M2"]]]);
  assert.ok(plan.lint?.length && plan.rules.some((r: any) => r.id === "no-network") && plan.commands.gates, "the starter keys are there");
  const steps: Record<string, string> = { M1: "src/cart.mjs", M2: "src/remove.mjs", M3: "src/codes.mjs" };
  const done = { ...plan, tryout: { kind: "cli", examples: [{ title: "add", run: "node bin/shop.mjs add tea 250 2", expect: "total 500" }] },
    milestones: plan.milestones.map((m: any) => ({ ...m, steps: [{ id: "a", goal: m.goal, files: [steps[m.id]] }] })) };
  write(dir, { "factory/plan.json": JSON.stringify({ ...done, milestones: done.milestones.map((m: any) => (m.id === "M3" ? { ...m, needs: ["M2"] } : m)) }, null, 2) });
  await f.factory("next", c);
  assert.match(lastNote(f), /The plan's milestones .* are the ones imported from the stories failed/);
  write(dir, { "factory/plan.json": JSON.stringify(done, null, 2) });
  await f.factory("next", c);
  assert.equal(planning(dir).stage, "approve", JSON.stringify(planning(dir).problems));

  // Approval hashes the pack with the rest: what the human approves is what runs.
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  const approved = Object.keys(json(dir, "factory/approvals.json").files);
  for (const p of ["tools/flow/agile/import.mjs", "tools/flow/agile/flow.json", "tools/flow/agile/skills/agile-agent-po/SKILL.md", "factory/flow.resolved.json"]) assert.ok(approved.includes(p), p);
  // #107: the documents the flow's stages wrote outside factory/ are the source of the contract: approved and locked with the rest.
  assert.deepEqual(json(dir, "factory/approvals.json").docs, ["_agile-output/**"]);
  assert.ok(approved.includes(story) && approved.includes("_agile-output/initiative-tiny-shop/brief.md"), "every Agile document is hashed");
  const ev = events(dir, "approved").at(-1)!;
  assert.equal(ev.documents, approved.filter((p) => !p.startsWith("tools/flow/agile/")).length, "and counted among the documents the person approved");
  assert.match((await call("write", { path: story })).reason, /locked/);
  assert.match((await call("bash", { command: "rm -rf _agile-output" })).reason, /may modify locked files \(_agile-output\)/);
  assert.equal(await call("bash", { command: "cat _agile-output/initiative-tiny-shop/brief.md" }), undefined, "reading stays free");
  write(dir, { [story]: keep + "\nchanged after approval\n" });
  await f.factory("run", c);
  assert.match(lastNote(f), new RegExp(`cannot run\\. approvals: ${story.replace(/[.]/g, "\\.")}: changed after approval`));
  write(dir, { [story]: keep });
  await f.factory("status", c);
  assert.match(lastNote(f), /^approvals: ok/);
  // An approval given before these documents were covered names none, and is still valid: nothing is "added after approval".
  const old = json(dir, "factory/approvals.json"); delete old.docs; for (const k of Object.keys(old.files)) if (k.startsWith("_agile-output/")) delete old.files[k];
  writeFileSync(join(dir, "factory/approvals.json"), JSON.stringify(old, null, 1) + "\n");
  await f.factory("status", c);
  assert.match(lastNote(f), /^approvals: ok/);
  assert.equal(await call("write", { path: story }), undefined, "and it does not lock what it did not cover");
  // The build gets no Agile skill: only the advisory review stage the pack adds names one.
  const build = json(dir, "factory/flow.resolved.json").pipeline.add;
  assert.deepEqual(build.map((s: any) => [s.id, s.blocking, s.skills]), [["agile-review", false, ["tools/flow/agile/skills/agile-code-review"]]]);
});
