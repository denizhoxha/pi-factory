// What the first real-model runs found in the engine (#86, #88, #92, #95, #96, #98), each held by a test through the fake pi.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { approveAndRun, makeProject, plan } from "./setup.ts";
import { CONTRACT, DESIGN_JSON, project, write } from "../helpers.ts";
import { events, loadHarness, useFakeWorker } from "./fake-pi.ts";
import { PROJECT_FLOW, RESOLVED, pathOf } from "../../src/flow/flow.ts";

const lastNote = (f: any) => f.notes.at(-1)!.text;
const json = (dir: string, p: string) => JSON.parse(readFileSync(join(dir, p), "utf8"));
const planning = (dir: string) => json(dir, "factory/planning.json");
const DECISIONS = "## Decisions\n1. a\n2. b\n3. c\n## Out of scope\nx\n## Anti-goals\ny\n## Open questions\nNone\n";
/** A converter as a pack's import is: it writes plan.json with only `contract` and `milestones`. */
const CONVERTER = `import { mkdirSync, writeFileSync } from "node:fs";
mkdirSync("factory", { recursive: true });
writeFileSync("factory/CONTRACT.md", "# Contract\\n");
writeFileSync("factory/plan.json", JSON.stringify({ contract: "factory/CONTRACT.md", milestones: [{ id: "M1", goal: "one", gate: "node factory/acceptance/m1.test.mjs" }] }));
`;

test("#86: after a converter stage wrote plan.json, shell commands and edits of the planning session still work", async () => {
  const dir = project({
    [PROJECT_FLOW]: JSON.stringify({ extends: "standard@1.0.0", stages: [{ id: "import", before: "contract", title: "Import", kind: "command", run: "node tools/convert.mjs", produces: "factory/CONTRACT.md" }] }),
    "tools/convert.mjs": CONVERTER, "factory/draft/DECISIONS.md": DECISIONS,
  });
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("new --product a calculator", c);
  await f.factory("next", c);
  assert.deepEqual([planning(dir).stage, planning(dir).ran.state], ["import", "done"]);
  // The starter keys are there as soon as the converter has written the plan, around what it wrote.
  const plan = json(dir, "factory/plan.json");
  assert.deepEqual(plan.milestones.map((m: any) => m.id), ["M1"]);
  assert.ok(plan.lint.length && plan.locked.includes("factory/**") && plan.rules.length && plan.commands.gates, "the starter keys are in the plan");
  assert.equal(events(dir, "starter-installed").length, 1);
  await f.factory("next", c);
  assert.equal(planning(dir).stage, "contract");
  const call = async (toolName: string, input: any) => (await f.emit("tool_call", { toolName, input }, c))[0];
  assert.equal(await call("bash", { command: "echo ok" }), undefined, "a shell command is not refused, and does not throw");
  assert.equal(await call("write", { path: "factory/CONTRACT.md" }), undefined);

  // A plan that still has only the converter's keys (the starter could not be added) is read as having no locks, lint or rules.
  write(dir, { "factory/plan.json": JSON.stringify({ contract: "factory/CONTRACT.md", milestones: plan.milestones, lint: "none" }) });
  await f.factory("validate", c);   // any command reads the plan again
  assert.equal(await call("bash", { command: "pwd" }), undefined);
  assert.equal(await call("bash", { command: "rm -rf factory/acceptance" }), undefined, "nothing is locked while planning");
  assert.deepEqual(await f.emit("tool_result", { toolName: "write", input: { path: "src/a.js" }, content: [] }, c), [undefined]);
  assert.equal(existsSync(join(dir, "tools/lint.mjs")), true);
});

const budget = (maxOverruns: number) => ({ minutes: 10, tokens: 1000, turns: 50, maxOverruns });
const workers = (tokens: number, ok = true) => [
  { match: "^Step M1/a:", write: { "a.js": ok ? "A\n" : "wrong\n" }, text: "DONE", tokens },
  { match: "^Step M1/b:", write: { "b.js": ok ? "B\n" : "wrong\n" }, text: "DONE", tokens },
];
const advisory = { id: "sec", title: "Security", kind: "agent", prompt: "security.md", blocking: false };
const review = { id: "review", title: "Review", kind: "agent", prompt: "review.md", blocking: true };

