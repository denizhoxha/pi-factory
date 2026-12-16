// Journey J5 of #43 (#51): a developer whose project names a company pack. The pack comes from a git tag (a local
// repository here, no network), extends a framework pack, which extends standard@1.0.0. It is copied into tools/flow/,
// locked, tested, fetched once, tested again after a pi-factory minor update, and hashed at approval.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { approveAndRun, makeProject, plan } from "./setup.ts";
import { project, write } from "../helpers.ts";
import { events, loadHarness, useFakeWorker } from "./fake-pi.ts";
import { PROJECT_FLOW, RESOLVED } from "../../src/flow/flow.ts";
import { TESTED } from "../../src/flow/packs.ts";

const lastNote = (f: any) => f.notes.at(-1)!.text;
const notes = (f: any) => f.notes.map((n: any) => n.text).join("\n");
const git = (dir: string, ...args: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const json = (dir: string, f: string) => JSON.parse(readFileSync(join(dir, f), "utf8"));

/**
 * The company's pack repository (its framework pack is named fwk, so it does not meet the shipped agile pack): acme-agile@1.0.0 (its own interview prompt, a contract check, a self-test that fails
 * when the project holds a file named "pack-broken") on top of fwk@7.2.1 (a brief stage before the interview), on top
 * of standard@1.0.0. Both packs live in one repository, tagged v1.0.0.
 */
function packRepo(): string {
  const dir = project({
    "fwk/pack.json": JSON.stringify({ id: "fwk", version: "7.2.1", title: "AGILE", extends: "standard@1.0.0", sources: [{ repo: "github.com/agile-example/agile-method", tag: "v7.2.1", path: "skills/analyst" }] }),
    "fwk/flow.json": JSON.stringify({ id: "fwk", version: "7.2.1", title: "AGILE", extends: "standard@1.0.0", stages: [{ id: "brief", title: "Brief", before: "interview", prompt: "brief.md", produces: "factory/draft/BRIEF.md", checks: [], skills: ["{pack}/skills/analyst"] }] }),
    "fwk/stages/brief.md": "# AGILE brief for {idea}\n",
    "fwk/skills/analyst/SKILL.md": "Ask like an analyst.\n",
    "acme-agile/pack.json": JSON.stringify({ id: "acme-agile", version: "1.0.0", title: "ACME on AGILE", extends: "fwk@7.2.1", selfTest: "test ! -f pack-broken && test -f {pack}/stages/1-interview.md", flowSources: { fwk: "git:./packs-repo-placeholder#v1.0.0" } }),
    "acme-agile/flow.json": JSON.stringify({ id: "acme-agile", version: "1.0.0", title: "ACME on AGILE", extends: "fwk@7.2.1", stages: [{ id: "contract", checks: [{ run: "grep -q ACME- factory/CONTRACT.md", about: "the contract names an ACME ticket" }] }] }),
    "acme-agile/stages/1-interview.md": "# ACME interview for {idea}\n",
  });
  // The company pack names where its parent comes from: the same repository.
  write(dir, { "acme-agile/pack.json": readFileSync(join(dir, "acme-agile/pack.json"), "utf8").replace("./packs-repo-placeholder", dir) });
  git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-q", "-m", "packs"); git(dir, "tag", "v1.0.0");
  return dir;
}
const ownFlow = (src: string) => ({ [PROJECT_FLOW]: JSON.stringify({ extends: "acme-agile@1.0.0", stages: [], flowSources: { "acme-agile": `git:${src}#v1.0.0` } }) });

test("J5: the project's flow pulls the company pack and its parent from git, shows the chain, and plans with them", async () => {
  const src = packRepo(); const dir = project(ownFlow(src));
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("new --product a calculator", c);
  assert.match(notes(f), /planning with project@1\.0\.0 → acme-agile@1\.0\.0 → fwk@7\.2\.1 → standard@1\.0\.0 \(3 changes from standard@1\.0\.0\)/);
  const resolved = json(dir, RESOLVED);
  assert.deepEqual(resolved.chain, ["project@1.0.0", "acme-agile@1.0.0", "fwk@7.2.1", "standard@1.0.0"]);
  assert.deepEqual(resolved.stages.map((s: any) => s.id), ["brief", "interview", "contract", "design", "tests", "testcheck", "plan", "approve"]);
  assert.deepEqual(resolved.stages[0].skills, ["tools/flow/fwk/skills/analyst"], "{pack} points into the project's copy");
  assert.deepEqual(events(dir, "pack-installed").map((e) => e.packs), [["acme-agile", "fwk"]]);
  const commit = git(src, "rev-parse", "HEAD").trim();
  assert.deepEqual(json(dir, "tools/flow/acme-agile/.origin.json"), { source: "git", from: `git:${src}#v1.0.0`, commit });
  assert.equal(json(dir, TESTED)["acme-agile@1.0.0"].commit, commit, "the self-test passed and is on record");
  // The first stage is fwk's, with its prompt and skill; the interview uses acme's prompt.
  assert.match(f.sent.at(-1)!.text, /^# AGILE brief for a calculator\n[^]*--- Skill: tools\/flow\/fwk\/skills\/analyst\nAsk like an analyst\./);
  write(dir, { "factory/draft/BRIEF.md": "brief" });
  await f.factory("next", c);
  assert.match(f.sent.at(-1)!.text, /^# ACME interview for a calculator/);
  // The packs are the human's: the model cannot change them.
  const call = async (toolName: string, input: any) => (await f.emit("tool_call", { toolName, input }, c))[0];
  assert.match((await call("write", { path: join(dir, "tools/flow/acme-agile/flow.json") })).reason, /tools\/flow\/ holds the flow packs the human chose/);
  assert.match((await call("bash", { command: "echo x > tools/flow/fwk/stages/brief.md" })).reason, /holds the flow packs/);
  assert.equal(await call("bash", { command: "cat tools/flow/fwk/stages/brief.md" }), undefined, "reading is fine");
});

test("J5: a pinned pack is fetched once; a moved tag does not change it; a minor update reruns its self-test, which can block planning", async () => {
  const src = packRepo(); const dir = project(ownFlow(src));
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("new --product a calculator", c);
  const before = readFileSync(join(dir, "tools/flow/acme-agile/flow.json"), "utf8");
  // Upstream moves the tag to other content: the project keeps the copy it planned with.
  write(src, { "acme-agile/flow.json": before.replace("ACME on AGILE", "Changed upstream") });
  git(src, "commit", "-qam", "moved"); git(src, "tag", "-f", "v1.0.0");
  writeFileSync(join(dir, "pack-broken"), "");   // the pack's self-test would fail now, but it is not due
  await f.factory("new --product a calculator", c);
  assert.equal(readFileSync(join(dir, "tools/flow/acme-agile/flow.json"), "utf8"), before);
  assert.equal(events(dir, "pack-installed").length, 1, "fetched once");
  assert.equal(events(dir, "pack-refused").length, 0);
  // pi-factory moved to a new minor version since the last test: the self-test runs again and blocks planning.
  const rec = json(dir, TESTED); for (const k of Object.keys(rec)) rec[k].piFactory = "0.0.1";
  writeFileSync(join(dir, TESTED), JSON.stringify(rec));
  await f.factory("new --product a calculator", c);
  assert.match(lastNote(f), /the flow factory\/flow\.json is refused, a pack's self-test failed:\n- acme-agile: its self-test \(test ! -f pack-broken/);
  assert.equal(events(dir, "pack-refused").length, 1);
});

test("J5: a plan may pin the pack itself, with flowSources", async () => {
  const src = packRepo();
  const dir = project({ "factory/plan.json": JSON.stringify({ flow: "acme-agile@1.0.0", flowSources: { "acme-agile": `git:${src}#v1.0.0` } }) });
  const f = await loadHarness();
  await f.factory("new --product a calculator", f.ctx(dir));
  assert.deepEqual(json(dir, RESOLVED).chain, ["acme-agile@1.0.0", "fwk@7.2.1", "standard@1.0.0"]);
  assert.equal(json(dir, "factory/planning.json").flow, "acme-agile@1.0.0");
});

test("J5: a pack that cannot be fetched starts nothing, and says why", async () => {
  const src = packRepo();
  const dir = project({ [PROJECT_FLOW]: JSON.stringify({ extends: "acme-agile@1.0.0", stages: [], flowSources: { "acme-agile": `git:${src}#v9.9.9` } }) });
  const f = await loadHarness();
  await f.factory("new --product a calculator", f.ctx(dir));
  assert.match(lastNote(f), /^factory: cannot get the packs of acme-agile@1\.0\.0:\n- cannot fetch acme-agile from git:.*#v9\.9\.9: /);
  assert.equal(existsSync(join(dir, "factory/planning.json")), false);
  assert.equal(events(dir, "pack-refused").length, 1);
});

test("J5: a pack in tools/flow/ is part of what the human approves; changing it afterwards stops the run (R1)", async () => {
  const dir = makeProject(plan(), { "tools/flow/acme/pack.json": "{}", "tools/flow/acme/flow.json": "{}" });
  useFakeWorker([], dir);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.ok(json(dir, "factory/approvals.json").files["tools/flow/acme/flow.json"]);
  writeFileSync(join(dir, "tools/flow/acme/flow.json"), '{"changed":1}');
  await f.factory("run", f.ctx(dir));
  assert.match(lastNote(f), /cannot run\. approvals: tools\/flow\/acme\/flow\.json: changed after approval/);
});
