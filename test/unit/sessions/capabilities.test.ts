import { test } from "node:test";
import assert from "node:assert/strict";
import { extra, inventory, origin } from "../../../src/sessions/capabilities.ts";

const SELF = "/opt/pi-factory/index.ts";
const fakePi = {
  getAllTools: () => [
    { name: "read", sourceInfo: { path: "<builtin:read>", source: "builtin" } },
    { name: "check", sourceInfo: { path: SELF, source: "/opt/pi-factory" } },
    { name: "fake_tool", sourceInfo: { path: "/home/u/fake/ext.ts", source: "npm:fake" } },
  ],
  getCommands: () => [
    { name: "skill:fake-skill", source: "skill", sourceInfo: { path: "/home/u/fake/skills/fake-skill/SKILL.md", source: "npm:fake" } },
    { name: "tidy", source: "prompt", sourceInfo: { path: "/home/u/.pi/agent/prompts/tidy.md", source: "local" } },
    { name: "deploy", source: "extension", sourceInfo: { path: "/home/u/hooks.ts", source: "local" } },
  ],
};

test("origin names builtin, pi-factory and other sources", () => {
  assert.equal(origin({ path: "<builtin:ls>", source: "builtin" }, SELF), "builtin");
  assert.equal(origin({ path: SELF, source: "x" }, SELF), "pi-factory");
  assert.equal(origin({ path: "/a/b.ts", source: "npm:b" }, SELF), "npm:b");
  assert.equal(origin(undefined, SELF), "unknown");
});

test("inventory records what an installed package added, and flags it", () => {
  const l = inventory(fakePi, { skills: [{ name: "fake-skill", filePath: "/x" }], contextFiles: [{ path: "/p/AGENTS.md", content: "# rules" }] }, SELF);
  assert.deepEqual(l.tools.map((t) => `${t.name}:${t.from}`), ["read:builtin", "check:pi-factory", "fake_tool:npm:fake"]);
  assert.deepEqual(l.skills, [{ name: "fake-skill", from: "npm:fake" }]);
  assert.deepEqual(l.prompts, [{ name: "tidy", from: "/home/u/.pi/agent/prompts/tidy.md" }]);
  assert.deepEqual(l.extensions, ["/home/u/fake/ext.ts", "/home/u/hooks.ts", "pi-factory"]);
  assert.deepEqual(l.contextFiles, ["/p/AGENTS.md"]);
  assert.deepEqual(l.contextChars, [7]);
  assert.deepEqual(l.extra, ["tool fake_tool (npm:fake)", "skill fake-skill (npm:fake)", "prompt tidy (/home/u/.pi/agent/prompts/tidy.md)", "extension /home/u/fake/ext.ts", "extension /home/u/hooks.ts"]);
});

test("a session with only pi and pi-factory has nothing extra", () => {
  const l = inventory({ getAllTools: () => fakePi.getAllTools().slice(0, 2), getCommands: () => [] }, {}, SELF);
  assert.deepEqual(l.extra, []);
  assert.deepEqual(extra({ tools: [], skills: [], prompts: [], extensions: ["pi-factory"] }), []);
});

test("origin falls back to the path, then to unknown, when pi leaves fields out", () => {
  assert.equal(origin(undefined, SELF), "unknown");
  assert.equal(origin({ source: "builtin" }, SELF), "builtin");
  assert.equal(origin({}, SELF), "unknown");
  assert.equal(origin({ path: "/x/y.ts" }, SELF), "/x/y.ts");
});

test("inventory of a pi without getAllTools or getCommands and without prompt options is empty", () => {
  assert.deepEqual(inventory({}, undefined, SELF), { tools: [], skills: [], prompts: [], extensions: [], contextFiles: [], contextChars: [], extra: [], mcpServers: [], args: [] });
});

test("inventory names skills from the prompt options and extensions without a path by their source", () => {
  const pi = {
    getAllTools: () => [{ name: "t", sourceInfo: { source: "npm:nopath" } }],
    getCommands: () => [{ name: "skill:listed", source: "skill", sourceInfo: { path: "/p/listed/SKILL.md", source: "npm:p" } },
      { name: "skill:unlisted", source: "skill", sourceInfo: { path: "/p/unlisted/SKILL.md", source: "npm:p" } }],
  };
  const l = inventory(pi, { skills: [{ name: "listed" }, { name: "own", filePath: "/q/own/SKILL.md", source: "local" }] }, SELF);
  assert.deepEqual(l.skills, [{ name: "listed", from: "npm:p" }, { name: "own", from: "/q/own/SKILL.md" }, { name: "unlisted", from: "npm:p" }]);
  assert.deepEqual(l.extensions, ["npm:nopath"]);
  assert.deepEqual(l.contextFiles, []);
  // A context file pi listed without its text counts 0 characters.
  assert.deepEqual(inventory({}, { contextFiles: [{ path: "/p/AGENTS.md" }] }, SELF).contextChars, [0]);
});

test("origin names what was given on the command line by its path, and a local item without a path as local", () => {
  assert.equal(origin({ path: "/proj/skills/review/SKILL.md", source: "local" }, SELF), "/proj/skills/review/SKILL.md");
  assert.equal(origin({ source: "local" }, SELF), "local");
});

test("what the plan gave a session is not listed as extra; MCP tools are named by their server", () => {
  const pi = {
    getAllTools: () => [{ name: "mcp__docs__search", sourceInfo: { path: "builtin:mcp", source: "builtin" } }, { name: "mcp__mine__x", sourceInfo: { path: "builtin:mcp", source: "builtin" } },
      { name: "lint_tool", sourceInfo: { path: "/proj/tools/ext/lint.ts", source: "local" } }],
    getCommands: () => [{ name: "skill:review", source: "skill", sourceInfo: { path: "/proj/skills/review/SKILL.md", source: "local" } }],
  };
  const l = inventory(pi, {}, SELF, { mcp: ["docs"], paths: ["/proj/skills/review", "/proj/tools/ext/lint.ts"] });
  assert.deepEqual(l.tools.map((t) => t.from), ["mcp:docs", "mcp:mine", "/proj/tools/ext/lint.ts"]);
  assert.deepEqual(l.extensions, ["/proj/tools/ext/lint.ts"]);
  assert.deepEqual(l.extra, ["tool mcp__mine__x (mcp:mine)"]);
  // #184: the servers the harness registered and the arguments it passed are in the record, even when pi lists no tool of them.
  const r = inventory(pi, {}, SELF, { mcp: ["docs"], args: ["--mode", "json", "--exclude-tools", "mcp__semble__*"] }, ["docs"]);
  assert.deepEqual([r.mcpServers, r.args], [["docs"], ["--mode", "json", "--exclude-tools", "mcp__semble__*"]]);
  assert.deepEqual(inventory(pi, {}, SELF).extra.length, 4);
  assert.deepEqual(extra({ tools: [{ name: "mcp__my_docs__a", from: "mcp:my_docs" }], skills: [], prompts: [], extensions: [] }, { mcp: ["my-docs"] }), []);
  assert.deepEqual(extra({ tools: [], skills: [{ name: "s", from: "/proj/skills/s/SKILL.md" }], prompts: [], extensions: [] }, { paths: ["/proj/skills/s/"] }), []);
});
