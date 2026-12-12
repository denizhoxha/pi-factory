import { test } from "node:test";
import assert from "node:assert/strict";
import { analyze, family, modelOf, signalsText, figuresOnly, tokensPerSecond } from "../../../src/sessions/metrics.ts";

test("family groups commands so repeats show up", () => {
  const cases: [string, string][] = [
    ["cd x && node -e \"1\"", "node -e"],
    ["cd a; cd b && node tools/a.mjs b", "node tools/a.mjs"],
    ["node --input-type=module -e x", "node -e"],
    ["node --test x", "node --test"],
    ["timeout 5 npm test", "npm test"],
    ["time git status", "git status"],
    ["python3 'scripts/x/y.py'", "python3 scripts/x"],
    ["ls -la", "ls"],
    ["node", "node"],
    ["   ", "(empty)"],
  ];
  for (const [cmd, want] of cases) assert.equal(family(cmd), want, cmd);
});

let clock = Date.parse("2026-01-01T00:00:00Z");
const at = (sec = 1) => new Date((clock += sec * 1000)).toISOString();
const user = (text: string, extra: any = {}) => ({ type: "message", timestamp: at(), message: { role: "user", content: text }, ...extra });
const assistant = (calls: any[] = [], usage: any = {}, extra: any = {}) => ({ type: "message", timestamp: at(), message: { role: "assistant", content: [{ type: "text", text: "ok" }, ...calls], usage }, ...extra });
const call = (id: string, name: string, args: any) => ({ type: "toolCall", id, name, arguments: args });
const result = (id: string, text: string, extra: any = {}, sec = 1) => ({ type: "message", timestamp: at(sec), message: { role: "toolResult", toolCallId: id, content: [{ type: "text", text }], ...extra } });

test("analyze counts tokens, tools, phases and signals from session entries", () => {
  clock = Date.parse("2026-01-01T00:00:00Z");
  const long = "node -e \"" + "x".repeat(320) + "\"";
  const big = "y".repeat(6000 * 4);
  const entries: any[] = [
    { type: "compaction" }, { type: "compaction" }, { type: "compaction" },
    { type: "message" },
    user("# Planning stage 2 of 5: Contract\nwrite it"),
    assistant([call("c1", "bash", { command: long }), call("c2", "bash", JSON.stringify({ command: long })), call("c3", "read", "{'path': 'a.md'}")],
      { input: 100, output: 30000, reasoning: 25000, cacheRead: 50, cost: { total: 0.5 } }),
    result("c1", "out", { durationMs: 200 }),
    result("c2", "out", { durationMs: 300 }),
    result("c3", "content", { toolName: "read" }),
    assistant([call("c4", "read", { path: "a.md" }), call("c5", "read", { path: "a.md" }), call("c6", "bash", "not json")]),
    result("c4", "content"), result("c5", "content"),
    result("c6", big, { isError: true, durationMs: 10 }),
    user("Milestone M1 of 2: build"),
    assistant([call("c7", "bash", { command: "npm test" }), call("c8", "ask_human", {}), call("c9", "write", {})], { output: 10 }),
    result("c7", "Error: boom\nmore", { isError: true }), result("c8", "yes", { toolName: "ask_human", durationMs: 5000 }),
    result("c9", "", { isError: true }), result("c9", "   \n", { isError: true }),
    user("Before any code for milestone M2 do this"),
    assistant(),
    { type: "message", timestamp: "bad", message: { role: "toolResult", toolCallId: "nope", toolName: "grep", content: "plain text result" } },
  ];
  for (let i = 0; i < 4; i++) entries.push(assistant([call(`r${i}`, "bash", { command: `git diff ${i}` })]), result(`r${i}`, "d"));
  entries.push(assistant([call("b1", "read", { path: "b.md" }), call("b2", "bash", { command: "cat big" })]), result("b1", "b"), result("b2", "w".repeat(4 * 2000)));
  entries.push(user("hello"));
  const events = [{ event: "blocked" }, { event: "regulated" }, { event: "regulated" }, { event: "lint" }, { event: "budget" }, { event: "budget" },
    { event: "cap" }, { event: "rework" }, { event: "worker" }, ...Array(3).fill({ event: "gate", by: "harness", pass: false }), { event: "gate", by: "harness", pass: true }, { event: "gate", by: "human", pass: false }];
  const a = analyze(entries, events, 85);

  assert.equal(a.totals.turns, 9);
  assert.equal(a.totals.input, 100); assert.equal(a.totals.output, 30010); assert.equal(a.totals.reasoning, 25000);
  assert.equal(a.totals.cacheRead, 50); assert.equal(a.totals.cost, 0.5);
  assert.equal(a.totals.compactions, 3); assert.equal(a.totals.toolCalls, 17); assert.equal(a.totals.toolErrors, 4);
  assert.equal(a.totals.humanMs, 5000); assert.equal(a.totals.toolMs, 510);
  assert.deepEqual(a.harness, { blocked: 3, lint: 1, budget: 2, caps: 1, reworks: 1, redGates: 3, workers: 1, modelErrors: 0 });
  assert.deepEqual(a.phases.map((p) => p.name), ["Planning: Contract", "Build: M1", "Build: M2"]);
  assert.deepEqual(a.phases.map((p) => p.turns), [2, 1, 6]);
  assert.equal(a.phases[0].input, 150);
  assert.deepEqual(a.reads.map((r) => [r.path, r.count]), [["a.md", 3]]);
  assert.equal(a.commands[0].family, "not", "a single call with a large output ranks first");
  assert.equal(a.commands.find((c) => c.family === "git diff")!.calls, 4);
  assert.equal(a.commands.find((c) => c.family === "node -e")!.inline, 2);
  assert.deepEqual(a.big.map((b) => b.tokens), [6000, 2000], "largest re-sent output first");
  assert.ok(a.tools.find((t) => t.name === "grep"));

  const titles = a.signals.map((s) => `${s.level} ${s.title}`);
  assert.deepEqual(titles, [
    "high Long inline scripts: node -e ×2",
    "high Large tool output: 6.0k tokens",
    "high Context compacted 3 times",
    "high Context is 85% full",
    "medium Repeated command: git diff ×4",
    "medium Same file read 3 times: a.md",
    "medium Large tool output: 2.0k tokens",
    "medium Same failure 2 times",
    "medium 83% of output tokens were reasoning",
    "medium 3 red gate attempts",
    "medium 2 budget overruns",
    "low 3 blocked commands",
  ]);
  assert.equal(a.signals.find((s) => s.title.startsWith("Same failure"))!.evidence, "write: error");
});

