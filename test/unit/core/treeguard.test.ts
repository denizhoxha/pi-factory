// The project-folder guard for sessions without a worktree (bug #59). Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { HARNESS_OWN, mayWrite, restoreOutside, snapshot, treeFiles } from "../../../src/core/treeguard.ts";
import { project, write } from "../../helpers.ts";

test("the guard watches the project's files, not the harness's records, .git or node_modules", () => {
  const dir = project({ "a.js": "a", "src/b.js": "b", ".git/HEAD": "x", "node_modules/m/i.js": "m", "factory/progress.jsonl": "", "factory/.sessions/s.jsonl": "",
    "factory/planning.json": "{}", "factory/evidence/M1/x.txt": "", "factory/.accepted/f": "", "scratch/t": "", "factory/CONTRACT.md": "c" });
  assert.deepEqual(treeFiles(dir), ["a.js", "factory/CONTRACT.md", "src/b.js"]);
  assert.ok(HARNESS_OWN.length > 0);
});

test("mayWrite: a file by name, a folder by its trailing slash", () => {
  assert.ok(mayWrite("factory/acceptance/m1.test.mjs", ["factory/acceptance/"]));
  assert.ok(mayWrite("a.js", ["a.js"]));
  assert.equal(mayWrite("factory/acceptancex", ["factory/acceptance/"]), false);
  assert.equal(mayWrite("b.js", []), false);
});

test("changed, new and removed files outside what may be written are put back; the rest stays", () => {
  const dir = project({ "keep.md": "k", "change.md": "c", "gone.md": "g", "out/ok.md": "o" });
  const snap = snapshot(dir);
  write(dir, { "change.md": "C", "new.md": "n", "out/ok.md": "O", "out/new.md": "N" }); rmSync(join(dir, "gone.md"));
  assert.deepEqual(restoreOutside(dir, snap, ["out/"]), ["change.md", "gone.md", "new.md"]);
  assert.deepEqual([readFileSync(join(dir, "change.md"), "utf8"), readFileSync(join(dir, "gone.md"), "utf8"), existsSync(join(dir, "new.md"))], ["c", "g", false]);
  assert.deepEqual([readFileSync(join(dir, "out/ok.md"), "utf8"), readFileSync(join(dir, "out/new.md"), "utf8")], ["O", "N"]);
  assert.equal(existsSync(snap.dir), false, "the copy is removed");
  const again = snapshot(dir); assert.deepEqual(restoreOutside(dir, again, []), []);
});
