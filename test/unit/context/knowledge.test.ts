import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { project, write } from "../../helpers.ts";
import { KNOWLEDGE_ROLES, LESSONS, addLesson, bundleText, knowledgeItems, knowledgeVersion, knowledgeView, proposals } from "../../../src/context/knowledge.ts";

const MANIFEST = { id: "tiers", version: "1.0.0", title: "Tiers", description: "Three layers.", layers: { ui: "src/ui/**", api: "src/api/**", data: "src/data/**" }, allow: [["ui", "api"], ["api", "data"]],
  rules: [{ id: "no-rm", match: "rm -rf", decision: "deny", reason: "Delete single files" }, { id: "npm", match: "npm test", decision: "allow" }],
  lint: [{ files: "**.ts", run: "eslint {file}" }], examples: [{ check: "lint", rule: "eqeqeq" }, { check: "lint", rule: "eqeqeq" }, { check: "architecture", rule: "ui-to-data" }], architecture: { run: "node arch.mjs" } };

test("bundleText: layers with what each may use, the directions, rules, lint and the layer check", () => {
  assert.equal(bundleText(MANIFEST), [
    "Three layers.", "Layers:", "- ui: src/ui/** (may use: api)", "- api: src/api/** (may use: data)", "- data: src/data/** (uses no other layer)",
    "Allowed directions: ui → api, api → data. Any other import between layers is refused at the gate.",
    "Command rules:", "- refused: rm -rf. Delete single files", "- allowed: npm test",
    "Lint runs after every edit; it checks among others: eqeqeq.", "The layer check runs at every gate: node arch.mjs"].join("\n"));
  assert.equal(bundleText({ layers: { a: "a/**" }, lint: [{}] }), "Layers:\n- a: a/** (uses no other layer)\nAllowed directions: none. Any other import between layers is refused at the gate.\nLint runs after every edit.");
  assert.equal(bundleText({}), "");
});

test("knowledgeItems: bundles in plan order, then your files by name, lessons last; empty files and others are skipped", () => {
  const dir = project({ "tools/bundle/tiers/bundle.json": JSON.stringify(MANIFEST), "factory/knowledge/b-naming.md": "# Naming\nUse camelCase.\n", "factory/knowledge/a.md": "No heading here.\n",
    "factory/knowledge/empty.md": "  \n", "factory/knowledge/notes.txt": "not markdown", "factory/knowledge/.hidden.md": "x", [LESSONS]: "# Lessons you accepted\n- one\n" });
  const items = knowledgeItems(dir, { bundles: ["tiers@1.0.0"] });
  assert.deepEqual(items.map((i) => [i.id, i.title, i.kind, i.path]), [
    ["bundle:tiers", "Tiers (bundle tiers 1.0.0)", "bundle", "tools/bundle/tiers/bundle.json"],
    ["factory/knowledge/a.md", "a", "yours", "factory/knowledge/a.md"],
    ["factory/knowledge/b-naming.md", "Naming", "yours", "factory/knowledge/b-naming.md"],
    [LESSONS, "Lessons you accepted", "lesson", LESSONS]]);
  assert.equal(items[2].text, "# Naming\nUse camelCase.");
  const v = knowledgeVersion(items);
  assert.match(v, /^[0-9a-f]{12}$/); assert.equal(knowledgeVersion(knowledgeItems(dir, { bundles: ["tiers@1.0.0"] })), v, "the same text, the same version");
  write(dir, { "factory/knowledge/a.md": "Changed.\n" });
  assert.notEqual(knowledgeVersion(knowledgeItems(dir, { bundles: ["tiers@1.0.0"] })), v);
  assert.deepEqual(knowledgeItems(project(), null), []); assert.equal(knowledgeVersion([]), "");
});

test("proposals and addLesson: numbered items of IMPROVEMENTS.md, added once, by number", () => {
  const dir = project({ "factory/IMPROVEMENTS.md": "# Improvements\n\nIntro.\n\n1. **Command** `test`: run the tests\n   - saving: 3 turns\n\n   - risk: none\n2) AGENTS.md line: say the port\nmore text\n# Later\nnot a proposal\n" });
  const P = proposals(dir);
  assert.deepEqual(P.map((p) => [p.n, p.title, p.added]), [[1, "Command `test`: run the tests", false], [2, "AGENTS.md line: say the port", false]]);
  assert.equal(P[0].text, "**Command** `test`: run the tests\n- saving: 3 turns\n\n- risk: none");
  assert.equal(P[1].text, "AGENTS.md line: say the port\nmore text");
  assert.equal(addLesson(dir, 1, new Date("2026-12-11T10:00:00Z")), "");
  const lessons = readFileSync(join(dir, LESSONS), "utf8");
  assert.match(lessons, /^# Lessons you accepted\n\nEach one was proposed/);
  assert.match(lessons, /<!-- from IMPROVEMENTS.md #1 [0-9a-f]{8} -->\n## Command `test`: run the tests \(2026-12-11\)\n- saving: 3 turns\n\n- risk: none\n$/);
  assert.equal(addLesson(dir, 1), "proposal 1 is in the lessons already");
  assert.equal(addLesson(dir, 7), "there is no proposal 7 in factory/IMPROVEMENTS.md");
  assert.equal(addLesson(dir, 2), "");
  assert.equal(readFileSync(join(dir, LESSONS), "utf8").match(/# Lessons you accepted/g)!.length, 1, "the head is written once");
  assert.deepEqual(proposals(dir).map((p) => p.added), [true, true]);
  assert.deepEqual(proposals(project()), []);
});

test("knowledgeView: items without text, who gets them, the version, and whether it changed since the approval", () => {
  const dir = project({ "factory/knowledge/k.md": "# K\ntext\n", "factory/IMPROVEMENTS.md": "1. one\n" });
  const v = knowledgeView(dir, {}, undefined);
  assert.deepEqual(v.items, [{ id: "factory/knowledge/k.md", title: "K", kind: "yours", path: "factory/knowledge/k.md", chars: 8 }]);
  assert.deepEqual(v.roles, KNOWLEDGE_ROLES); assert.equal(v.changed, false, "no approval recorded a version: nothing to compare");
  assert.deepEqual(v.proposals, [{ n: 1, title: "one", added: false }]);
  assert.equal(knowledgeView(dir, {}, v.version).changed, false);
  assert.equal(knowledgeView(dir, {}, "").changed, true, "approved without knowledge, and there is some now");
});
