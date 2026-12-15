// [R1] the empty name
import assert from "node:assert/strict";
import { greet } from "../src/greet.mjs";
assert.equal(greet(""), "Hello, stranger!"); console.log("ok empty name");
