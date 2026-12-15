// The bmad pack (#49, journey J3 of #43): its converter, its self-test, its vendored BMad skills and its flow.
// Run: npm test
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-ignore: plain ES modules of the pack, which run in projects without TypeScript
import { CONTRACT, OUT, PLAN, check, contractText, convert, earsLines, frontMatter, main, milestones, parseToml, planText, readStories, section, verification } from "../../../examples/bmad/import.mjs";
// @ts-ignore
import { selfTest } from "../../../examples/bmad/pack-check.mjs";
import { CHECKS, checkStage } from "../../../src/planning/planning.ts";
import { flowFaults, packPaths, readFlow, resolveFlow, validateFlow } from "../../../src/flow/flow.ts";
import { packFaults, sourceVersion } from "../../../src/flow/packs.ts";
import { REPO, fakeExec, project, read, write } from "../../helpers.ts";

const PACK = join(REPO, "examples/bmad");
const SAMPLE = join(PACK, "examples/shop/in");
const EXPECTED = join(PACK, "examples/shop/out/factory");

// ---------- building _bmad-output trees ----------
const story = (id: number | string, o: { title?: string; after?: string; reqs?: string[]; rows?: string[]; verify?: string; extra?: string; fm?: string } = {}) => `---
id: ${id}   # entry id
type: story
title: "${o.title ?? `Story ${id}`}"
${o.after !== undefined ? `after: ${o.after}\n` : ""}${o.fm ?? ""}---

# ${o.title ?? `Story ${id}`}

## Description

Story ${id} does a thing.

## Requirements

<!-- template comment with - **X-1 — not a line:** -->
${(o.reqs ?? [`- **S${id}-REQ-01 — Works:** WHEN asked, the tool shall answer \`ok\`.`]).join("\n")}

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
${(o.rows ?? [`| [S${id}-REQ-01] | ask | ok | Automated test |`]).join("\n")}
${o.verify ? `\nVerify: ${o.verify}\n` : ""}${o.extra ?? ""}`;
const entry = (id: number | string, o: { type?: string; title?: string; after?: string; verify?: string } = {}) =>
  `[[entry]]\nid = ${id}\ntype = "${o.type ?? "story"}"\ntitle = "${o.title ?? `Story ${id}`}"\n${o.verify ? `verify = "${o.verify}"\n` : ""}${o.after ? `after = ${o.after}\n` : ""}\n`;
/** One standalone epic folder holding the given stories. */
const epic = (files: Record<string, string>, entries: string, slug = "epic-one") => ({
  [`${OUT}/${slug}/${slug}.md`]: `---\ntitle: "Epic ${slug}"\n---\n\n## Description\n\nThe ${slug} problem.\n`,
  [`${OUT}/${slug}/tickets/tickets.toml`]: entries,
  ...Object.fromEntries(Object.entries(files).map(([k, v]) => [`${OUT}/${slug}/tickets/${k}`, v])),
});

describe("parseToml", () => {
  test("reads the subset tickets.toml uses", () => {
    const d = parseToml(`# head\n[[entry]]\nid = 1_000\n"quoted key" = "a\\"b\\\\c\\n\\t\\u0041"\nlit = 'raw \\n'\nf = -1.5\nyes = true\nno = false # trailing\nafter = [\n  1, # one\n  "1.3",\n]\ninline = [{ epic = 2, needs = "x" }, {}]\nempty = []\n\n[[entry]]\nid = 2\n[meta]\nk = "v"\n`);
    assert.deepEqual(d.entry, [{ id: 1000, "quoted key": 'a"b\\c\n\tA', lit: "raw \\n", f: -1.5, yes: true, no: false, after: [1, "1.3"], inline: [{ epic: 2, needs: "x" }, {}], empty: [] }, { id: 2 }]);
    assert.deepEqual(d.meta, { k: "v" });
    assert.deepEqual(parseToml(""), {});
  });
  test("refuses what it does not know, with the line", () => {
    for (const [t, why] of [["a = \"x", /line 1: unterminated string/], ["a = \"x\ny\"", /unterminated string/], ["a = \"\\q\"", /unknown escape \\q/], ["a = @", /expected a value/],
      ["a 1", /expected =/], ["[[x]\na = 1", /expected \]\]/], ["[x\n", /expected \]/], ["a = [1 2]", /expected , or \]/], ["a = {b 1}", /expected = in an inline table/],
      ["a = 1 2", /expected the end of the line/], ["= 1", /expected a key/], ["\n\na = 2024-01-01", /line 3: expected the end of the line/]] as const)
      assert.throws(() => parseToml(t), why, t);
  });
});