test("analyze keeps sessions apart and labels their phases", () => {
  clock = Date.parse("2026-01-01T00:00:00Z");
  const entries = [
    { ...assistant([call("a", "bash", { command: "ls" })]), __s: "w:1", __label: "Workers: M1" },
    { ...result("a", "x".repeat(4 * 1500)), __s: "w:1" },
    { ...assistant(), __s: "w:1" },
    { ...assistant(), __s: "w:2" },
    { ...user("plain"), __s: "w:3" },
  ];
  const odd = [
    { type: "message", __s: "w:4", message: { role: "toolResult", toolCallId: "zz", content: undefined } },
    { type: "message", __s: "w:4", message: { role: "assistant", content: undefined } },
    { type: "message", __s: "w:4", message: { role: "assistant", content: [{ type: "thinking", thinking: "hm" }, { type: "image" }, { type: "toolCall", id: "q", name: "bash" }] } },
    { type: "message", __s: "w:4", message: { role: "toolResult", toolCallId: "q", content: "r" } },
    { type: "message", __s: "w:5", message: { role: "toolResult", toolCallId: "q", content: "r" } },
  ];
  const a = analyze([...entries, ...odd] as any);
  assert.deepEqual(a.phases.map((p) => p.name), ["Workers: M1", "Start", "Chat"]);
  assert.deepEqual(a.tools.map((t) => t.name).sort(), ["?", "bash"]);
  assert.equal(a.commands.find((c) => c.family === "(empty)")!.calls, 2, "both results of the same call count");
  assert.equal(a.totals.carried, 1500, "one later turn in the same session re-sends the result");
  assert.equal(a.big[0].carried, 1500);
  assert.equal(a.totals.wallMs, 2000);
  assert.deepEqual(a.signals.map((s) => s.title), ["Large tool output: 1.5k tokens"]);
});

