// Issue #7: the factory never plans or runs a change to the copy of pi-factory it is running from.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { plan } from "./setup.ts";
import { REPO } from "../helpers.ts";
import { loadHarness, useFakeWorker } from "./fake-pi.ts";
import { SELF_REFUSAL } from "../../src/project/brownfield.ts";

test("planning, the light path and a run are refused in the folder of the running extension", async () => {
  const hadFactory = existsSync(join(REPO, "factory"));
  useFakeWorker([], join(REPO, "test/fixtures"));
  const f = await loadHarness();
  const c = f.ctx(REPO);
  try {
    await f.factory("new --change make the factory better", c);
    assert.equal(f.notes.at(-1)!.text, SELF_REFUSAL); assert.equal(f.notes.at(-1)!.level, "error");
    await f.factory("light add a button", c);
    assert.equal(f.notes.at(-1)!.text, SELF_REFUSAL);
    assert.equal(existsSync(join(REPO, "factory/planning.json")), false, "nothing was planned");
    // Even with a plan in place (copied in by hand), a run does not start.
    mkdirSync(join(REPO, "factory"), { recursive: true }); writeFileSync(join(REPO, "factory/plan.json"), JSON.stringify(plan()));
    await f.factory("run", c);
    assert.equal(f.notes.at(-1)!.text, SELF_REFUSAL);
    assert.equal(existsSync(join(REPO, "factory/progress.jsonl")), false, "no run was logged");
  } finally {
    if (!hadFactory) rmSync(join(REPO, "factory"), { recursive: true, force: true });
    for (const x of ["", ".uses", ".log"]) rmSync(join(REPO, "test/fixtures/.fake-pi.json" + x), { force: true });
  }
});