describe("reading a story", () => {
  test("front matter: scalars, lists, comments; nothing without front matter", () => {
    assert.deepEqual(frontMatter(`---\nid: 3   # x\ntitle: "T: x"\nname: 'q'\nbare: hello world\nafter: [1, "2.3", epic-a]\nempty: []\nok: true\nno: false\n  nested: skip\n---\nbody`),
      { id: 3, title: "T: x", name: "q", bare: "hello world", after: [1, "2.3", "epic-a"], empty: [], ok: true, no: false });
    assert.deepEqual(frontMatter("# no front matter"), {});
  });
  test("sections by heading, comments left out, alternatives, missing", () => {
    const md = "# T\n\n## Acceptance Criteria\n<!-- c -->\n- a\n\n## Next\nb";
    assert.equal(section(md, "Requirements", "Acceptance Criteria"), "- a");
    assert.equal(section(md, "Next"), "b");
    assert.equal(section(md, "Missing"), "");
  });
  test("EARS lines: id without the OKR tag, handle, text; a plain bullet keeps its text", () => {
    assert.deepEqual(earsLines("## Requirements\n- **E01-REQ-03 (OKR-1) — Measure it:** WHEN done,  telemetry shall record it.\n- **R2:** IF x, THEN y shall z.\n* plain line shall do\n"), [
      { id: "E01-REQ-03", handle: "Measure it", text: "WHEN done, telemetry shall record it." },
      { id: "R2", handle: "", text: "IF x, THEN y shall z." },
      { id: "", handle: "", text: "plain line shall do" }]);
  });
  test("verification rows and the Verify line", () => {
    assert.deepEqual(verification("## Verification\n| Case | In | Out | How |\n| :--- | --- | --- | --- |\n| [`E1`] | a  b | c | d |\n| E2 | x | y |\n\nVerify: run it\n"),
      { rows: [{ id: "E1", input: "a b", expected: "c", method: "d" }, { id: "E2", input: "x", expected: "y", method: undefined }], verify: "run it" });
    assert.deepEqual(verification("no section"), { rows: [], verify: "" });
  });
});

