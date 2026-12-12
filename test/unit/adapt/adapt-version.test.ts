// Versions of an adapted pack (#110): adapting an id that exists prepares the next version, the pinned copy stays until
// the new one is approved, and pack.json, flow.json and the origin record carry the version of the run. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { ADAPT_STATE, ADAPT_VERSION, type AdaptDeps, adaptView, continueAdapt, draftDir, draftFaults, nextVersion, parseAdapt, pinAdapted, readAdapt, refOf, runAdapt, validateDraft, versionOf } from "../../../src/adapt/adapt.ts";
import { TESTED, installedPack } from "../../../src/flow/packs.ts";
import { resolveFor } from "../../../src/flow/flow.ts";
import { project, read, write } from "../../helpers.ts";
import { MAPPING_OK, packFiles, under } from "../../fixtures/adapt/sample.ts";

const exec = async (cmd: string, cwd: string) => { try { return { code: 0, out: execFileSync("bash", ["-c", cmd], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) }; } catch (e: any) { return { code: e.status ?? 1, out: `${e.stdout || ""}${e.stderr || ""}` }; } };
/** A pack as the writer would write it, at a version. */
const packAt = (id: string, version: string) => under(draftDir(id), packFiles(id, "standard@1.0.0", { pack: { version }, flow: { version } }));
/** Deps whose read session answers the mapping and whose writer writes `files`; every prompt is kept. */
function deps(root: string, files: Record<string, string>) {
  const prompts: Record<string, string> = {}; const logged: any[] = [];
  const d: AdaptDeps = {
    agent: async (prompt, o) => { prompts[o.label] = prompt; if (o.files) write(root, files); return { code: 0, text: o.files ? "DONE" : MAPPING_OK }; },
    prompt: (file, vars) => `${file}\n${Object.entries(vars).map(([k, v]) => `${k}=${v}`).join("\n")}`,
    fetchText: async () => "", exec, log: (e, data) => logged.push({ e, ...data }),
  };
  return { d, prompts, logged };
}

test("parseAdapt: --version names the version, anywhere among the words", () => {
  assert.deepEqual(parseAdapt("acme --version 2.0.0 how.md"), { id: "acme", links: ["how.md"], version: "2.0.0" });
  assert.deepEqual(parseAdapt("--version 1.2.3 acme how.md more.md"), { id: "acme", links: ["how.md", "more.md"], version: "1.2.3" });
  assert.match((parseAdapt("acme how.md --version") as any).error, /^--version needs a version like 1\.1\.0, not nothing\. use \/factory adapt <pack id> \[--version x\.y\.z\]/);
  assert.match((parseAdapt("acme --version two how.md") as any).error, /^--version needs a version like 1\.1\.0, not two/);
  assert.match((parseAdapt("acme --version 1.1.0") as any).error, /^use \/factory adapt/);
});

test("nextVersion: 1.0.0 for a new id, the next minor for one that exists, or a higher one the person names", () => {
  assert.deepEqual(nextVersion(null), { version: "1.0.0" });
  assert.deepEqual(nextVersion(null, "0.3.0"), { version: "0.3.0" });
  assert.deepEqual(nextVersion("1.0.0"), { version: "1.1.0" });
  assert.deepEqual(nextVersion("1.4.7"), { version: "1.5.0" });
  assert.deepEqual(nextVersion("1.4.7", "2.0.0"), { version: "2.0.0" });
  assert.deepEqual(nextVersion("1.4.7", "1.4.8"), { version: "1.4.8" });
  assert.deepEqual(nextVersion("1.1.0", "1.1.0"), { error: "version 1.1.0 of this pack exists already, so 1.1.0 cannot be written again. Leave --version out for 1.2.0, or name a higher one" });
  assert.match((nextVersion("1.1.0", "1.0.5") as any).error, /so 1\.0\.5 cannot be written again/);
});

test("draftFaults, versionOf and refOf: the draft must carry the version of the run; an older state wrote 1.0.0", () => {
  const ok = { id: "acme", version: "1.1.0", extends: "standard@1.0.0", selfTest: "x" };
  assert.deepEqual(draftFaults(ok, ok, "acme", "1.1.0"), []);
  assert.deepEqual(draftFaults(ok, { ...ok, version: "1.0.0" }, "acme", "1.1.0"), ["this run writes version 1.1.0: pack.json and flow.json must both say so"]);
  assert.deepEqual(draftFaults(ok, ok, "acme"), [`an adapted pack starts at version ${ADAPT_VERSION} in pack.json and flow.json`]);
  assert.deepEqual([versionOf({}), versionOf({ version: "2.0.0" }), refOf({ id: "acme" }), refOf({ id: "acme", version: "1.1.0" })], ["1.0.0", "2.0.0", "acme@1.0.0", "acme@1.1.0"]);
});

