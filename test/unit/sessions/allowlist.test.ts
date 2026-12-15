import { test } from "node:test";
import assert from "node:assert/strict";
import { LOCKED_DOWN, MCP_FILE, allowedFor, allowedPaths, capabilityFaults, mcpServers, piArgs, serverOf, toolVerdict } from "../../../src/sessions/allowlist.ts";
import { project } from "../../helpers.ts";

const caps = {
  default: { skills: ["factory/skills/style"] },
  reviewer: { skills: ["factory/skills/code-review"], mcp: ["docs"] },
  review: { skills: ["factory/skills/code-review", "factory/skills/security"] },
  worker: { mcp: ["docs"], extensions: ["tools/ext.ts"], prompts: ["factory/prompts/tidy.md"] },
};

test("a session gets the union of default, its role and its stage, each name once", () => {
  const plan = { capabilities: caps };
  assert.deepEqual(allowedFor(plan, "reviewer", "review"), { skills: ["factory/skills/style", "factory/skills/code-review", "factory/skills/security"], extensions: [], prompts: [], mcp: ["docs"] });
  assert.deepEqual(allowedFor(plan, "worker", "build"), { skills: ["factory/skills/style"], extensions: ["tools/ext.ts"], prompts: ["factory/prompts/tidy.md"], mcp: ["docs"] });
  assert.deepEqual(allowedFor(plan, "checker"), { skills: ["factory/skills/style"], extensions: [], prompts: [], mcp: [] });
  assert.deepEqual(allowedFor(null, "worker", "build"), { skills: [], extensions: [], prompts: [], mcp: [] }, "no plan yet: nothing");
  assert.deepEqual(allowedFor({ capabilities: { default: { skills: "x" } } }, "worker").skills, [], "a malformed list gives nothing");
});

test("pi arguments turn discovery off and load exactly what was allowed", () => {
  const none = { skills: [], extensions: [], prompts: [], mcp: [] };
  assert.deepEqual(piArgs(none, "/p"), LOCKED_DOWN);
  assert.deepEqual(piArgs(none, "/p", [], false, "high"), [...LOCKED_DOWN, "--thinking", "high"], "#280: the level of thinking of this kind of agent");
  assert.deepEqual(piArgs({ skills: ["factory/skills/a"], extensions: ["tools/e.ts"], prompts: ["factory/prompts/t.md"], mcp: ["docs"] }, "/p"), [
    "--no-extensions", "--no-skills", "--no-prompt-templates", "-e", "/p/tools/e.ts", "--skill", "/p/factory/skills/a", "--prompt-template", "/p/factory/prompts/t.md",
    "-e", "builtin:mcp", "-e", "builtin:codemode", "-e", "builtin:tool-search"]);
  assert.deepEqual(allowedPaths({ skills: ["factory/skills/a"], extensions: ["tools/e.ts"], prompts: [], mcp: ["docs"] }, "/p"), ["/p/factory/skills/a", "/p/tools/e.ts"]);
});

test("MCP calls go to the server in the tool name, or in the resource tools' server argument", () => {
  assert.equal(serverOf("mcp__docs__search", {}), "docs__search");
  assert.equal(serverOf("read_mcp_resource", { server: "docs" }), "docs");
  assert.equal(serverOf("list_mcp_resources", {}), "*");
  assert.equal(serverOf("read", { path: "x" }), "");
});

test("a server the session was not given is refused; tool rules decide the rest", () => {
  const rules = [{ id: "no-create", tool: "mcp__tracker__create_*", decision: "deny" as const, reason: "Do not file issues." },
    { id: "ok-read", tool: "mcp__tracker__get_*", decision: "allow" as const }, { id: "cmd", match: "curl", decision: "deny" as const }];
  assert.equal(toolVerdict("mcp__docs__search", {}, ["docs"]), null);
  assert.equal(toolVerdict("mcp__my_docs__search", {}, ["my-docs"]), null, "pi turns - into _ in tool names");
  assert.equal(toolVerdict("mcp__mine__x", {}, ["docs"])!.rule, "mcp-not-allowed");
  assert.match(toolVerdict("mcp__mine__x", {}, [])!.reason, /allows: no MCP server/);
  assert.equal(toolVerdict("mcp__docs_extra__x", {}, ["docs"])!.rule, "mcp-not-allowed", "a server whose name starts like an allowed one is another server");
  assert.equal(toolVerdict("read_mcp_resource", { server: "docs" }, ["docs"]), null);
  assert.equal(toolVerdict("list_mcp_resources", {}, ["docs"])!.rule, "mcp-not-allowed", "every server at once is more than one was given");
  assert.equal(toolVerdict("mcp__mine__x", {}, null), null, "the human's own session is not limited");
  assert.deepEqual(toolVerdict("mcp__tracker__create_issue", {}, ["tracker"], rules), { rule: "no-create", reason: "[no-create] Do not file issues." });
  assert.equal(toolVerdict("mcp__tracker__get_issue", {}, ["tracker"], rules), null);
  assert.equal(toolVerdict("lint_tool", {}, [], [{ id: "x", tool: "lint_*", decision: "deny" }])!.reason, "[x] This tool is not allowed here.");
  assert.equal(toolVerdict("curl", {}, [], rules), null, "a command rule does not judge tool calls");
});

