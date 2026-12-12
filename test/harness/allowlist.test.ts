import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import "./setup.ts";
import { approveAndRun, makeProject, plan } from "./setup.ts";
import { loadHarness, useFakeWorker } from "./fake-pi.ts";

const review = { id: "review", title: "Review", kind: "agent", prompt: "review.md", blocking: true, rounds: 1 };

test("every session the factory starts loads nothing installed, and a skill allowed for the review stage loads there only", async () => {
  const dir = makeProject(plan({ pipeline: [review], approved: ["factory/CONTRACT.md", "factory/plan.json", "factory/acceptance/**", "tools/**", "factory/skills/**"],
    capabilities: { review: { skills: ["factory/skills/code-review"] } } }), { "factory/skills/code-review/SKILL.md": "---\nname: code-review\ndescription: review\n---\nLook hard.\n" });
  const w = useFakeWorker([
    { match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" },
    { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" },
    { match: "^You are the reviewer", text: "Nothing to fix." },
  ], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  const runs = w.log();
  assert.ok(runs.length >= 3, "two workers and a reviewer ran");
  for (const r of runs) assert.deepEqual(r.off, ["--no-extensions", "--no-skills", "--no-prompt-templates"], `${r.first}: discovery is off`);
  const skill = `--skill ${join(dir, "factory/skills/code-review")}`;
  const reviewer = runs.filter((r) => r.readonly); const workers = runs.filter((r) => r.files);
  assert.ok(reviewer.length && reviewer.every((r) => r.load.includes(skill)), "the reviewer of the review stage has the skill");
  assert.ok(workers.length && workers.every((r) => !r.load.some((l: string) => l.startsWith("--skill"))), "workers do not");
  assert.ok(runs.every((r) => r.load.filter((l: string) => l.startsWith("-e ")).length === 1), "pi-factory is the only extension");
  assert.deepEqual(workers[0].allowed.mcp, []);
  assert.deepEqual(reviewer[0].allowed.paths, [join(dir, "factory/skills/code-review")]);
  // #184: the session is told the arguments it was started with, without the prompt, so its loaded record can show them.
  assert.ok(reviewer[0].allowed.args.includes("--no-extensions") && reviewer[0].allowed.args.join(" ").includes(skill), reviewer[0].allowed.args.join(" "));
  assert.ok(!reviewer[0].allowed.args.some((a: string) => a.startsWith("You are")), "the prompt is left out");
});