test("signal thresholds: medium below, high above", () => {
  clock = Date.parse("2026-01-01T00:00:00Z");
  const entries: any[] = [{ type: "compaction" }];
  for (let i = 0; i < 8; i++) entries.push(assistant([call(`g${i}`, "bash", { command: "make all" })]), result(`g${i}`, "ok"));
  entries.push(assistant([call("big", "read", { path: "huge" })]));
  entries.push(result("big", "z".repeat(4 * 4_000_000)));
  for (let i = 0; i < 11; i++) entries.push(assistant());
  const a = analyze(entries, [{ event: "budget" }], 65);
  assert.deepEqual(a.signals.map((s) => `${s.level} ${s.title}`), [
    "high Repeated command: make ×8",
    "high Large tool output: 4.00M tokens",
    "medium Context compacted 1 time",
    "medium Context is 65% full",
    "medium 1 budget overrun",
  ]);
  assert.match(a.signals[1].evidence, /about 44\.0M tokens re-sent/);
  const plain = analyze([]);
  assert.deepEqual(plain.signals, []);
  assert.equal(plain.totals.turns, 0);
});

test("small repeated reads and plain commands give no signal", () => {
  clock = Date.parse("2026-01-01T00:00:00Z");
  const entries: any[] = [];
  for (let i = 0; i < 5; i++) entries.push(assistant([call(`l${i}`, "bash", { command: "ls" })]), result(`l${i}`, "a"));
  for (let i = 0; i < 2; i++) entries.push(assistant([call(`r${i}`, "read", { path: "b" })]), result(`r${i}`, "b"));
  entries.push(assistant([call("n", "read", {})]), result("n", "x"));
  const a = analyze(entries);
  assert.deepEqual(a.signals, []);
  assert.deepEqual(a.reads.map((r) => r.count), [2]);
});

test("signalsText lists the totals, the signals and the commands", () => {
  clock = Date.parse("2026-01-01T00:00:00Z");
  const long = "node -e \"" + "x".repeat(320) + "\"";
  const entries: any[] = [];
  for (let i = 0; i < 2; i++) entries.push(assistant([call(`c${i}`, "bash", { command: long })], { output: 1500 }), result(`c${i}`, "r"));
  entries.push(assistant([call("d", "bash", { command: "ls" })]), result("d", "r"));
  const t = signalsText(analyze(entries));
  assert.equal(t.split("\n")[0], "Session so far: 3 turns, 3.0k output tokens (0 reasoning), 0 tokens of context sent, 3 tool calls (0 failed), 0 compactions.");
  assert.match(t, /1\. \[high\] Long inline scripts: node -e ×2\n   Evidence: 2 scripts over 300 characters/);
  assert.match(t, /- node -e ×2, 2 output tokens, 2 long inline scripts\. e\.g\. node -e/);
  assert.match(t, /- ls ×1, 1 output tokens\. e\.g\. ls$/);
  assert.match(signalsText(analyze([])), /\(none above the thresholds\)/);
  const many = analyze([assistant([], { output: 2_000_000, cacheRead: 12_000_000 })]);
  assert.match(signalsText(many), /2\.00M output tokens .* 12\.0M tokens of context sent/);
});

test("modelOf names the model of a turn: the message's own, else the session's record, else unknown (#105)", () => {
  assert.equal(modelOf({ type: "message", message: { role: "assistant", provider: "p", model: "m" } }), "p/m");
  assert.equal(modelOf({ type: "message", message: { role: "assistant", model: "m" }, __model: "rec/x" }), "m");
  assert.equal(modelOf({ type: "message", message: { role: "assistant" }, __model: "rec/x" }), "rec/x");
  assert.equal(modelOf({ type: "message", message: { role: "assistant" } }), "unknown");
  assert.equal(modelOf({ type: "message" }), "unknown");
});

