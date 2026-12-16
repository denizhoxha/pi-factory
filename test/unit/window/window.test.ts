import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { project, read, write } from "../../helpers.ts";
import { type WindowHost, handleWindowMessage } from "../../../src/window/window.ts";
import { tryStop } from "../../../src/plan/tryout.ts";
import { analyze } from "../../../src/sessions/metrics.ts";

/** A host whose every operation is recorded in `calls`; `over` gives state and the answers an operation should return. */
function host(root: string, over: Record<string, any> = {}) {
  const calls: any[] = []; const pushed: any[] = [];
  const spy = (name: string, ret?: (...a: any[]) => any) => (...a: any[]) => { calls.push([name, ...a]); return ret ? ret(...a) : undefined; };
  const names = ["log", "promptsPayload", "doRun", "say", "savePlanning", "tellPi", "startPlanning", "sessionMetrics", "runTestcheck", "reworkPlan", "recordMetrics", "loadPlanOnly", "gate", "approvalDiff", "adaptWork", "adaptRefusal", "adaptCommand", "stopByHuman", "startPath", "leavePath", "settings", "setLimits", "setThinking", "runTriage", "runCommand", "reopenPlanning", "refreshProblems", "publishFromWindow", "pinCheck", "nextStage", "liveState", "lastEvent", "humanPlanChange", "healthProceed", "hashFile", "evidenceText", "doApprove", "diffFor", "changesText", "autoFix", "approveRefusal", "approveApproach", "approveAdapt", "answerSignoff", "addTokens", "addChat", "adaptVersion", "acceptTestcheck", "acceptFindings", "tryAgent", "rejectApproach"];
  const answers: Record<string, (...a: any[]) => any> = { liveState: () => ({}), sessionMetrics: () => ({ signals: [] }), gate: () => ({ pass: true, ms: 1, output: "ok" }), runCommand: () => ({ text: "ran" }), humanPlanChange: () => [], settings: () => ({}), ...over.answers };
  const ops = Object.fromEntries(names.map((n) => [n, spy(n, answers[n])]));
  const execs: any[] = [];
  const h: WindowHost = {
    pi: { exec: async (c: string, a: string[], o: any) => { execs.push([c, ...a]); return over.exec ? over.exec(c, a, o) : { code: 0, stdout: "line\n" }; }, sendUserMessage: spy("sendUserMessage") },
    root, plan: null, planning: null, running: false, scanning: false, working: false, tryAgentState: null,
    pending: null, notice: null, triage: null, modelError: null, metricsWatch: "",
    agents: [], rejected: {}, PLAN: "factory/plan.json", APPROVALS: "factory/approvals.json", SETTINGS: "factory/settings.json", ACCEPTED: "factory/.accepted", FACTORY_ROOT: join(root, "pi-factory"),
    pushState: (x?: any) => { pushed.push(x); }, abs: (p: string) => join(root, p), tail: (s: string) => s,
    ...(ops as any), ...over, answers: undefined,
  } as any;
  const notes: any[] = []; const ctx = { ui: { notify: (t: string, l: string) => notes.push([t, l]) }, abort: over.abort };
  const send = (msg: any) => handleWindowMessage(msg, ctx, h);
  const called = (n: string) => calls.filter((c) => c[0] === n);
  return { h, calls, called, pushed, notes, execs, send, ctx };
}
const plan = (over: any = {}) => ({ name: "demo", milestones: [{ id: "M1", gate: "true" }, { id: "M2", gate: "true" }], ...over });

test("the plan is read again before every message, but not during a run; without a plan, plan messages only say done", async () => {
  const t = host(project());
  await t.send({ type: "run" }); assert.equal(t.called("loadPlanOnly").length, 1); assert.equal(t.called("doRun").length, 0);
  assert.deepEqual(t.pushed.at(-1), { done: true, approval: { files: [], text: "" } });
  const busy = host(project(), { running: true }); await busy.send({ type: "stop" }); assert.equal(busy.called("loadPlanOnly").length, 0); assert.equal(busy.called("stopByHuman").length, 1);
  const scanning = host(project(), { scanning: true }); await scanning.send({ type: "triage-clear" }); assert.equal(scanning.called("loadPlanOnly").length, 0);
});