const files = {
  "factory/skills/code-review/SKILL.md": "---\nname: code-review\n---\n",
  "tools/ext.ts": "export default () => {};\n",
  "notes/skill/SKILL.md": "x",
};
const approved = ["factory/plan.json", "factory/skills/**", "tools/**", MCP_FILE];

test("an allow-list of approved files inside the project, with servers from factory/mcp.json, has no faults", () => {
  const dir = project({ ...files, [MCP_FILE]: JSON.stringify({ mcpServers: { docs: { url: "https://x/mcp", headers: { Authorization: "Bearer ${DOCS_TOKEN}", Accept: "json" } } } }) });
  assert.deepEqual(capabilityFaults({ approved, capabilities: { reviewer: { skills: ["factory/skills/code-review"], mcp: ["docs"] }, worker: { extensions: ["tools/ext.ts"] } } }, dir), []);
  assert.deepEqual(capabilityFaults({}, dir), [], "no capabilities: nothing to check");
  assert.deepEqual(capabilityFaults({ codeSearch: false }, dir), [], "code search may be turned off (#168)");
  assert.deepEqual(capabilityFaults({ codeSearch: "no" }, dir), ['"codeSearch" must be true or false (false turns off code search for workers and fixers)']);
  assert.deepEqual(mcpServers(dir), { docs: { url: "https://x/mcp", headers: { Authorization: "Bearer ${DOCS_TOKEN}", Accept: "json" } } });
  assert.equal(mcpServers(project()), null);
});

test("the plan check names every way an allow-list can be wrong", () => {
  const dir = project(files);
  const f = (capabilities: any, over: any = {}) => capabilityFaults({ approved, capabilities, ...over }, dir);
  assert.deepEqual(f([]), ['"capabilities" must be an object: { "default": {…}, "<role or stage>": {…} }']);
  assert.match(f({ builder: {} })[0], /"builder" is not "default", a role .* or a pipeline stage \(review\)/);
  assert.match(f({ e2e: {} }, { pipeline: [{ id: "e2e" }] }).join(), /^$/, "a stage of the plan's own pipeline is a key");
  assert.deepEqual(f({ worker: "all" }), ['capabilities "worker" must be an object with skills, extensions, prompts or mcp']);
  assert.deepEqual(f({ worker: { tools: [] } }), ['capabilities "worker" has "tools"; use skills, extensions, prompts or mcp']);
  assert.deepEqual(f({ worker: { skills: "x" } }), ['capabilities "worker".skills must be a list of names']);
  assert.deepEqual(f({ worker: { mcp: [""] } }), ['capabilities "worker".mcp must be a list of names']);
  assert.deepEqual(f({ worker: { skills: ["/etc/skill"] } }), ['capabilities "worker".skills: /etc/skill must be a path inside the project']);
  assert.deepEqual(f({ worker: { skills: ["../x"] } }), ['capabilities "worker".skills: ../x must be a path inside the project']);
  assert.deepEqual(f({ worker: { skills: ["factory/skills/none"] } }), ['capabilities "worker".skills: factory/skills/none does not exist']);
  assert.deepEqual(f({ worker: { skills: ["notes/skill"] } }), ['capabilities "worker".skills: notes/skill must be covered by "approved" (for example "notes/skill/**"), so the human approves it with the plan']);
  assert.deepEqual(f({ worker: { mcp: [] } }), [], "an empty server list needs no factory/mcp.json");
  assert.deepEqual(f({ worker: { mcp: ["docs"] } }), [`capabilities allow MCP servers, but ${MCP_FILE} does not exist`]);
  assert.deepEqual(capabilityFaults({ rules: [{ id: "t", tool: "" }, { id: "u", tool: 3 }, { id: "ok", tool: "mcp__*" }] }, dir).length, 2);
});

