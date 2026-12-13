import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { project } from "../../helpers.ts";
import { BASH_WRITES, MAIN_LIMIT_S, type GuardDeps, type Session, toolCallVerdict, tryCurlFor, within } from "../../../src/run/guard.ts";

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

test("#237 pi's own session is held to the disk-scan and wait rules while the factory is at work, and to a time limit on autopilot", () => {
  const root = project();
  const find = { toolName: "bash", input: { command: 'find / -name "5-plan-change.md" 2>/dev/null | head' } };
  const loop = { toolName: "bash", input: { command: "while true; do sleep 60; done" } };
  // The person's own pi with no factory work going on: nothing is judged.
  const idle = deps(root, { plan: null });
  assert.equal(toolCallVerdict(find, idle.d), undefined); assert.equal(toolCallVerdict(loop, idle.d), undefined); assert.deepEqual(idle.logged, []);
  // Planning is open, or a run is on.
  const busy = deps(root, { plan: null, factoryActive: true });
  assert.match(toolCallVerdict(find, busy.d)!.reason, /^This searches the whole disk or the home folder.*Search inside the project folder only.*The factory's own files are not reading matter: what a planning stage has to write is in the message that opened the stage/);
  assert.equal(toolCallVerdict(loop, busy.d)!.reason, "This loop only sleeps (for ever) and cannot end early. Run the thing you are waiting for directly, in the foreground.");
  assert.deepEqual(busy.logged.map((l) => [l.event, l.rule]), [["regulated", "disk-scan"], ["regulated", "bare-wait-loop"]]);
  const plain: any = { command: "python tests/runtests.py forms_tests" };
  assert.equal(toolCallVerdict({ toolName: "bash", input: plain }, busy.d), undefined); assert.equal(plain.timeout, undefined, "a person can press Escape: no limit is set");
  assert.equal(toolCallVerdict({ toolName: "bash", input: { command: "rm -rf ~/elsewhere" } }, busy.d), undefined, "deleting is the person's own business in their own session");
  // Autopilot: nobody is there, so a command ends too.
  const auto = deps(root, { plan: null, unattended: true });
  assert.match(toolCallVerdict(find, auto.d)!.reason, /^This searches the whole disk/);
  assert.equal(toolCallVerdict({ toolName: "bash", input: { command: "for i in $(seq 1 100); do sleep 5; done" } }, auto.d)!.reason, "This loop only sleeps (500 s) and cannot end early. Run the thing you are waiting for directly, in the foreground; a command may take up to 1800 s.");
  const cmd: any = { command: "python tests/runtests.py" }; toolCallVerdict({ toolName: "bash", input: cmd }, auto.d); assert.equal(cmd.timeout, MAIN_LIMIT_S);
  const long: any = { command: "ls", timeout: 9999 }; toolCallVerdict({ toolName: "bash", input: long }, auto.d); assert.equal(long.timeout, 1800);
  const short: any = { command: "ls", timeout: 60 }; toolCallVerdict({ toolName: "bash", input: short }, auto.d); assert.equal(short.timeout, 60);
  // A spawned agent is told nothing about planning stages.
  const worker = deps(root, { plan: null, session: session({ spawned: true }), factoryActive: true, unattended: true });
  assert.equal(toolCallVerdict(find, worker.d)!.reason, "This searches the whole disk or the home folder, which takes minutes and finds nothing that is yours to use. Search inside the project folder only (for example: find . -name ...).");
  assert.equal(toolCallVerdict(loop, worker.d)!.reason, "This loop only sleeps (for ever) and cannot end early. Run the thing you are waiting for directly, in the foreground; a command may take up to 120 s.");
  assert.match(toolCallVerdict({ toolName: "bash", input: { command: "rm -rf ~/elsewhere" } }, worker.d)!.reason, /is outside the project/);
});

test("#239 planning a change never writes a file of the project that git tracks", () => {
  const root = project(); const tracked = (p: string) => p === "tests/runtests.py" || p === "factory/tracked.md";
  const at = (stage: string, over: Partial<GuardDeps> = {}) => deps(root, { plan: null, planning: { active: true, stage, mode: "change" }, tracked, ...over });
  const write = (path: string) => ({ toolName: "edit", input: { path } });
  const plan = at("plan");
  assert.equal(toolCallVerdict(write("tests/runtests.py"), plan.d)!.reason, `tests/runtests.py is a file of the project, and planning never changes the project's code. Tests go into new files (listed in factory/tests.json; a file they cannot run without goes under "support"). What has to change in tests/runtests.py is a step of the plan: name the file in that step's "files".`);
  assert.deepEqual(plan.logged, [{ event: "blocked", tool: "edit", stage: "plan", path: "tests/runtests.py" }]);
  assert.match(toolCallVerdict(write(join(root, "tests/runtests.py")), at("tests").d)!.reason, /^tests\/runtests\.py is a file of the project/);
  // New files, the factory's own, and what is outside the project are not this rule's.
  for (const p of ["tests/new/test_x.py", "factory/tracked.md", "../elsewhere/tests/runtests.py", "/tmp/x"]) assert.equal(toolCallVerdict(write(p), at("tests").d), undefined, p);
  assert.equal(toolCallVerdict({ toolName: "read", input: { path: "tests/runtests.py" } }, at("tests").d), undefined);
  assert.equal(toolCallVerdict({ toolName: "write", input: {} }, at("tests").d), undefined);
  // Not in Discovery (its own rule refuses every write), not in a light change, not in a new project, not when planning is over, not for a spawned agent, not without git.
  assert.match(toolCallVerdict(write("tests/runtests.py"), at("discovery").d)!.reason, /^Discovery is read-only/);
  assert.equal(toolCallVerdict(write("tests/runtests.py"), at("light").d), undefined);
  assert.equal(toolCallVerdict(write("tests/runtests.py"), deps(root, { plan: null, planning: { active: true, stage: "plan", mode: "new" }, tracked }).d), undefined);
  assert.equal(toolCallVerdict(write("tests/runtests.py"), deps(root, { plan: null, planning: { active: false, stage: "plan", mode: "change" }, tracked }).d), undefined);
  assert.equal(toolCallVerdict(write("tests/runtests.py"), deps(root, { plan: null, planning: null, tracked }).d), undefined);
  assert.equal(toolCallVerdict(write("tests/runtests.py"), at("plan", { session: session({ spawned: true }) }).d), undefined);
  assert.equal(toolCallVerdict(write("tests/runtests.py"), at("plan", { tracked: undefined }).d), undefined);
});