test("approve, run, scan and gate", async () => {
  const t = host(project(), { plan: plan(), answers: { approvalDiff: () => ({ files: ["a"] }) } });
  await t.send({ type: "approve" }); assert.equal(t.called("doApprove").length, 1); assert.deepEqual(t.pushed.at(-1), { approval: { files: ["a"] } });
  const no = host(project(), { plan: plan(), answers: { approveRefusal: () => "flow broken" } });
  await no.send({ type: "approve" }); assert.deepEqual(no.notes, [["flow broken", "error"]]); assert.equal(no.called("doApprove").length, 0);
  const elsewhere = host(project(), { plan: plan(), answers: { liveState: () => ({ elsewhere: true }) } }); await elsewhere.send({ type: "approve" }); assert.equal(elsewhere.called("doApprove").length, 0);
  const running = host(project(), { plan: plan(), running: true }); await running.send({ type: "approve" }); assert.equal(running.called("doApprove").length, 0);
  await t.send({ type: "run" }); assert.equal(t.called("doRun").length, 1);
  await t.send({ type: "scan" }); assert.deepEqual(t.called("gate").map((c) => c[1].id), ["M1", "M2"]); assert.deepEqual(t.pushed.at(-1), { done: true });
  await t.send({ type: "gate", id: "M2" }); assert.deepEqual(t.pushed.at(-1), { gate: { id: "M2", out: "ok" } });
  assert.deepEqual(t.called("log").at(-1), ["log", "gate", { milestone: "M2", pass: true, ms: 1, by: "harness-scan", out: "ok" }]);
});

test("answer, accepted-diff and accept-again", async () => {
  const dir = project({ "factory/CONTRACT.md": "c" }); let got = "";
  const t = host(dir, { pending: { id: "q1", question: "?", options: [], resolve: (a: string) => { got = a; } }, planning: { active: true, stage: "contract", problems: [], accepted: {} }, answers: { hashFile: () => "h1" } });
  await t.send({ type: "answer", id: "other", text: "no" }); assert.equal(got, "");
  await t.send({ type: "answer", id: "q1" }); assert.equal(got, ""); assert.equal(t.h.pending, null); assert.deepEqual(t.called("addChat")[0], ["addChat", "user", ""]);
  await t.send({ type: "answer", id: "q1", text: "x" });   // nothing waits any more
  await t.send({ type: "accepted-diff", path: "factory/CONTRACT.md" });
  assert.deepEqual(t.execs.at(-1), ["diff", "-uN", "factory/.accepted/factory/CONTRACT.md", "factory/CONTRACT.md"]); assert.deepEqual(t.pushed.at(-1), { acceptedDiff: { path: "factory/CONTRACT.md", text: "line\n" } });
  const empty = host(dir, { exec: () => ({ code: 1 }) }); await empty.send({ type: "accepted-diff", path: "x" }); assert.equal(empty.pushed.at(-1).acceptedDiff.text, "");
  mkdirSync(join(dir, "factory/.accepted/factory"), { recursive: true });
  await t.send({ type: "accept-again", path: "factory/CONTRACT.md" });
  assert.equal(t.h.planning!.accepted!["factory/CONTRACT.md"], "h1"); assert.equal(read(dir, "factory/.accepted/factory/CONTRACT.md"), "c"); assert.equal(t.called("savePlanning").length, 1);
  await t.send({ type: "accept-again", path: "factory/none.md" }); assert.equal(t.called("savePlanning").length, 1);
  const none = host(dir); await none.send({ type: "accept-again", path: "factory/CONTRACT.md" }); assert.deepEqual(none.pushed.at(-1), { done: true });
});

test("metrics, improve, prompts and the prompt files", async () => {
  const dir = project();
  const t = host(dir, { metricsWatch: "project", answers: { promptsPayload: () => "P", sessionMetrics: () => analyze([]) } });
  await t.send({ type: "metrics-watch", on: true }); assert.equal(t.h.metricsWatch, "project");
  await t.send({ type: "metrics-watch", on: false }); assert.equal(t.h.metricsWatch, "");
  await t.send({ type: "metrics", scope: "session" }); assert.equal(t.h.metricsWatch, "session"); assert.deepEqual(t.called("sessionMetrics").at(-1), ["sessionMetrics", t.ctx, "session"]); assert.ok("trend" in t.pushed.at(-1).metrics);
  await t.send({ type: "metrics" }); assert.equal(t.h.metricsWatch, "project");
  await t.send({ type: "improve" }); assert.deepEqual(t.called("log").at(-1), ["log", "improve", { signals: 0 }]); assert.equal(t.called("say").length, 1);
  await t.send({ type: "prompts" }); assert.deepEqual(t.pushed.at(-1), { prompts: "P" });
  // A project's own copy, then the default for every project with a backup, then nothing for an unknown file or an empty text.
  await t.send({ type: "prompt-save", file: "0-discovery.md", text: "mine" }); assert.equal(read(dir, "factory/stages/0-discovery.md"), "mine");
  write(dir, { "pi-factory/stages/0-discovery.md": "old" });
  await t.send({ type: "prompt-save", file: "0-discovery.md", text: "new default", scope: "global" });
  assert.equal(read(dir, "pi-factory/stages/0-discovery.md"), "new default"); assert.equal(readdirSync(join(dir, "pi-factory/stages/.backup")).length, 1);
  await t.send({ type: "prompt-save", file: "nope.md", text: "x" }); assert.equal(existsSync(join(dir, "factory/stages/nope.md")), false);
  await t.send({ type: "prompt-save", file: "0-discovery.md" }); assert.equal(read(dir, "factory/stages/0-discovery.md"), "mine");
  await t.send({ type: "prompt-reset", file: "0-discovery.md" }); assert.equal(existsSync(join(dir, "factory/stages/0-discovery.md")), false);
  assert.equal(readdirSync(join(dir, "factory/.archive")).length, 1);
  await t.send({ type: "prompt-reset", file: "0-discovery.md" }); assert.deepEqual(t.called("log").at(-1)[1], "prompt-reset");
  assert.equal(t.called("log").filter((c) => c[1] === "prompt-reset").length, 1);
});