test("factory/mcp.json must be valid, approved, define the servers, and keep secrets out of the project", () => {
  const plan = (mcp: string[], appr = approved) => ({ approved: appr, capabilities: { worker: { mcp } } });
  assert.match(capabilityFaults(plan(["docs"]), project({ [MCP_FILE]: "{" }))[0], /^factory\/mcp.json is not valid: /);
  assert.deepEqual(capabilityFaults(plan(["docs"]), project({ [MCP_FILE]: "[]" })), [`${MCP_FILE} is not valid: ${MCP_FILE} needs an "mcpServers" object`]);
  assert.deepEqual(capabilityFaults(plan(["docs"]), project({ [MCP_FILE]: '{"mcpServers":[]}' })), [`${MCP_FILE} is not valid: ${MCP_FILE} needs an "mcpServers" object`]);
  const dir = project({ [MCP_FILE]: JSON.stringify({ mcpServers: {
    docs: { command: "npx", env: { TOKEN: "!security find-generic-password -w" } },
    web: { url: "https://w", headers: { "X-Api-Key": "abc123" }, oauth: { clientSecret: "s3cret" } },
    ok: { url: "https://o", oauth: { clientSecret: "${SECRET}" } },
    bare: null,
  } }) });
  assert.deepEqual(capabilityFaults(plan(["docs", "nope"], ["factory/plan.json"]), dir), [
    `capabilities "worker" allows MCP server "nope", which ${MCP_FILE} does not define`,
    `"approved" must include ${MCP_FILE} (the MCP servers are part of what the human approves)`,
    `${MCP_FILE} server "docs" runs a command for a value (!…); commands are judged by the rules, so pass the value in an environment variable: \${NAME}`,
    `${MCP_FILE} server "web" header "X-Api-Key" is written out; use an environment variable such as \${TOKEN}, so no secret is in the project`,
    `${MCP_FILE} server "web" has its OAuth secret written out; use an environment variable such as \${SECRET}`,
  ]);
  assert.deepEqual(capabilityFaults({ capabilities: { worker: { mcp: ["docs"] } } }, dir).filter((x) => /approved/.test(x)).length, 1, "no approved list at all");
});

test("the tools of the user's own MCP servers that a session was not given are switched off (#176)", () => {
  const docs = { skills: [], extensions: [], prompts: [], mcp: ["docs", "factory_semble"] };
  assert.deepEqual(piArgs(docs, "/p", ["semble", "my-tracker", "docs"]).slice(-2), ["--exclude-tools", "mcp__semble__*,mcp__my_tracker__*"]);
  assert.ok(!piArgs(docs, "/p", ["docs", "factory-semble"]).includes("--exclude-tools"), "a server the session was given stays, - and _ alike");
  assert.ok(!piArgs({ ...docs, mcp: [] }, "/p", ["semble"]).includes("--exclude-tools"), "a session without MCP has no MCP tools to switch off");
  // #185: servers that declare their tools directly need neither codemode nor tool search.
  assert.deepEqual(piArgs(docs, "/p", [], true).slice(-2), ["-e", "builtin:mcp"]);
  assert.ok(piArgs(docs, "/p", [], false).includes("builtin:codemode"));
});

test("the user's own pi servers are read from their pi config folder", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs"); const { tmpdir } = await import("node:os"); const { join } = await import("node:path");
  const { userMcpServers } = await import("../../../src/sessions/allowlist.ts");
  const home = mkdtempSync(join(tmpdir(), "pf-home-")); assert.deepEqual(userMcpServers({}, home), []);
  mkdirSync(join(home, ".pi", "agent"), { recursive: true }); writeFileSync(join(home, ".pi", "agent", "mcp.json"), JSON.stringify({ mcpServers: { semble: {}, docs: {} } }));
  assert.deepEqual(userMcpServers({}, home), ["semble", "docs"]);
  const other = mkdtempSync(join(tmpdir(), "pf-agent-")); writeFileSync(join(other, "mcp.json"), JSON.stringify({ mcpServers: [] }));
  assert.deepEqual(userMcpServers({ PI_CODING_AGENT_DIR: other }, home), [], "PI_CODING_AGENT_DIR wins; a list is no servers");
  assert.ok(Array.isArray(userMcpServers()));
});

test("a call to a server the session has under another name is pointed there (#176)", () => {
  const instead = { semble: "factory_semble" };
  assert.deepEqual(toolVerdict("mcp__semble__search", { query: "x" }, ["factory_semble"], [], instead),
    { rule: "mcp-not-allowed", reason: "In this session the semble tools are mcp__factory_semble__*: call mcp__factory_semble__search with the same arguments." });
  assert.match(toolVerdict("mcp__semble__search", {}, ["docs"], [], instead)!.reason, /not allowed for this session/, "without the factory's server, the plain refusal");
  assert.equal(toolVerdict("mcp__factory_semble__search", {}, ["factory_semble"], [], instead), null);
});
