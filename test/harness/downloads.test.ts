// Downloads (downloads.ts) through the harness: the plan declares a file from outside, the harness fetches it at the start of
// a run, commits it, locks it, and gives it to the test check's reference. `fetch` is a table here: no test reaches the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { approveAndRun, makeProject, plan } from "./setup.ts";
import { CONTRACT, DESIGN_JSON, fakeWeb, project, tgzOf, write } from "../helpers.ts";
import { events, loadHarness, openWindow, run, useFakeWorker } from "./fake-pi.ts";
import { DOWNLOADS, DRAFT_DOWNLOADS, sha256 } from "../../src/plan/downloads.ts";

const URL_TGZ = "https://registry.npmjs.org/lib/-/lib-1.2.3.tgz";
const LIB = "export const lib = 1 + 1;\n";
const HASH = sha256(Buffer.from(LIB));
const DL = { url: URL_TGZ, to: "vendor/lib.js", unpack: "package/build/lib.js" };
const archive = (body = LIB) => tgzOf([{ name: "package/package.json", body: "{}" }, { name: "package/build/lib.js", body }]);
/** The table `fetch` answers from in this file; a test puts in what the "network" holds. */
const web = fakeWeb({}); globalThis.fetch = web.fetch as any;
const serve = (pages: Record<string, any>) => { for (const k of Object.keys(web.pages)) delete web.pages[k]; Object.assign(web.pages, pages); web.calls.length = 0; };
const lastNote = (f: any) => f.notes.at(-1)!.text;
const git = async (dir: string, ...args: string[]) => (await run("git", args, { cwd: dir })).stdout.trim();

/** A gate that is green only when `file` says `want` and the downloaded file is in the folder the gate runs in. */
const gate = (file: string, want: string) => `import { readFileSync, existsSync } from "node:fs";
const ok = existsSync("${file}") && readFileSync("${file}", "utf8").trim() === "${want}" && existsSync("vendor/lib.js") && readFileSync("vendor/lib.js", "utf8") === ${JSON.stringify(LIB)};
console.log(ok ? "PASS" : "FAIL ${file}"); process.exit(ok ? 0 : 1);
`;
const ms = (id: string, file: string) => ({ id, goal: `write ${file}`, gate: `node factory/acceptance/${id.toLowerCase()}.test.mjs`, needs: [], steps: [{ id: "s", goal: `write ${file}, which imports vendor/lib.js`, files: [file] }] });
const twoMilestones = (downloads: any[] = [DL]) => makeProject(plan({ downloads, milestones: [ms("M1", "a.js"), ms("M2", "c.js")] }),
  { "factory/acceptance/m1.test.mjs": gate("a.js", "A"), "factory/acceptance/m2.test.mjs": gate("c.js", "C") });
const workers = (dir: string) => useFakeWorker([{ match: "^Step M1/s:", write: { "a.js": "A\n" }, text: "DONE" }, { match: "^Step M2/s:", write: { "c.js": "C\n" }, text: "DONE" }], dir);

