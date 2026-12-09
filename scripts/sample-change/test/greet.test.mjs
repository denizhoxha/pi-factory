import assert from "node:assert/strict";
import { greet } from "../src/greet.mjs";
assert.equal(greet("Ada"), "Hello, Ada!");
assert.equal(greet(""), "Hello, stranger!");
console.log("ok 2 greet tests");
