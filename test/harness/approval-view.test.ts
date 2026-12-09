// What an approval records of its own extent (#97): the documents a person judged and the scaffolding that was only
// pinned are counted apart, and every file of both is hashed and locked as before (R1).
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { makeProject, plan } from "./setup.ts";
import { write } from "../helpers.ts";
import { events, loadHarness, useFakeWorker } from "./fake-pi.ts";

test("#97: the approved event counts documents and pinned packs apart; the pack's files are hashed and locked all the same", async () => {
  const dir = makeProject(plan(), {
    "tools/flow/acme/pack.json": JSON.stringify({ id: "acme", version: "1.0.0", title: "ACME" }), "tools/flow/acme/flow.json": "{}", "tools/flow/acme/stages/x.md": "x", "tools/flow/acme/examples/out/factory/CONTRACT.md": "a sample",
    "tools/bundle/ts-three-tier/bundle.json": JSON.stringify({ id: "ts-three-tier", version: "1.0.0" }), "tools/lint-rules.mjs": "export default [];\n",
  });
  useFakeWorker([], dir);
  const f = await loadHarness();
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  const e = events(dir).find((x: any) => x.event === "approved")!;
  // The project's own: contract, plan, two tests, the linter and its rules. The rest is the pack and the bundle.
  assert.deepEqual([e.documents, e.pinned], [6, { "acme@1.0.0": 4, "ts-three-tier@1.0.0": 1 }]);
  assert.equal(e.files, 6 + 4 + 1, "the number of hashed files is unchanged: documents plus pinned");
  const hashed = Object.keys(JSON.parse(readFileSync(join(dir, "factory/approvals.json"), "utf8")).files);
  assert.equal(hashed.length, e.files);
  assert.ok(hashed.includes("tools/flow/acme/examples/out/factory/CONTRACT.md") && hashed.includes("tools/bundle/ts-three-tier/bundle.json"), "pinned scaffolding is hashed");
  // R1 holds for a pinned file as for a document: a changed pack file stops the run.
  write(dir, { "tools/flow/acme/stages/x.md": "changed" });
  await f.factory("run", f.ctx(dir));
  assert.match(f.notes.at(-1)!.text, /cannot run\. approvals: tools\/flow\/acme\/stages\/x\.md: changed after approval/);
});