test("a plan with a download: the run fetches it first, commits it, every worktree has it, and no session can change it", async () => {
  serve({ [URL_TGZ]: archive() });
  const dir = twoMilestones(); const w = workers(dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("approve", f.ctx(dir, { hasUI: true }));
  assert.equal(lastNote(f), "factory: approved 6 files, and 1 download the harness will fetch at the start of a run", "the approval says what will be fetched");
  assert.equal(events(dir, "approved")[0].downloads, 1);
  assert.equal(existsSync(join(dir, "vendor/lib.js")), false, "nothing is fetched before a run");
  await f.factory("run", c);
  // Fetched once, by the harness, before any worker.
  assert.deepEqual(web.calls, [URL_TGZ]);
  const ev = events(dir); const dl = ev.filter((e) => e.event === "download");
  assert.deepEqual(dl.map((e) => [e.to, e.url, e.bytes, e.sha256, typeof e.ms]), [["vendor/lib.js", URL_TGZ, LIB.length, HASH, "number"]]);
  assert.match(dl[0].summary, /^vendor\/lib\.js · 26 bytes · sha256 [0-9a-f]{12} · \d+ ms$/, "the Log tab's line");
  assert.ok(ev.findIndex((e) => e.event === "download") < ev.findIndex((e) => e.event === "fanout"), "before the first worker started");
  assert.equal(readFileSync(join(dir, "vendor/lib.js"), "utf8"), LIB);
  // The harness's record.
  const rec = JSON.parse(readFileSync(join(dir, DOWNLOADS), "utf8"));
  assert.deepEqual(rec.map((r: any) => [r.to, r.url, r.unpack, r.sha256, r.bytes]), [["vendor/lib.js", URL_TGZ, "package/build/lib.js", HASH, LIB.length]]);
  assert.match(rec[0].at, /^\d{4}-\d\d-\d\dT/);
  // Part of the first commit of the run, so the worktrees are cut with it.
  const first = ev.find((e) => e.event === "git" && e.on).commit;
  assert.equal(await git(dir, "log", "-1", "--format=%s", first), "factory: start of run");
  const inFirst = (await git(dir, "show", "--name-only", "--format=", first)).split("\n");
  assert.ok(inFirst.includes("vendor/lib.js") && inFirst.includes(DOWNLOADS), `the first commit holds the file and its record: ${inFirst}`);
  assert.ok(w.log().length === 2 && w.log().every((x) => x.cwd.includes("/.worktrees/")), "both workers ran in worktrees");
  assert.deepEqual(events(dir, "delivered").map((e) => e.milestone), ["M1", "M2"], "both gates saw vendor/lib.js in their worktree");

  // Locked for every session, with the reason.
  const call = async (toolName: string, input: any) => (await f.emit("tool_call", { toolName, input }, c))[0];
  const no = "vendor/lib.js: this file was downloaded as the plan says; do not change it. Read or import it where it is.";
  assert.deepEqual(await call("write", { path: "vendor/lib.js" }), { block: true, reason: no });
  assert.deepEqual(await call("edit", { path: join(dir, "vendor/lib.js") }), { block: true, reason: no });
  const viaShell = "This command may modify vendor/lib.js: this file was downloaded as the plan says; do not change it. Read or import it where it is.";
  assert.equal((await call("bash", { command: "echo 'x' > vendor/lib.js" })).reason, viaShell);
  assert.equal((await call("bash", { command: "rm vendor/lib.js" })).reason, viaShell);
  assert.equal(await call("bash", { command: "cat vendor/lib.js" }), undefined, "reading it is fine");
  assert.equal(await call("write", { path: "vendor/other.js" }), undefined, "only the declared file is locked, not its folder");
  // The record is the harness's own.
  const own = `${DOWNLOADS} records what the harness fetched. Only the harness writes it.`;
  assert.equal((await call("write", { path: DOWNLOADS })).reason, own);
  assert.equal((await call("bash", { command: `echo '[]' > ${DOWNLOADS}` })).reason, own);
  assert.equal((await call("bash", { command: `rm ${DOWNLOADS}` })).reason, own);
  assert.equal(await call("bash", { command: `cat ${DOWNLOADS}` }), undefined);
  assert.equal(events(dir, "blocked").length, 7);

  // The next run finds the file with its recorded hash and fetches nothing.
  await f.factory("run", c);
  assert.deepEqual(web.calls, [URL_TGZ]); assert.match(lastNote(f), /all 2 gates are green/);
  // If the file is gone and the address now serves something else, the run stops before anything is built.
  rmSync(join(dir, "vendor/lib.js")); web.pages[URL_TGZ] = archive("export const lib = 'not what was approved';\n");
  const runs = events(dir, "run").length;
  await f.factory("run", c);
  assert.match(lastNote(f), new RegExp(`^factory: cannot run\\. vendor/lib\\.js: the file at ${URL_TGZ.replace(/[.]/g, "\\.")} changed since it was first fetched \\(sha256 then ${HASH}, now [0-9a-f]{64}\\)\\. Nothing was written\\.`));
  assert.equal(events(dir, "run").length, runs, "no run started"); assert.equal(events(dir, "download-failed").length, 1);
  assert.equal(existsSync(join(dir, "vendor/lib.js")), false);
});

test("a fetch that fails stops the run before any worker, and writes nothing", async () => {
  serve({ [URL_TGZ]: 503 });
  const dir = twoMilestones(); const w = workers(dir);
  const f = await loadHarness(); const c = f.ctx(dir);
  await approveAndRun(f, dir);
  assert.equal(lastNote(f), `factory: cannot run. could not fetch ${URL_TGZ} for vendor/lib.js: HTTP 503. Nothing was written.`);
  assert.equal(f.notes.at(-1)!.level, "error");
  assert.deepEqual([events(dir, "run").length, events(dir, "fanout").length, w.log().length], [0, 0, 0], "no run, no worker");
  assert.match(events(dir, "download-failed")[0].why, /HTTP 503/);
  assert.equal(existsSync(join(dir, "vendor")), false); assert.equal(existsSync(join(dir, DOWNLOADS)), false);
  // A pinned hash that is not the file's stops it the same way.
  const pinned = twoMilestones([{ ...DL, sha256: "0".repeat(64) }]); serve({ [URL_TGZ]: archive() });
  await approveAndRun(f, pinned);
  assert.match(lastNote(f), new RegExp(`^factory: cannot run\\. vendor/lib\\.js: the file at .* has sha256 ${HASH}, and the plan says 0{64}\\. Nothing was written\\.`));
  assert.equal(existsSync(join(pinned, "vendor")), false);
  // Once the address answers, the same command runs.
  serve({ [URL_TGZ]: archive() });
  await f.factory("run", c);
  assert.match(lastNote(f), /all 2 gates are green/); assert.equal(w.log().length, 2);
});

test("an approved plan whose downloads are not valid is not fetched from", async () => {
  serve({ [URL_TGZ]: archive() });
  const dir = twoMilestones([{ url: URL_TGZ, to: "factory/acceptance/m1.test.mjs", unpack: "package/build/lib.js" }]);
  const f = await loadHarness();
  await approveAndRun(f, dir);
  assert.equal(lastNote(f), 'factory: cannot run. The plan\'s downloads are not valid: download 1 (factory/acceptance/m1.test.mjs): "to" must not be under factory/, tools/, .git or .worktrees');
  assert.deepEqual(web.calls, []);
});

test("the test check's reference folder gets the declared files, and no bug is planted in them", async () => {
  // The acceptance test passes only when the product and the downloaded file are both there. lib/dl.js is not under vendor/:
  // if the mutants touched it, they would survive (no test reads its value) and the check would fail.
  const TEST = `import { existsSync } from "node:fs";
if (!existsSync("lib/dl.js")) { console.log("FAIL the downloaded file is missing"); process.exit(1); }
const { add } = await import(process.cwd() + "/src/add.js").catch(() => ({}));
const ok = add && add(1, 2) === 3 && add(2, 2) === 4; console.log(ok ? "PASS [R1] [R2] [R3]" : "FAIL add"); process.exit(ok ? 0 : 1);
`;
  const p = plan({ downloads: [{ url: URL_TGZ, to: "lib/dl.js", unpack: "package/build/lib.js" }], milestones: [{ id: "M1", goal: "add", gate: "node factory/acceptance/m1.test.mjs", steps: [{ id: "a", goal: "write add", files: ["src/add.js"] }] }] });
  const dir = project({ "factory/plan.json": JSON.stringify(p, null, 2), "factory/CONTRACT.md": CONTRACT, "factory/acceptance/m1.test.mjs": TEST, "tools/lint.mjs": "process.exit(0);\n",
    "factory/planning.json": JSON.stringify({ active: true, idea: "add", stage: "testcheck", problems: [] }) });
  const w = useFakeWorker([{ match: "^You are writing a reference implementation", write: { "src/add.js": "export const add = (a, b) => a + b;\n" }, text: "DONE" }], dir);
  serve({ [URL_TGZ]: archive() });
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.factory("testcheck", c);
  const tc = JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).testcheck;
  assert.deepEqual([tc.failing, tc.survivors, tc.ok, tc.rate], [[], [], true, 100], "the reference passes with the file, and every mutant was in the product's own code");
  assert.ok(tc.mutants >= 1);
  assert.deepEqual(web.calls, [URL_TGZ]);
  assert.match(events(dir, "download")[0].summary, /^lib\/dl\.js · .* · for the test check's reference$/);
  // The reference is built outside the project and kept there for the next round (#120), with the downloaded file in it.
  assert.ok(!w.log()[0].cwd.startsWith(dir) && existsSync(join(w.log()[0].cwd, "lib/dl.js")), "the reference is outside the project, and holds the file");
  assert.equal(existsSync(join(dir, "lib/dl.js")), false, "nothing is put into the project before a run"); assert.equal(existsSync(join(dir, DOWNLOADS)), false);

  // A file the project already has is copied, not fetched again.
  write(dir, { "lib/dl.js": LIB }); serve({});
  await f.factory("testcheck new", c);
  assert.deepEqual(web.calls, []); assert.equal(JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).testcheck.ok, true);
  // A file that cannot be fetched stops the check before the reference worker starts.
  rmSync(join(dir, "lib/dl.js")); const before = w.log().length;
  await f.factory("testcheck new", c);
  assert.equal(lastNote(f), `factory: the test check cannot start. could not fetch ${URL_TGZ} for lib/dl.js: HTTP 404. Nothing was written.`);
  assert.equal(w.log().length, before);
});

