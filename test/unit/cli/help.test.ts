import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { REPO } from "../../helpers.ts";
import { FACTORY_HELP } from "../../../src/plan/commands.ts";

test("the /factory help names every subcommand the handler knows (#81)", () => {
  const src = ["src/index.ts", "src/cli/command.ts"].map((f) => readFileSync(join(REPO, f), "utf8")).join("\n");   // the handler is command.ts (#149)
  const known = [...new Set([...src.matchAll(/cmd === "([a-z-]+)"/g)].map((m) => m[1]))];
  assert.ok(known.length >= 15, "the handler's subcommands are found");
  const words = new Set(FACTORY_HELP.split(/[\s|]+/));
  assert.deepEqual(known.filter((c) => !words.has(c)), []);
  for (const x of ["next [skip]", "adapt next", "adapt approve", "adapt status", "--flow <id@version>", "--change | --product", "approve-approach <id>"]) assert.ok(FACTORY_HELP.includes(x), x);
});
