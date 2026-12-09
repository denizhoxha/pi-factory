import assert from "node:assert/strict";
import { cleanName } from "../src/format.mjs";
assert.equal(cleanName("  Ada   Lovelace "), "Ada Lovelace");
console.log("ok 1 format test");
