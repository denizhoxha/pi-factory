// A project's flow is resolved and checked against the rules before planning and at approval, then locked (#46).
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { approveAndRun, makeProject, plan } from "./setup.ts";
import { project, write } from "../helpers.ts";
import { events, loadHarness, useFakeWorker } from "./fake-pi.ts";
import { RESOLVED } from "../../src/flow/flow.ts";

const lastNote = (f: any) => f.notes.at(-1)!.text;
const flowFile = (id: string, body: any) => ({ [`tools/flow/${id}/flow.json`]: JSON.stringify({ id, version: "1.0.0", title: id, ...body }) });
const standardStages = () => JSON.parse(readFileSync(join(import.meta.dirname, "../../flows/standard/flow.json"), "utf8")).stages;

test("a flow without the test check is refused before planning, naming R3; nothing is written", async () => {
  const dir = project(flowFile("lean", { stages: standardStages().filter((s: any) => s.id !== "testcheck") }));
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("new --flow lean@1.0.0 a calculator", c);
  assert.match(lastNote(f), /the flow lean@1\.0\.0 is refused, it would break the factory's rules:\n- R3: this flow has no "testcheck" stage, so no test would be tested/);
  assert.equal(existsSync(join(dir, "factory/planning.json")), false);
  assert.equal(existsSync(join(dir, RESOLVED)), false);
  assert.equal(f.sent.length, 0, "no prompt was sent");
  assert.deepEqual(events(dir, "flow-refused").map((e) => e.flow), ["lean@1.0.0"]);
});

test("a flow that does not exist cannot be used", async () => {
  const dir = project();
  const f = await loadHarness();
  await f.factory("new --flow nope@1.0.0 a calculator", f.ctx(dir));
  assert.match(lastNote(f), /cannot get the packs of nope@1\.0\.0:\n- flow "nope" does not exist: pi-factory does not ship it/);
});

test("a valid flow from tools/flow/ is resolved, written, used for the stages, and locked while planning", async () => {
  const dir = project(flowFile("briefed", { extends: "standard@1.0.0", stages: [{ id: "brief", title: "Brief", before: "interview", prompt: "1-interview.md", checks: ["decisions"] }] }));
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("new --flow briefed@1.0.0 --product a calculator", c);
  const planning = JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8"));
  assert.deepEqual([planning.stage, planning.flow, planning.mode], ["brief", "briefed@1.0.0", "new"]);
  const resolved = JSON.parse(readFileSync(join(dir, RESOLVED), "utf8"));
  assert.deepEqual(resolved.stages.map((s: any) => s.id), ["brief", "interview", "contract", "design", "tests", "testcheck", "plan", "approve"]);
  assert.match(f.sent.at(-1)!.text, /^# Planning stage 1 of \d: /, "the first stage's prompt was sent");
  const call = async (toolName: string, input: any) => (await f.emit("tool_call", { toolName, input }, c))[0];
  assert.ok((await call("write", { path: join(dir, RESOLVED) }))?.block, "the model cannot change the flow it plans with");
  assert.match((await call("bash", { command: `echo {} > ${RESOLVED}` })).reason, /is the flow the human chose/);
  assert.match((await call("bash", { command: `rm ${RESOLVED}` })).reason, /is the flow the human chose/);
  assert.equal(await call("bash", { command: `cat ${RESOLVED} 2>/dev/null` }), undefined, "reading it is fine");
  // The stage order comes from the resolved flow: leaving "brief" leads to the interview.
  write(dir, { "factory/draft/DECISIONS.md": "## Decisions\n1. a\n2. b\n3. c\n## Out of scope\nx\n## Anti-goals\ny\n## Open questions\nNone\n" });
  await f.factory("next", c);
  assert.equal(JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).stage, "interview");
});

test("the flow is checked again at approval, and changing it after approval stops the run (R1)", async () => {
  const dir = makeProject(plan());
  const good = JSON.parse(readFileSync(join(import.meta.dirname, "../../flows/standard/flow.json"), "utf8"));
  writeFileSync(join(dir, RESOLVED), JSON.stringify({ ...good, stages: good.stages.filter((s: any) => s.id !== "approve") }));
  useFakeWorker([], dir);
  const f = await loadHarness();
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  assert.match(lastNote(f), /cannot approve, the flow would break the factory's rules:\n- R8: this flow has no "approve" stage/);
  assert.equal(existsSync(join(dir, "factory/approvals.json")), false);

  writeFileSync(join(dir, RESOLVED), JSON.stringify(good));
  await approveAndRun(f, dir);
  assert.ok(JSON.parse(readFileSync(join(dir, "factory/approvals.json"), "utf8")).files[RESOLVED], "the flow is hashed with the approved files");
  writeFileSync(join(dir, RESOLVED), JSON.stringify({ ...good, title: "changed" }));
  await f.emit("agent_before_settle", { entries: [] }, f.ctx(dir));
  assert.equal(events(dir, "lock-violation").length, 1);
  await f.factory("run", f.ctx(dir));
  assert.match(lastNote(f), /cannot run\. approvals: factory\/flow\.resolved\.json: changed after approval/);
});