test("#280 agent-thinking hands the role and the level to the host, shows a refusal, and sends the prompts again", async () => {
  const t = host(project(), { answers: { setThinking: (r: string) => (r === "boss" ? { text: "no such agent", level: "warning" } : { text: "set", level: "info" }) } });
  await t.send({ type: "agent-thinking", role: "worker", level: "high" }); await t.send({ type: "agent-thinking", level: "low" }); await t.send({ type: "agent-thinking", role: "boss", level: "x" });
  assert.deepEqual(t.called("setThinking").map((c) => c.slice(1)), [["worker", "high"], ["", "low"], ["boss", "x"]]);
  assert.deepEqual(t.notes, [["no such agent", "warning"]]);
  assert.equal(t.called("promptsPayload").length, 3);
});

test("agent-model sets or clears a role's model; other roles are ignored", async () => {
  const dir = project(); let st: any = {};
  const t = host(dir, { answers: { settings: () => JSON.parse(JSON.stringify(st)) } });
  await t.send({ type: "agent-model", role: "worker", model: "a/b" }); st = JSON.parse(read(dir, "factory/settings.json")); assert.deepEqual(st.models, { worker: "a/b" });
  await t.send({ type: "agent-model", role: "worker" }); st = JSON.parse(read(dir, "factory/settings.json")); assert.deepEqual(st.models, {});
  assert.deepEqual(t.called("log").at(-1), ["log", "agent-model", { role: "worker", model: "(same as main session)" }]);
  await t.send({ type: "agent-model", role: "decider", model: "d/e" }); assert.deepEqual(JSON.parse(read(dir, "factory/settings.json")).models, { decider: "d/e" });
  await t.send({ type: "agent-model", role: "decider" });
  await t.send({ type: "agent-model", role: "boss", model: "x" }); assert.deepEqual(JSON.parse(read(dir, "factory/settings.json")).models, {});
});

test("restart answers the open question, interrupts pi and sends the command", async (tt) => {
  tt.mock.timers.enable({ apis: ["setTimeout"] });
  let got = ""; let aborted = 0;
  const t = host(project(), { pending: { id: "q", question: "", options: [], resolve: (a: string) => { got = a; } }, abort: () => { aborted++; } });
  await t.send({ type: "restart" }); tt.mock.timers.tick(900);
  assert.equal(got, "(the human restarted planning)"); assert.equal(aborted, 1); assert.deepEqual(t.called("sendUserMessage")[0], ["sendUserMessage", "/factory restart", { expandPromptTemplates: true }]);
  const idle = host(project(), { abort: () => { throw new Error("idle"); } }); await idle.send({ type: "restart" }); tt.mock.timers.tick(900);
  assert.equal(idle.called("sendUserMessage").length, 1);
  const noAbort = host(project()); await noAbort.send({ type: "restart" }); tt.mock.timers.tick(900); assert.equal(noAbort.called("sendUserMessage").length, 1);
});

test("chat and the interview's two buttons", async () => {
  const t = host(project(), { planning: { active: true, stage: "interview", problems: [], answers: 1 } });
  await t.send({ type: "chat", text: "hi" }); await t.send({ type: "chat" }); assert.deepEqual(t.called("tellPi").map((c) => c[1]), ["hi", ""]);
  await t.send({ type: "interview-wrap" }); assert.match(t.called("tellPi").at(-1)[1], /^That is enough questions/); assert.equal(t.called("tellPi").at(-1)[3], true);
  t.h.pending = { id: "q", question: "", options: [], resolve: () => {} };
  await t.send({ type: "interview-redo" }); assert.match(t.called("tellPi").at(-1)[1], /^I am not answering this question now/); assert.equal(t.h.planning!.answers, 0);
  await t.send({ type: "interview-redo" }); assert.equal(t.called("tellPi").length, 4);   // no answer left to take back
  await t.send({ type: "interview-wrap" }); assert.match(t.called("tellPi").at(-1)[1], /^Use your recommendation/);
  const other = host(project(), { planning: { active: true, stage: "contract", problems: [] } }); await other.send({ type: "interview-wrap" }); assert.equal(other.called("tellPi").length, 0);
  const none = host(project()); await none.send({ type: "interview-redo" }); assert.equal(none.called("tellPi").length, 0);
});