test("the Approval view lists the downloads the person approves", async () => {
  serve({ [URL_TGZ]: archive() });
  const dir = twoMilestones([DL, { url: "https://cdn.example/font.woff2", to: "fonts/a.woff2", sha256: "A".repeat(64) }]);
  const { approvalView } = await import("../../src/view/ui.ts");
  assert.deepEqual(approvalView(dir, []).downloads, [
    { url: URL_TGZ, to: "vendor/lib.js", unpack: "package/build/lib.js", pinned: false, sha256: "", bytes: 0, at: "" },
    { url: "https://cdn.example/font.woff2", to: "fonts/a.woff2", unpack: "", pinned: true, sha256: "a".repeat(64), bytes: 0, at: "" }]);
  assert.deepEqual(approvalView(project(), []).downloads, [], "no plan, no downloads");
});

test("new product: a download declared in the contract stage is checked there, reaches the test check's reference, and lands in the plan", async () => {
  const DECISIONS = "## Decisions\n1. a\n2. b\n3. c\n## Out of scope\nx\n## Anti-goals\ny\n## Open questions\nNone\n";
  const TEST = `// [R1] [R2] [R3]
import { existsSync } from "node:fs";
if (!existsSync("lib/dl.js")) { console.log("FAIL the downloaded file is missing"); process.exit(1); }
const { add } = await import(process.cwd() + "/src/add.js").catch(() => ({}));
const ok = add && add(1, 2) === 3 && add(2, 2) === 4; console.log(ok ? "PASS" : "FAIL add"); process.exit(ok ? 0 : 1);
`;
  const dir = project();
  // The reference worker writes the product only when its prompt names the file that is already there.
  const w = useFakeWorker([{ match: "^- These third-party files are already in the folder: lib/dl\\.js\\. Use them as they are", write: { "src/add.js": "export const add = (a, b) => a + b;\n" }, text: "DONE" }], dir);
  serve({ [URL_TGZ]: archive() });
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.emit("session_start", { reason: "startup" }, c);
  await f.factory("new --product a calculator", c);
  write(dir, { "factory/draft/DECISIONS.md": DECISIONS }); await f.factory("next", c);
  assert.match(f.sent.at(-1)!.text, /^# Planning stage 2 of \d: Contract/);
  assert.match(f.sent.at(-1)!.text, /declare it now in `factory\/draft\/downloads\.json`/, "the contract stage is told where a file from outside is declared");
  assert.equal(existsSync(join(dir, "factory/plan.json")), false, "there is no plan yet at this stage");
  // A bad entry is refused at this stage, in plain words.
  write(dir, { "factory/CONTRACT.md": CONTRACT, [DRAFT_DOWNLOADS]: JSON.stringify([{ url: "http://registry.npmjs.org/lib/-/lib-1.2.3.tgz", to: "factory/dl.js" }]) });
  await f.factory("next", c);
  assert.equal(lastNote(f), `factory: this stage is not done:\n- ${DRAFT_DOWNLOADS}: download 1 (factory/dl.js): "url" must be an https:// address\n- ${DRAFT_DOWNLOADS}: download 1 (factory/dl.js): "to" must not be under factory/, tools/, .git or .worktrees`);
  assert.deepEqual(web.calls, [], "a list that is not valid is not fetched from");
  // A valid entry whose archive has no such file is found here too (#125), not first at the test check.
  write(dir, { [DRAFT_DOWNLOADS]: JSON.stringify([{ url: URL_TGZ, to: "lib/dl.js", unpack: "package/dist/lib.js" }]) });
  await f.factory("next", c);
  assert.equal(lastNote(f), `factory: this stage is not done:\n- A declared download cannot be fetched: could not fetch ${URL_TGZ} for lib/dl.js: the archive has no file "package/dist/lib.js". Nothing was written. Correct its "url" or "unpack" in ${DRAFT_DOWNLOADS} (the list of downloads). If the address is right and the network was not, Check again tries once more`);
  assert.equal(JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).stage, "contract");
  write(dir, { [DRAFT_DOWNLOADS]: JSON.stringify([{ url: URL_TGZ, to: "lib/dl.js", unpack: "package/build/lib.js" }]) });
  await f.factory("next", c);
  assert.deepEqual(web.calls, [URL_TGZ, URL_TGZ], "each list was tried once");
  assert.deepEqual([existsSync(join(dir, "lib")), existsSync(join(dir, DOWNLOADS))], [false, false], "the try put nothing into the project");
  assert.match(f.sent.at(-1)!.text, /^# Planning stage 3 of 6: Design/);
  write(dir, { "factory/design.json": DESIGN_JSON }); await f.factory("next", c);
  write(dir, { "factory/acceptance/m1.test.mjs": TEST }); await f.factory("next", c);
  assert.equal(JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).stage, "testcheck");
  assert.deepEqual(web.calls, [URL_TGZ, URL_TGZ], "the same list is not fetched again by the next stage's check");

  // The test check: nothing is approved and no plan is written, and the reference still gets the file.
  const top = readdirSync(dir).sort(); web.calls.length = 0;
  await f.factory("testcheck", c);
  assert.deepEqual(web.calls, [URL_TGZ]);
  const tc = JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).testcheck;
  assert.deepEqual([tc.failing, tc.survivors, tc.ok], [[], [], true], "the reference passed with the file in its folder, and no bug was planted in lib/dl.js");
  const ev = events(dir);
  assert.ok(ev.findIndex((e) => e.event === "download") < ev.findIndex((e) => e.event === "testcheck" && e.phase === "reference"), "the file was there before the reference worker started");
  assert.match(events(dir, "download")[0].summary, /for the test check's reference$/);
  assert.equal(w.log().length, 1); assert.equal(w.log()[0].rule, 0, "the reference worker was told the file is already there");
  assert.ok(!w.log()[0].cwd.startsWith(dir) && existsSync(join(w.log()[0].cwd, "lib/dl.js")), "the reference is outside the project and kept for the next round, with the file");
  assert.deepEqual(readdirSync(dir).sort(), top, "the test check wrote nothing into the project folder");
  assert.equal(existsSync(join(dir, DOWNLOADS)), false, "and recorded no hash: nothing is approved yet");
  assert.equal(existsSync(join(dir, "factory/plan.json")), false);

  // A fetch that fails stops the check before the reference worker starts.
  serve({ [URL_TGZ]: 503 });
  await f.factory("testcheck new", c);
  assert.equal(lastNote(f), `factory: the test check cannot start. could not fetch ${URL_TGZ} for lib/dl.js: HTTP 503. Nothing was written.`);
  assert.equal(w.log().length, 1);

  // Entering the plan stage: the starter is installed and the declared list is in the plan, to be approved with it.
  await f.factory("next", c);
  assert.match(f.sent.at(-1)!.text, /The `downloads` list the contract stage declared \(`factory\/draft\/downloads\.json`\) is already in plan\.json: keep it/);
  const pj = JSON.parse(readFileSync(join(dir, "factory/plan.json"), "utf8"));
  assert.deepEqual(pj.downloads, [{ url: URL_TGZ, to: "lib/dl.js", unpack: "package/build/lib.js" }]);
  assert.deepEqual(events(dir, "downloads-declared").map((e) => e.downloads), [1]);
});

