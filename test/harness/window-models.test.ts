// What the window is sent for #105 and #107: the models in the Metrics tab's numbers, the Result pane of a milestone's Build
// stage under a second approval, what a light plan leaves behind, and the budget window of the milestone in work.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { approveAndRun, makeProject, plan } from "./setup.ts";
import { RESOLVED } from "../../src/flow/flow.ts";
import { loadHarness, openWindow, useFakeWorker } from "./fake-pi.ts";

const workersOk = [
  { match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE: wrote a.js" },
  { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE: wrote b.js" },
];
const recs = (dir: string) => [...new Map(readFileSync(join(dir, "factory/agents.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).map((r) => [r.id, r] as const)).values()];

test("#105: the Metrics tab is sent the models: per model and role, per pi session, and for every project", async () => {
  const dir = makeProject(plan(), { "factory/settings.json": JSON.stringify({ models: { worker: "acme/coder" } }) });
  useFakeWorker(workersOk, dir);
  const f = await loadHarness(); const win = await openWindow(f, dir);
  try {
    await approveAndRun(f, dir);
    await win.msg({ type: "metrics", scope: "project" });
    const m = win.pushed().at(-1).metrics;
    assert.ok(Array.isArray(m.models), "the split of the totals by model, from the saved logs");
    assert.deepEqual(m.trend.byModel.models.map((x: any) => [x.model, x.sessions, x.roles.map((r: any) => r.role)]), [["acme/coder", 2, ["worker"]]]);
    assert.ok(m.trend.models.some((x: any) => x.root === dir && x.model === "acme/coder"));
    assert.ok(m.families.some((x: any) => String(x.models).split(",").includes("acme/coder")), "the pi session that started them is listed with their model");
    assert.match(m.trend.stops.at(-1).models, /unknown|acme|fake/);
    await win.msg({ type: "metrics", scope: "session" });
    assert.deepEqual(win.pushed().at(-1).metrics.models, [], "the main session of this test has no turn");
  } finally { win.close(); }
});

test("#94: under a second approval the Result pane of M1's Build stage does not show the first M1's worker text", async () => {
  const dir = makeProject();
  useFakeWorker(workersOk, dir);
  const f = await loadHarness(); const win = await openWindow(f, dir);
  try {
    await approveAndRun(f, dir);
    await win.msg({ type: "evidence", milestone: "M1", stage: "build" });
    // The two workers run at the same time, so either may be listed first.
    assert.deepEqual(win.pushed().at(-1).evidence.text.split("\n\n").sort(), ["a: done\nDONE: wrote a.js", "b: done\nDONE: wrote b.js"]);
    await f.factory("approve", f.ctx(dir, { hasUI: true }));
    await win.msg({ type: "evidence", milestone: "M1", stage: "build" });
    assert.deepEqual(win.pushed().at(-1).evidence, { key: "M1/build", text: "No session has worked on this milestone yet." });
  } finally { win.close(); }
});

test("#92: the window state's msTokens is the whole budget window of the milestone in work, the workers' share included", async () => {
  const dir = makeProject();
  // b.js stays wrong, so after the workers and their rework the main session gets M1 while the run goes on.
  useFakeWorker([workersOk[0], { match: "^Step M1/b:", write: { "b.js": "wrong\n" }, text: "DONE" }], dir);
  const f = await loadHarness(); const win = await openWindow(f, dir);
  try {
    await approveAndRun(f, dir);
    const workers = recs(dir).filter((r) => r.role === "worker").reduce((n, r) => n + r.tokensOut, 0);
    assert.ok(workers > 0);
    await f.emit("turn_end", { message: { usage: { input: 5, output: 9 } } }, win.ctx);
    await f.factory("ui", win.ctx);
    assert.equal(win.state().running, true);
    assert.equal(win.state().spent.msTokens, workers + 9, "the main session's turn and every worker of M1");
    await f.factory("stop", win.ctx);
  } finally { win.close(); }
});

test("#95 part 3: the Light plan page is told which planning documents the light plan does not update", async () => {
  const STANDARD = JSON.parse(readFileSync(join(import.meta.dirname, "../../flows/standard/flow.json"), "utf8"));
  const stories = { id: "stories", title: "Stories", kind: "ask", prompt: "", produces: "_agile-output/", checks: [] };
  const flow = { ...STANDARD, id: "acme", chain: ["acme@1.0.0", "standard@1.0.0"], stages: [STANDARD.stages[0], stories, ...STANDARD.stages.slice(1)] };
  const dir = makeProject(plan({ flow: "acme@1.0.0" }), { [RESOLVED]: JSON.stringify(flow), "_agile-output/epic/story-a.md": "# Story" });
  const f = await loadHarness(); const win = await openWindow(f, dir);
  try {
    await f.factory("light add a --json flag", win.ctx);
    await f.factory("ui", win.ctx);
    assert.deepEqual(win.state().light.behind, ["_agile-output/"]);
  } finally { win.close(); }
});
