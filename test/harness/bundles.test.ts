import { test } from "node:test";
import assert from "node:assert/strict";
import "./setup.ts";
import { approveAndRun, makeProject, plan } from "./setup.ts";
import { events, loadHarness, useFakeWorker } from "./fake-pi.ts";

const workersOk = [
  { match: "^Step M1/a:", write: { "a.js": "A\n" }, text: "DONE" },
  { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" },
];
const ARCH = {
  "tools/bundle/arch/bundle.json": JSON.stringify({ id: "arch", version: "1.0.0", title: "Arch", architecture: { run: "node tools/bundle/arch/check.mjs" },
    commands: { layers: { run: "echo layers", description: "the layers" } }, stages: { "review.md": "review.md" } }),
  "tools/bundle/arch/review.md": "You are the reviewer of the arch bundle for {id}",
  // Red the first time it runs (a forbidden import), green after that.
  "tools/bundle/arch/check.mjs": `import { existsSync, writeFileSync } from "node:fs";
if (!existsSync("scratch-arch-seen")) { writeFileSync("scratch-arch-seen", ""); console.log("a.js imports b.js [architecture] the ui layer may not use the data layer. Allowed directions: ui → api, api → data."); process.exit(1); }
console.log("architecture: no forbidden import");`,
};

test("a bundle's architecture check runs after a green gate, and its failure makes the milestone red", async () => {
  const dir = makeProject(plan({ bundles: ["arch@1.0.0"], pipeline: [{ id: "review", title: "Review", kind: "agent", prompt: "review.md", blocking: true }] }), ARCH);
  const w = useFakeWorker([...workersOk, { match: "^You are the reviewer of the arch bundle", text: "OK" }], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.deepEqual(events(dir, "approved")[0].bundles, ["arch@1.0.0"], "the bundle version is in the run log");
  assert.deepEqual(events(dir, "run")[0].bundles, ["arch@1.0.0"]);
  const arch = events(dir, "architecture");
  assert.equal(arch[0].bundle, "arch"); assert.equal(arch[0].pass, false);
  assert.match(arch[0].out, /the ui layer may not use the data layer\. Allowed directions: ui → api, api → data\./);
  const red = events(dir, "gate").find((g) => /PASS/.test(g.out) && !g.pass);
  assert.match(red.out, /architecture check of the arch bundle \(`node tools\/bundle\/arch\/check\.mjs`\) found imports in a forbidden direction/);
  assert.ok(arch.some((a) => a.pass), "green once the imports are fixed");
  assert.equal(events(dir, "delivered").length, 1);
  assert.ok(w.log().some((x) => /^You are the reviewer of the arch bundle for M1/.test(x.first)), "the bundle's review prompt replaced the built-in one");
});