test("runAdapt on an id that is pinned: it writes the next version, the pinned copy stays until approval, then it is replaced", async () => {
  const root = project({ "how.md": "We plan, build, review and ship.\n" });
  // Version 1.0.0, pinned.
  const first = deps(root, packAt("acme", "1.0.0"));
  assert.equal((await runAdapt(root, "acme", ["how.md"], first.d)).step, "approve");
  assert.doesNotMatch(first.prompts["adapt-generate"], /a pack that exists/);
  assert.equal(pinAdapted(root), "");
  const origin1 = JSON.parse(read(root, "tools/flow/acme/.origin.json"));
  assert.deepEqual([origin1.source, origin1.version, origin1.replaces], ["adapted", "1.0.0", undefined]);

  // Version 1.1.0: prepared next to it.
  const next = deps(root, { ...packAt("acme", "1.1.0"), [`${draftDir("acme")}/stages/new.md`]: "new in 1.1.0\n" });
  const s = await runAdapt(root, "acme", ["how.md"], next.d, "1.1.0", "1.0.0");
  assert.deepEqual([s.step, s.version, s.replaces, s.chain], ["approve", "1.1.0", "1.0.0", ["acme@1.1.0", "standard@1.0.0"]]);
  assert.match(next.prompts["adapt-generate"], /^adapt-generate\.md\nid=acme\nversion=1\.1\.0\n/);
  assert.match(next.prompts["adapt-generate"], /This is version 1\.1\.0 of a pack that exists: tools\/flow\/acme\/ holds version 1\.0\.0\. Read it, keep what still fits the mapping, and write the whole new pack under factory\/adapt\/pack\/acme\/\. Do not change tools\/flow\/\.\n$/);
  assert.deepEqual(next.logged.find((x) => x.e === "adapt-start").version, "1.1.0");
  assert.equal(installedPack(root, "acme")!.m.version, "1.0.0", "the pinned copy is not touched before the approval");
  assert.deepEqual([adaptView(root)!.ref, adaptView(root)!.version], ["acme@1.1.0", "1.1.0"]);
  assert.equal(JSON.parse(read(root, ADAPT_STATE)).version, "1.1.0");

  assert.equal(pinAdapted(root), "");
  assert.equal(installedPack(root, "acme")!.m.version, "1.1.0");
  assert.equal(read(root, "tools/flow/acme/stages/new.md"), "new in 1.1.0\n");
  const origin = JSON.parse(read(root, "tools/flow/acme/.origin.json"));
  assert.deepEqual([origin.version, origin.replaces], ["1.1.0", "1.0.0"]);
  assert.deepEqual(Object.keys(JSON.parse(read(root, TESTED))), ["acme@1.0.0", "acme@1.1.0"]);
  assert.deepEqual(resolveFor(root, "acme@1.1.0").chain, ["acme@1.1.0", "standard@1.0.0"]);
});

test("a draft at the wrong version is refused, and next checks it against the version of the run", async () => {
  const root = project({ "how.md": "We plan, build, review and ship.\n" });
  const d = deps(root, packAt("acme", "1.0.0"));
  const s = await runAdapt(root, "acme", ["how.md"], d.d, "2.0.0");
  assert.deepEqual([s.step, s.faults], ["validate", ["this run writes version 2.0.0: pack.json and flow.json must both say so"]]);
  assert.deepEqual((await validateDraft(root, "acme", exec, undefined, "1.0.0")).faults, []);
  // The person fixes the draft by hand: next checks it against 2.0.0 and it passes.
  write(root, packAt("acme", "2.0.0"));
  const again = (await continueAdapt(root, d.d)) as any;
  assert.deepEqual([again.step, again.version, again.chain[0]], ["approve", "2.0.0", "acme@2.0.0"]);
  // A run cut off while reading starts again at its own version.
  write(root, { [ADAPT_STATE]: JSON.stringify({ ...readAdapt(root), step: "read", replaces: "1.0.0" }) });
  const restarted = (await continueAdapt(root, d.d)) as any;
  assert.deepEqual([restarted.version, restarted.replaces], ["2.0.0", "1.0.0"]);
});
