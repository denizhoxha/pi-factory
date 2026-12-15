import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { RESOLVED } from "../../src/flow/flow.ts";
import { GATE_M1, makeProject, plan } from "./setup.ts";
import { CONTRACT, DESIGN_JSON, project, write } from "../helpers.ts";
import { events, loadHarness, useFakeWorker } from "./fake-pi.ts";
import { shapeText } from "../../src/planning/planning.ts";

const DECISIONS = "## Decisions\n1. a\n2. b\n3. c\n## Out of scope\nx\n## Anti-goals\ny\n## Open questions\nNone\n";
const lastNote = (f: any) => f.notes.at(-1)!.text;

test("planning: stage by stage, checked by code; approval locks the files", async () => {
  const dir = project();
  const w = useFakeWorker([{ match: "^You check acceptance tests|testsanity|CANNOT-PASS", text: "NONE" }], dir);
  const f = await loadHarness();
  const c = f.ctx(dir);
  await f.emit("session_start", { reason: "startup" }, c);
  await f.factory("new", c);
  assert.match(lastNote(f), /describe what to build/);
  await f.factory("new a calculator", c);
  assert.match(f.sent.at(-1)!.text, /^# Planning stage 1 of \d: /);
  // #187: the interview offers the bundles, with their layers and tools, before it asks about folders and tools.
  assert.match(f.sent.at(-1)!.text, /The bundle comes before any question about folders[^]*`ts-three-tier@1\.1\.0`: [^]*Tools it installs: typescript 6\.0\.3/);
  assert.ok(!f.sent.at(-1)!.text.includes("{bundles}"));
  assert.equal(JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).stage, "interview");
  await f.factory("next", c);
  assert.match(lastNote(f), /this stage is not done:\n- factory\/draft\/DECISIONS\.md does not exist yet/);

  // Nothing is locked while planning, except the prompts and the human's settings.
  const call = async (toolName: string, input: any) => (await f.emit("tool_call", { toolName, input }, c))[0];
  assert.equal(await call("write", { path: join(dir, "factory/draft/DECISIONS.md") }), undefined);
  assert.match((await call("write", { path: "factory/stages/worker.md" })).reason, /prompts the human controls/);
  assert.match((await call("edit", { path: "factory/settings.json" })).reason, /factory\/settings\.json is the human's/);
  assert.match((await call("bash", { command: "echo x > factory/stages/review.md" })).reason, /prompts the human controls/);
  assert.equal(await call("bash", { command: "cat factory/stages/review.md" }), undefined);

  write(dir, { "factory/draft/DECISIONS.md": DECISIONS });
  await f.factory("next", c);
  assert.match(f.sent.at(-1)!.text, /^# Planning stage 2 of \d: /);
  write(dir, { "factory/CONTRACT.md": CONTRACT });
  await f.factory("next", c);
  // #277: the design comes before the tests; code checks it and writes the page a person reads.
  assert.match(f.sent.at(-1)!.text, /^# Planning stage 3 of 6: Design/);
  await f.factory("next", c);
  assert.match(lastNote(f), /this stage is not done:\n- factory\/design\.json does not exist yet/);
  write(dir, { "factory/design.json": JSON.stringify({ modules: [{ id: "code", files: ["src/**"], does: "x", uses: [], requirements: ["R1"] }], external: [], decisions: [] }) });
  await f.factory("next", c);
  assert.match(lastNote(f), /no module of the design carries R2, R3/);
  write(dir, { "factory/design.json": DESIGN_JSON });
  await f.factory("next", c);
  assert.match(readFileSync(join(dir, "factory/DESIGN.md"), "utf8"), /^# Design\n[^]*\| code \| `src\/\*\*`/);
  write(dir, { "factory/acceptance/m1.test.mjs": "// [R1] [R2] [R3]\n" + GATE_M1 });
  await f.factory("next", c);
  assert.equal(JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).stage, "testcheck");
  await f.factory("next skip", c);
  assert.deepEqual(w.log().map((x) => x.readonly), [true], "one read-only quick check of the tests");
  assert.equal(events(dir, "testcheck-skipped").length, 1);
  assert.ok(existsSync(join(dir, "tools/lint.mjs")), "the starter linter is installed at the plan stage");
  const skeleton = JSON.parse(readFileSync(join(dir, "factory/plan.json"), "utf8"));
  assert.deepEqual(skeleton.approved, ["factory/CONTRACT.md", "factory/plan.json", "factory/acceptance/**", "tools/**", "factory/design.json", "factory/DESIGN.md"]);
  writeFileSync(join(dir, "factory/plan.json"), JSON.stringify(plan({ name: "calc", milestones: [{ id: "M1", goal: "g", gate: "node factory/acceptance/m1.test.mjs" }] }), null, 2));
  await f.factory("next", c);
  assert.equal(JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).stage, "approve");
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  // The flow the project planned with is approved and locked with the rest (#46).
  assert.match(lastNote(f), /factory: approved 7 files/);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(dir, "factory/approvals.json"), "utf8")).files).sort(),
    ["factory/CONTRACT.md", "factory/DESIGN.md", "factory/acceptance/m1.test.mjs", "factory/design.json", "factory/flow.resolved.json", "factory/plan.json", "tools/lint.mjs"]);

  // Approved: the locked files are refused to the model, by tool and by shell.
  assert.match((await call("write", { path: "factory/CONTRACT.md" })).reason, /factory\/CONTRACT\.md is locked/);
  assert.match((await call("edit", { path: join(dir, "tools/lint.mjs") })).reason, /tools\/lint\.mjs is locked/);
  assert.match((await call("bash", { command: "echo x > factory/plan.json" })).reason, /may modify locked files \(factory\/plan\.json\)/);
  assert.match((await call("bash", { command: "sed -i s/a/b/ tools/lint.mjs" })).reason, /may modify locked files \(tools\)/);
  assert.equal(await call("bash", { command: "node tools/lint.mjs a.js && rm /tmp/x" }), undefined, "reading tools/ is fine");
  assert.equal(await call("bash", { command: `cat ${dir}/factory/CONTRACT.md` }), undefined);
  assert.equal(await call("write", { path: "src/app.js" }), undefined);
  assert.match((await call("bash", { command: "curl https://example.com" })).reason, /^\[no-network\]/);
  assert.equal(await call("bash", { command: "ls -la" }), undefined);
  assert.equal(events(dir, "blocked").length, 4);
  assert.equal(events(dir, "regulated").length, 1);
});

