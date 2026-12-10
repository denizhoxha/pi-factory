// AI adapt (#50): the engine's checks of the mapping and the pack, the run with its rounds of fixes, pinning. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ADAPT_STATE, type AdaptDeps, MAPPING, MAX_ROUNDS, SOURCES, adaptView, collectSources, continueAdapt, draftDir, draftFaults, fetchBlock, hostsOf, keysText, mappingFaults, onHosts,
  parseAdapt, pinAdapted, readAdapt, refusedItems, runAdapt, section, sourceName, validateDraft } from "../../adapt.ts";
import { TESTED } from "../../packs.ts";
import { resolveFor } from "../../flow.ts";
import { project, read, write } from "../helpers.ts";
import { MAPPING_OK, packFiles, under } from "../fixtures/adapt/sample.ts";

const exec = async (cmd: string, cwd: string) => { try { return { code: 0, out: execFileSync("bash", ["-c", cmd], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) }; } catch (e: any) { return { code: e.status ?? 1, out: `${e.stdout || ""}${e.stderr || ""}` }; } };

/** Deps whose model answers from a script: each call takes the next answer for its label; an answer may write files. */
function deps(root: string, script: Record<string, { code?: number; text?: string; write?: Record<string, string> }[]>, fetchText: AdaptDeps["fetchText"] = async (u) => `page ${u}`) {
  const calls: { label: string; prompt: string; files?: string[]; hosts: string[] }[] = []; const events: string[] = []; let saved = 0;
  const d: AdaptDeps = {
    agent: async (prompt, o) => { calls.push({ ...o, prompt }); const list = script[o.label]; const a = list.length > 1 ? list.shift()! : list[0]; if (a.write) write(root, a.write); return { code: a.code ?? 0, text: a.text ?? "DONE" }; },
    prompt: (file, vars) => `${file}\n${Object.entries(vars).map(([k, v]) => `${k}=${v}`).join("\n")}`,
    fetchText, exec, log: (e) => events.push(e), saved: () => { saved++; },
  };
  return { d, calls, events, saved: () => saved };
}
const good = (id = "acme") => ({ write: under(draftDir(id), packFiles(id)) });

test("parseAdapt: an id of its own and at least one link", () => {
  assert.match((parseAdapt("") as any).error, /^use \/factory adapt/);
  assert.match((parseAdapt("acme") as any).error, /^use/);
  assert.match((parseAdapt("Acme x.md") as any).error, /"Acme" is not a pack id/);
  assert.match((parseAdapt("acme.x x.md") as any).error, /not a pack id/);
  assert.match((parseAdapt("bmad https://docs.bmad-method.org/") as any).error, /is a flow pi-factory ships.*acme-bmad/);
  assert.deepEqual(parseAdapt("  acme  https://a.example/x  docs/how.md "), { id: "acme", links: ["https://a.example/x", "docs/how.md"] });
});

test("hostsOf and onHosts: the read session may fetch from the named hosts only", () => {
  assert.deepEqual(hostsOf(["https://b.example/x", "http://a.example:8080/y", "docs/how.md", "ftp://c.example/z", "https://b.example/other"]), ["a.example:8080", "b.example"]);
  assert.ok(onHosts("https://b.example/deeper/page", ["b.example"]));
  assert.equal(onHosts("https://evil.example/", ["b.example"]), false);
  assert.equal(onHosts("not a url", ["b.example"]), false);
});

test("mappingFaults: three sections, something covered, every refused step with a rule and an alternative", () => {
  assert.deepEqual(mappingFaults(MAPPING_OK), []);
  assert.deepEqual(mappingFaults("# M\n## Covered\n- a\n"), ['MAPPING.md has no "## Not covered" section', 'MAPPING.md has no "## Refused" section']);
  assert.deepEqual(mappingFaults("## Covered\n\n## Not covered\n## Refused\n"), ['"## Covered" lists no step: the pack would change nothing']);
  assert.deepEqual(mappingFaults("## Covered\n- a\n## Not covered\n## Refused\n- skip review — R9: no — instead: x\n- skip tests — no rule named\n"), [
    'Refused: "skip review — R9: no — instead: x" names no rule of the factory (R1, R2, R3, R4, R5, R6, R7, R8)',
    'Refused: "skip tests — no rule named" names no rule of the factory (R1, R2, R3, R4, R5, R6, R7, R8)',
    'Refused: "skip tests — no rule named" gives no nearest allowed alternative ("instead: …")']);
  assert.deepEqual(section("## Covered\n- a\n* b\nplain\n## Next\n- c", "Covered"), ["a", "b"]);
  assert.deepEqual(section("x", "Covered"), []);
});