test("#125 a declared download that cannot be fetched is a problem of the planning stage: tried once per list, again on Check again, and nothing is written", async () => {
  const GONE = "https://cdn.example/gone.js"; const OK = "https://cdn.example/lib.js";
  const draft = (url: string) => JSON.stringify([{ url, to: "vendor/lib.js" }]);
  const dir = project({ "factory/CONTRACT.md": CONTRACT, [DRAFT_DOWNLOADS]: draft(GONE),
    "factory/planning.json": JSON.stringify({ active: true, idea: "a page", stage: "contract", problems: [] }) });
  serve({ [GONE]: 404, [OK]: LIB });
  const f = await loadHarness(); const win = await openWindow(f, dir);
  const problems = () => win.state().planning.problems as string[];
  const WHY = `A declared download cannot be fetched: could not fetch ${GONE} for vendor/lib.js: HTTP 404. Nothing was written. Correct its "url" or "unpack" in ${DRAFT_DOWNLOADS} (the list of downloads). If the address is right and the network was not, Check again tries once more`;
  try {
    await f.emit("agent_settled", {}, win.ctx);   // pi finished a turn: the stage is checked
    assert.deepEqual(problems(), [WHY]);
    assert.deepEqual(web.calls, [GONE]);
    assert.deepEqual(events(dir, "download-failed").map((e) => [e.during, e.why]), [["planning", `could not fetch ${GONE} for vendor/lib.js: HTTP 404. Nothing was written.`]]);
    assert.match(f.sent.at(-1)!.text, /Fix these, then stop:\n- A declared download cannot be fetched: could not fetch https:\/\/cdn\.example\/gone\.js/, "pi is asked to correct it, as with any problem of a stage");
    // The same list is not fetched again by a later check; the person's Check again tries it once more.
    await f.emit("agent_settled", {}, win.ctx);
    assert.deepEqual(web.calls, [GONE]);
    await win.msg({ type: "stage-check" });
    assert.deepEqual([web.calls, problems(), win.pushed().at(-1).done], [[GONE, GONE], [WHY], true]);
    // The address answers now (the network was down): Check again finds it, and a list that was fetched is not fetched again.
    web.pages[GONE] = LIB;
    await win.msg({ type: "stage-check" });
    assert.deepEqual([web.calls, problems()], [[GONE, GONE, GONE], []]);
    await win.msg({ type: "stage-check" });
    assert.equal(web.calls.length, 3);
    // A corrected list is tried once.
    write(dir, { [DRAFT_DOWNLOADS]: draft(OK) });
    await f.emit("agent_settled", {}, win.ctx); await f.emit("agent_settled", {}, win.ctx);
    assert.deepEqual([web.calls.slice(3), problems()], [[OK], []]);
    assert.match(events(dir, "downloads-checked").at(-1).summary, /^vendor\/lib\.js: fetched as a check, nothing was put into the project$/);
    assert.deepEqual([existsSync(join(dir, "vendor")), existsSync(join(dir, DOWNLOADS))], [false, false], "the project got no file and no record");
  } finally { win.close(); }
});