test("new, triage, the shorter paths and the way up from one", async () => {
  const dir = project({ "factory/plan.json": "{}", "factory/evidence/M1/x.txt": "e" });
  const t = host(dir, { triage: { x: 1 }, plan: plan({ name: "the plan" }), answers: { lastEvent: (pred: any) => { assert.equal(pred({ event: "escalate" }), true); return { reasons: [{ title: "big", detail: "5 files" }] }; } } });
  await t.send({ type: "new", idea: "an app", mode: "change", flow: "agile" }); assert.equal(t.h.triage, null); assert.deepEqual(t.called("startPlanning")[0].slice(1, 2).concat(t.called("startPlanning")[0].slice(3)), ["an app", "change", "agile", false]);
  await t.send({ type: "new", idea: "on its own", autopilot: true }); assert.equal(t.called("startPlanning")[1][5], true, "Start planning with Autopilot ticked (#190)");
  await t.send({ type: "new", mode: "odd" }); assert.deepEqual(t.called("startPlanning")[2].slice(3), [undefined, undefined, false]);
  await t.send({ type: "triage", idea: "x" }); await t.send({ type: "triage" }); assert.deepEqual(t.called("runTriage").map((c) => c[1]), ["x", ""]);
  t.h.triage = 1; await t.send({ type: "triage-clear" }); assert.equal(t.h.triage, null);
  // A shorter path is started by its name (#269): the host says who chose it once the path may start.
  await t.send({ type: "start-light", idea: "y" }); await t.send({ type: "start-light" }); await t.send({ type: "start-fix", idea: "a bug" });
  assert.deepEqual(t.called("startPath").map((c) => c.slice(1, 3)), [["light", "y"], ["light", ""], ["fix", "a bug"]]);
  // A build that outgrew its path: the same way up as from planning, with the reasons the run stopped with.
  await t.send({ type: "escalate-full" });
  assert.deepEqual([t.called("leavePath")[0][2], existsSync(join(dir, "factory/plan.json"))], ["big (5 files)", true], "what is put away is the host's to do, in one place");
  // #241: a fix whose note says it is more than a fix goes up with the note's reason; a refusal is shown.
  const fix = host(project(), { planning: { active: true, stage: "fix", leaves: "5 files" }, notice: { n: 1, text: "It needs a bigger path", level: "warning" } }); await fix.send({ type: "full-path" });
  assert.deepEqual([fix.called("leavePath")[0][2], fix.notes, fix.h.notice], ["5 files", [], null], "#278: the notice that asked for a bigger path is answered by the click");
  for (const type of ["full-path", "escalate-full"]) {
    const no = host(project(), { planning: null, answers: { leavePath: () => "Nothing to take further.", lastEvent: () => null } }); await no.send({ type });
    assert.deepEqual([no.called("leavePath")[0][2], no.notes], ["you chose a bigger path", [["Nothing to take further.", "warning"]]], type);
  }
});

test("model-retry tries the failed call again, once, when nothing runs", async () => {
  const err = (retry: string) => ({ text: "x", model: "m", who: "w", note: "", retry, at: "" });
  const run = host(project(), { modelError: err("run") }); await run.send({ type: "model-retry" }); assert.equal(run.called("doRun").length, 1); assert.equal(run.h.modelError, null);
  const tc = host(project(), { modelError: err("testcheck") }); await tc.send({ type: "model-retry" }); assert.equal(tc.called("runTestcheck").length, 1);
  const main = host(project(), { modelError: err("main"), answers: { autoFix: () => false } }); await main.send({ type: "model-retry" }); assert.match(main.called("say")[0][1], /^The model call before this message failed/);
  const fixed = host(project(), { modelError: err("main"), answers: { autoFix: () => true } }); await fixed.send({ type: "model-retry" }); assert.equal(fixed.called("say").length, 0);
  const blank = host(project(), { modelError: err("") }); await blank.send({ type: "model-retry" }); assert.equal(blank.calls.filter((c) => ["doRun", "runTestcheck", "say"].includes(c[0])).length, 0);
  const busy = host(project(), { modelError: err("run"), working: true }); await busy.send({ type: "model-retry" }); assert.equal(busy.called("doRun").length, 0);
  const running = host(project(), { modelError: err("run"), running: true }); await running.send({ type: "model-retry" }); assert.equal(running.called("doRun").length, 0);
  const none = host(project()); await none.send({ type: "model-retry" }); assert.deepEqual(none.pushed, [undefined]);
});