test("refusedItems: the step, its rule and title, and what the pack does instead", () => {
  assert.deepEqual(refusedItems(MAPPING_OK), [{ step: "Skip review for hotfixes", rule: "R7", title: "Nothing is committed while red", instead: "a hotfix runs the same review, and a person can waive a stage on the record" }]);
  assert.deepEqual(refusedItems("## Refused\n- just this"), [{ step: "just this", rule: "", title: "", instead: "" }]);
});

test("draftFaults: the asked id at 1.0.0, a flow to extend, and a way to prove itself", () => {
  assert.deepEqual(draftFaults({ id: "acme", version: "1.0.0", extends: "standard@1.0.0", selfTest: "x" }, { id: "acme", version: "1.0.0" }, "acme"), []);
  assert.deepEqual(draftFaults({ id: "acme", version: "1.0.0", extends: "standard@1.0.0", examples: [{}] }, { id: "acme", version: "1.0.0" }, "acme"), []);
  assert.equal(draftFaults(null, null, "acme").length, 4);
  assert.deepEqual(draftFaults({ id: "x", version: "2.0.0", extends: "s@1.0.0", examples: [] }, { id: "acme", version: "1.0.0" }, "acme"), [
    "the pack's id must be acme in pack.json and flow.json", "an adapted pack starts at version 1.0.0 in pack.json and flow.json",
    "the pack needs a selfTest or examples: a pack proves itself before it is used"]);
});

test("collectSources: files and folders are copied, pages saved as text; what cannot be read is named", async () => {
  const root = project({ "docs/how.md": "we ship", "fw/a.md": "a", "fw/.git/HEAD": "x" });
  const elsewhere = project({ "sdlc.md": "abs" });
  const r = await collectSources(root, ["https://docs.example/guide/", "docs/how.md", "fw", join(elsewhere, "sdlc.md"), "missing.md", "https://down.example/", "https://odd.example/"],
    async (u) => { if (u.includes("down")) throw new Error("HTTP 404"); if (u.includes("odd")) throw "socket closed"; return "<p>guide</p>"; });
  assert.deepEqual(r.sources, [
    { link: "https://docs.example/guide/", file: `${SOURCES}/01-docs-example-guide.txt` }, { link: "docs/how.md", file: `${SOURCES}/02-how.md` },
    { link: "fw", file: `${SOURCES}/03-fw/` }, { link: join(elsewhere, "sdlc.md"), file: `${SOURCES}/04-sdlc.md` }]);
  assert.deepEqual(r.faults, ["missing.md is neither a URL nor a file or folder here", "cannot fetch https://down.example/: HTTP 404", "cannot fetch https://odd.example/: socket closed"]);
  assert.equal(read(root, `${SOURCES}/01-docs-example-guide.txt`), "<p>guide</p>");
  assert.ok(existsSync(join(root, SOURCES, "03-fw/a.md")) && !existsSync(join(root, SOURCES, "03-fw/.git")));
  assert.equal(sourceName(0, "https://"), "01-page.txt");
});

