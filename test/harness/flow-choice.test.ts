// Choosing the flow (#111): a project that holds a flow of its own in tools/flow/ is not planned with the standard flow
// without a word. The person names the flow once, the factory remembers it, and the chosen flow is what runs: its first
// stage, its stage count, and no interview when the flow left it out.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { project, write } from "../helpers.ts";
import { events, loadHarness, useFakeWorker } from "./fake-pi.ts";
import { PROJECT_FLOW, RESOLVED } from "../../src/flow/flow.ts";
import { stagePrompt } from "../../src/planning/planning.ts";
import { catalogText } from "../../src/project/bundles.ts";

const SETTINGS = "factory/settings.json";
const json = (dir: string, f: string) => JSON.parse(readFileSync(join(dir, f), "utf8"));
const notes = (f: any) => f.notes.map((n: any) => n.text).join("\n");
const lastNote = (f: any) => f.notes.at(-1)!.text;
/** sdlc@1.0.0: a pack on standard@1.0.0 that leaves the interview out and starts with its own PRD stage. */
const sdlc = (stages: any[] = [{ id: "interview", remove: true },
  { id: "prd", before: "contract", title: "PRD", kind: "ask", prompt: "prd.md", produces: "docs/PRD.md", checks: [{ run: "test -s docs/PRD.md", about: "docs/PRD.md is written" }] }]) => ({
  "tools/flow/sdlc/pack.json": JSON.stringify({ id: "sdlc", version: "1.0.0", title: "SDLC", extends: "standard@1.0.0" }),
  "tools/flow/sdlc/flow.json": JSON.stringify({ id: "sdlc", version: "1.0.0", title: "SDLC", extends: "standard@1.0.0", stages }),
  "tools/flow/sdlc/stages/prd.md": "# Planning stage 1 of 9: the PRD\n\nWrite docs/PRD.md for **{idea}**.\n",
});
const started = (dir: string) => existsSync(join(dir, "factory/planning.json")) || existsSync(join(dir, RESOLVED));

test("the terminal, a pack installed and no flow named: it stops, names the pack and both commands, and writes nothing", async () => {
  const dir = project(sdlc());
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("new a command-line tip calculator", c);
  assert.equal(lastNote(f), [
    "factory: planning did not start. This project holds the flow sdlc@1.0.0 (tools/flow/sdlc/), and no flow was named. Say which flow to plan with:",
    "  /factory new --flow sdlc@1.0.0 a command-line tip calculator",
    "  /factory new --flow standard@1.0.0 a command-line tip calculator   (the standard flow)",
    'The choice is remembered for this project, so you are asked once. In the window, pick the flow next to "Start planning".',
  ].join("\n"));
  assert.equal(f.notes.at(-1)!.level, "warning");
  assert.equal(started(dir), false);
  assert.equal(existsSync(join(dir, PROJECT_FLOW)), false); assert.equal(existsSync(join(dir, SETTINGS)), false);
  assert.equal(f.sent.length, 0, "no prompt was sent");
  assert.deepEqual(events(dir, "flow-asked").map((e) => e.flows), [["sdlc@1.0.0"]]);
  assert.equal(events(dir, "planning").length, 0);
});

