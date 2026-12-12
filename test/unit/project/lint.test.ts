import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { REPO, project } from "../../helpers.ts";

const LINT = join(REPO, "bundles/js-plain/lint.mjs");
const lint = (dir: string, ...files: string[]) => { const r = spawnSync(process.execPath, [LINT, ...files], { cwd: dir, encoding: "utf8" }); return { code: r.status, out: r.stdout.trim() }; };

test("clean files pass silently", () => {
  const dir = project({ "a.js": "export const a = 1;\n", "b.json": "{}", "c.html": "<script type=\"module\">const x = 1;</script>", "d.html": "<p>no script</p>", "e.ts": "const t: number = 1;" });
  assert.deepEqual(lint(dir, "a.js", "b.json", "c.html", "d.html", "e.ts", "missing.js"), { code: 0, out: "" });
});

test("generic rules: syntax, JSON, merge markers, debugger, huge tables", () => {
  const dir = project({
    "bad.mjs": "const = 1;\n",
    "bad.json": "{ nope",
    "merge.txt": "a\n<<<<<<< HEAD\nb\n=======\nc\n>>>>>>> x\n",
    "dbg.js": "// debugger; in a comment is fine\nfunction f() { debug" + "ger; }\n",
    // split, so that linting this repository does not flag the test itself
    "big.js": "const a = new Float64" + "Array(10_000_000);\nconst b = new Uint8" + "Array(1 << 27);\nconst c = new Int32Array(1000);\nconst d = new Int8" + "Array(40_000_000);\nconst e = new Float64" + "Array(8_400_000);\n",
    "page.html": "<script type=\"module\">import { a } from './x.js'; const = 2;</script>",
  });
  const r = lint(dir, "bad.mjs", "bad.json", "merge.txt", "dbg.js", "big.js", "page.html");
  assert.equal(r.code, 1);
  const lines = r.out.split("\n");
  assert.match(lines[0], /^bad\.mjs:1 \[syntax\] bad\.mjs:1 const = 1;/, "the temp file name is replaced by the real one");
  assert.match(lines[1], /^bad\.json:1 \[json\] not valid JSON: /);
  assert.deepEqual(lines.slice(2, 5), ["merge.txt:2 [merge-marker] merge conflict marker left in the file", "merge.txt:4 [merge-marker] merge conflict marker left in the file", "merge.txt:6 [merge-marker] merge conflict marker left in the file"]);
  assert.equal(lines[5], "dbg.js:2 [debugger] debugger statement left in the code");
  assert.deepEqual(lines.slice(6, 8), ["big.js:1 [table-size] 76 MB table. That is usually the wrong approach: stop and reconsider before building it.", "big.js:2 [table-size] 128 MB table. That is usually the wrong approach: stop and reconsider before building it."]);
  assert.equal(lines[8], "big.js:5 [table-size] 64 MB table. That is usually the wrong approach: stop and reconsider before building it.", "just over 64 MB; 38 MB of Int8 is fine");
  assert.match(lines[9], /^page\.html:1 \[syntax\] .*page\.html/);
  assert.equal(lines.length, 10);
});

test("project rules from tools/lint-rules.mjs run after the generic ones", () => {
  const dir = project({
    "tools/lint-rules.mjs": `export default [
      { name: 'no-dom', files: /^src\\//, check: (src, file) => src.includes('document') ? [{ line: 2, message: 'no DOM in ' + file }, { message: 'no line' }] : [] },
      { name: 'quiet', files: /^src\\//, check: () => undefined },
      { name: 'broken', files: /\\.js$/, check() { throw new Error('oops'); } },
    ];`,
    "src/a.js": "const x = 1;\ndocument.x = x;\n",
  });
  assert.deepEqual(lint(dir, "src/a.js"), { code: 1, out: "src/a.js:2 [no-dom] no DOM in src/a.js\nsrc/a.js:1 [no-dom] no line\nsrc/a.js:1 [broken] the rule itself failed: oops" });
});

test("rules files that fail to load, or export nothing, are handled", () => {
  const broken = project({ "tools/lint-rules.mjs": "export default [;", "a.js": "1" });
  const r = lint(broken, "a.js");
  assert.equal(r.code, 1); assert.match(r.out, /^tools\/lint-rules\.mjs:1 \[lint-rules\] cannot load: /);
  assert.deepEqual(lint(project({ "tools/lint-rules.mjs": "export const x = 1;", "a.js": "1" }), "a.js"), { code: 0, out: "" });
});

test("the rules of the plan's bundles (tools/bundle/<id>/lint-rules.mjs) run too", () => {
  const dir = project({
    "tools/lint-rules.mjs": "export default [{ name: 'own', files: /x/, check: () => [{ line: 1, message: 'own rule' }] }];",
    "tools/bundle/b/lint-rules.mjs": "export default [{ name: 'from-b', files: /x/, check: () => [{ line: 1, message: 'bundle rule' }] }];",
    "tools/bundle/c/lint-rules.mjs": "export const nothing = 1;",
    "tools/bundle/d/bundle.json": "{}",
    "tools/bundle/e/lint-rules.mjs": "export default [;",
    "x.txt": "x",
  });
  const r = lint(dir, "x.txt");
  assert.equal(r.code, 1);
  const lines = r.out.split("\n");
  assert.match(lines[0], /^tools\/bundle\/e\/lint-rules\.mjs:1 \[lint-rules\] cannot load: /);
  assert.deepEqual(lines.slice(1), ["x.txt:1 [own] own rule", "x.txt:1 [from-b] bundle rule"]);
});
