import assert from "node:assert/strict";
import { test } from "node:test";
import { delimiter } from "node:path";
import { KEEP_OUT_MARK, keepOutList, keepOutReason, keptOut, namedPaths } from "../../../src/core/keepout.ts";

const HOME = "/Users/me"; const BENCH = "/Users/me/bench"; const ROOT = `${BENCH}/run1/tasks/t1/repo`;
const KEEP = [BENCH, `${HOME}/.pi/agent/sessions`];
const bash = (command: string, own = [ROOT, ""]) => keptOut({ toolName: "bash", input: { command } }, KEEP, own, HOME);

test("the setting is a list of absolute folders", () => {
  assert.deepEqual(keepOutList(["/a/b/", "relative", " /c ", ""].join(delimiter)), ["/a/b", "/c"]);
  assert.deepEqual(keepOutList(undefined), []);
});

test("a command that names a closed path is refused, however the path is written (#272)", () => {
  // The commands of the benchmark runs that reached the reference patches, other runs and pi's old sessions.
  assert.equal(bash(`ls ${BENCH}/ ; ls ${BENCH}/run1/tasks/ | head`), BENCH);
  assert.equal(bash(`cat ${BENCH}/swe-bench-tasks/tasks/t1/gold.patch`), `${BENCH}/swe-bench-tasks/tasks/t1/gold.patch`);
  assert.equal(bash(`grep -rln "itself is broken" ${HOME}/.pi /opt/homebrew/lib/node_modules`), "", "a parent of a closed folder is not closed");
  assert.equal(bash(`f=${HOME}/.pi/agent/sessions/--x--/a.jsonl; grep -o x $f`), `${HOME}/.pi/agent/sessions/--x--/a.jsonl`);
  assert.equal(bash("jq -r .patch ../../../dataset.jsonl > /tmp/gold.diff"), `${BENCH}/run1/dataset.jsonl`);
  assert.equal(bash("cd ../.. && ls"), `${BENCH}/run1/tasks`);
  assert.equal(bash("cd .. ; cat AGENTS.md"), `${BENCH}/run1/tasks/t1`);
  assert.equal(bash(`cd ${HOME} && cat bench/run1/preds.jsonl`), `${BENCH}/run1/preds.jsonl`);
  assert.equal(bash("ls ~/bench"), BENCH); assert.equal(bash('ls "$HOME/bench/gold1"'), `${BENCH}/gold1`); assert.equal(bash("ls ${HOME}/.pi/agent/sessions"), `${HOME}/.pi/agent/sessions`);
  assert.equal(bash(`python3 -c "print(open('${BENCH}/run1/dataset.jsonl').read())"`), `${BENCH}/run1/dataset.jsonl`);
});

test("the project itself, a worktree's project and everything else stay open", () => {
  for (const ok of ["ls", "cat django/db/models/base.py", `sed -n 1,5p ${ROOT}/setup.py`, "cd tests && python runtests.py ../scratch/x.py", "ls /tmp /usr/lib ~/.cache", "git diff HEAD~1 -- a/b.py", "cd django/db && ls ../utils"]) assert.equal(bash(ok), "", ok);
  const tree = `${ROOT}/.worktrees/M1`;
  assert.equal(bash(`cat ${ROOT}/factory/plan.json ../../a.py`, [tree, ROOT]), "");
  assert.equal(bash("ls ../../..", [tree, ROOT]), `${BENCH}/run1/tasks/t1`);
  assert.equal(keptOut({ toolName: "bash", input: { command: `cat ${BENCH}/x` } }, [], [ROOT], HOME), "", "nothing is closed unless the person says so");
});

test("the tools that take a path are judged by it", () => {
  const tool = (toolName: string, input: any) => keptOut({ toolName, input }, KEEP, [ROOT, ""], HOME);
  assert.equal(tool("read", { path: "../../../dataset.jsonl" }), `${BENCH}/run1/dataset.jsonl`);
  assert.equal(tool("ls", { path: "~/bench/a b" }), `${BENCH}/a b`);
  assert.equal(tool("read", { path: "docs/index.txt" }), ""); assert.equal(tool("grep", { pattern: "x" }), ""); assert.equal(tool("read", undefined), "");
  assert.deepEqual(namedPaths("echo hi", ROOT, HOME), []); assert.deepEqual(namedPaths("", ROOT, HOME), []);
  assert.ok(keepOutReason("/x").includes(KEEP_OUT_MARK));
});