test("runAdapt: mapping, pack, engine check and self-test, then it waits for a person", async () => {
  const root = project({ "docs/how.md": "Skip review for hotfixes." });
  const { d, calls, events, saved } = deps(root, { "adapt-read": [{ text: `Here it is.\n${MAPPING_OK}` }], "adapt-generate": [good()] });
  const s = await runAdapt(root, "acme", ["https://docs.example/", "docs/how.md"], d);
  assert.equal(s.step, "approve", s.faults.join("\n"));
  assert.ok(read(root, MAPPING).startsWith("# Mapping for acme"), "only the mapping is kept, from its heading on");
  assert.deepEqual(calls.map((c) => [c.label, c.files, c.hosts]), [["adapt-read", undefined, ["docs.example"]], ["adapt-generate", [`${draftDir("acme")}/`], []]]);
  assert.match(calls[0].prompt, /^adapt-read\.md\nid=acme\nsources=- factory\/adapt\/sources\/01-docs-example.txt \(from https:\/\/docs.example\/\)/);
  assert.match(calls[1].prompt, /dir=factory\/adapt\/pack\/acme/);
  // #96: the generator is told every key there is, so it does not invent one.
  assert.match(calls[1].prompt, /\nkeys=These are all the keys flow\.json may have\. The engine refuses any other key[^\n]*\n- the flow: id, version, title, description, extends, stages, flowSources, hooks, pipeline, signoffs\n- a stage \(an entry of "stages"\): id, before, title, kind, prompt, run, produces, checks, skills, beforeAccept\n/);
  assert.match(keysText(), /- a build stage \(an entry of "pipeline\.add"\): id, title, kind, prompt, run, skills, blocking, only, needs, rounds, fixCycles\n/);
  assert.match(readFileSync(join(import.meta.dirname, "../../stages/adapt-generate.md"), "utf8"), /^\{keys\}$/m);
  assert.deepEqual(s.chain, ["acme@1.0.0", "standard@1.0.0"]);
  assert.deepEqual(s.changes, ["Interview: prompt 1-interview.md → acme-interview.md", "Interview: adds the skill tools/flow/acme/skills/acme-analyst", "Contract: prompt from tools/flow/acme/stages/2-contract.md",
    'Contract: adds the check "CONTRACT.md says what changes and what must not change"', 'Contract: adds the check "The contract names an owner"', "before each delivery commit, runs node tools/flow/acme/check.mjs"]);
  assert.deepEqual(events, ["adapt-start", "adapt-mapping", "adapt-validate"]);
  assert.ok(saved() >= 4 && readAdapt(root)!.sha256);
  const v = adaptView(root)!;
  assert.equal(v.ref, "acme@1.0.0"); assert.equal(v.covered.length, 3); assert.equal(v.notCovered.length, 1); assert.equal(v.refused[0].rule, "R7");
});

test("runAdapt: sources that cannot be read stop it before any model runs", async () => {
  const root = project();
  const { d, calls } = deps(root, { "adapt-read": [{}] });
  const s = await runAdapt(root, "acme", ["nothing.md"], d);
  assert.deepEqual([s.step, s.faults, calls.length], ["read", ["nothing.md is neither a URL nor a file or folder here"], 0]);
});

test("runAdapt: a mapping refused three times waits for the person; next checks it again", async () => {
  const root = project({ "how.md": "x" });
  const { d, calls } = deps(root, { "adapt-read": [{ code: 1 }, { text: "# M\n## Covered\n- a\n" }], "adapt-generate": [good()] });
  const s = await runAdapt(root, "acme", ["how.md"], d);
  assert.equal(calls.length, MAX_ROUNDS);
  assert.match(calls[1].prompt, /faults=\n\nYour last answer was refused by the engine. Fix exactly this:\n- the read session ended with exit 1/);
  assert.deepEqual([s.step, s.faults], ["mapping", ['MAPPING.md has no "## Not covered" section', 'MAPPING.md has no "## Refused" section']]);
  const again = await continueAdapt(root, d) as any;
  assert.deepEqual([again.step, calls.length], ["mapping", MAX_ROUNDS], "nothing changed: no model call");
  writeFileSync(join(root, MAPPING), MAPPING_OK);
  const fixed = await continueAdapt(root, d) as any;
  assert.equal(fixed.step, "approve"); assert.equal(calls.at(-1)!.label, "adapt-generate");
  write(root, { [MAPPING]: "" }); execFileSync("rm", [join(root, MAPPING)]);
  writeFileSync(join(root, ADAPT_STATE), JSON.stringify({ ...readAdapt(root), step: "mapping" }));
  assert.deepEqual((await continueAdapt(root, d) as any).faults, [`${MAPPING} is missing`]);
});

