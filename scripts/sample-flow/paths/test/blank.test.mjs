// [R2] a name of spaces
import assert from "node:assert/strict";
import { greet } from "../src/greet.mjs";
assert.equal(greet(" "), "Hello, stranger!"); console.log("ok blank name");