test("#92: the budget counts workers and reviewers, an overrun is logged, and an advisory stage looks once", async () => {
  const dir = makeProject(plan({ budget: budget(2), pipeline: [advisory] }));
  const w = useFakeWorker([...workers(295), { match: "security", text: "MUST-FIX: a.js trusts its input", tokens: 500 }], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.equal(w.log().filter((x) => x.readonly).length, 1, "one look of the advisory stage, not three");
  assert.deepEqual(events(dir, "stage").map((e) => [e.stage, e.pass, e.blocking, e.mustFix]), [["sec", false, false, 1]]);
  // 300 + 300 for the workers, 500 for the reviewer: 1100 of 1000.
  assert.deepEqual(events(dir, "budget").map((e) => [e.milestone, e.overrun, e.by, e.tokens, e.budget]), [["M1", 1, "sessions", 1100, 1000]]);
  assert.equal(events(dir, "delivered").length, 1, "one overrun of two: the milestone is delivered");
  // A flow or plan may still ask an advisory stage for more looks.
  const more = makeProject(plan({ pipeline: [{ ...advisory, rounds: 2 }] }));
  const w2 = useFakeWorker([...workers(50), { match: "security", text: "MUST-FIX: a.js trusts its input" }], more);
  await approveAndRun(await loadHarness(), more);
  assert.equal(w2.log().filter((x) => x.readonly).length, 2);
});

test("#92: after maxOverruns no further fix is paid for, and the run stops for the human with the reason", async () => {
  const dir = makeProject(plan({ budget: budget(2), pipeline: [review] }));
  useFakeWorker([...workers(295),
    { match: "^You are the reviewer", text: "MUST-FIX: a.js has no error handling", tokens: 500 },
    { match: "^You fix findings", write: { "a.js": "A\n" }, text: "DONE", tokens: 595 }], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  // workers 600 + round 1 500 = 1100 (overrun 1); round 2 500 + fix 600 = 1100 (overrun 2); the check after the fix still finds it.
  assert.deepEqual(events(dir, "budget").map((e) => [e.overrun, e.tokens]), [[1, 1100], [2, 1100]]);
  assert.equal(events(dir, "fix").length, 1, "the second fix cycle does not start");
  assert.equal(lastNote(f), "factory: M1 used its budget of 1000 output tokens 2 times (its workers, reviewers and fixers together) and Review still has open findings, so it needs the human");
  assert.deepEqual([events(dir, "stage-blocked").length, events(dir, "delivered").length, events(dir, "stop").length], [1, 0, 1]);
});

test("#92: a red build that used up its budget gets no more rework; what is left goes on counting in the main session", async () => {
  const dir = makeProject(plan({ budget: budget(1) }));
  const w = useFakeWorker(workers(595, false), dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.deepEqual(events(dir, "budget").map((e) => [e.overrun, e.by, e.tokens]), [[1, "sessions", 1200]]);
  assert.deepEqual([w.log().length, events(dir, "rework").length], [2, 0]);
  assert.equal(lastNote(f), "factory: M1 used its budget of 1000 output tokens 1 time (its workers, reviewers and fixers together) and its gate is still red, so it needs the human");

  // With overruns left the milestone goes to the main session, whose turns count on top of what the workers spent.
  const dir2 = makeProject(plan({ parallel: 1, budget: budget(3) }));
  useFakeWorker(workers(195, false), dir2);
  const g = await loadHarness(); const c = g.ctx(dir2);
  await approveAndRun(g, dir2);
  assert.deepEqual(events(dir2, "budget").map((e) => [e.overrun, e.by, e.tokens]), [[1, "sessions", 1000]], "six workers of 200: the fifth closes the first window");
  assert.match(g.sent.at(-1)!.text, /^Milestone M1 of 1/);
  await g.emit("turn_end", { message: { usage: { output: 700 } } }, c);
  assert.equal(events(dir2, "budget").length, 1, "200 of the workers and 700 of the main session: under 1000");
  await g.emit("turn_end", { message: { usage: { output: 100 } } }, c);
  assert.deepEqual(events(dir2, "budget").map((e) => [e.overrun, e.pass]), [[1, undefined], [2, false]]);
  await g.factory("stop", c);
});

const LIGHT_STEP ={ id: "M1", goal: "greet by name", gate: "node factory/acceptance/greet.test.mjs", steps: [{ id: "a", goal: "write greet.mjs", files: ["greet.mjs"] }] };

test("#88: a light plan starts in a folder that was never planned in, and can be approved", async () => {
  const dir = project();
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("light A script greet.mjs that prints Hello, <name>!", c);
  const pj = json(dir, "factory/plan.json");
  assert.deepEqual([pathOf(dir), "light" in pj, pj.cap.runTokens, pj.flow, pj.milestones], ["light", false, 40000, undefined, []]);
  assert.ok(pj.lint.length && existsSync(join(dir, "tools/lint.mjs")));
  assert.deepEqual([planning(dir).stage, "light" in planning(dir)], ["light", false]);
  assert.match(f.sent.at(-1)!.text, /Write it with the sections `## Task`, `## Not doing` and `## Requirements`/);
  assert.match(f.sent.at(-1)!.text, /- Requirements: R1, R2, … each with one concrete example/);
  write(dir, { "factory/CONTRACT.md": "## Task\nGreet by name.\n## Not doing\nNo colours.\n## Requirements\n- R1. `node greet.mjs Ann` → `Hello, Ann!`\n",
    "factory/acceptance/greet.test.mjs": "console.log('FAIL R1: greet.mjs is missing'); process.exit(1);\n",
    "factory/plan.json": JSON.stringify({ ...pj, name: "greet", milestones: [LIGHT_STEP] }, null, 2) });
  await f.emit("agent_settled", {}, c);
  assert.deepEqual(planning(dir).problems, []);
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  assert.match(lastNote(f), /^factory: approved \d+ files/);
});

test("#98: an unknown subcommand and a test check without planning are answered in plain words, with or without a plan", async () => {
  const dir = project();
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("bogus", c);
  assert.match(lastNote(f), /^factory: unknown command "bogus"\. Use new \[--flow <id@version>\] .*\| where <session id>$/);
  // A subcommand that exists and needs a plan still says there is none.
  for (const cmd of ["run", "status", "approve", "stop", "approve-approach M1"]) { await f.factory(cmd, c); assert.match(lastNote(f), /^factory: no factory\/plan\.json here yet/, cmd); }
  await f.factory("testcheck", c);
  assert.equal(lastNote(f), "factory: no planning in progress: the test check is a stage of planning (start with /factory new <idea>)");
  await f.factory("new --product a clock", c);
  await f.emit("agent_start", {}, c);
  await f.factory("testcheck", c);
  assert.equal(lastNote(f), "factory: the test check needs an idle planning session: wait until pi has finished its turn");
  const planned = makeProject();
  await f.factory("bogus", f.ctx(planned));
  assert.match(lastNote(f), /^factory: unknown command "bogus"\. Use new /);
});

test("#98: /factory flow lists what runs between the gate and the commit, the flow's stages and hooks included", async () => {
  const STANDARD = json(join(import.meta.dirname, "../.."), "flows/standard/flow.json");
  const flow = { ...STANDARD, pipeline: { add: [{ id: "agile-review", title: "Agile code review (advisory)", kind: "agent", prompt: "review.md", blocking: false }] }, hooks: { beforeCommit: [{ run: "node tools/licences.mjs", about: "licence headers" }] } };
  const dir = makeProject(plan({ pipeline: [review] }), { [RESOLVED]: JSON.stringify(flow) });
  const f = await loadHarness();
  await f.factory("flow", f.ctx(dir));
  assert.match(lastNote(f), new RegExp(["     after a green gate every milestone passes these, then it is committed:",
    "       1\\. Review: agent, 3 looks at most; blocking: up to 3 fix cycles, then it stops for you",
    "       2\\. Agile code review \\(advisory\\): agent, 1 look at most; advisory: it only reports  \\(added by the flow\\)",
    "       before the commit: `node tools/licences\\.mjs` \\(licence headers\\)  \\(the flow's hook: it can only refuse\\)", "", "M1  write a and b"].join("\n")));
  // Without a resolved flow: the plan's own stages.
  const plain = makeProject(plan({ pipeline: [] }));
  await f.factory("flow", f.ctx(plain));
  assert.match(lastNote(f), /\n {5}after a green gate a milestone is committed: the plan has no build stage\n/);
});

test("#96: a project flow with a key the engine does not know, or a hook that is not a list, starts no planning", async () => {
  const dir = project({ [PROJECT_FLOW]: JSON.stringify({ extends: "standard@1.0.0", stages: [{ id: "contract", extraAsk: [{ title: "Intake brief" }] }], hooks: { beforeCommit: { run: "true" } } }) });
  const f = await loadHarness();
  await f.factory("new --product a calculator", f.ctx(dir));
  assert.equal(lastNote(f), "factory: the flow factory/flow.json is refused, it would break the factory's rules:\n"
    + "- shape: hooks.beforeCommit must be a list of commands, each a string or { run, about, timeoutSec }\n"
    + '- shape: stage "contract" has the key "extraAsk", which the engine does not know; a stage\'s keys are id, before, remove, title, kind, prompt, run, action, produces, checks, skills, beforeAccept');
  assert.equal(existsSync(join(dir, "factory/planning.json")), false);
  assert.equal(events(dir, "flow-refused")[0].faults.length, 2);
});

test("#95: a light plan in a project planned with a flow keeps the flow, and numbers its requirements after the contract's", async () => {
  const STANDARD = json(join(import.meta.dirname, "../.."), "flows/standard/flow.json");
  const flow = { ...STANDARD, id: "acme", chain: ["acme@1.0.0", "standard@1.0.0"], pipeline: { add: [{ id: "licence", title: "Licence header", kind: "command", run: "true" }] } };
  const dir = makeProject(plan({ flow: "acme@1.0.0" }), { [RESOLVED]: JSON.stringify(flow), "factory/design.json": DESIGN_JSON.replace('"a.js"', '"greet.mjs", "a.js"') });
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("light add a --json flag", c);
  const pj = json(dir, "factory/plan.json");
  assert.deepEqual([pathOf(dir), pj.flow, planning(dir).flow], ["light", "acme@1.0.0", "acme@1.0.0"]);
  // The helpers' contract has R1 to R3: the prompt names the first free number.
  assert.match(f.sent.at(-1)!.text, /- Requirements: R4, R5, … \(the contract already uses R1 to R3: the first free number is R4, and no number is used twice\) each with/);
  const change = (id: string) => `${CONTRACT}\n## Change: json flag\n### Task\nA --json flag.\n### Not doing\nNo YAML.\n### Requirements\n- ${id}. \`add --json 1 2\` → \`{"sum":3}\`\n`;
  write(dir, { "factory/CONTRACT.md": change("R1"), "factory/plan.json": JSON.stringify({ ...pj, milestones: [{ ...LIGHT_STEP, gate: "node factory/acceptance/m1.test.mjs && node factory/acceptance/m2.test.mjs" }] }, null, 2) });
  await f.emit("agent_settled", {}, c);
  assert.deepEqual(planning(dir).problems, ["Requirement R1 is numbered twice in CONTRACT.md: every requirement has its own number, so number the new ones from R4"]);
  assert.match(f.sent.at(-1)!.text, /Fix these, then stop:\n- Requirement R1 is numbered twice/);
  write(dir, { "factory/CONTRACT.md": change("R4") });
  await f.emit("agent_settled", {}, c);
  assert.deepEqual(planning(dir).problems, []);
  // Without a resolved flow there is none to name: the light plan of a project planned before flows says nothing.
  const plain = makeProject(plan({ flow: "acme@1.0.0" }));
  const g = await loadHarness();
  await g.factory("light add a --json flag", g.ctx(plain));
  assert.equal(json(plain, "factory/plan.json").flow, undefined);
  assert.equal(events(plain, "planning").at(-1).behind, undefined);
});

test("#95 part 3: a light plan in a project whose flow wrote planning documents says they will fall behind", async () => {
  const STANDARD = json(join(import.meta.dirname, "../.."), "flows/standard/flow.json");
  const stories = { id: "stories", title: "Stories", kind: "ask", prompt: "", produces: "_agile-output/", checks: [] };
  const flow = { ...STANDARD, id: "acme", chain: ["acme@1.0.0", "standard@1.0.0"], stages: [STANDARD.stages[0], stories, ...STANDARD.stages.slice(1)] };
  const dir = makeProject(plan({ flow: "acme@1.0.0" }), { [RESOLVED]: JSON.stringify(flow), "_agile-output/epic/story-a.md": "# Story" });
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("light add a --json flag", c);
  assert.deepEqual(events(dir, "planning").at(-1).behind, ["_agile-output/"]);
  assert.match(f.notes.at(-1)!.text, /a light plan adds its requirements to the contract only\. _agile-output\/ \(written by this project's flow while planning\) will not be updated/);
  // The same flow before any such document exists: there is nothing to fall behind.
  const bare = makeProject(plan({ flow: "acme@1.0.0" }), { [RESOLVED]: JSON.stringify(flow) });
  const g = await loadHarness();
  await g.factory("light add a --json flag", g.ctx(bare));
  assert.equal(events(bare, "planning").at(-1).behind, undefined);
});
