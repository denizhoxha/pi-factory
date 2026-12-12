import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { RULES, ruleText } from "../../../src/core/rules.ts";
import { REPO } from "../../helpers.ts";

test("there are eight rules, R1 to R8, in order, each with a title, a sentence and the code that holds it", () => {
  assert.deepEqual(RULES.map((r) => r.id), ["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8"]);
  for (const r of RULES) { assert.ok(r.title && r.text.endsWith("."), r.id); assert.ok(r.enforcedBy.length > 0, r.id); }
});

test("every function a rule names still exists in the file it names", () => {
  for (const r of RULES) for (const where of r.enforcedBy) {
    const [file, name] = where.split(": ");
    const src = readFileSync(join(REPO, file), "utf8");
    const found = new RegExp(`function ${name}\\b|const ${name} = |pi\\.on\\("${name}"`).test(src);
    assert.ok(found, `${r.id}: ${where} is not there any more`);
  }
});

test("ruleText gives one line for a message; an unknown id is an error", () => {
  assert.equal(ruleText("R4"), "R4 (A gate is an exit code): A gate is a command's exit code, never a model's verdict.");
  assert.throws(() => ruleText("R9"), /No rule R9: the rules are R1, R2, R3, R4, R5, R6, R7, R8/);
});