test("analyze splits turns, tokens, cost and time by model, and names the models of each phase (#105)", () => {
  clock = Date.parse("2026-01-01T00:00:00Z");
  const by = (provider: string, model: string) => ({ provider, model });
  const turn = (who: any, usage: any, extra: any = {}) => { const e: any = assistant([], usage, extra); Object.assign(e.message, who); return e; };
  const entries = [
    // a main session that changes its model half way: it waits 2 s for its first turn (big), and ends on small
    { ...user("# Planning stage 1 of 5: Contract\nGo"), __s: "main:1" },
    { ...user("more"), __s: "main:1" },
    { ...turn(by("acme", "big"), { input: 10, cacheRead: 5, output: 100, cost: { total: 0.5 } }), __s: "main:1" },
    { ...user("again"), __s: "main:1" },
    { ...turn(by("acme", "big"), { output: 50 }), __s: "main:1" },
    { ...turn(by("acme", "small"), { output: 7 }), __s: "main:1" },
    // workers whose logs name no model: the record's model is used; the same phase name twice is merged
    { ...turn({}, { output: 20 }, { __model: "local/qwen" }), __s: "w:1", __label: "Workers: M1" },
    { ...turn({}, { output: 30 }, { __model: "local/qwen" }), __s: "w:2", __label: "Workers: M1" },
    // nothing names a model
    { ...turn({}, { output: 1 }), __s: "w:3", __label: "Checker" },
  ];
  const a = analyze(entries as any);
  assert.deepEqual(a.models.map((m) => [m.model, m.sessions, m.turns, m.output]), [["acme/big", 1, 2, 150], ["local/qwen", 2, 2, 50], ["acme/small", 1, 1, 7], ["unknown", 1, 1, 1]], "most output first");
  const big = a.models[0];
  assert.deepEqual([big.input, big.cost], [15, 0.5]);
  assert.equal(big.wallMs, 4000, "the wait before a session's first turn, its turns, and the human's message between them");
  assert.equal(a.models[2].wallMs, 1000);
  assert.equal(a.models.reduce((n, m) => n + m.wallMs, 0), a.totals.wallMs, "every second of a session belongs to one model");
  assert.deepEqual(a.phases.map((p) => [p.name, p.models]), [["Planning: Contract", ["acme/big", "acme/small"]], ["Workers: M1", ["local/qwen"]], ["Checker", ["unknown"]]]);
  assert.match(signalsText(a), /\nModels that did the work: acme\/big \(2 turns, 150 output tokens\), local\/qwen \(2 turns, 50 output tokens\), acme\/small \(1 turns, 7 output tokens\), unknown \(1 turns, 1 output tokens\)\.\n/);
  assert.match(signalsText(analyze([])), /Models that did the work: none recorded\./);
  assert.deepEqual(analyze([]).models, []);
});

test("#119 analyze counts the failed model calls of each model from the log, also for a model that never answered", () => {
  const turn = (model: string, at: number) => ({ type: "message", timestamp: new Date(at).toISOString(), __s: "w:1", message: { role: "assistant", provider: "acme", model, content: [], usage: { input: 5, output: 7 } } });
  const a = analyze([turn("big", 1000)], [{ event: "model-error", model: "acme/big" }, { event: "model-error", model: "local/qwen" }, { event: "model-error", model: "local/qwen" }, { event: "model-error" }, { event: "gate" }]);
  assert.deepEqual(a.models.map((m) => [m.model, m.turns, m.output, m.failed]), [["acme/big", 1, 7, 1], ["local/qwen", 0, 0, 2], ["unknown", 0, 0, 1]]);
  assert.equal(a.harness.modelErrors, 4);
  assert.deepEqual([analyze([turn("big", 1000)]).models[0].failed, analyze([]).harness.modelErrors], [0, 0]);
});