test("the lint hook appends problems to the tool result of a write", async () => {
  const dir = makeProject(plan(), { "tools/lint.mjs": "console.log('a.js:1 [x] bad'); process.exit(1);\n" });
  useFakeWorker([], dir);
  const f = await loadHarness();
  const c = f.ctx(dir);
  await f.factory("status", c);
  const r = (await f.emit("tool_result", { toolName: "write", input: { path: "src/a.js" }, content: [{ type: "text", text: "written" }] }, c))[0];
  assert.deepEqual(r.content[0], { type: "text", text: "written" });
  assert.match(r.content[1].text, /^\nLint found problems in src\/a\.js\. Fix them before you continue:\na\.js:1 \[x\] bad/);
  assert.equal((await f.emit("tool_result", { toolName: "write", input: { path: "notes.txt" } }, c))[0], undefined, "no lint rule for .txt");
  assert.equal((await f.emit("tool_result", { toolName: "bash", input: { command: "x" } }, c))[0], undefined);
  assert.equal((await f.emit("tool_result", { toolName: "write", isError: true, input: { path: "a.js" } }, c))[0], undefined);
  assert.equal(events(dir, "lint").length, 1);
});

test("planning goes back to the model when its check fails, three times at most, and not when it asked the human", async () => {
  const dir = project();
  useFakeWorker([], dir);
  const f = await loadHarness();
  const c = f.ctx(dir);
  await f.factory("new a todo list", c);
  write(dir, { "factory/draft/DECISIONS.md": DECISIONS });
  await f.factory("next", c);
  const before = f.sent.length;
  await f.emit("message_end", { message: { role: "assistant", content: [{ type: "text", text: "I wrote the contract." }] } }, c);
  for (let i = 0; i < 4; i++) await f.emit("agent_settled", {}, c);
  const fixes = f.sent.slice(before).map((x) => x.text);
  assert.equal(fixes.length, 3);
  assert.equal(fixes[0], "The harness checked this planning step and it is not done (automatic check 1 of 3). Fix these, then stop:\n- factory/CONTRACT.md does not exist yet");
  // #246: from the second failed check on, the refusal carries what the check looks for: the file's shape as a filled example.
  assert.equal(fixes[1], `The harness checked this planning step and it is not done (automatic check 2 of 3). Fix these, then stop:\n- factory/CONTRACT.md does not exist yet\n\n${shapeText(["factory/CONTRACT.md does not exist yet"], "new")}`);
  assert.match(fixes[2], /automatic check 3 of 3[\s\S]*expects of factory\/CONTRACT\.md, filled with an example[\s\S]*\n## Seams\n/);
  assert.deepEqual(events(dir, "shape-shown").map((e) => [e.try, e.files]), [[2, ["factory/CONTRACT.md"]], [3, ["factory/CONTRACT.md"]]]);
  write(dir, { "factory/CONTRACT.md": "## Requirements\n- R1. x\n" });
  await f.emit("message_end", { message: { role: "assistant", content: "Should I add more?" } }, c);
  await f.emit("agent_settled", {}, c);
  assert.equal(f.sent.length, before + 3, "pi asked the human a question: no automatic fix");
  assert.equal(events(dir, "auto-fix").length, 3);
});

test("triage suggests a path; light planning starts a one-screen plan", async () => {
  const dir = makeProject(plan(), { "src/app.js": "x" });
  const w = useFakeWorker([{ match: "triage|how much planning|Suggest", text: 'thinking...\n{"path":"light","confidence":90,"reasons":[{"label":"Small","text":"one file"}],"files":["src/app.js"]}' }], dir);
  const f = await loadHarness();
  const c = f.ctx(dir);
  await f.factory("triage", c);
  assert.match(f.notes.at(-2)!.text, /describe what you want first/);
  assert.equal(lastNote(f), "factory: no suggestion");
  await f.factory("triage add a button", c);
  assert.equal(w.log()[0].readonly, true);
  assert.match(lastNote(f), /^factory: suggested path: light \(90% sure\)\n- Small: one file/);
  await f.factory("light", c);
  assert.equal(lastNote(f), "factory: say what to do, e.g. /factory light <the request>");
  await f.factory("light add a button", c);
  const pj = JSON.parse(readFileSync(join(dir, "factory/plan.json"), "utf8"));
  assert.deepEqual(["light" in pj, pj.maxAttempts, pj.cap.runTokens, JSON.parse(readFileSync(join(dir, RESOLVED), "utf8")).profile], [false, 2, 40000, "light"]);
  assert.ok(events(dir, "planning").at(-1).archived, "the earlier plan was put away, not deleted");
  assert.match(f.sent.at(-1)!.text, /add a button/);
});

test("restart puts unapproved drafts away and starts the interview again", async () => {
  const dir = project();
  useFakeWorker([], dir);
  const f = await loadHarness();
  const c = f.ctx(dir);
  await f.factory("restart", c);
  assert.match(lastNote(f), /nothing to restart/);
  await f.factory("new a clock", c);
  write(dir, { "factory/draft/DECISIONS.md": DECISIONS });
  let fresh = 0;
  await f.factory("restart", f.ctx(dir, { newSession: async () => { fresh++; } }));
  assert.equal(fresh, 1); assert.equal(existsSync(join(dir, "factory/draft/DECISIONS.md")), false);
  assert.ok(events(dir, "planning-restart")[0].archived);
  await f.emit("session_start", { reason: "new" }, c);
  assert.match(f.sent.at(-1)!.text, /^# Planning stage 1 of/);
  write(dir, { "factory/approvals.json": "{}" });
  await f.factory("restart", c);
  assert.match(lastNote(f), /this project is approved/);
});

test("the window feed handlers run without a window", async () => {
  const dir = makeProject();
  useFakeWorker([], dir);
  const f = await loadHarness();
  const c = f.ctx(dir);
  await f.emit("session_start", {}, c);
  await f.emit("message_end", { message: { role: "user", content: "# Planning stage 1 of 5: Interview\n..." } }, c);
  await f.emit("message_end", { message: { role: "toolResult", content: "x" } }, c);
  await f.emit("message_end", {}, c);
  await f.emit("message_update", { message: { content: [{ type: "text", text: "hi" }] } }, c);
  await f.emit("tool_execution_start", { toolName: "bash", args: { command: "ls" } }, c);
  await f.emit("tool_execution_start", { toolName: "ask_human", args: {} }, c);
  await f.emit("agent_start", {}, c);
  await f.emit("agent_settled", { aborted: true }, c);
  await f.emit("session_shutdown", {}, c);
  assert.equal((globalThis as any).__piFactoryLoaded, false);
  assert.equal(f.sessionName(), "factory · Demo App");
  assert.equal(JSON.parse(readFileSync(join(dir, "factory/sessions.jsonl"), "utf8").split("\n")[0]).id, "main-session");
});

test("planning: two clicks on Accept at once leave one stage, never two: the test check is not passed unseen", async () => {
  const dir = project();
  useFakeWorker([], dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.emit("session_start", { reason: "startup" }, c);
  await f.factory("new a calculator", c);
  write(dir, { "factory/draft/DECISIONS.md": DECISIONS }); await f.factory("next", c);
  write(dir, { "factory/CONTRACT.md": CONTRACT }); await f.factory("next", c);
  write(dir, { "factory/design.json": DESIGN_JSON }); await f.factory("next", c);
  write(dir, { "factory/acceptance/m1.test.mjs": "// [R1] [R2] [R3]\n" + GATE_M1 });
  const stage = () => JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).stage;
  assert.equal(stage(), "tests");
  await Promise.all([f.factory("next", c), f.factory("next", c)]);
  assert.equal(stage(), "testcheck", "the second click did not accept the stage the first one opened");
  assert.ok(f.notes.some((n: any) => /this stage is still being checked/.test(n.text)));
  await f.factory("next", c);
  assert.equal(stage(), "testcheck"); assert.match(lastNote(f), /The tests have not been checked yet/);
});

test("interview: while pi asks, nothing is sent back; once the decisions are written and incomplete, the check goes back to pi (#130)", async () => {
  const dir = project();
  useFakeWorker([], dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("new a todo list", c);
  const before = f.sent.length;
  await f.emit("message_end", { message: { role: "assistant", content: "Noted." } }, c);
  await f.emit("agent_settled", {}, c);
  assert.equal(f.sent.length, before, "no decisions file yet: the interview is the person's and pi's, the harness stays out");
  // A company prompt that does not name the sections: pi writes its own headings.
  write(dir, { "factory/draft/DECISIONS.md": "## Decisions\n1. a\n2. b\n3. c\n## Open items\nNone\n" });
  await f.emit("message_end", { message: { role: "assistant", content: "Written to factory/draft/DECISIONS.md." } }, c);
  await f.emit("agent_settled", {}, c);
  assert.equal(f.sent.length, before + 1);
  assert.match(f.sent.at(-1)!.text, /automatic check 1 of 3\). Fix these, then stop:\n- DECISIONS\.md has no "## Out of scope" section/);
  assert.deepEqual(events(dir, "auto-fix").map((e) => [e.stage, e.try]), [["interview", 1]]);
});