test("notice-close, the planning stage buttons, test check and replan", async () => {
  const t = host(project(), { notice: { text: "x", level: "warning", at: "", n: 3 }, planning: { active: true, stage: "contract", problems: ["a", "b"], autoFix: { stage: "contract", n: 1 } }, answers: { acceptTestcheck: () => "no", reopenPlanning: (s: string) => (s === "contract" ? "a run is active" : "") } });
  await t.send({ type: "notice-close", n: 2 }); assert.ok(t.h.notice);
  await t.send({ type: "notice-close", n: 3 }); assert.equal(t.h.notice, null);
  t.h.notice = { text: "y", level: "error", at: "", n: 4 }; await t.send({ type: "notice-close" }); assert.equal(t.h.notice, null);
  await t.send({ type: "notice-close" });
  await t.send({ type: "stage-check" }); assert.deepEqual(t.called("refreshProblems")[0], ["refreshProblems", true]);
  await t.send({ type: "stage-next", skip: 1 }); assert.deepEqual(t.called("nextStage")[0], ["nextStage", t.ctx, true]);
  await t.send({ type: "stage-fix" }); assert.equal(t.h.planning!.autoFix, undefined); assert.equal(t.called("say")[0][1], "The check for this planning stage found problems. Fix them:\n- a\n- b");
  t.h.planning!.problems = []; await t.send({ type: "stage-fix" }); assert.equal(t.called("say").length, 1);
  const none = host(project()); await none.send({ type: "stage-fix" }); assert.equal(none.called("savePlanning").length, 0);
  await t.send({ type: "testcheck" }); await t.send({ type: "testcheck", fresh: 1, slow: false });
  assert.deepEqual(t.called("runTestcheck").map((c) => c[2]), [{ fresh: false, slow: true }, { fresh: true, slow: false }]);
  await t.send({ type: "testcheck-accept", note: "fine" }); assert.deepEqual(t.called("acceptTestcheck")[0].slice(2), ["fine"]); assert.deepEqual(t.pushed.at(-1), { done: true, acceptFault: "no" });
  await t.send({ type: "testcheck-accept" }); assert.equal(t.called("acceptTestcheck")[1][2], "");
  await t.send({ type: "replan" }); assert.deepEqual(t.notes.at(-1), ["factory: a run is active", "warning"]);
  await t.send({ type: "replan", stage: "tests" }); assert.equal(t.notes.length, 1);
});

test("file history, documents and knowledge", async () => {
  const dir = project({ "factory/CONTRACT.md": "the contract", "factory/knowledge/style.md": "# Style\nshort", "factory/IMPROVEMENTS.md": "# Improvements\n\n1. **Smaller steps**\nKeep steps small.\n" });
  const t = host(dir, { plan: plan() });
  await t.send({ type: "file-history", path: "a.js" }); assert.deepEqual(t.pushed.at(-1), { fileHistory: { path: "a.js", rows: [] } }); assert.equal(t.called("recordMetrics").length, 1);
  await t.send({ type: "doc", path: "factory/CONTRACT.md" }); assert.deepEqual(t.pushed.at(-1), { doc: { path: "factory/CONTRACT.md", text: "the contract" } });
  await t.send({ type: "doc", path: "knowledge:nothing" }); assert.equal(t.pushed.at(-1).doc.text, "(no such knowledge)");
  await t.send({ type: "doc", path: "knowledge:factory/knowledge/style.md" }); assert.equal(t.pushed.at(-1).doc.text, "# Style\nshort");
  await t.send({ type: "knowledge-add", n: 7 }); assert.match(t.notes.at(-1)[0], /^factory: there is no proposal 7/); assert.equal(t.notes.at(-1)[1], "warning");
  await t.send({ type: "knowledge-add", n: 1 });
  assert.deepEqual(t.notes.at(-1), ["factory: proposal 1 is in factory/knowledge/lessons.md now. Sessions from now on get it.", "info"]); assert.equal(t.called("log").at(-1)[1], "knowledge-added");
});

test("limits, tokens, rework, approach notes and commands", async () => {
  const dir = project({ "approach/M1.md": "# the note" });
  const t = host(dir, { plan: plan(), answers: { setLimits: (m: any) => (m.cap ? { text: "set", level: "info" } : null) } });
  await t.send({ type: "limits-set", cap: 5 }); assert.deepEqual(t.notes.at(-1), ["set", "info"]);
  await t.send({ type: "limits-set" }); assert.equal(t.notes.length, 1); assert.deepEqual(t.pushed.at(-1), { done: true });
  await t.send({ type: "cap-add", tokens: 100 }); assert.deepEqual(t.called("addTokens")[0].slice(2), [100]);
  await t.send({ type: "rework-plan", milestone: "M1" }); assert.equal(t.called("reworkPlan").length, 1);
  const running = host(dir, { plan: plan(), running: true }); await running.send({ type: "rework-plan", milestone: "M1" }); await running.send({ type: "approve-approach", id: "M1" });
  await running.send({ type: "approach-redo", id: "M1", why: "no" }); await running.send({ type: "health-rework", milestone: "M1" });
  assert.equal(running.calls.filter((c) => ["reworkPlan", "approveApproach", "doRun"].includes(c[0])).length, 0);
  const noPlan = host(dir); await noPlan.send({ type: "rework-plan", milestone: "M1" }); assert.equal(noPlan.called("reworkPlan").length, 0);
  // Sending a note back is the harness's own operation (#190: autopilot sends it back by the same code).
  await t.send({ type: "approach-redo", id: "M1", why: "  too vague  " }); assert.deepEqual(t.called("rejectApproach")[0].slice(2), ["M1", "  too vague  "]);
  await t.send({ type: "approach-redo", id: "M1" }); assert.deepEqual(t.called("rejectApproach")[1].slice(2), ["M1", ""]);
  await t.send({ type: "approve-approach", id: "M2" }); assert.deepEqual(t.called("approveApproach")[0], ["approveApproach", "M2"]); assert.equal(t.called("doRun").length, 1);
  await t.send({ type: "command", name: "test" }); assert.deepEqual(t.pushed.at(-1), { command: { name: "test", args: "", out: "ran" } });
  await t.send({ type: "command", name: "test", args: "x" }); assert.deepEqual(t.called("runCommand").at(-1), ["runCommand", "test", "x", "human"]);
});

