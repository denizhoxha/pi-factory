// Code search (#168): at the start of a Run the harness finds Semble (here a fake), pins its models in factory/.semble, and
// gives workers and fixers the "factory_semble" MCP server, which pi starts and stops with their sessions. Reviewers do not get it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REPO } from "../helpers.ts";
import { approveAndRun, makeProject, plan } from "./setup.ts";
import { events, loadHarness, useFakeWorker } from "./fake-pi.ts";

const review = { id: "review", title: "Review", kind: "agent", prompt: "review.md", blocking: true, fixCycles: 1 };
const rules = [
  { match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" },
  { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" },
  { match: "^You are the reviewer", times: 1, text: "MUST-FIX: a.js needs a comment" },
  { match: "^You are the reviewer", text: "VERDICT: no findings" },
  { match: "^You fix findings", write: { "a.js": "A\n" }, text: "DONE" },
];

test("workers and fixers get the factory_semble server that pi starts, with pinned local models; reviewers do not", async () => {
  const dir = makeProject(plan({ pipeline: [review] }));
  const calls = join(mkdtempSync(join(tmpdir(), "pf-semble-")), "calls.jsonl");
  process.env.PI_FACTORY_SEMBLE = join(REPO, "test/fixtures/fake-semble.mjs"); process.env.FAKE_SEMBLE_LOG = calls;
  // The user's own pi config has a semble server of its own (#174, #176): its tools are switched off in the factory's sessions.
  const agentDir = mkdtempSync(join(tmpdir(), "pf-agent-")); writeFileSync(join(agentDir, "mcp.json"), JSON.stringify({ mcpServers: { semble: { command: "uvx" } } }));
  process.env.PI_CODING_AGENT_DIR = agentDir;
  try {
    const w = useFakeWorker(rules, dir);
    const f = await loadHarness();
    await approveAndRun(f, dir);
    const [cs] = events(dir, "code-search");
    assert.equal(cs.on, true); assert.equal(cs.via, "semble"); assert.equal(cs.fetched, true);
    assert.deepEqual(cs.models, ["minishlab/blink-code-16M-int8@c0ffee", "minishlab/shimmer@c0ffee"]);
    // The warning is about the folder pi was told (#205), not about this machine's ~/.pi/agent.
    assert.equal(cs.warning, `${join(agentDir, "mcp.json")} defines a "semble" server; it also starts in the factory's sessions, with its tools switched off (they get "factory_semble")`);
    assert.equal(cs.summary, `Semble 0.9.0 for workers and fixers. ${cs.warning}`);
    assert.ok(existsSync(join(dir, "factory/.semble/lock.json")), "the models are pinned in the project");
    assert.match(readFileSync(join(dir, ".gitignore"), "utf8"), /^factory\/\.semble$/m);
    const ran = readFileSync(calls, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.deepEqual(ran.map((c) => c.args[0] || "(server)"), ["--version", "search", "(server)"], "found, fetched once, the server checked");
    assert.equal(ran[2].offline, "1", "the server is checked offline");
    const log = w.log();
    const of = (re: RegExp) => log.filter((x) => re.test(x.first));
    for (const x of [...of(/^Step M1/), ...of(/^You fix findings/)]) {
      assert.ok(x.allowed.mcp.includes("factory_semble"), x.first);
      assert.equal(x.allowed.servers.factory_semble.env.HF_HUB_OFFLINE, "1");
      assert.equal(x.allowed.servers.factory_semble.env.SEMBLE_CACHE_LOCATION, join(dir, "factory/.semble/index"));
      assert.ok(x.load.includes("-e builtin:mcp"), "pi's MCP support is loaded for the session");
      assert.equal(x.hidden, "mcp__semble__*", "the user's own semble is out of the model's sight");
      assert.ok(!x.load.includes("-e builtin:codemode") && !x.load.includes("-e builtin:tool-search"), "#185: a direct server needs no codemode");
    }
    assert.ok(of(/^You fix findings/).length >= 1, "a fixer ran");
    for (const x of of(/^You are the reviewer/)) { assert.deepEqual(x.allowed.mcp, []); assert.equal(x.allowed.servers, undefined); }
    const recs = readFileSync(join(dir, "factory/agents.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const worker = recs.find((r) => r.role === "worker")!;
    assert.match(worker.task, /Code search: the factory_semble MCP tools mcp__factory_semble__search/);
    assert.deepEqual(worker.allowed.mcp, ["factory_semble"], "the window shows it on the session");
    assert.doesNotMatch(recs.find((r) => r.role === "reviewer")!.task, /Code search/);

    // The next run does not fetch again: the pinned models are checked by their hashes.
    const f2 = await loadHarness(); await f2.factory("run", f2.ctx(dir));
    const again = readFileSync(calls, "utf8").trim().split("\n").map((l) => JSON.parse(l)).slice(3);
    assert.equal(again.some((c) => c.args[0] === "search"), false);
  } finally { process.env.PI_FACTORY_SEMBLE = "off"; delete process.env.FAKE_SEMBLE_LOG; delete process.env.PI_CODING_AGENT_DIR; }
});

test("without Semble the run goes on as before, and the log says why there is no code search", async () => {
  const dir = makeProject();
  const w = useFakeWorker(rules, dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  const [cs] = events(dir, "code-search");
  assert.equal(cs.on, false); assert.match(cs.summary, /^no code search: Semble is not installed/);
  assert.ok(events(dir, "delivered").length, "delivered without it");
  assert.ok(w.log().every((x) => !x.allowed.mcp.length && !x.allowed.servers));
});