test("runAdapt: a pack that fails three rounds waits; the person fixes it, or gives it three more", async () => {
  const root = project({ "how.md": "x" });
  const bad = { write: under(draftDir("acme"), packFiles("acme", "standard@1.0.0", { selfTest: "process.exit(3);\n" })) };
  const { d, calls } = deps(root, { "adapt-read": [{ text: MAPPING_OK }], "adapt-generate": [{ code: 2 }, bad] });
  const s = await runAdapt(root, "acme", ["how.md"], d);
  assert.equal(s.step, "validate"); assert.equal(calls.filter((c) => c.label === "adapt-generate").length, MAX_ROUNDS);
  assert.match(s.faults[0], /^acme: its self-test \(node \{pack\}\/self-test\.mjs\) failed with exit 3/);
  assert.match(calls[2].prompt, /- the generate session ended with exit 2/);
  // Another three rounds: the model gets the faults and the draft stays.
  const more = await continueAdapt(root, d) as any;
  assert.equal(more.step, "validate"); assert.match(calls.at(-1)!.prompt, /self-test/);
  assert.equal(calls.filter((c) => c.label === "adapt-generate").length, 2 * MAX_ROUNDS);
  // Fixed by hand: it passes without a model call.
  write(root, { [`${draftDir("acme")}/self-test.mjs`]: "process.exit(0);\n" });
  const n = calls.length; const ok = await continueAdapt(root, d) as any;
  assert.deepEqual([ok.step, calls.length], ["approve", n]);
  assert.match((await continueAdapt(root, d) as any).error, /approve it with \/factory adapt approve/);
  // A run cut off while it wrote the pack is checked again.
  writeFileSync(join(root, ADAPT_STATE), JSON.stringify({ ...readAdapt(root), step: "generate" }));
  assert.equal((await continueAdapt(root, d) as any).step, "approve");
  writeFileSync(join(root, ADAPT_STATE), JSON.stringify({ ...readAdapt(root), step: "read" }));
  const reads = calls.filter((c) => c.label === "adapt-read").length; await continueAdapt(root, d);
  assert.equal(calls.filter((c) => c.label === "adapt-read").length, reads + 1, "a run cut off while reading starts again");
});

test("continueAdapt: nothing to continue", async () => {
  const root = project(); const { d } = deps(root, { "adapt-read": [{}] });
  assert.match((await continueAdapt(root, d) as any).error, /^nothing to continue: start with/);
  write(root, { [ADAPT_STATE]: JSON.stringify({ id: "acme", step: "pinned", faults: [] }) });
  assert.equal((await continueAdapt(root, d) as any).error, "nothing to continue (pinned)");
});