test("autopilot: on for the planning or plan that is here, off when the person takes over (#190)", async () => {
  const calls: string[] = []; let isOn = false;
  const autopilot = { on: () => isOn, start: (_c: any, why: string) => { calls.push(`start ${why}`); isOn = true; }, off: (why: string) => { calls.push(`off ${why}`); isOn = false; }, poke: () => calls.push("poke") };
  const none = host(project(), { autopilot }); await none.send({ type: "autopilot", on: true }); assert.deepEqual(calls, [], "nothing to drive yet");
  const t = host(project(), { autopilot, plan: plan() });
  await t.send({ type: "autopilot", on: true }); await t.send({ type: "autopilot", on: true });
  await t.send({ type: "autopilot", on: false });
  assert.deepEqual(calls, ["start window", "poke", "off you turned it off"]);
  const p = host(project(), { autopilot, planning: { active: true, stage: "contract", problems: [] } }); await p.send({ type: "autopilot" }); assert.equal(calls.at(-1), "poke");
});

test("try it: start, examples, checks, the try-out agent, open and stop", async () => {
  const dir = project();
  const cli = plan({ tryout: { kind: "cli", examples: [{ title: "hello", run: "echo hi" }] }, humanGates: ["It feels fast"] });
  const t = host(dir, { plan: cli });
  await t.send({ type: "try-start" }); assert.deepEqual(t.called("log").map((c) => c[2].action), ["start", "on"]);
  await t.send({ type: "try-example", index: 0 }); assert.ok(t.pushed.length > 2);
  await t.send({ type: "try-check", index: 0, ok: true, note: "yes" }); assert.deepEqual(t.called("log").at(-1)[2], { index: 0, text: "It feels fast", ok: true, note: "yes", by: "human" });
  await t.send({ type: "try-check", index: 0 }); assert.equal(t.called("log").at(-1)[2].ok, null);
  await t.send({ type: "try-check", index: 5 }); assert.equal(t.called("log").filter((c) => c[1] === "human-check").length, 2);
  await t.send({ type: "try-open" }); assert.equal(t.execs.length, 0);   // a command-line tool has no page
  await t.send({ type: "try-agent" }); assert.equal(t.called("tryAgent").length, 1);
  await t.send({ type: "try-stop" }); assert.deepEqual(t.pushed.at(-1), undefined);
  const busy = host(dir, { plan: cli, running: true, tryAgentState: { state: "on", startedAt: 1 } }); await busy.send({ type: "try-start" }); await busy.send({ type: "try-agent" });
  const ag = host(dir, { plan: cli, tryAgentState: { state: "on", startedAt: 1 } }); await ag.send({ type: "try-agent" });
  const none = host(dir); await none.send({ type: "try-start" }); await none.send({ type: "try-example", index: 0 }); await none.send({ type: "try-agent" }); await none.send({ type: "try-check", index: 0 });
  assert.equal(busy.called("log").length + busy.called("tryAgent").length + ag.called("tryAgent").length + none.called("tryAgent").length + none.called("log").length, 0);
  // A page: it is served, and Open hands its address to the system.
  write(dir, { "index.html": "<p>hi</p>" });
  const web = host(dir, { plan: plan({ tryout: { kind: "web", start: "static", url: "/index.html" } }) });
  try {
    await web.send({ type: "try-start" }); assert.equal(web.called("log").at(-1)[2].loads, true);
    await web.send({ type: "try-open" }); assert.match(web.execs[0][1], /^http:\/\/127\.0\.0\.1:\d+\/index.html$/);
  } finally { tryStop(); }
});