test("#125 a plan's download that changed since it was recorded is found when a rework of the plan is checked", async () => {
  const URL_JS = "https://cdn.example/lib.js";
  const dir = makeProject(plan({ downloads: [{ url: URL_JS, to: "vendor/lib.js" }] }), {
    [DOWNLOADS]: JSON.stringify([{ to: "vendor/lib.js", url: URL_JS, sha256: HASH, bytes: LIB.length, at: "2026-01-01T00:00:00.000Z" }]),
    "factory/planning.json": JSON.stringify({ active: true, idea: "a page", stage: "plan", problems: [], rework: { milestone: "M1" } }) });
  serve({ [URL_JS]: "export const lib = 'something else';\n" });
  const f = await loadHarness(); const c = f.ctx(dir);
  await f.emit("session_start", { reason: "startup" }, c);
  await f.emit("agent_settled", {}, c);
  const problems = JSON.parse(readFileSync(join(dir, "factory/planning.json"), "utf8")).problems as string[];
  assert.match(problems.at(-1)!, new RegExp(`^A declared download cannot be fetched: vendor/lib\\.js: the file at ${URL_JS.replace(/[.]/g, "\\.")} changed since it was first fetched \\(sha256 then ${HASH}, now [0-9a-f]{64}\\)\\. .* in factory/plan\\.json \\(the list of downloads\\)`));
  assert.deepEqual(web.calls, [URL_JS]);
});