test("the flow is named (--flow, or the window's picker): the pack's first stage and count, and the choice is remembered", async () => {
  const dir = project(sdlc());
  const f = await loadHarness(); const c = f.ctx(dir);
  // The window's "Start planning" sends { type: "new", idea, flow }, which starts planning exactly as --flow does.
  await f.factory("new --flow sdlc@1.0.0 a tip calculator", c);
  const resolved = json(dir, RESOLVED);
  assert.deepEqual([resolved.id, resolved.chain], ["sdlc", ["sdlc@1.0.0", "standard@1.0.0"]]);
  assert.deepEqual(resolved.stages.map((s: any) => s.id), ["prd", "contract", "design", "tests", "testcheck", "plan", "approve"]);
  assert.deepEqual([json(dir, "factory/planning.json").stage, json(dir, "factory/planning.json").flow], ["prd", "sdlc@1.0.0"]);
  assert.deepEqual(events(dir, "planning").map((e) => [e.stage, e.flow]), [["prd", "sdlc@1.0.0"]]);
  // The brief is the pack's, with the flow's own count, and it says which flow runs.
  const sent = f.sent.at(-1)!.text;
  assert.match(sent, /^# Planning stage 1 of 6: PRD\n\nWrite docs\/PRD\.md for \*\*a tip calculator\*\*\.\n\n## The flow this stage belongs to\n\n/);
  assert.match(sent, /Planning runs the flow sdlc@1\.0\.0 → standard@1\.0\.0\. Its stages, in order: 1\. PRD, 2\. Contract, 3\. Design, 4\. Acceptance tests, 5\. Test the tests, 6\. Plan; then the human approves\. This is stage 1 of 6: PRD\./);
  assert.match(sent, /The files under tools\/flow\/ are the flow's own machinery\./);
  assert.doesNotMatch(sent, /ask_human|Interview the human/);
  // Remembered: factory/flow.json, written by the harness, and said so.
  assert.deepEqual(json(dir, PROJECT_FLOW), { extends: "sdlc@1.0.0" });
  assert.match(notes(f), /factory: sdlc@1\.0\.0 is now this project's flow \(factory\/flow\.json says "extends": "sdlc@1\.0\.0"\), so the next idea does not ask\. Delete that file to choose again/);
  assert.deepEqual(events(dir, "flow-remembered").map((e) => e.flow), ["sdlc@1.0.0"]);
  assert.equal(existsSync(join(dir, SETTINGS)), false);
  // The next idea does not ask, and runs the same flow through the project's flow file.
  const before = f.notes.length;
  await f.factory("new a second idea", c);
  assert.doesNotMatch(f.notes.slice(before).map((n) => n.text).join("\n"), /planning did not start|is now this project's flow/);
  assert.deepEqual([json(dir, "factory/planning.json").stage, json(dir, "factory/planning.json").flow, json(dir, "factory/planning.json").idea], ["prd", PROJECT_FLOW, "a second idea"]);
  assert.deepEqual(json(dir, RESOLVED).chain, ["project@1.0.0", "sdlc@1.0.0", "standard@1.0.0"]);
  assert.match(f.sent.at(-1)!.text, /^# Planning stage 1 of 6: PRD\n[^]*Planning runs the flow factory\/flow\.json → sdlc@1\.0\.0 → standard@1\.0\.0\./);
  assert.equal(events(dir, "flow-remembered").length, 1, "a flow file that exists is never written again");
});

test("a pack that leaves the interview out: nothing demands DECISIONS.md, and the next brief says so", async () => {
  const dir = project(sdlc());
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("new --flow sdlc@1.0.0 a tip calculator", c);
  await f.factory("next", c);
  assert.equal(lastNote(f), "factory: this stage is not done:\n- docs/PRD.md is written failed (exit 1): ");
  write(dir, { "docs/PRD.md": "# PRD\nA tip calculator.\n" });
  await f.factory("next", c);
  const p = json(dir, "factory/planning.json");
  assert.equal(p.stage, "contract");
  assert.doesNotMatch(JSON.stringify([p.problems, f.notes]), /DECISIONS/, "no check and no note asked for the interview's file");
  assert.equal(existsSync(join(dir, "factory/draft/DECISIONS.md")), false);
  const sent = f.sent.at(-1)!.text;
  assert.match(sent, /^# Planning stage 2 of 6: Contract\n/);
  assert.match(sent, /This is stage 2 of 6: Contract\.\n\n[^]*\n\nThis flow has no Interview stage, so there is no factory\/draft\/DECISIONS\.md\. Do not write it and do not interview the human for it\. Where this brief names that file, use the human's request and what the earlier stages of this flow wrote \(docs\/PRD\.md\) instead\.\n$/);
  assert.deepEqual(Object.keys(p.accepted), ["docs/PRD.md"], "the pack's document was accepted in the interview's place");
});

test("restart with such a flow starts again at the flow's first stage, not at an interview", async () => {
  const dir = project(sdlc());
  useFakeWorker([], dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("new --flow sdlc@1.0.0 a tip calculator", c);
  await f.factory("restart", c);
  assert.deepEqual([json(dir, "factory/planning.json").stage, json(dir, "factory/planning.json").problems, json(dir, "factory/planning.json").flow], ["prd", ["the prd has not finished yet"], "sdlc@1.0.0"]);
  const n = f.sent.length;
  await f.emit("session_start", { reason: "new" }, c);
  assert.equal(f.sent.length, n + 1);
  assert.match(f.sent.at(-1)!.text, /^# Planning stage 1 of 6: PRD\n\nWrite docs\/PRD\.md for \*\*a tip calculator\*\*\./);
});

test("the standard flow, chosen although a pack is installed, is remembered too, and a change still gets the change flow", async () => {
  const dir = project(sdlc());
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("new --flow standard@1.0.0 a tip calculator", c);
  assert.deepEqual(json(dir, SETTINGS), { flow: "standard" });
  assert.match(notes(f), /factory: this project now plans with the standard flow \(factory\/settings\.json says "flow": "standard"\), so the next idea does not ask\. Remove that line to choose again/);
  assert.equal(existsSync(join(dir, PROJECT_FLOW)), false, "the standard flow is not pinned in a flow file: a later change keeps the change flow");
  assert.deepEqual([json(dir, "factory/planning.json").stage, json(dir, "factory/planning.json").flow], ["interview", "standard@1.0.0"]);
  assert.equal(f.sent.at(-1)!.text, stagePrompt("1-interview.md", { idea: "a tip calculator", bundles: catalogText(dir) }), "the standard brief, as it is");
  const before = f.notes.length;
  await f.factory("new another idea", c);
  assert.equal(f.notes.length, before, "not asked, and nothing more to say");
  assert.deepEqual([json(dir, "factory/planning.json").idea, json(dir, "factory/planning.json").flow, json(dir, RESOLVED).chain], ["another idea", "standard@1.0.0", ["standard@1.0.0"]]);
  // Choosing the pack later replaces that choice.
  await f.factory("new --flow sdlc@1.0.0 a third idea", c);
  assert.deepEqual([json(dir, SETTINGS), json(dir, PROJECT_FLOW)], [{}, { extends: "sdlc@1.0.0" }]);
});

test("a chosen pack that is misconfigured stops the start, naming the file and the problem; never the standard flow instead", async () => {
  const bad = project(sdlc([{ id: "sketch", before: "contract", title: "Sketch", prompt: "sketch.md" }]));
  const f = await loadHarness();
  await f.factory("new --flow sdlc@1.0.0 a tip calculator", f.ctx(bad));
  assert.equal(lastNote(f), "factory: the flow sdlc@1.0.0 is refused, it would break the factory's rules:\n"
    + '- shape: stage "sketch" sends the prompt sketch.md, which does not exist: tools/flow/sdlc/stages/sketch.md is not there\n'
    + "The flow's file is tools/flow/sdlc/flow.json");
  assert.equal(f.notes.at(-1)!.level, "error");
  assert.deepEqual([started(bad), existsSync(join(bad, PROJECT_FLOW)), f.sent.length], [false, false, 0]);

  const broken = project({ ...sdlc(), "tools/flow/sdlc/flow.json": "{ not json" });
  await f.factory("new --flow sdlc@1.0.0 a tip calculator", f.ctx(broken));
  assert.match(lastNote(f), /^factory: cannot use the flow sdlc@1\.0\.0: tools\/flow\/sdlc\/flow\.json: .*JSON/);
  assert.deepEqual([started(broken), existsSync(join(broken, PROJECT_FLOW)), f.sent.length], [false, false, 0]);
  // Unnamed, the unreadable pack is not skipped either: the person is told, and nothing starts.
  await f.factory("new a tip calculator", f.ctx(broken));
  assert.match(lastNote(f), /planning did not start\. This project holds flows in tools\/flow\/ that cannot be read, and no flow was named[^]*\nNot usable: tools\/flow\/sdlc\/flow\.json is missing, is not valid JSON, or has no id and version\.\n/);
  assert.equal(started(broken), false);

  const core = project(sdlc([{ id: "tests", remove: true }]));
  await f.factory("new --flow sdlc@1.0.0 a tip calculator", f.ctx(core));
  assert.equal(lastNote(f), "factory: the flow sdlc@1.0.0 is refused, it would break the factory's rules:\n"
    + '- R2: this flow has no "tests" stage, so no requirement gets a test\n' + "The flow's file is tools/flow/sdlc/flow.json");
  assert.equal(started(core), false);
});

test("no pack installed and nothing named: the standard flow as before, nothing asked and nothing remembered", async () => {
  const dir = project();
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("new a tip calculator", c);
  assert.deepEqual(f.notes, []);
  assert.deepEqual([json(dir, "factory/planning.json").stage, json(dir, "factory/planning.json").flow, json(dir, RESOLVED).chain], ["interview", "standard@1.0.0", ["standard@1.0.0"]]);
  assert.equal(f.sent.at(-1)!.text, stagePrompt("1-interview.md", { idea: "a tip calculator", bundles: catalogText(dir) }));
  assert.deepEqual([existsSync(join(dir, PROJECT_FLOW)), existsSync(join(dir, SETTINGS)), existsSync(join(dir, "tools/flow"))], [false, false, false]);
  // Naming the standard flow where there is nothing to choose from remembers nothing either.
  await f.factory("new --flow standard@1.0.0 a tip calculator", c);
  assert.deepEqual([f.notes.length, existsSync(join(dir, SETTINGS))], [0, false]);
});

test("a pack an earlier plan was made with is used again without asking", async () => {
  const dir = project({ ...sdlc(), "factory/plan.json": JSON.stringify({ flow: "sdlc@1.0.0" }) });
  const f = await loadHarness();
  await f.factory("new a tip calculator", f.ctx(dir));
  assert.deepEqual([json(dir, "factory/planning.json").stage, json(dir, "factory/planning.json").flow], ["prd", "sdlc@1.0.0"]);
  assert.equal(existsSync(join(dir, PROJECT_FLOW)), false, "nobody named a flow now, so nothing new is remembered");
});

test("/factory signoff while planning has no plan yet says when the sign-offs are asked, not that the project is missing (#113)", async () => {
  const dir = project(sdlc());
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("new --flow sdlc@1.0.0 a tip calculator", c);
  await f.factory("signoff", c);
  assert.match(lastNote(f), /no sign-off is waiting yet\. The flow's planning sign-offs are asked once the plan is written, at the Approve stage/);
  assert.doesNotMatch(lastNote(f), /Start with \/factory new/);
});