test("validateDraft: the pack, its flow against the rules, its self-test", async () => {
  const root = project({ "tools/flow/other/flow.json": JSON.stringify({ id: "other", version: "1.0.0", title: "o", stages: [] }) });
  const draft = (files: Record<string, string>) => { execFileSync("rm", ["-rf", join(root, draftDir("acme"))]); write(root, under(draftDir("acme"), files)); };
  assert.deepEqual((await validateDraft(root, "acme", exec)).faults, ["the draft has no pack.json in factory/adapt/pack/acme/"]);
  draft({ ...packFiles("acme"), "pack.json": "{}" });
  assert.match((await validateDraft(root, "acme", exec)).faults[0], /id and version/);
  draft(packFiles("acme", "nowhere@1.0.0"));
  assert.match((await validateDraft(root, "acme", exec)).faults[0], /^flow "nowhere" does not exist/);
  draft(packFiles("acme", "standard@1.0.0", { flow: { stages: [{ id: "x", before: "nope", title: "X", kind: "ask", prompt: "acme-interview.md" }] } }));
  assert.match((await validateDraft(root, "acme", exec)).faults[0], /^shape: the pack's flow cannot be resolved: stage "x" goes before "nope"/);
  draft(packFiles("acme", "standard@1.0.0", { flow: { stages: [{ id: "approve", kind: "ask", prompt: "acme-interview.md" }] } }));
  assert.deepEqual((await validateDraft(root, "acme", exec)).faults, ['R8: "approve" must be a human stage, not ask: only a person approves']);
  draft(packFiles("acme", "standard@1.0.0", { flow: { stages: [{ id: "contract", skills: ["{pack}/skills/owner.md"] }] } }));
  assert.match((await validateDraft(root, "acme", exec)).faults[0], /^shape: .*tools\/flow\/acme\/skills\/owner\.md/);
  // #96: keys the engine does not read, and a hook written as an object instead of a list, are named in plain words.
  draft(packFiles("acme", "standard@1.0.0", { flow: { skills: ["x"], stages: [{ id: "contract", extraAsk: [{ title: "Intake brief" }] }], hooks: { beforeCommit: { run: "node {pack}/check.mjs", about: "x" } } } }));
  assert.deepEqual((await validateDraft(root, "acme", exec)).faults, [
    "acme: flow.json: hooks.beforeCommit must be a list of commands, each a string or { run, about, timeoutSec }",
    'acme: flow.json: the flow has the key "skills", which the engine does not know; a flow\'s keys are id, version, title, description, extends, stages, flowSources, hooks, pipeline, signoffs',
    'acme: flow.json: stage "contract" has the key "extraAsk", which the engine does not know; a stage\'s keys are id, before, title, kind, prompt, run, produces, checks, skills, beforeAccept']);
  // A prompt written as {pack}/stages/<file> is the pack's own prompt.
  draft(packFiles("acme", "standard@1.0.0", { flow: { stages: [{ id: "interview", prompt: "{pack}/stages/acme-interview.md" }] } }));
  assert.deepEqual((await validateDraft(root, "acme", exec)).faults, []);
  draft(packFiles("acme"));
  const ok = await validateDraft(root, "acme", exec);
  assert.deepEqual(ok.faults, []); assert.ok(!existsSync(join(root, "tools/flow/acme")), "checked in a scratch copy, nothing pinned");
});

test("pinAdapted: only what passed, unchanged since; then it is a plain pack", async () => {
  const root = project({ "how.md": "x" });
  assert.equal(pinAdapted(root), "there is no adapted pack waiting for approval");
  const { d } = deps(root, { "adapt-read": [{ text: MAPPING_OK }], "adapt-generate": [good()] });
  await runAdapt(root, "acme", ["how.md"], d);
  write(root, { [`${draftDir("acme")}/extra.md`]: "x" });
  assert.match(pinAdapted(root), /^the draft changed after it passed/);
  execFileSync("rm", [join(root, draftDir("acme"), "extra.md")]);
  write(root, { [TESTED]: JSON.stringify({ "bmad@7.2.1": { piFactory: "0.2.0" } }) });
  assert.equal(pinAdapted(root), "");
  assert.deepEqual(JSON.parse(read(root, "tools/flow/acme/.origin.json")).from, ["how.md"]);
  assert.equal(read(root, "tools/flow/acme/MAPPING.md"), read(root, MAPPING));
  assert.deepEqual(Object.keys(JSON.parse(read(root, TESTED))), ["bmad@7.2.1", "acme@1.0.0"]);
  assert.equal(readAdapt(root)!.step, "pinned");
  assert.deepEqual(resolveFor(root, "acme@1.0.0").chain, ["acme@1.0.0", "standard@1.0.0"]);
  assert.equal(pinAdapted(root), "there is no adapted pack waiting for approval");
  // Pinning again (a second adapt of the same id) replaces the old copy; a project without a test record gets one.
  const again = project({ "how.md": "x", "tools/flow/acme/old.md": "old" });
  await runAdapt(again, "acme", ["how.md"], deps(again, { "adapt-read": [{ text: MAPPING_OK }], "adapt-generate": [good()] }).d);
  assert.equal(pinAdapted(again), ""); assert.ok(!existsSync(join(again, "tools/flow/acme/old.md")) && existsSync(join(again, TESTED)));
});

test("adaptView: none before adapt; the mapping may be missing", () => {
  const root = project();
  assert.equal(adaptView(root), null);
  mkdirSync(join(root, "factory/adapt"), { recursive: true });
  writeFileSync(join(root, ADAPT_STATE), JSON.stringify({ id: "acme", step: "read", faults: [] }));
  assert.deepEqual([adaptView(root)!.covered, adaptView(root)!.refused], [[], []]);
  assert.ok(readFileSync(join(root, ADAPT_STATE), "utf8"));
});

test("fetchBlock: curl GET from the named hosts only, nothing saved, no other network tool", () => {
  const h = ["docs.example"];
  assert.equal(fetchBlock("curl -sL https://docs.example/a | head -50 && ls", h), "");
  assert.equal(fetchBlock("curl -X GET https://docs.example/a", h), "");
  assert.equal(fetchBlock("grep -r owner factory/adapt/sources", h), "");
  assert.match(fetchBlock("curl https://evil.example/x", h), /^https:\/\/evil.example\/x is not on the hosts you were given \(docs.example\)/);
  assert.match(fetchBlock("curl docs.example/a", h), /needs a full http\(s\):\/\/ URL/);
  for (const c of ["curl -o page.html https://docs.example/a", "curl -d x=1 https://docs.example/a", "curl -X POST https://docs.example/a", "curl --data-binary @f https://docs.example/a", "curl -O https://docs.example/a"])
    assert.match(fetchBlock(c, h), /may only read a page to standard output/, c);
  for (const c of ["wget https://docs.example/a", "git clone https://docs.example/r", "sudo nc docs.example 80", "ssh x"])
    assert.match(fetchBlock(c, h), /reaches the network/, c);
  assert.match(fetchBlock("curl https://docs.example/a", []), /no host: this session works offline/);
});
