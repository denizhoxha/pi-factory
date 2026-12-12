// #134 E: the end-to-end runner a project gets with a bundle that has an e2e stage (bundles/js-plain/e2e.mjs, copied to
// tools/e2e.mjs). It starts the product as Try it does, runs the specs of every milestone so far, prints one line per
// spec, and stops the product. Run as the stage runs it: a process of its own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { BASE, BUILTIN } from "../../../src/project/bundles.ts";
import { project } from "../../helpers.ts";

const RUNNER = join(BUILTIN, BASE, "e2e.mjs");
const run = (dir: string, milestone = "", env: Record<string, string> = {}) => { const r = spawnSync(process.execPath, [RUNNER, ...(milestone ? [milestone] : [])], { cwd: dir, encoding: "utf8", env: { ...process.env, ...env }, timeout: 60_000 }); return { code: r.status, out: r.stdout.trim() }; };
const SPEC = (want: string) => `const t = await (await fetch(process.env.E2E_URL)).text();\nif (!t.includes(${JSON.stringify(want)})) { console.error("the page does not say ${want}: " + t.trim()); process.exit(1); }\n`;
const plan = (over: Record<string, unknown> = {}) => JSON.stringify({ milestones: [{ id: "M1" }, { id: "M2" }, { id: "M10" }], tryout: { kind: "web", start: "static", url: "/index.html" }, e2e: { run: "node {spec}", serve: true }, ...over });

test("a page served by the runner itself: the specs of every milestone so far run against it, one line each", () => {
  const dir = project({ "factory/plan.json": plan(), "index.html": "<h1>Hello</h1>\n", ".secret/key": "k",
    "factory/acceptance/e2e/m1-home.e2e.mjs": SPEC("Hello"), "factory/acceptance/e2e/m2-bye.e2e.mjs": SPEC("Goodbye"), "factory/acceptance/e2e/m10/late.e2e.mjs": SPEC("Hello"),
    "factory/acceptance/e2e/m1-hidden.e2e.mjs": 'const r = await fetch(new URL("/.secret/key", process.env.E2E_URL)); process.exit(r.status === 404 ? 0 : 1);\n' });
  assert.deepEqual(run(dir, "M1"), { code: 0, out: "✓ factory/acceptance/e2e/m1-hidden.e2e.mjs\n✓ factory/acceptance/e2e/m1-home.e2e.mjs" });
  const m2 = run(dir, "M2");
  assert.equal(m2.code, 1);
  assert.match(m2.out, /^✓ factory\/acceptance\/e2e\/m1-hidden\.e2e\.mjs\n✓ factory\/acceptance\/e2e\/m1-home\.e2e\.mjs\n✗ factory\/acceptance\/e2e\/m2-bye\.e2e\.mjs\n {2}the page does not say Goodbye: <h1>Hello<\/h1>$/);
  // Without a milestone every spec runs; a folder named after a milestone holds its specs; m1 is not m10.
  assert.match(run(dir).out, /m10\/late\.e2e\.mjs/); assert.doesNotMatch(run(dir, "M1").out, /m10/);
  assert.deepEqual(run(dir, "M7"), { code: 1, out: "✗ end to end: the plan has no milestone M7" });
});

test("a product started by a command gets a free port as $PORT and {port}; a milestone without a spec is named, and passes", () => {
  const server = 'import { createServer } from "node:http";\ncreateServer((q, s) => s.end("pong " + q.url)).listen(process.env.PORT, "127.0.0.1");\n';
  const dir = project({ "server.mjs": server, "factory/acceptance/e2e/M2Ping.e2e.mjs": SPEC("pong /ping"),
    "factory/plan.json": plan({ tryout: { kind: "api", start: "node server.mjs --port {port}", url: "http://127.0.0.1:{port}/ping", examples: [] }, e2e: { run: "E2E_SEEN={url} node {spec}", serve: true, specs: "factory/acceptance/e2e/**" } }) });
  assert.deepEqual(run(dir, "M2"), { code: 0, out: "– M1: no spec in factory/acceptance/e2e/ (its name starts with m1)\n✓ factory/acceptance/e2e/M2Ping.e2e.mjs" });
  assert.deepEqual(run(dir, "M1"), { code: 0, out: "– M1: no spec in factory/acceptance/e2e/ (its name starts with m1)\nend to end: no spec to run for M1" });
});

test("what stops it before a spec runs is said in one line: no e2e in the plan, nothing to start, a product that does not start", () => {
  assert.deepEqual(run(project({ "factory/plan.json": "{}" })), { code: 1, out: '✗ end to end: the plan and its bundles have no "e2e" with a "run" command that holds {spec}' });
  assert.deepEqual(run(project()), { code: 1, out: '✗ end to end: the plan and its bundles have no "e2e" with a "run" command that holds {spec}' });
  assert.deepEqual(run(project({ "factory/plan.json": plan({ tryout: undefined }) }), "M1"), { code: 1, out: '✗ end to end: "e2e.serve" is true, but the plan has no "tryout.start" that says how the product is started' });
  const dead = run(project({ "factory/plan.json": plan({ tryout: { kind: "api", start: "echo cannot bind; exit 3", url: "/" } }) }), "M1");
  assert.equal(dead.code, 1); assert.equal(dead.out, "✗ end to end: the product did not start (the start command ended with code 3).\ncannot bind");
  const silent = run(project({ "factory/plan.json": plan({ tryout: { kind: "api", start: "sleep 30", url: "/" } }) }), "M1", { E2E_WAIT_MS: "600" });
  assert.equal(silent.code, 1); assert.match(silent.out, /^✗ end to end: the product did not start \(no answer at http:\/\/127\.0\.0\.1:\d+\/ within 1 s\)\.$/);
});

test("the plan's bundles give e2e and the try-out where the plan has none; a spec that hangs is stopped; nothing is started when serve is off", () => {
  const dir = project({ "factory/plan.json": JSON.stringify({ milestones: [{ id: "M1" }], bundles: ["svc@1.0.0", "gone@1.0.0"] }),
    "tools/bundle/svc/bundle.json": JSON.stringify({ id: "svc", e2e: { run: "bash {spec}" } }), "factory/acceptance/e2e/m1-a.sh": 'test -z "$E2E_URL" && echo plain\n', "factory/acceptance/e2e/m1-b.sh": "sleep 30\n" });
  const r = run(dir, "M1", { E2E_SPEC_MS: "500" });
  assert.equal(r.code, 1); assert.equal(r.out, "✓ factory/acceptance/e2e/m1-a.sh\n✗ factory/acceptance/e2e/m1-b.sh\n  (stopped after 1 s)");
});

test("#135: m0 runs only the scaffold's smoke spec, before any milestone exists", () => {
  const dir = project({ "factory/plan.json": JSON.stringify({ tryout: { kind: "web", start: "static", url: "/index.html" }, e2e: { run: "node {spec}", serve: true } }), "index.html": "<h1>Hello</h1>\n",
    "factory/acceptance/e2e/m0-smoke.e2e.mjs": SPEC("Hello"), "factory/acceptance/e2e/m1-later.e2e.mjs": SPEC("Not yet") });
  assert.deepEqual(run(dir, "m0"), { code: 0, out: "✓ factory/acceptance/e2e/m0-smoke.e2e.mjs" });
});