test("sessions: the detail of one, and opening its saved file", async () => {
  const id = "0123abcd-0000-0000-0000-000000000000"; const dir = project({ [`factory/.sessions/2026_${id}.jsonl`]: "{}" });
  const rec = { id: "w1", task: "do it", lines: ["a"], summary: "done", context: { x: 1 } } as any;
  const t = host(dir, { agents: [rec], exec: (c: string, a: string[]) => { if (c === "pi") writeFileSync(a[2], "<html>"); return { code: 0 }; } });
  await t.send({ type: "session", id: "w1" }); assert.deepEqual(t.pushed.at(-1), { sessionDetail: { id: "w1", task: "do it", lines: ["a"], summary: "done", context: { x: 1 } } });
  await t.send({ type: "session", id: "gone" }); assert.deepEqual(t.pushed.at(-1), { sessionDetail: { id: "gone", task: "", lines: [], summary: "", context: null } });
  write(dir, { "factory/agents.jsonl": JSON.stringify({ id: "old", lines: [] }) + "\n" });
  await t.send({ type: "session", id: "old" }); assert.deepEqual(t.pushed.at(-1), { sessionDetail: { id: "old", task: "", lines: [], summary: "", context: null } });
  await t.send({ type: "session-open", id }); assert.deepEqual(t.execs.map((e) => e[0]), ["pi", "open"]);
  await t.send({ type: "session-open", id: "not-an-id" }); assert.deepEqual(t.notes.at(-1), ["factory: this session has no saved file", "warning"]);
  await t.send({ type: "session-open", id: "0123abcd-0000-0000-0000-000000000001" }); assert.equal(t.notes.length, 2);
  const none = host(project()); await none.send({ type: "session-open", id }); assert.equal(none.notes.length, 1);
  const fails = host(dir, { exec: () => ({ code: 1, stderr: "no pi" }) }); await fails.send({ type: "session-open", id }); assert.deepEqual(fails.notes.at(-1), ["factory: could not export the session: no pi", "warning"]);
  const quiet = host(dir, { exec: () => ({ code: 1, stdout: "out" }) }); await quiet.send({ type: "session-open", id }); assert.equal(quiet.notes.at(-1)[0], "factory: could not export the session: out");
  const silent = host(project({ [`factory/.sessions/2026_${id}.jsonl`]: "{}" }), { exec: () => ({ code: 0 }) }); await silent.send({ type: "session-open", id }); assert.equal(silent.notes.at(-1)[0], "factory: could not export the session: ");
});

test("evidence, changes, waiving findings, plan health and the diff", async () => {
  const t = host(project(), { plan: plan(), answers: { evidenceText: () => "ev", changesText: () => "ch", diffFor: () => ({ id: "M1" }) } });
  await t.send({ type: "evidence", milestone: "M1", stage: "review" }); assert.deepEqual(t.pushed.at(-1), { evidence: { key: "M1/review", text: "ev" } });
  await t.send({ type: "changes", id: "r1" }); assert.deepEqual(t.pushed.at(-1), { changes: { id: "r1", text: "ch" } });
  await t.send({ type: "stage-waive", milestone: "M1", stage: "review" }); assert.deepEqual(t.called("acceptFindings")[0].slice(2), ["M1", "review"]);
  await t.send({ type: "health-proceed", milestone: "M1" }); assert.deepEqual(t.called("healthProceed")[0].slice(2), ["M1"]);
  await t.send({ type: "health-rework", milestone: "M1" }); assert.equal(t.called("reworkPlan").length, 1);
  await t.send({ type: "diff", id: "M1" }); assert.deepEqual(t.pushed.at(-1), { diff: { id: "M1" } });
  await t.send({ type: "approval" }); assert.equal(t.called("approvalDiff").length, 1);
});

test("pipeline-set cleans what the window sent and changes the plan through the human's path", async () => {
  let change: any = null;
  const t = host(project(), { plan: plan(), answers: { humanPlanChange: (_w: string, f: any, d: any) => { const pj: any = {}; f(pj); change = { pj, d }; return []; } } });
  await t.send({ type: "pipeline-set", pipeline: [{ id: "review", rounds: 9, fixCycles: -2, only: ["M1"], prompt: "p.md" }, { id: "e2e", kind: "command", run: "npm run e2e", blocking: false, title: "E2E", rounds: 0.2, fixCycles: 20 }] });
  assert.deepEqual(change.pj.pipeline, [
    { id: "review", title: "review", kind: "agent", prompt: "p.md", blocking: true, only: ["M1"], rounds: 6, fixCycles: 0 },
    { id: "e2e", title: "E2E", kind: "command", run: "npm run e2e", blocking: false, rounds: 1, fixCycles: 8 }]);
  assert.deepEqual(change.d, { stages: ["review", "e2e (advisory)"] }); assert.deepEqual(t.pushed.at(-1), { done: true, planFault: "" });
  await t.send({ type: "pipeline-set", pipeline: [{ id: 3 }] }); assert.equal(t.pushed.at(-1).planFault, "That is not a valid pipeline.");
  await t.send({ type: "pipeline-set", pipeline: [null] }); assert.equal(t.pushed.at(-1).planFault, "That is not a valid pipeline.");
  await t.send({ type: "pipeline-set", pipeline: "x" }); assert.equal(t.pushed.at(-1).planFault, "That is not a valid pipeline.");
  const faulty = host(project(), { plan: plan(), answers: { humanPlanChange: () => ["R4 broken", "R5 broken"] } });
  await faulty.send({ type: "pipeline-set", pipeline: [{ id: "review" }] }); assert.equal(faulty.pushed.at(-1).planFault, "Not changed: R4 broken; R5 broken");
  const running = host(project(), { plan: plan(), running: true }); await running.send({ type: "pipeline-set", pipeline: [] }); assert.equal(running.pushed.at(-1).planFault, "Stop the run before changing the pipeline.");
  const noPlan = host(project()); await noPlan.send({ type: "pipeline-set", pipeline: [] }); assert.equal(noPlan.pushed.at(-1).planFault, "Stop the run before changing the pipeline.");
});

