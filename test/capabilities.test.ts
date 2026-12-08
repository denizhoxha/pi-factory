import { test } from "node:test";
import assert from "node:assert/strict";
import { extra, inventory, origin } from "../capabilities.ts";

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
  const l = inventory(fakePi, { skills: [{ name: "fake-skill", filePath: "/x" }], contextFiles: [{ path: "/p/AGENTS.md", content: "" }] }, SELF);
  assert.deepEqual(l.tools.map((t) => `${t.name}:${t.from}`), ["read:builtin", "check:pi-factory", "fake_tool:npm:fake"]);
  assert.deepEqual(l.skills, [{ name: "fake-skill", from: "npm:fake" }]);
  assert.deepEqual(l.prompts, [{ name: "tidy", from: "local" }]);
  assert.deepEqual(l.extensions, ["/home/u/fake/ext.ts", "/home/u/hooks.ts", "pi-factory"]);
  assert.deepEqual(l.contextFiles, ["/p/AGENTS.md"]);
  assert.deepEqual(l.extra, ["tool fake_tool (npm:fake)", "skill fake-skill (npm:fake)", "prompt tidy (local)", "extension /home/u/fake/ext.ts", "extension /home/u/hooks.ts"]);
});

test("a session with only pi and pi-factory has nothing extra", () => {
  const l = inventory({ getAllTools: () => fakePi.getAllTools().slice(0, 2), getCommands: () => [] }, {}, SELF);
  assert.deepEqual(l.extra, []);
  assert.deepEqual(extra({ tools: [], skills: [], prompts: [], extensions: ["pi-factory"] }), []);
});