test("#117 figuresOnly keeps who spoke when and what it cost, and nothing that was written", () => {
  const at = (n: number) => new Date(Date.parse("2026-01-01T00:00:00Z") + n * 1000).toISOString();
  const log: any[] = [
    { type: "session", id: "s1", cwd: "/tmp/ref" },
    { type: "message", timestamp: at(0), message: { role: "user", content: "Write the SECRET solver" } },
    { type: "message", timestamp: at(5), message: { role: "assistant", provider: "local", model: "qwen", stopReason: "toolUse", usage: { input: 100, output: 40, cost: { total: 0.02 } },
      content: [{ type: "thinking", thinking: "SECRET plan" }, { type: "toolCall", id: "c1", name: "write", arguments: { path: "js/cube.js", content: "SECRET source" } }] } },
    { type: "message", timestamp: at(7), message: { role: "toolResult", toolCallId: "c1", toolName: "write", isError: false, durationMs: 12, content: [{ type: "text", text: "wrote SECRET source" }] } },
    { type: "compaction", timestamp: at(8), summary: "SECRET summary" },
    { type: "message", timestamp: at(9), message: { role: "assistant", provider: "local", model: "qwen", usage: { input: 150, output: 10, cost: { total: 0.01 } }, content: [{ type: "text", text: "DONE, the SECRET is out" }] } },
    { type: "message" },
  ];
  const kept = figuresOnly(log);
  assert.equal(JSON.stringify(kept).includes("SECRET"), false);
  assert.deepEqual(kept, [
    { type: "session" },
    { type: "message", timestamp: at(0), message: { role: "user", content: "" } },
    { type: "message", timestamp: at(5), message: { role: "assistant", content: [], usage: { input: 100, output: 40, cost: { total: 0.02 } }, model: "qwen", provider: "local", stopReason: "toolUse" } },
    { type: "message", timestamp: at(7), message: { role: "toolResult", content: "", toolName: "write", isError: false, durationMs: 12 } },
    { type: "compaction", timestamp: at(8) },
    { type: "message", timestamp: at(9), message: { role: "assistant", content: [], usage: { input: 150, output: 10, cost: { total: 0.01 } }, model: "qwen", provider: "local" } },
    { type: "message" },
  ]);
  // Metrics counts the same turns, tokens, cost, time, tool calls and models from it.
  const a = analyze(log), b = analyze(kept);
  for (const k of ["turns", "input", "output", "cost", "wallMs", "toolMs", "toolCalls", "toolErrors", "compactions"] as const) assert.equal(b.totals[k], a.totals[k], k);
  assert.deepEqual(b.models, a.models);
  assert.deepEqual(b.tools.map((t) => [t.name, t.calls, t.ms]), [["write", 1, 12]]);
  assert.deepEqual(figuresOnly([]), []);
});

test("#192 the speed is the output of the timed replies over their time, in total and by model", () => {
  clock = Date.parse("2026-01-01T00:00:00Z");
  const turn = (who: any, usage: any, durationMs?: number) => { const e: any = assistant([], usage); Object.assign(e.message, who); if (durationMs !== undefined) e.message.durationMs = durationMs; return e; };
  const big = { provider: "acme", model: "big" }, small = { provider: "acme", model: "small" };
  const entries = [
    user("go"),
    turn(big, { output: 1000, cost: { total: 0.2, totalFromProvider: false } }, 10_000),
    turn(big, { output: 500, cost: { total: 0.1, totalFromProvider: true } }, 5000),
    // a reply that does not say how long it took (an older log) counts for the tokens and not for the speed
    turn(big, { output: 4000 }),
    turn(big, { output: 9 }, 0),
    // a reply that was cut off has its time and no output on record: it is left out, or the model would look slow
    turn(big, {}, 60_000), turn(big, { output: 0 }, 30_000),
    turn(small, { output: 60 }, 2000),
  ];
  const a = analyze(entries as any);
  assert.deepEqual([a.totals.output, a.totals.timedOutput, a.totals.modelMs], [5569, 1560, 17_000]);
  assert.equal(tokensPerSecond(a.totals.timedOutput, a.totals.modelMs)!.toFixed(1), "91.8");
  const m = Object.fromEntries(a.models.map((x) => [x.model, x]));
  assert.deepEqual([m["acme/big"].timedOutput, m["acme/big"].modelMs], [1500, 15_000]);
  assert.equal(tokensPerSecond(m["acme/big"].timedOutput, m["acme/big"].modelMs), 100);
  assert.equal(tokensPerSecond(m["acme/small"].timedOutput, m["acme/small"].modelMs), 30);
  assert.equal(a.totals.timedOutput, a.models.reduce((n, x) => n + x.timedOutput, 0), "the models' sums add up to the total");
  assert.equal(a.totals.modelMs, a.models.reduce((n, x) => n + x.modelMs, 0));
  // what the provider itself reported is kept apart from what pi summed at its own prices
  assert.equal(a.totals.cost.toFixed(2), "0.30"); assert.equal(a.totals.costFromProvider, 0.1);
});

test("#192 no timed reply: no speed", () => {
  clock = Date.parse("2026-01-01T00:00:00Z");
  const a = analyze([user("go"), assistant([], { output: 100 })] as any);
  assert.deepEqual([a.totals.timedOutput, a.totals.modelMs], [0, 0]);
  assert.equal(tokensPerSecond(a.totals.timedOutput, a.totals.modelMs), null);
  assert.equal(tokensPerSecond(100, -5), null);
  // a model that only failed has no speed either
  const b = analyze([] as any, [{ event: "model-error", model: "acme/big" }]);
  assert.deepEqual([b.models[0].failed, b.models[0].modelMs, b.models[0].timedOutput], [1, 0, 0]);
});
