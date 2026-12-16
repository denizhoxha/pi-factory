// Packs (#51, journey J5 of #43): a flow folder with a pack.json, copied into tools/flow/<id>/ from pi-factory or a git
// tag, pinned, and tested again after every pi-factory minor update. These tests use local git repositories only.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { project, write } from "../../helpers.ts";
import { FACTORY_VERSION, ORIGIN, TESTED, fetchPack, installPacks, installedPack, packFaults, packHash, packsToTest, parseSource, runGit, testPack, testPacks } from "../../../src/flow/packs.ts";
import { loaderFor, packPaths, readFlow, resolveFlow, resolveFor, versionFits } from "../../../src/flow/flow.ts";
import { packPrompt, promptList, promptPath } from "../../../src/planning/planning.ts";

const STANDARD = JSON.parse(readFileSync(join(import.meta.dirname, "../../../flows/standard/flow.json"), "utf8"));
/** A pack folder's files: pack.json and flow.json that agree, and anything else given. */
const pack = (id: string, version: string, ext: string | undefined, over: any = {}, flow: any = {}, files: Record<string, string> = {}, at = id) => ({
  [`${at}/pack.json`]: JSON.stringify({ id, version, title: `${id} pack`, ...(ext ? { extends: ext } : {}), ...over }),
  [`${at}/flow.json`]: JSON.stringify({ id, version, title: id, ...(ext ? { extends: ext } : {}), stages: [], ...flow }),
  ...Object.fromEntries(Object.entries(files).map(([k, v]) => [`${at}/${k}`, v])),
});
const git = (dir: string, ...args: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
/** A git repository with these files, committed and tagged. */
function repo(files: Record<string, string>, tag = "v1.0.0"): string {
  const dir = project(files);
  git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-q", "-m", "pack"); git(dir, "tag", tag);
  return dir;
}
const exec = async (cmd: string, cwd: string) => { try { return { code: 0, out: execFileSync("bash", ["-c", cmd], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) }; } catch (e: any) { return { code: e.status ?? 1, out: `${e.stdout || ""}${e.stderr || ""}` }; } };

test("versionFits: a pin is exact; an extends takes the same major at that version or later", () => {
  assert.equal(versionFits("1.0.0", "1.0.0"), true);
  assert.equal(versionFits("1.1.0", "1.0.0"), false);
  assert.equal(versionFits("1.1.0", "1.0.0", true), true);
  assert.equal(versionFits("1.0.3", "1.0.2", true), true);
  assert.equal(versionFits("1.0.1", "1.0.2", true), false);
  assert.equal(versionFits("1.0.9", "1.1.0", true), false);
  assert.equal(versionFits("2.0.0", "1.0.0", true), false);
  assert.equal(versionFits("1.x.0", "1.0.0", true), false);
});

test("readFlow and resolveFlow: an extends inherits a newer minor of its parent, a pin does not, and the chain is recorded", () => {
  const dir = project({ "standard/flow.json": JSON.stringify({ ...STANDARD, version: "1.2.0" }), ...pack("agile", "7.2.1", "standard@1.0.0") });
  assert.throws(() => readFlow("standard@1.0.0", dir), /flow "standard" is version 1\.2\.0, not 1\.0\.0$/);
  assert.throws(() => readFlow("standard@1.3.0", dir, true), /is version 1\.2\.0, not 1\.3\.0 or a later 1\.x/);
  const flow = resolveFlow(readFlow("agile@7.2.1", dir), (ref, c) => readFlow(ref, dir, c));
  assert.deepEqual(flow.chain, ["agile@7.2.1", "standard@1.2.0"]);
  assert.equal(flow.stages.length, STANDARD.stages.length);
  assert.deepEqual(resolveFlow(STANDARD).chain, ["standard@1.0.0"]);
});

test("packPaths: {pack} becomes the pack's folder in every string of an installed flow", () => {
  assert.deepEqual(packPaths({ a: "node {pack}/x.mjs", b: [{ run: "{pack}/y {pack}" }], n: 3, z: null }, "acme"), { a: "node tools/flow/acme/x.mjs", b: [{ run: "tools/flow/acme/y tools/flow/acme" }], n: 3, z: null });
  const root = project({ ...pack("acme", "1.0.0", "standard@1.0.0", {}, { stages: [{ id: "contract", checks: [{ run: "node {pack}/has-ticket.mjs" }] }] }, {}, "tools/flow/acme") });
  const flow = resolveFor(root, "acme@1.0.0");
  assert.deepEqual(flow.stages.find((s) => s.id === "contract")!.checks.at(-1), { run: "node tools/flow/acme/has-ticket.mjs" });
  assert.equal(loaderFor(root)("standard@1.0.0").id, "standard", "a flow that is not installed comes from pi-factory");
});

test("parseSource: github.com, URLs and paths, always with a tag", () => {
  assert.deepEqual(parseSource("git:github.com/acme/factory-packs#v1.0.0", "/p"), { url: "https://github.com/acme/factory-packs.git", tag: "v1.0.0" });
  assert.deepEqual(parseSource("git:gitlab.example.com/a/b.git#v2", "/p"), { url: "https://gitlab.example.com/a/b.git", tag: "v2" });
  assert.deepEqual(parseSource("git:https://example.com/x#t", "/p"), { url: "https://example.com/x", tag: "t" });
  assert.deepEqual(parseSource("git:git@github.com:acme/p.git#t", "/p"), { url: "git@github.com:acme/p.git", tag: "t" });
  assert.deepEqual(parseSource("git:/srv/packs#t", "/p"), { url: pathToFileURL("/srv/packs").href, tag: "t" });
  assert.deepEqual(parseSource("git:../packs#t", "/p/q"), { url: pathToFileURL("/p/packs").href, tag: "t" });
  for (const bad of ["github.com/acme/p#v1", "git:github.com/acme/p", "git:github.com/acme/p#", "git:a b#t", undefined]) assert.equal(parseSource(bad, "/p"), null, String(bad));
});

test("packHash: the files and their names, in order, without .git and the origin record", () => {
  const a = project({ "x.md": "1", "s/y.md": "2" }); const b = project({ "x.md": "1", "s/y.md": "2", [ORIGIN]: "{}", ".git/HEAD": "x" });
  assert.equal(packHash(a), packHash(b));
  assert.notEqual(packHash(a), packHash(project({ "x.md": "1", "s/z.md": "2" })));
});

test("packFaults: a good pack has none; every fault is named", () => {
  const skill = { "skills/pm/SKILL.md": "Ask like a PM.\n", "one.md": "x" };
  const root = project(pack("good", "1.0.0", "standard@1.0.0", { sources: [{ repo: "github.com/agile-example/agile-method", tag: "v7.2.1", path: "skills/pm" }, { repo: "r", tag: "t", path: "one.md", sha256: createHash("sha256").update("x").digest("hex") }], selfTest: "true", examples: [{ name: "e", run: "true", in: "skills", out: "skills" }], flowSources: { standard: "git:github.com/a/b#v1" } }, {}, skill));
  const dir = join(root, "good");
  assert.deepEqual(packFaults(dir), []);
  const tree = packHash(join(dir, "skills/pm"));
  write(dir, { "pack.json": JSON.stringify({ ...JSON.parse(readFileSync(join(dir, "pack.json"), "utf8")), sources: [{ repo: "r", tag: "t", path: "skills/pm", sha256: tree }] }) });
  assert.deepEqual(packFaults(dir), [], "a folder's sha256 is packHash of it");
  assert.deepEqual(packFaults(project()), ["pack.json is missing or not valid JSON"]);
  const bad = project({
    "pack.json": JSON.stringify({ id: "Bad", version: "1", extends: "standard", sources: [{ repo: "r" }, { repo: "r", tag: "t", path: "../x" }, { repo: "r", tag: "t", path: "gone" }, { repo: "r", tag: "t", path: "f.md", sha256: "0" }], selfTest: " ", examples: [{ name: "e" }, { name: "f", run: "x", in: "nope", out: "/abs" }, { name: "g", run: "x", expect: "maybe" }], flowSources: { a: "https://x" } }),
    "flow.json": JSON.stringify({ id: "bad", version: "1", stages: [] }), "f.md": "y",
  });
  assert.deepEqual(packFaults(bad), [
    "Bad: id and version must be lower-case letters, digits and dashes, and x.y.z",
    "Bad: title is missing",
    'Bad: id is "Bad" in pack.json but "bad" in flow.json',
    'Bad: extends is "standard" in pack.json but undefined in flow.json',
    "Bad: extends must be a flow reference like standard@1.0.0",
    "Bad: sources: every source needs repo, tag and the path in the pack it was copied to",
    "Bad: sources: every source needs repo, tag and the path in the pack it was copied to",
    "Bad: sources: gone (from r#t) is not in the pack",
    "Bad: sources: f.md does not match its sha256 (it changed since it was copied from r#t)",
    "Bad: selfTest must be a command",
    "Bad: examples: every example needs name, run, and expect pass or fail",
    'Bad: examples: "f" names in nope, which is not in the pack',
    'Bad: examples: "f" names out /abs, which is not in the pack',
    "Bad: examples: every example needs name, run, and expect pass or fail",
    "Bad: flowSources: a must be git:<repo>#<tag>, not https://x",
  ]);
  const odd = project({ "pack.json": JSON.stringify({ title: "t", sources: "x", examples: "y", selfTest: 1 }) });
  assert.deepEqual(packFaults(odd), [
    "pack: id and version must be lower-case letters, digits and dashes, and x.y.z",
    "pack: flow.json is missing or not valid JSON",
    "pack: sources: every source needs repo, tag and the path in the pack it was copied to",
    "pack: selfTest must be a command",
    "pack: examples: every example needs name, run, and expect pass or fail",
  ]);
});

test("fetchPack: from a tag at the repository root or in <id>/, recording the commit; bad sources and packs are refused", () => {
  const src = repo({ ...pack("acme", "1.0.0", "standard@1.0.0", {}, {}, {}, ".") });
  const root = project();
  assert.deepEqual(fetchPack(root, "acme", "1.0.0", `git:${src}#v1.0.0`, false), []);
  const origin = JSON.parse(readFileSync(join(root, "tools/flow/acme", ORIGIN), "utf8"));
  assert.deepEqual(origin, { source: "git", from: `git:${src}#v1.0.0`, commit: git(src, "rev-parse", "HEAD").trim() });
  assert.equal(existsSync(join(root, "tools/flow/acme/.git")), false);

  const multi = repo({ ...pack("agile", "7.2.1", "standard@1.0.0"), ...pack("acme", "1.1.0", "agile@7.2.1") });
  assert.deepEqual(fetchPack(root, "agile", "7.2.0", `git:${multi}#v1.0.0`, true), [], "an extends takes a later minor");
  assert.equal(installedPack(root, "agile")!.m.version, "7.2.1");
  assert.deepEqual(fetchPack(root, "acme", "1.0.0", `git:${multi}#v1.0.0`, false), [`git:${multi}#v1.0.0 holds acme version 1.1.0, not 1.0.0`]);
  assert.deepEqual(fetchPack(root, "nope", "1.0.0", `git:${multi}#v1.0.0`, false), [`git:${multi}#v1.0.0 has no pack "nope" (no pack.json with that id at its root or in nope/)`]);
  assert.match(fetchPack(root, "acme", "1.0.0", `git:${multi}#v9`, false)[0], new RegExp(`^cannot fetch acme from git:${multi.replace(/[/.]/g, "\\$&")}#v9: .*v9`));
  assert.deepEqual(fetchPack(root, "acme", "1.0.0", "github.com/acme/x", false), ["the source of acme must be git:<repo>#<tag>, for example git:github.com/acme/factory-packs#v1.0.0, not github.com/acme/x"]);
  const broken = repo({ "pack.json": JSON.stringify({ id: "broken", version: "1.0.0", title: "b" }) });
  assert.deepEqual(fetchPack(root, "broken", "1.0.0", `git:${broken}#v1.0.0`, false), [`git:${broken}#v1.0.0: broken: flow.json is missing or not valid JSON`]);
  assert.equal(existsSync(join(root, "tools/flow/broken")), false, "a pack with faults is not copied");
  assert.throws(() => runGit(["rev-parse", "HEAD"], project()), /not a git repository/);
  assert.deepEqual(fetchPack(root, "acme", "1.0.0", "git:github.com/acme/x#v1", false, () => { throw new Error("no network\nhere"); }), ["cannot fetch acme from git:github.com/acme/x#v1: no network here"]);
});

test("installPacks: walks the chain, copies shipped packs, fetches the rest once, and keeps a copy that fits", () => {
  const shipped = project({ ...pack("agile", "7.2.1", "standard@1.0.0", { flowSources: { acme: "git:ignored#v0" } }), "standard/flow.json": JSON.stringify(STANDARD) });
  const src = repo({ ...pack("acme", "1.0.0", "agile@7.2.1") });
  const root = project();
  const calls: string[][] = []; const spy = (a: string[], c: string) => { calls.push(a); return runGit(a, c); };
  assert.deepEqual(installPacks(root, "acme@1.0.0", { acme: `git:${src}#v1.0.0` }, spy, shipped), { faults: [], installed: ["acme", "agile"] });
  assert.equal(calls.filter((a) => a.includes("clone")).length, 1, "the shipped agile pack is copied, not fetched");
  assert.deepEqual(JSON.parse(readFileSync(join(root, "tools/flow/agile", ORIGIN), "utf8")), { source: "built-in", from: "pi-factory/flows/agile" });
  assert.equal(existsSync(join(root, "tools/flow/standard")), false, "a plain shipped flow is not copied");
  // Fetched once: the copies fit, so nothing is fetched or copied again, even when the tag moved.
  write(src, { "acme/flow.json": JSON.stringify({ id: "acme", version: "1.0.0", title: "moved", extends: "agile@7.2.1", stages: [] }) });
  git(src, "commit", "-qam", "moved"); git(src, "tag", "-f", "v1.0.0");
  assert.deepEqual(installPacks(root, "acme@1.0.0", { acme: `git:${src}#v1.0.0` }, spy, shipped), { faults: [], installed: [] });
  assert.equal(calls.filter((a) => a.includes("clone")).length, 1);
  assert.equal(JSON.parse(readFileSync(join(root, "tools/flow/acme/flow.json"), "utf8")).title, "acme");
  // A pin to another version fetches that version; without a source it is refused.
  assert.deepEqual(installPacks(root, "acme@2.0.0", {}, spy, shipped).faults, ["tools/flow/acme holds acme version 1.0.0, not 2.0.0; name where to fetch acme@2.0.0 in \"flowSources\""]);
  assert.deepEqual(installPacks(root, "zed@1.0.0", {}, spy, shipped).faults, ['flow "zed" does not exist: pi-factory does not ship it and tools/flow/zed does not hold it; name where to fetch it in "flowSources", for example { "zed": "git:github.com/<owner>/<repo>#v1.0.0" }']);
  assert.deepEqual(installPacks(root, "acme@1.0.0", { acme: "nope" }, spy, shipped).faults, [], "a copy that fits needs no source");
  // A fetch that fails stops the walk with its reason; a reference that is not one, and a cycle, end it for resolveFlow to report.
  assert.match(installPacks(project(), "acme@1.0.0", { acme: `git:${src}#v7` }, runGit, shipped).faults[0], /^cannot fetch acme/);
  assert.deepEqual(installPacks(root, "not a ref"), { faults: [], installed: [] });
  const loop = project({ ...pack("a", "1.0.0", "b@1.0.0", {}, {}, {}, "tools/flow/a"), ...pack("b", "1.0.0", "a@1.0.0", {}, {}, {}, "tools/flow/b") });
  assert.deepEqual(installPacks(loop, "a@1.0.0"), { faults: [], installed: [] });
  const hand = project({ "tools/flow/own/flow.json": JSON.stringify({ id: "own", version: "1.0.0", title: "o", stages: [] }) });
  assert.deepEqual(installPacks(hand, "own@1.0.0"), { faults: [], installed: [] }, "a hand-written flow in tools/flow is read as it is");
  assert.deepEqual(installPacks(project(), "standard@1.0.0"), { faults: [], installed: [] });
});

test("packsToTest, testPack and testPacks: new, untested and after a minor update; self-test and examples", async () => {
  const files = {
    "check.sh": "test ! -f \"$PWD/broken\"\n",
    "ex/in/doc.md": "# Story\n", "ex/out/CONTRACT.md": "# Story\nR1\n",
    "convert.sh": "sed 's/$//' doc.md > CONTRACT.md; echo R1 >> CONTRACT.md\n",
  };
  const root = project(pack("acme", "1.0.0", "standard@1.0.0", { selfTest: "bash {pack}/check.sh", examples: [
    { name: "converts", in: "ex/in", run: "bash {pack}/convert.sh", out: "ex/out" },
    { name: "refuses junk", run: "false", expect: "fail" },
  ] }, {}, files, "tools/flow/acme"));
  const chain = ["acme@1.0.0", "standard@1.0.0"];
  assert.deepEqual(packsToTest(root, chain, []), ["acme@1.0.0"], "never tested");
  assert.deepEqual(await testPacks(root, chain, [], exec), []);
  const rec = JSON.parse(readFileSync(join(root, TESTED), "utf8"));
  assert.deepEqual(Object.keys(rec), ["acme@1.0.0"]); assert.equal(rec["acme@1.0.0"].piFactory, FACTORY_VERSION);
  assert.deepEqual(packsToTest(root, chain, []), [], "tested with this version");
  assert.deepEqual(packsToTest(root, chain, ["acme"]), ["acme@1.0.0"], "just copied");
  const [maj, min] = FACTORY_VERSION.split(".").map(Number);
  assert.deepEqual(packsToTest(root, chain, [], `${maj}.${min}.99`), [], "a patch update does not retest");
  assert.deepEqual(packsToTest(root, chain, [], `${maj}.${min + 1}.0`), ["acme@1.0.0"], "a minor update retests");

  writeFileSync(join(root, "broken"), "");
  assert.match((await testPack(root, "acme", exec))[0], /^acme: its self-test \(bash \{pack\}\/check\.sh\) failed with exit 1/);
  assert.deepEqual(await testPacks(root, chain, [], exec), [], "not due: the last test stands");
  const failed = await testPacks(root, chain, [], exec, `${maj}.${min + 1}.0`);
  assert.equal(failed.length, 1);
  assert.deepEqual(JSON.parse(readFileSync(join(root, TESTED), "utf8")), {}, "a failed test is not on record, so it runs again next time");

  const ex = (examples: any[]) => project(pack("p", "1.0.0", undefined, { examples }, {}, files, "tools/flow/p"));
  assert.deepEqual(await testPack(ex([{ name: "should fail", run: "true", expect: "fail" }]), "p", exec), ['p example "should fail": expected to fail, it exited 0: ']);
  assert.deepEqual(await testPack(ex([{ name: "writes nothing", in: "ex/in", run: "true", out: "ex/out" }]), "p", exec), ['p example "writes nothing": it did not write CONTRACT.md']);
  assert.deepEqual(await testPack(ex([{ name: "writes other", in: "ex/in", run: "echo x > CONTRACT.md", out: "ex/out" }]), "p", exec), ['p example "writes other": CONTRACT.md differs from ex/out/CONTRACT.md']);
  const faulty = project({ "tools/flow/q/pack.json": "{}" });
  assert.match((await testPack(faulty, "q", exec))[0], /^q: pack: id and version/);
});

test("promptPath finds a pack's prompts after the project's and the bundles', nearest pack first", () => {
  const root = project({ "tools/flow/acme/stages/1-interview.md": "acme", "tools/flow/agile/stages/1-interview.md": "agile", "tools/flow/agile/stages/x.md": "bx", "factory/flow.resolved.json": JSON.stringify({ chain: ["acme@1.0.0", "agile@7.2.1", "standard@1.0.0"] }) });
  assert.equal(promptPath("1-interview.md", root), join(root, "tools/flow/acme/stages/1-interview.md"));
  assert.equal(promptPath("1-interview.md", root, ["agile@7.2.1"]), join(root, "tools/flow/agile/stages/1-interview.md"));
  assert.equal(packPrompt(root, "x.md"), join(root, "tools/flow/agile/stages/x.md"));
  assert.equal(promptList(root).find((p) => p.file === "1-interview.md")!.source, "pack");
  assert.equal(packPrompt(root, "none.md"), "");
  assert.equal(packPrompt(project(), "1-interview.md"), "", "no resolved flow yet: no chain");
  write(root, { "factory/stages/1-interview.md": "own" });
  assert.equal(promptPath("1-interview.md", root), join(root, "factory/stages/1-interview.md"));
});

test("a pack's source repository can be a path relative to the project", () => {
  const src = repo(pack("acme", "1.0.0", "standard@1.0.0", {}, {}, {}, "."));
  const root = mkdtempSync(join(tmpdir(), "pf-rel-"));
  const relSrc = join("..", src.split("/").pop()!);
  assert.deepEqual(fetchPack(root, "acme", "1.0.0", `git:${relSrc}#v1.0.0`, false), []);
});

test("installPacks: a source named for an id wins over the pack pi-factory ships under that id (bug #70)", () => {
  const shipped = project({ ...pack("agile", "7.2.1", "standard@1.0.0", {}, { title: "shipped" }), "standard/flow.json": JSON.stringify(STANDARD) });
  const company = repo({ ...pack("agile", "7.2.1", "standard@1.0.0", {}, { title: "company" }) });
  const root = project();
  assert.deepEqual(installPacks(root, "agile@7.2.1", { agile: `git:${company}#v1.0.0` }, runGit, shipped), { faults: [], installed: ["agile"] });
  assert.equal(JSON.parse(readFileSync(join(root, "tools/flow/agile/flow.json"), "utf8")).title, "company");
  // Named by a pack further up the chain, too.
  const top = repo({ ...pack("acme", "1.0.0", "agile@7.2.1", { flowSources: { agile: `git:${company}#v1.0.0` } }) });
  const r2 = project();
  assert.deepEqual(installPacks(r2, "acme@1.0.0", { acme: `git:${top}#v1.0.0` }, runGit, shipped).faults, []);
  assert.equal(JSON.parse(readFileSync(join(r2, "tools/flow/agile/flow.json"), "utf8")).title, "company");
  // With no source named, the shipped pack is used as before.
  const r3 = project();
  installPacks(r3, "agile@7.2.1", {}, runGit, shipped);
  assert.equal(JSON.parse(readFileSync(join(r3, "tools/flow/agile/flow.json"), "utf8")).title, "shipped");
});
