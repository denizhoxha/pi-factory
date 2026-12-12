// The harness loaded inside a session it started, which the plan allows the MCP server "docs" (PI_FACTORY_ALLOWED).
// Both variables are read when index.ts loads, so they are set before the harness is loaded.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { makeProject, plan } from "./setup.ts";
import { events, loadHarness } from "./fake-pi.ts";

const dir = makeProject(plan({ rules: [...plan().rules, { id: "no-new-issues", tool: "mcp__docs__create_*", decision: "deny", reason: "Do not file issues; report it." }] }), {
  "factory/mcp.json": JSON.stringify({ mcpServers: { docs: { url: "https://docs.example/mcp", headers: { Authorization: "Bearer ${DOCS_TOKEN}" } }, other: { command: "x" } } }),
});
process.env.PI_FACTORY_LOG = join(dir, "factory/progress.jsonl");
process.env.PI_FACTORY_ALLOWED = JSON.stringify({ mcp: ["docs"], paths: [], mcpFile: join(dir, "factory/mcp.json"), args: ["--mode", "json", "--exclude-tools", "mcp__semble__*"] });

test("a session registers only its allowed MCP servers, may call only them, and every call is logged and judged by the tool rules", async () => {
  const g = await loadHarness();
  assert.deepEqual(g.mcp, [["docs", { url: "https://docs.example/mcp", headers: { Authorization: "Bearer ${DOCS_TOKEN}" } }]], "the secret stays a reference; pi fills it in");
  g.allTools.push(...[{ name: "read", sourceInfo: { source: "builtin", path: "builtin:read" } }, { name: "lint_tool", sourceInfo: { source: "local", path: "/x/ext.ts" } }]);
  const c = g.ctx(dir); await g.emit("session_start", {}, c);
  const call = async (toolName: string, input: any = {}) => (await g.emit("tool_call", { toolName, input }, c)).find(Boolean);
  assert.equal(await call("mcp__docs__search", { q: "x" }), undefined);
  assert.match((await call("mcp__other__run")).reason, /This MCP server is not allowed for this session. The approved plan allows: docs\./);
  assert.equal((await call("mcp__docs__create_issue")).reason, "[no-new-issues] Do not file issues; report it.");
  assert.equal(await call("lint_tool"), undefined);
  assert.equal(await call("read", { path: "a.js" }), undefined);
  assert.equal(await call("nameless"), undefined, "a tool pi does not list is not counted as outside");
  assert.deepEqual(events(dir, "tool-call").map((e) => e.tool), ["mcp__docs__search", "lint_tool"]);
  assert.deepEqual(events(dir, "regulated").map((e) => `${e.tool}:${e.rule}`), ["mcp__other__run:mcp-not-allowed", "mcp__docs__create_issue:no-new-issues"]);
  assert.equal(events(dir, "tool-call")[0].input, '{"q":"x"}');
  // #184: the record of what the session had names the servers the harness connected and the arguments pi was started with.
  process.env.PI_FACTORY_LOADED = join(dir, "factory/.sessions/w1.loaded.json");
  try { await g.emit("before_agent_start", { systemPromptOptions: {} }, c); } finally { delete process.env.PI_FACTORY_LOADED; }
  const loaded = events(dir, "loaded")[0];
  assert.deepEqual([loaded.session, loaded.mcpServers, loaded.args], ["w1", ["docs"], ["--mode", "json", "--exclude-tools", "mcp__semble__*"]]);
});

test("a broken factory/mcp.json is logged and stops nothing", async () => {
  const { writeFileSync } = await import("node:fs");
  writeFileSync(join(dir, "factory/mcp.json"), "{");
  const f = await loadHarness();
  assert.deepEqual(f.mcp, []);
  assert.match(events(dir, "mcp-failed")[0].why, /JSON/);
});