test("sign-offs and adapt", async () => {
  const t = host(project(), { answers: { answerSignoff: (_c: any, m: any) => (m.id === "bad" ? "not asked" : ""), pinCheck: () => "", adaptVersion: () => ({ version: "1.0.0" }), adaptRefusal: () => "", publishFromWindow: () => ({ ok: true }) } });
  await t.send({ type: "signoff", id: "bad" }); assert.deepEqual(t.notes.at(-1), ["factory: not asked", "warning"]); assert.deepEqual(t.pushed.at(-1), { done: true, signoffFault: "not asked" });
  await t.send({ type: "signoff", id: "ok" }); assert.equal(t.notes.length, 1);
  await t.send({ type: "adapt-approve" }); assert.equal(t.called("approveAdapt").length, 1);
  const pin = host(project(), { answers: { pinCheck: () => "adapt is still running" } }); await pin.send({ type: "adapt-approve" }); assert.deepEqual(pin.notes, [["factory: adapt is still running", "error"]]);
  await t.send({ type: "adapt-next" }); await t.send({ type: "adapt-skip" }); assert.deepEqual(t.called("adaptCommand").map((c) => c[1]), ["next", "skip"]);
  await t.send({ type: "adapt-answer", n: 2, text: "a\n b" }); assert.equal(t.called("adaptCommand").at(-1)[1], "answer 2 a b");
  await t.send({ type: "adapt-answer", n: 1 }); assert.equal(t.called("adaptCommand").at(-1)[1], "answer 1 ");
  // The form: a fault by field, a busy harness, a version that cannot be had, and a start.
  await t.send({ type: "adapt-start" }); assert.ok(Object.keys(t.pushed.at(-1).adaptForm.faults).length); assert.equal(t.called("adaptWork").length, 0);
  await t.send({ type: "adapt-start", id: "my-flow", links: ["https://example.com/flow"] }); assert.deepEqual(t.pushed.at(-1), { adaptForm: { faults: {} } });
  const work = t.called("adaptWork")[0][2]; assert.equal(typeof work, "function");
  await Promise.resolve().then(() => work({})).catch(() => {});   // runAdapt with the form's id and links; its own tests cover it
  const busy = host(project(), { answers: { adaptRefusal: () => "factory: adapt is already running" } });
  await busy.send({ type: "adapt-start", id: "my-flow", links: ["https://example.com/flow"] }); assert.deepEqual(busy.pushed.at(-1), { adaptForm: { faults: { form: "adapt is already running" } } });
  await busy.send({ type: "adapt-mapping" }); assert.deepEqual(busy.notes.at(-1), ["factory: adapt is already running", "warning"]);
  const noVersion = host(project(), { answers: { adaptVersion: () => ({ error: "taken" }) } });
  await noVersion.send({ type: "adapt-start", id: "my-flow", links: ["https://example.com/flow"] }); assert.deepEqual(noVersion.pushed.at(-1), { adaptForm: { faults: { form: "taken" } } });
  await t.send({ type: "adapt-mapping", mapping: {} }); const edit = t.called("adaptWork").at(-1)[2]; assert.equal(typeof edit, "function");
  await Promise.resolve().then(() => edit({})).catch(() => {});
  await t.send({ type: "adapt-publish", target: " x ", go: true }); assert.deepEqual(t.called("publishFromWindow")[0].slice(1, 4), ["x", true, false]);
  await t.send({ type: "adapt-publish" }); assert.deepEqual(t.called("publishFromWindow")[1].slice(1, 4), ["", false, false]);
});

test("a fault in a handler is said, never thrown; an unknown message does nothing", async () => {
  const t = host(project(), { answers: { refreshProblems: () => { throw new Error("broken"); } } });
  await t.send({ type: "stage-check" }); assert.deepEqual(t.notes, [["factory window: broken", "error"]]); assert.deepEqual(t.pushed.at(-1), { done: true });
  const s = host(project(), { answers: { refreshProblems: () => { throw "plain"; } } }); await s.send({ type: "stage-check" }); assert.deepEqual(s.notes, [["factory window: plain", "error"]]);
  const u = host(project()); await u.send({ type: "who-knows" }); assert.deepEqual(u.pushed, []);
});
