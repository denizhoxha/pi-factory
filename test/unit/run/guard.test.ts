import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { project } from "../../helpers.ts";
import { BASH_WRITES, type GuardDeps, type Session, toolCallVerdict, tryCurlFor, within } from "../../../src/run/guard.ts";

const session = (over: Partial<Session> = {}): Session => ({ spawned: false, readOnly: false, workerFiles: null, projectRoot: "", fetchHosts: null, allowedMcp: [], cmdLimitS: 120, reference: false, tryOrigin: "", ...over });
const deps = (root: string, over: Partial<GuardDeps> = {}) => {
  const logged: any[] = [];
  const d: GuardDeps = { root, plan: { rules: [], locked: ["factory/**"] }, planning: null, log: (event, data = {}) => logged.push({ event, ...data }), isLocked: (p) => p.includes("factory/CONTRACT"), isDownload: () => false, lockedDocs: () => [], downloadPaths: () => [], outsideTool: () => false, session: session(), ...over };
  return { d, logged };
};

test("within: the folder itself and what is inside it", () => {
  assert.equal(within("/a", "/a"), true); assert.equal(within("/a", "/a/b"), true);
  assert.equal(within("/a", "/ab"), false); assert.equal(within("/a", "/"), false);
});

test("tryCurlFor: only a curl to the product's origin that saves nothing", () => {
  const ok = tryCurlFor("http://localhost:3000");
  assert.equal(ok("curl -s http://localhost:3000/api"), true);
  assert.equal(ok("curl -s http://localhost:3000"), true);
  assert.equal(ok("curl -o out http://localhost:3000/api"), false);
  assert.equal(ok("curl http://example.com"), false);
  assert.equal(ok("curl --help"), false);   // no URL at all
  assert.equal(ok("wget http://localhost:3000"), false);
  assert.equal(tryCurlFor("")("curl http://localhost:3000"), false);
});

test("toolCallVerdict: a call without input passes, and a locked file is refused", () => {
  const root = project(); const { d, logged } = deps(root);
  assert.equal(toolCallVerdict({ toolName: "read" }, d), undefined);
  const no = toolCallVerdict({ toolName: "write", input: { path: "factory/CONTRACT.md" } }, d)!;
  assert.match(no.reason, /factory\/CONTRACT.md is locked/); assert.deepEqual(logged.at(-1), { event: "blocked", tool: "write", path: "factory/CONTRACT.md" });
  assert.equal(toolCallVerdict({ toolName: "write", input: { path: "src/a.js" } }, d), undefined);
  assert.ok(BASH_WRITES.test("rm x"));
});

test("toolCallVerdict: ~ in a path is the home folder, and the reference folder is refused by either name", () => {
  const root = project(); const { d } = deps(root); const home = process.env.HOME;
  try {
    process.env.HOME = join(root, "home");
    assert.match(toolCallVerdict({ toolName: "read", input: { path: "~/.pi-factory/refs/x/a.js" } }, d)!.reason, /reference of the test check/);
    delete process.env.HOME;   // no home: ~ stays as it is, and is read as a folder of the project
    assert.equal(toolCallVerdict({ toolName: "read", input: { path: "~/notes.md" } }, d), undefined);
  } finally { if (home === undefined) delete process.env.HOME; else process.env.HOME = home; }
  const ref = deps(root, { session: session({ reference: true }) });
  assert.equal(toolCallVerdict({ toolName: "read", input: { path: "~/.pi-factory/refs/x/a.js" } }, ref.d), undefined);
});

test("toolCallVerdict: a spawned agent's shell command gets a time limit", () => {
  const root = project(); const { d } = deps(root, { session: session({ spawned: true, cmdLimitS: 30 }), plan: null });
  const input: any = { command: "ls" };
  assert.equal(toolCallVerdict({ toolName: "bash", input }, d), undefined); assert.equal(input.timeout, 30);
  const longer: any = { command: "ls", timeout: 10 }; toolCallVerdict({ toolName: "bash", input: longer }, d); assert.equal(longer.timeout, 10);
});