describe("convert: stories → milestones and requirements", () => {
  test("the sample converts to the expected contract and plan, and the engine's contract checks pass on it", async () => {
    const dir = project(); cpSync(join(SAMPLE, OUT), join(dir, OUT), { recursive: true });
    const said: string[] = [];
    assert.equal(main([], dir, (l: string) => said.push(l)), 0);
    assert.match(said[0], /3 stories → 3 milestones, 6 requirements/);
    assert.equal(read(dir, CONTRACT), readFileSync(join(EXPECTED, "CONTRACT.md"), "utf8"));
    assert.equal(read(dir, PLAN), readFileSync(join(EXPECTED, "plan.json"), "utf8"));
    for (const n of ["contract-exists", "contract-sections", "requirements-numbered", "contract-not-vague", "requirements-examples"])
      assert.deepEqual(await CHECKS[n].run({ root: dir, exec: fakeExec({}) }), [], n);
    // Byte-identical on a second run, and every check passes on what it wrote.
    assert.equal(main([], dir, () => {}), 0);
    assert.equal(read(dir, CONTRACT), readFileSync(join(EXPECTED, "CONTRACT.md"), "utf8"));
    for (const w of ["stories", "architecture", "contract", "plan"]) assert.deepEqual(check(dir, w), [], w);
  });
  test("prerequisites: a sibling id, epic.entry, a whole epic, an epic's own after; build order moves a story after what it needs", () => {
    const dir = project({
      [`${OUT}/initiative-x/initiative-x.md`]: "---\ntitle: X\n---\n",
      [`${OUT}/initiative-x/tickets/tickets.toml`]: `[[epic]]\nid = 1\nslug = "epic-a"\ntitle = "A"\n\n[[epic]]\nid = 2\nslug = "epic-b"\ntitle = "B"\nafter = [1]\n\n[[epic]]\nid = 3\nslug = "epic-c"\ntitle = "C"\nafter = [{ epic = 2, needs = "b" }]\n`,
      [`${OUT}/initiative-x/tickets/epic-a/tickets/tickets.toml`]: entry(1, { after: "[2]" }) + entry(2),
      [`${OUT}/initiative-x/tickets/epic-a/tickets/s1.md`]: story(1, { after: "[2]" }),
      [`${OUT}/initiative-x/tickets/epic-a/tickets/s2.md`]: story(2),
      [`${OUT}/initiative-x/tickets/epic-b/tickets/tickets.toml`]: entry(1, { after: '["1.1"]' }),
      [`${OUT}/initiative-x/tickets/epic-b/tickets/s1.md`]: story(1, { title: "B one", after: '["1.1"]' }),
      [`${OUT}/initiative-x/tickets/epic-c/tickets/tickets.toml`]: entry(1, { after: '["epic-a"]' }),
      [`${OUT}/initiative-x/tickets/epic-c/tickets/s1.md`]: story(1, { title: "C one" }),
    });
    const c = convert(dir);
    assert.deepEqual(c.problems, []);
    assert.deepEqual(milestones(c).map((m: any) => [m.id, m.goal.split(":")[0], m.needs]), [
      ["M1", "Story 2", []], ["M2", "Story 1", ["M1"]], ["M3", "B one", ["M1", "M2"]], ["M4", "C one", ["M1", "M2", "M3"]]]);
    assert.match(contractText(c), /^# Contract: X$/m);
  });
  test("a cycle is reported with its stories, never broken", () => {
    const dir = project(epic({ "a.md": story(1, { after: "[2]" }), "b.md": story(2, { after: "[1]" }) }, entry(1) + entry(2)));
    const c = convert(dir);
    assert.equal(c.problems.length, 1);
    assert.match(c.problems[0], /the prerequisites form a cycle: 1 "Story 1" → 2 "Story 2" → 1 "Story 1"/);
    assert.equal(main([], dir, () => {}), 1);
    assert.equal(existsSync(join(dir, CONTRACT)), false, "nothing is written while a problem is open");
  });
  test("a story without checks, without EARS lines, with a line that is not EARS, or without a file is refused", () => {
    const dir = project(epic({
      "a.md": story(1, { rows: [] }),
      "b.md": story(2, { reqs: [] }),
      "c.md": story(3, { reqs: ["- **S3-REQ-01 — Vague:** The tool is nice."] }),
      "d-plan.md": "---\nid: 4\n---\n",
    }, entry(1) + entry(2) + entry(3) + entry(4, { title: "Bare" })));
    const p = convert(dir).problems.join("\n");
    assert.match(p, /epic-one\/tickets\/a\.md has no verification: add rows/);
    assert.match(p, /b\.md has no EARS lines under "## Requirements"/);
    assert.match(p, /c\.md: "S3-REQ-01" is not an EARS line/);
    assert.match(p, /entry 4 "Bare" has no story file/);
    assert.equal(p.split("\n").length, 4);
  });
  test("a requirement without its own row uses the story's check: Verify line, the entry's verify, or a bug's Reproduction", () => {
    const two = [`- **R-1 — a:** WHEN x, the tool shall y.`, `- **R-2 — b:** WHEN z, the tool shall w.`];
    const dir = project(epic({
      "a.md": story(1, { reqs: two, rows: [], verify: "run a" }),
      "b.md": story(2, { reqs: [two[0]], rows: [] }),
      "c.md": story(3, { reqs: [two[0]], rows: [], extra: "\n## Reproduction\n\nStart it,\nsee it fail.\n" }),
    }, entry(1) + entry(2, { verify: "entry check" }) + entry(3, { type: "bug" })));
    const c = convert(dir); assert.deepEqual(c.problems, []);
    assert.deepEqual(c.stories.flatMap((s: any) => s.reqs.map((r: any) => r.line.replace(/^.*Example: /, ""))), ["story check: run a", "story check: run a", "story check: entry check", "story check: Start it, see it fail."]);
  });
  test("a requirement without a row in a story without a Verify line is refused; odd titles and missing descriptions still convert", () => {
    const two = [`- **R-1 — a:** WHEN x, the tool shall y.`, `- **R-2 — b:** WHEN z, the tool shall w.`];
    assert.match(convert(project(epic({ "a.md": story(1, { reqs: two, rows: ["| R-1 | in | out |"] }) }, entry(1)))).problems[0], /a\.md: R-2 has no row in "## Verification" and the story has no "Verify:" line/);
    const bare = "---\nid: 1\n---\n\n## Requirements\n\n- WHEN x, the tool shall y.\n\n## Verification\n\nVerify: run it\n";
    const c = convert(project(epic({ "a.md": bare }, `[[entry]]\nid = 1\ntitle = "日本"\n`)));
    assert.deepEqual(c.problems, []);
    assert.deepEqual(milestones(c)[0], { id: "M1", goal: "日本", gate: "node factory/acceptance/m1-story.test.mjs", needs: [], requirements: ["R1"], source: `${OUT}/epic-one/tickets/a.md` });
    assert.equal(c.stories[0].reqs[0].line, "- **R1** [M1] WHEN x, the tool shall y. Example: story check: run it");
  });
  test("#98: a table cell with code spans of its own becomes one code span, not a nested one", () => {
    const c = convert(project(epic({ "a.md": story(1, { rows: ["| [S1-REQ-01] | `tip 74.15 20` | tip is `$14.83` and total `$88.98` | Automated test |"] }) }, entry(1))));
    assert.deepEqual(c.problems, []);
    assert.equal(c.stories[0].reqs[0].line, "- **R1** [M1 · S1-REQ-01] WHEN asked, the tool shall answer `ok`. Example: `tip 74.15 20` → `tip is $14.83 and total $88.98` (Automated test)");
    // Every backtick in the example is one that opens or closes a span.
    assert.equal(c.stories[0].reqs[0].line.split("Example: ")[1].split("`").length - 1, 4);
  });
  test("unknown prerequisites, spikes, and more than one container", () => {
    const dir = project(epic({ "a.md": story(1, { after: '[9, "epic-nope", 2]' }) }, entry(1) + entry(2, { type: "spike", title: "Find out" })));
    const c = convert(dir);
    assert.deepEqual(c.problems.map((p: string) => p.replace(/^.*: the prerequisite /, "")), ['9 names no story', '"epic-nope" names no epic']);
    assert.deepEqual(c.notes, ['Story 1 waited on the spike "Find out", which the factory does not build: its answer is part of the BMad documents']);
    write(dir, epic({ "a.md": story(1) }, entry(1), "epic-two"));
    assert.match(convert(dir).problems[0], /holds stories of 2 separate containers \(epic-one, epic-two\): import one initiative or epic at a time/);
  });
  test("a broken tickets.toml and a missing _bmad-output are problems", () => {
    assert.deepEqual(readStories(project()).problems, [`${OUT}/ does not exist yet: plan with the BMad skills first`]);
    const dir = project(epic({}, "[[entry]\n"));
    assert.deepEqual(convert(dir).problems, [`${OUT}/epic-one/tickets/tickets.toml: line 1: expected ]]`]);
  });
  test("the contract fills empty sections with a sentence, and takes context paths as seams", () => {
    const dir = project({
      [`${OUT}/epic-z/tickets/tickets.toml`]: entry(1),
      [`${OUT}/epic-z/tickets/s.md`]: story(1, { fm: 'context: ["{project-root}/docs/api.md"]\n' }).replace("Story 1 does a thing.", ""),
    });
    const t = contractText(convert(dir));
    assert.match(t, /^# Contract: epic-z$/m);
    assert.match(t, /## Problem\n\nSee the BMad documents in _bmad-output\/epic-z\/\./);
    assert.match(t, /## Seams\n\n- Context: docs\/api\.md\n/);
    assert.match(t, /## Decisions\n\n1\. The BMad documents name no invariant\./);
    assert.match(t, /## Out of scope\n\n- Anything the stories above do not require\./);
    assert.match(t, /- M1 Story 1\n/);
    const d2 = project({ [`${OUT}/epic-z/tickets/tickets.toml`]: entry(1), [`${OUT}/epic-z/tickets/s.md`]: story(1) });
    assert.match(contractText(convert(d2)), /## Problem\n\nStory 1 does a thing\.\n\n## Seams|## Problem\n\nStory 1 does a thing\./);
    assert.match(contractText(convert(d2)), /## Seams\n\n- None named in the BMad documents\./);
  });
  test("planText keeps every key of an existing plan and replaces the milestones", () => {
    const c = convert(project(epic({ "a.md": story(1) }, entry(1))));
    const p = JSON.parse(planText(c, { name: "kept", milestones: [{ id: "old" }] }));
    assert.equal(p.name, "kept"); assert.equal(p.contract, CONTRACT); assert.deepEqual(p.milestones.map((m: any) => m.id), ["M1"]);
    assert.equal(JSON.parse(planText(c, null)).name, undefined);
  });
});

describe("the checks the flow runs, and the command line", () => {
  const sample = () => { const d = project(); cpSync(join(SAMPLE, OUT), join(d, OUT), { recursive: true }); return d; };
  test("architecture: a file named arch….md", () => {
    assert.deepEqual(check(sample(), "architecture"), []);
    assert.match(check(project(epic({ "a.md": story(1) }, entry(1))), "architecture")[0], /No architecture document in _bmad-output\//);
    assert.match(check(project(), "architecture")[0], /No architecture document in _bmad-output\//, "nor when there is no _bmad-output/ yet");
  });
  test("contract and plan: a changed requirement or milestone is refused; other edits are fine", () => {
    const d = sample(); main([], d, () => {});
    assert.match(check(d, "stories")[0] ?? "", /^$/);
    write(d, { [CONTRACT]: read(d, CONTRACT).replace("## Seams\n", "## Seams\n\n- `shop add <name> <cents> <qty>` prints `total <n>`\n") });
    assert.deepEqual(check(d, "contract"), []);
    write(d, { [CONTRACT]: read(d, CONTRACT).replace("exit with code 2", "exit with code 3") });
    assert.match(check(d, "contract")[0], /are not the ones imported from the stories/);
    rmSync(join(d, CONTRACT)); assert.match(check(d, "contract")[0], /are not the ones imported/);
    const plan = JSON.parse(read(d, PLAN));
    plan.milestones[0].steps = [{ id: "a", goal: "g", files: ["src/cart.mjs"] }]; plan.milestones[2].needs = ["M2", "M1"]; plan.budget = { minutes: 1, tokens: 1 };
    write(d, { [PLAN]: JSON.stringify(plan) }); assert.deepEqual(check(d, "plan"), [], "steps added, needs reordered");
    plan.milestones[2].needs = ["M2"]; write(d, { [PLAN]: JSON.stringify(plan) }); assert.match(check(d, "plan")[0], /milestones in factory\/plan\.json .* are not the ones imported/);
    write(d, { [PLAN]: JSON.stringify({}) }); assert.match(check(d, "plan")[0], /are not the ones imported/);
    delete plan.milestones[0].needs; write(d, { [PLAN]: JSON.stringify(plan) }); assert.match(check(d, "plan")[0], /are not the ones imported/, "a milestone without needs");
    write(d, { [PLAN]: "{" }); assert.deepEqual(check(d, "plan"), ["factory/plan.json is not valid JSON"]);
    assert.deepEqual(check(d, "nope"), ['unknown check "nope": use stories, architecture, contract or plan']);
  });
  test("contract and plan checks report the stories' problems first", () => {
    const d = project(epic({ "a.md": story(1, { rows: [] }) }, entry(1)));
    assert.match(check(d, "plan")[0], /has no verification/);
    assert.match(check(d, "contract")[0], /has no verification/);
  });
  test("main: --check prints ✓ or each ✗ and sets the exit code; the import keeps an existing plan's keys and replaces a broken plan", () => {
    const d = sample(); const said: string[] = [];
    assert.equal(main(["--check", "stories"], d, (l: string) => said.push(l)), 0);
    assert.equal(main(["--check", "nope"], d, (l: string) => said.push(l)), 1);
    assert.deepEqual(said, ["✓ stories", '✗ unknown check "nope": use stories, architecture, contract or plan']);
    write(d, { [PLAN]: JSON.stringify({ name: "mine", lint: [1] }) });
    assert.equal(main([], d, () => {}), 0);
    assert.deepEqual([JSON.parse(read(d, PLAN)).name, JSON.parse(read(d, PLAN)).lint], ["mine", [1]]);
    write(d, { [PLAN]: "not json" });
    assert.equal(main([], d, () => {}), 0);
    assert.equal(JSON.parse(read(d, PLAN)).milestones.length, 3);
    const bad: string[] = []; assert.equal(main([], project(), (l: string) => bad.push(l)), 1); assert.match(bad[0], /^✗ _bmad-output\/ does not exist yet/);
  });
  test("it runs as a script from the project root, as the flow's command stage does", () => {
    const d = sample();
    const out = execFileSync(process.execPath, [join(PACK, "import.mjs")], { cwd: d, encoding: "utf8" });
    assert.match(out, /✓ 3 stories/);
    assert.equal(read(d, CONTRACT), readFileSync(join(EXPECTED, "CONTRACT.md"), "utf8"));
  });
});

describe("the pack: vendored skills, self-test, flow", () => {
  test("the self-test passes as shipped, and fails when an example converts to something else or cannot be imported", () => {
    const said: string[] = [];
    assert.equal(selfTest(PACK, (l: string) => said.push(l)), 0);
    assert.deepEqual(said, ["✓ bmad@7.2.1: 1 example(s) convert to their expected files, byte for byte, twice"]);
    const copy = mkdtempSync(join(tmpdir(), "pack-")); cpSync(PACK, copy, { recursive: true });
    writeFileSync(join(copy, "examples/shop/out/factory/plan.json"), "{}");
    const bad: string[] = []; assert.equal(selfTest(copy, (l: string) => bad.push(l)), 1);
    assert.deepEqual(bad, ["✗ shop: factory/plan.json differs from examples/shop/out/factory/plan.json (round 1)", "✗ shop: factory/plan.json differs from examples/shop/out/factory/plan.json (round 2)"]);
    rmSync(join(copy, "examples/shop/in/_bmad-output/initiative-tiny-shop/tickets/epic-cart/tickets/story-shoppers-remove-an-item.md"));
    const worse: string[] = []; assert.equal(selfTest(copy, (l: string) => worse.push(l)), 1);
    assert.equal(worse.length, 1); assert.match(worse[0], /^✗ shop: the import failed: ✗ .*has no story file/);
    const bare = mkdtempSync(join(tmpdir(), "pack-")); writeFileSync(join(bare, "pack.json"), JSON.stringify({ version: "0.0.1" }));
    assert.equal(selfTest(bare, () => {}), 0);
  });
  test("the pack has no faults; the vendored BMad files are what pack.json pins, and a changed one is caught", () => {
    assert.deepEqual(packFaults(PACK), []);
    execFileSync(process.execPath, [join(REPO, "scripts/vendor-bmad.mjs"), "--check"], { encoding: "utf8" });
    const m = JSON.parse(readFileSync(join(PACK, "pack.json"), "utf8"));
    assert.equal(m.sources.length, 8);
    for (const s of m.sources) { assert.deepEqual([s.repo, s.tag, s.commit], ["bmad-code-org/BMAD-METHOD", "v7.2.1", "5b9138e610fb5f9d16e302b4be3f5f031f440864"]); assert.match(s.sha256, /^[0-9a-f]{64}$/); }
    const copy = mkdtempSync(join(tmpdir(), "pack-")); cpSync(PACK, copy, { recursive: true });
    writeFileSync(join(copy, "skills/bmad-agent-po/SKILL.md"), "changed");
    assert.match(packFaults(copy).join("\n"), /skills\/bmad-agent-po does not match its sha256/);
  });
  const inProject = (p: string) => existsSync(join(PACK, p.replace(/^tools\/flow\/bmad\//, "")));
  const bmad = () => resolveFlow(packPaths(readFlow("bmad@7.2.1", join(REPO, "examples")), "bmad"));
  test("the flow extends standard: BMad's stages before the contract, every engine check of standard kept, and the rules hold", () => {
    const f = bmad(); const std = resolveFlow(readFlow("standard@1.0.0"));
    assert.deepEqual(f.stages.map((s) => [s.id, s.kind]), [["interview", "ask"], ["architecture", "ask"], ["stories", "ask"], ["import", "command"], ["contract", "ask"], ["design", "ask"], ["tests", "ask"], ["testcheck", "agent"], ["plan", "ask"], ["approve", "human"]]);
    for (const s of std.stages) assert.deepEqual(f.stages.find((x) => x.id === s.id)!.checks.filter((c) => typeof c === "string"), s.checks, s.id);
    const prompt = (p: string) => existsSync(join(PACK, "stages", p)) || existsSync(join(REPO, "stages", p));
    assert.deepEqual(validateFlow(f, Object.keys(CHECKS), prompt, inProject), []);
    assert.equal(f.stages.find((s) => s.id === "import")!.run, "node tools/flow/bmad/import.mjs");
  });
  test("only the stages that name a BMad skill get it; the build gets none but the advisory review's", () => {
    const f = bmad();
    assert.deepEqual(f.stages.filter((s) => s.skills?.length).map((s) => [s.id, s.skills!.map((k) => k.split("/").pop())]), [
      ["interview", ["bmad-agent-analyst", "bmad-agent-pm"]], ["architecture", ["bmad-agent-architect"]], ["stories", ["bmad-agent-po"]]]);
    for (const s of f.stages) for (const k of s.skills || []) assert.ok(inProject(k), k);
    assert.deepEqual(f.pipeline!.add.map((p: any) => [p.id, p.kind, p.blocking, p.skills]), [["bmad-review", "agent", false, ["tools/flow/bmad/skills/bmad-code-review"]]]);
    assert.ok(!JSON.stringify(f).includes("bmad-build-auto"), "BMad's builder is not used");
    // #98: the Stories prompt says the factory builds, so the skill's "start bmad-build next" is not passed on; the Plan
    // prompt asks for what a person judges at the end, which is where BMad's "a person marks the story done" lives.
    assert.match(readFileSync(join(PACK, "stages/bmad-stories.md"), "utf8"), /The factory builds these stories itself[^\n]*\. Do not tell the human to run `bmad-build`/);
    assert.match(readFileSync(join(PACK, "stages/bmad-plan.md"), "utf8"), /^- List in `humanGates` what only a person can judge when the build is done, at least one entry\./m);
    // The copy the documentation's sample project holds is the pack as it ships.
    for (const file of ["import.mjs", "stages/bmad-stories.md", "stages/bmad-plan.md"]) assert.equal(readFileSync(join(REPO, "scripts/sample-flow/pack/tools/flow/bmad", file), "utf8"), readFileSync(join(PACK, file), "utf8"), file);
    assert.deepEqual(flowFaults({ ...f, pipeline: { add: [{ ...f.pipeline!.add[0], skills: ["tools/nope"] }] } }, Object.keys(CHECKS), () => true, inProject),
      ['pipeline.add stage "bmad-review" uses the skill tools/nope, which does not exist']);
  });
  test("the import stage's checks run through the engine like any project check", async () => {
    const d = project(); cpSync(join(SAMPLE, OUT), join(d, OUT), { recursive: true }); cpSync(PACK, join(d, "tools/flow/bmad"), { recursive: true });
    write(d, { "factory/flow.resolved.json": JSON.stringify(bmad()) });
    const exec = (cmd: string, cwd: string) => { try { return Promise.resolve({ code: 0, out: execFileSync("bash", ["-c", cmd], { cwd, encoding: "utf8" }) }); } catch (e: any) { return Promise.resolve({ code: e.status, out: String(e.stdout) }); } };
    assert.deepEqual(await checkStage(d, "stories", exec), []);
    assert.match((await checkStage(d, "contract", exec))[0], /CONTRACT\.md does not exist yet/);
    rmSync(join(d, `${OUT}/initiative-tiny-shop/tickets/epic-cart/tickets/story-shoppers-remove-an-item.md`));
    assert.match((await checkStage(d, "stories", exec))[0], /Every story can be imported.* failed \(exit 1\): ✗ .*has no story file/);
  });
});

test("the address the moved notice names carries the example pack's version (#279)", () => {
  const moved = JSON.parse(readFileSync(join(REPO, "flows/moved.json"), "utf8"));
  assert.equal(sourceVersion(moved.bmad, "bmad"), JSON.parse(readFileSync(join(PACK, "pack.json"), "utf8")).version);
});
