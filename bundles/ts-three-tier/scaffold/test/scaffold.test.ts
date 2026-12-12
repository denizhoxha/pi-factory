// The scaffold's one test: the three layers are wired, ui through api to data. Replace it with the product's own tests.
import assert from "node:assert/strict";
import { test } from "node:test";
import { title } from "../src/ui/main.ts";

test("the ui layer reaches the data layer through the api layer", () => {
  assert.equal(title(), "Hello from {{name}}");
});
