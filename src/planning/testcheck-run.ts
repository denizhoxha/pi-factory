/**
 * The test check during planning (issue #149, split out of index.ts; #120): a reference worker builds the product outside
 * the project, and the acceptance tests are run against it and against mutants of it, to measure how much a wrong product
 * gets past them. Also the quick look that is the price of skipping it, and the person accepting a rate. The reference is
 * kept for the harness alone. What it needs comes in as a TestcheckRunHost.
 */
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { type Mutant, type SlowPass, type TestcheckAccepted, type V8Report, acceptRefusal, acceptedLine, allProven, changedCodeLines, sinceRestart, htmlFiles, isSlow, listMutants, listStructureMutants, noPlantInChange, quickFindings, type GreenTests, mutationLanguage, runFile, syntaxLimit, syntaxCheck, noPlantWhy, reachedLines, sourceFiles, stagePrompt, testFiles, testList, testcheckNote, testcheckSettings, unreachedCode } from "./planning.ts";
import { referenceTooBig } from "../plan/sizing.ts";
import { declaredDownloads } from "../plan/downloads.ts";
import { readEvents } from "../view/ui.ts";
import { tmpdir } from "node:os";
import { userHome } from "../flow/userconfig.ts";
import { osUser } from "../flow/signoff.ts";
import { type Exec, changeSupportFiles, readTests, runTest, takesTest } from "../project/brownfield.ts";
import { type Rec } from "../view/build.ts";
import type { End, Meta, Plan, Planning } from "../index.ts";

/** What this part of the run reads, changes and calls in the harness. */
export type TestcheckRunHost = {
  checking: number;
  modelArg: string;
  readonly plan: Plan | null;
  readonly planning: Planning | null;
  readonly root: string;
  readonly working: boolean;
  READ_ONLY: boolean;
  SPAWNED: boolean;
  WORKER_FILES: string[] | null;
  abs: (p: string) => string;
  forgetSession: (rec: Rec) => void;
  hashFile: (p: string) => string;
  log: (event: string, data?: Record<string, unknown>) => void;
  nextStage: (ctx: any, skip?: boolean) => Promise<any>;
  placeDownloads: (dir: string) => Promise<string>;
  pushState: (extra?: Record<string, unknown>) => void;
  refreshProblems: (again?: boolean) => Promise<void>;
  runPi: (prompt: string, env: Record<string, string>, label: string, timeoutMin: number, cwd?: string, meta?: Meta) => Promise<{ code: number; text: string; tokensOut: number; turns: number; ms: number; rec: Rec; end: End; why: string; }>;
  savePlanning: () => void;
  settings: () => { models?: Record<string, string>; flow?: string; testcheck?: unknown; };
  shell: Exec;
  tail: (s: string, n?: number) => string;
  tcStamp: () => { at: number; changed: number; file: string; } | null;
};

export function makeTestcheckRun(h: TestcheckRunHost) {
  const { READ_ONLY, SPAWNED, WORKER_FILES, abs, forgetSession, hashFile, log, nextStage, placeDownloads, pushState, refreshProblems, runPi, savePlanning, settings, shell, tail, tcStamp } = h;
  /** The price of skipping the full test check: one read-only look for tests that no correct product could pass. Cached until the tests or the contract change. */
  async function runQuick(ctx: any) {
    if (!h.planning?.active) return null;
    if (h.planning.quick?.state === "running") return null;
    const files = [...testFiles(h.root), "factory/CONTRACT.md"].filter((f) => existsSync(abs(f)));
    const hash = createHash("sha256").update(files.map((f) => hashFile(f)).join()).digest("hex");
    if (h.planning.quick?.state === "done" && h.planning.quick.hash === hash) return h.planning.quick;
    // What code measured comes first (#258): tests that passed on the reference, unchanged since, can be passed. No model is asked.
    const green: GreenTests | undefined = h.planning.testcheck?.green; const now = greenNow(testFiles(h.root).filter((f) => existsSync(abs(f))));
    if (allProven(green, now)) {
      h.planning.quick = { state: "done", hash, findings: [], by: "reference", tokensOut: 0, seconds: 0 };
      log("quickcheck", { ok: true, findings: 0, by: "reference", tests: Object.keys(now.files).length }); savePlanning();
      return h.planning.quick;
    }
    h.planning.quick = { state: "running" }; h.checking++; savePlanning(); log("quickcheck", { phase: "start" });
    h.modelArg = ctx.model?.provider && ctx.model?.id ? `${ctx.model.provider}/${ctx.model.id}` : "";
    const r = await runPi(stagePrompt("testsanity.md", { tests: testList(h.root) }, h.root), { PI_FACTORY_READONLY: "1" }, "quick test check", 8, h.root, { role: "testsanity", stage: "triage" }).finally(() => { h.checking--; });
    const lines = String(r.text || "").split("\n").map((l) => l.replace(/^[\s>*`-]+/, "").replace(/[*`]+/g, "").trim());
    const said = lines.filter((l) => /^CANNOT-PASS:/i.test(l)).map((l) => l.replace(/^CANNOT-PASS:\s*/i, "").slice(0, 400));
    const clear = said.length > 0 || lines.some((l) => /^NONE\.?$/i.test(l));
    if (!h.planning) return null;
    // A finding about a test that passed on the reference is wrong, whoever wrote it: it is dropped, with the reason on the record.
    const { stand: findings, dropped } = quickFindings(said, green, now);
    for (const d of dropped) log("quickcheck-overruled", { finding: d.finding, why: d.why });
    h.planning.quick = clear ? { state: "done", hash, findings, ...(dropped.length ? { dropped } : {}), tokensOut: r.tokensOut, seconds: Math.round(r.ms / 1000) }
      : { state: "failed", findings: [r.end === "model-error" ? `The quick check did not run: ${r.why}. Repeat it when the model answers.` : "The quick check gave no clear answer. Skip again to repeat it, or run the full check."], tokensOut: r.tokensOut, seconds: Math.round(r.ms / 1000) };
    log("quickcheck", { ok: clear && !findings.length, findings: findings.length, ...(dropped.length ? { dropped: dropped.length } : {}), tokensOut: r.tokensOut, seconds: h.planning.quick.seconds }); savePlanning();
    return h.planning.quick;
  }
  /** The hashes of the test files and of the support files they run with, as the project has them now. */
  const greenNow = (files: string[], dir = h.root): GreenTests => {
    const sum = (f: string) => createHash("sha256").update(readFileSync(join(dir, f))).digest("hex");
    return { files: Object.fromEntries(files.map((f) => [f, sum(f)])), support: createHash("sha256").update(changeSupportFiles(h.root).filter((f) => existsSync(join(dir, f))).map((f) => `${f}:${sum(f)}`).join()).digest("hex") };
  };
  // ---------- the reference of the test check, kept between rounds (#120) ----------
  type RefMeta = { contract: string; round: number; at: number; verdict: string; reach: "coverage" | "all" | "changed"; mutants: Mutant[]; slowMutants: Mutant[]; skipped: string[]; /** A change: the lines of code the reference wrote, per file. */ changed?: Record<string, number[]>; planted?: "structure" };
  /** Where this project's reference is kept: in the person's settings folder, under a hash of the project's path. Never in the project. */
  const refHome = () => join(userHome(), "refs", createHash("sha256").update(h.root).digest("hex").slice(0, 16));
  const refMeta = (): RefMeta | null => { try { return JSON.parse(readFileSync(join(refHome(), "meta.json"), "utf8")); } catch { return null; } };
  const dropReference = () => rmSync(refHome(), { recursive: true, force: true });
  /**
   * Write a file of the reference, and drop Python's cached bytecode of it: a planted bug of the same size, written in the
   * same second, would otherwise run the old code from __pycache__, and every such bug would look missed.
   */
  const writeSource = (dir: string, file: string, text: string) => {
    writeFileSync(join(dir, file), text);
    if (!file.endsWith(".py")) return;
    const cache = join(dir, file, "..", "__pycache__"); const stem = file.split("/").pop()!.slice(0, -3) + ".";
    for (const n of existsSync(cache) ? readdirSync(cache) : []) if (n.startsWith(stem) && n.endsWith(".pyc")) rmSync(join(cache, n), { force: true });
  };
  const SLOW_TEST_MS = 180_000, SLOW_PASS_MS = 600_000;
  /**
   * Which lines of the reference the fast tests run (#120): each fast test file runs once more with Node's own coverage
   * (NODE_V8_COVERAGE, which child processes inherit). A small preload writes the coverage every 250 ms, so a server a
   * test starts and then kills is counted too. Code that runs in a browser, or in a child started without the
   * environment, is not seen: it counts as not reached.
   */
  async function fastReach(tmp: string, files: string[], src: string[]): Promise<Record<string, number[]>> {
    const dir = mkdtempSync(join(tmpdir(), "pi-factory-cov-")); const out = join(dir, "out"); const pre = join(dir, "flush.cjs");
    writeFileSync(pre, 'const v8 = require("node:v8");\nsetInterval(() => { try { v8.takeCoverage(); } catch { /* coverage is off */ } }, 250).unref();\n');
    try {
      for (const f of files) await shell(`NODE_V8_COVERAGE='${out}' NODE_OPTIONS="$NODE_OPTIONS --require \\"${pre}\\"" node '${f}'`, tmp, 120_000);
      const real = realpathSync(tmp); const prefix = pathToFileURL(real).href + "/"; const reports: V8Report[] = [];
      for (const n of existsSync(out) ? readdirSync(out) : []) {
        // Only the reference's own scripts are kept: a report also names Node's modules and the test files.
        try { const rep: V8Report = JSON.parse(readFileSync(join(out, n), "utf8")); reports.push({ result: (rep.result || []).filter((x) => String(x.url).startsWith(prefix)) }); } catch { /* a report cut off by a kill */ }
      }
      return reachedLines(real, src, reports);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  /** The reference worker ended without writing anything (#180): say how it ended, judge no test, and drop that reference. */
  async function notBuilt(ctx: any, res: any, r: { text: string; why: string; end: End }, round: number, required: number, p: Planning) {
    const said = (r.why || tail(String(r.text || "").trim(), 3) || `it ended (${r.end}) with no answer`).slice(0, 400);
    Object.assign(res, { notBuilt: said, rate: 0, ok: false, at: Date.now() });
    dropReference(); h.checking--; p.testcheck = res;
    if (h.planning !== p) { log("testcheck", { phase: "dropped", round, why: "planning was started over while it ran" }); return; }
    log("testcheck", { ok: false, rate: 0, mutants: 0, failing: 0, tokensOut: res.tokensOut, round, required, reference: "new", notBuilt: said, ...(res.tooBig ? { tooBig: res.tooBig } : {}) });
    savePlanning(); await refreshProblems();
    const note = testcheckNote(h.planning?.mode || "new", null, res); ctx.ui.notify(note.text, note.level);
  }
  /**
   * Test the tests without trusting anyone: a fresh worker builds a reference outside the project, then mechanical mutants
   * must make the tests fail. The bugs that count are planted in lines the fast tests run; the slow tests get a few of
   * their own, in the other lines, and those do not change the result (#120). The reference of a round is kept for the
   * next rounds while the contract is the same: then only the tests run again, on the same bugs, so the rates compare.
   */
  async function runTestcheck(ctx: any, opts: { fresh?: boolean; slow?: boolean } = {}) {
    if (!h.planning?.active) return ctx.ui.notify("factory: no planning in progress: the test check is a stage of planning (start with /factory new <idea>)", "warning");
    if (h.working) return ctx.ui.notify("factory: the test check needs an idle planning session: wait until pi has finished its turn", "warning");
    if (h.planning.mode === "change") return runChangeTestcheck(ctx, opts);
    // Start over during the check replaces planning (#179): what this round finds then belongs to no planning, and is not saved.
    const p = h.planning; const save = () => { if (h.planning === p) savePlanning(); };
    const files = testFiles(h.root).filter((f) => !isSlow(h.root, f)); const slowFiles = testFiles(h.root).filter((f) => isSlow(h.root, f));
    const cfg = testcheckSettings(settings().testcheck);
    if (cfg.faults.length) ctx.ui.notify(`factory: factory/settings.json:\n- ${cfg.faults.join("\n- ")}`, "warning");
    const contract = existsSync(abs("factory/CONTRACT.md")) ? hashFile("factory/CONTRACT.md") : "";
    const round = sinceRestart(readEvents(h.root)).filter((e) => e.event === "testcheck" && e.ok !== undefined).length + 1;
    // A kept reference is used again while the contract is the same. One that pi left in the middle of a planted bug is not.
    const tmp = join(refHome(), "ref"); const planting = join(refHome(), "planting");
    let kept = opts.fresh ? null : refMeta();
    if (kept && (kept.contract !== contract || !existsSync(tmp) || existsSync(planting))) kept = null;
    if (kept) { rmSync(join(tmp, "factory/acceptance"), { recursive: true, force: true }); if (existsSync(abs("factory/acceptance"))) cpSync(abs("factory/acceptance"), join(tmp, "factory/acceptance"), { recursive: true }); if (existsSync(abs("factory/tests.json"))) cpSync(abs("factory/tests.json"), join(tmp, "factory/tests.json")); }
    else {
      dropReference(); mkdirSync(tmp, { recursive: true });
      cpSync(abs("factory"), join(tmp, "factory"), { recursive: true });
      for (const f of ["plan.json", "approvals.json", "planning.json", "progress.jsonl"]) rmSync(join(tmp, "factory", f), { force: true });
    }
    // A test that factory/tests.json lists outside factory/ (Java's src/test/java) is part of the reference too (#134).
    for (const f of [...testFiles(h.root), ...changeSupportFiles(h.root)].filter((x) => !x.startsWith("factory/") && existsSync(abs(x)))) { mkdirSync(dirname(join(tmp, f)), { recursive: true }); cpSync(abs(f), join(tmp, f)); }
    // The reference needs the files the plan's downloads name, as the build will have them. A kept reference has them already; one declared since is added.
    const noFile = await placeDownloads(tmp);
    if (noFile) { if (!kept) dropReference(); return ctx.ui.notify(`factory: the test check cannot start. ${noFile}`, "error"); }
    const given = declaredDownloads(h.plan, h.root).map((d) => d.to);
    const before = files.map((f) => createHash("sha256").update(readFileSync(join(tmp, f))).digest("hex")).join();
    const ownFiles = () => [...sourceFiles(tmp), ...htmlFiles(tmp)].filter((f) => !given.includes(f));
    const tcStart = Date.now(); const tcLimit = h.plan?.budget?.minutes ?? 20; h.checking++;
    const res: any = { tokensOut: 0, minutes: 0, verdict: kept?.verdict || "", failing: [], survivors: [], mutants: 0, killed: 0, round, required: cfg.required, acceptFloor: cfg.acceptFloor, reference: { kept: !!kept, round: kept ? kept.round : round } };
    if (!kept) {
      p.testcheck = { state: "building a reference", startedAt: tcStart, limitMin: tcLimit }; save(); log("testcheck", { phase: "reference" });
      h.modelArg = ctx.model?.provider && ctx.model?.id ? `${ctx.model.provider}/${ctx.model.id}` : "";
      const r = await runPi(stagePrompt("reference.md", { downloads: given.length ? `- These third-party files are already in the folder: ${given.join(", ")}. Use them as they are: do not fetch, rewrite or replace them.` : "" }, h.root), { PI_FACTORY_REFERENCE: "1" }, "reference", tcLimit, tmp);
      forgetSession(r.rec);
      // No reference, no check (#119): the tests are not run on an empty folder and blamed for failing there.
      if (r.end === "model-error") {
        dropReference(); h.checking--; if (h.planning) { p.testcheck = undefined; save(); } log("testcheck", { phase: "model-error", why: r.why });
        return ctx.ui.notify(`factory: the test check did not run: ${r.why}. No test was judged. Run it again when the model answers`, "warning");
      }
      Object.assign(res, { tokensOut: r.tokensOut, minutes: Math.round(r.ms / 6000) / 10, verdict: tail(r.text.trim(), 14).slice(0, 2000) });
      // #199, point 7: a reference that was stopped at a limit is the early warning that the work is too big for one session.
      const big = referenceTooBig(r); if (big) { res.tooBig = big; log("testcheck", { phase: "too-big", why: big, round }); }
      if (before !== files.map((f) => createHash("sha256").update(readFileSync(join(tmp, f))).digest("hex")).join()) res.failing.push("The reference worker changed the tests");
      // #180: a reference that wrote no file of its own is no product: the tests are not judged on it, and the skip stays open.
      else if (!ownFiles().length) return notBuilt(ctx, res, r, round, cfg.required, p!);
    } else log("testcheck", { phase: "same-reference", round: kept.round });
    p.testcheck = { state: "running the tests on the reference", startedAt: tcStart, done: 0, total: files.length, kept: !!kept }; save();
    for (const f of files) { const t = await shell(runFile(f, tmp), tmp, 120_000); p.testcheck.done++; pushState(); if (t.code !== 0) res.failing.push(`${f}: ${(t.out.split("\n").filter((l) => /^\s*(FAIL|not ok|✗)/.test(l)).slice(0, 3).join(" | ") || tail(t.out.trim(), 2)).slice(0, 400)}`); }
    let meta: RefMeta | null = kept;
    // Every fast test passed on the reference: that is the proof that a product can pass them as they are (#258).
    if (!res.failing.length && !slowFiles.length) res.green = greenNow(files, tmp);
    if (!res.failing.length) {
      // Listing is the harness's own code: say so first, and let the window draw it before the work starts (#112).
      p.testcheck = { state: "listing the bugs to plant", startedAt: tcStart, kept: !!kept }; save(); pushState(); await new Promise((r) => setImmediate(r));
      const src = sourceFiles(tmp).filter((f) => !given.includes(f));   // a download is other people's code: no bug is planted in it
      // Node's coverage sees no Python (#134): a product with .py code gets bugs in every line, as when the coverage saw nothing.
      const reached = src.some((f) => mutationLanguage(f) !== "js") ? {} : await fastReach(tmp, files, src);
      if (!meta) {
        // No file seen running (the tests start the product without the environment, or only read it): every line is a candidate, as before #120.
        const reach = Object.keys(reached).length ? "coverage" as const : "all" as const; const skipped: string[] = [];
        meta = { contract, round, at: Date.now(), verdict: res.verdict, reach, skipped,
          mutants: listMutants(tmp, src, 24, 1, skipped, reach === "coverage" ? { lines: reached } : undefined),
          slowMutants: reach === "coverage" ? listMutants(tmp, src, 24, 1, [], { lines: reached, outside: true }) : [] };
      }
      res.reach = meta.reach; if (meta.reach === "coverage") res.unreached = unreachedCode(tmp, src, reached);
      if (meta.skipped.length) { res.skipped = meta.skipped; log("testcheck", { phase: "mutants", skipped: meta.skipped }); }
      const mus = meta.mutants;
      /** One planted bug: true when a test fails with it, false when none does, null when the changed file no longer parses. */
      const plant = async (mu: Mutant, tests: string[], limit: number): Promise<boolean | null> => {
        const path = join(tmp, mu.file); const original = readFileSync(path, "utf8"); const lines = original.split("\n"); lines[mu.line - 1] = mu.after;
        writeFileSync(planting, mu.file); writeSource(tmp, mu.file, lines.join("\n")); let caught: boolean | null = null;
        if ((await shell(syntaxCheck(mu.file), tmp, syntaxLimit(mu.file))).code === 0) {
          caught = false;
          for (const f of tests) { if ((await shell(runFile(f, tmp), tmp, limit)).code !== 0) { caught = true; break; } }
        }
        writeSource(tmp, mu.file, original); rmSync(planting, { force: true });
        return caught;
      };
      const where = (mu: Mutant) => `${mu.file}:${mu.line} ${mu.name} — ${mu.before.slice(0, 90)}`;
      p.testcheck = { state: "running mutants", startedAt: tcStart, done: 0, total: mus.length, killed: 0, kept: !!kept }; save();
      for (const mu of mus) {
        const caught = await plant(mu, files, 60_000);
        if (caught !== null) { res.mutants++; if (caught) res.killed++; else res.survivors.push(where(mu)); }
        p.testcheck.done++; p.testcheck.killed = res.killed; pushState();
      }
      // The slow pass (#120): a few bugs in the lines no fast test runs, and the slow tests to catch them. It has its own
      // time limits and is told apart in the result; the required rate is measured on the fast round alone.
      const slowMus = meta.slowMutants.slice(0, cfg.slowBugs);
      if (slowFiles.length && slowMus.length && opts.slow !== false) {
        const slow: SlowPass = { tests: slowFiles.length, mutants: 0, killed: 0, survivors: [] }; const t0 = Date.now();
        p.testcheck = { state: "running the slow tests", startedAt: tcStart, done: 0, total: slowMus.length, killed: 0, kept: !!kept }; save();
        const bad: string[] = []; for (const f of slowFiles) if ((await shell(runFile(f, tmp), tmp, SLOW_TEST_MS)).code !== 0) bad.push(f);
        if (bad.length) slow.note = `not run, because ${bad.join(", ")} did not pass on the reference`;
        else for (const mu of slowMus) {
          if (Date.now() - t0 > SLOW_PASS_MS) { slow.note = `stopped after ${slow.mutants} of ${slowMus.length} bugs, at the limit of ${SLOW_PASS_MS / 60_000} minutes`; break; }
          const caught = await plant(mu, [...files, ...slowFiles], SLOW_TEST_MS);
          if (caught !== null) { slow.mutants++; if (caught) slow.killed++; else slow.survivors.push(where(mu)); }
          p.testcheck.done++; p.testcheck.killed = slow.killed; pushState();
        }
        res.slow = slow;
      }
    }
    // The reference stays for the next round when it passed every test in the round that built it; the builder never sees it.
    if (!kept && (res.failing.length || !meta)) dropReference(); else if (!kept) writeFileSync(join(refHome(), "meta.json"), JSON.stringify(meta));
    res.rate = res.mutants ? Math.round((100 * res.killed) / res.mutants) : 0;
    // Nothing could be planted (#126): say why, from what the reference is made of. The same check again would say the same.
    if (!res.failing.length && !res.mutants) res.noPlant = noPlantWhy({ own: sourceFiles(tmp).filter((f) => !given.includes(f)).length, html: htmlFiles(tmp), fetched: given });
    res.ok = !res.failing.length && res.mutants > 0 && res.rate >= cfg.required; res.at = Date.now();
    h.checking--; p.testcheck = res;
    if (h.planning !== p) { log("testcheck", { phase: "dropped", round, why: "planning was started over while it ran" }); return; }
    log("testcheck", { ok: res.ok, rate: res.rate, mutants: res.mutants, failing: res.failing.length, tokensOut: res.tokensOut, round, required: cfg.required, reference: kept ? "same" : "new", refRound: res.reference.round,
      ...(res.slow ? { slow: { mutants: res.slow.mutants, killed: res.slow.killed, note: res.slow.note } } : {}), ...(res.unreached ? { unreached: res.unreached.length } : {}), ...(res.noPlant ? { noPlant: res.noPlant } : {}) });
    save(); await refreshProblems();
    const note = testcheckNote(h.planning?.mode || "new", null, res); ctx.ui.notify(note.text, note.level);
  }
  /**
   * The full test check for a change (#134, for #189): a reference worker makes the change in a copy of the project at
   * HEAD, every test of factory/tests.json must pass on it with the project's own runner, and bugs are planted only in the
   * lines the reference changed or added. The rest is as for a new product: the rate, the kept reference, accept and skip.
   */
  async function runChangeTestcheck(ctx: any, opts: { fresh?: boolean } = {}) {
    const p = h.planning!; const save = () => { if (h.planning === p) savePlanning(); }; const spec = readTests(h.root);
    if (!spec || !takesTest(spec.run) || !spec.acceptance.length) return ctx.ui.notify("factory: the test check needs factory/tests.json with a \"run\" command that holds {file} (or {module}) and the acceptance tests it runs", "warning");
    const tests = [...new Set([...spec.acceptance, ...spec.characterisation])].filter((f) => existsSync(abs(f)));
    const cfg = testcheckSettings(settings().testcheck);
    if (cfg.faults.length) ctx.ui.notify(`factory: factory/settings.json:\n- ${cfg.faults.join("\n- ")}`, "warning");
    const contract = existsSync(abs("factory/CONTRACT.md")) ? hashFile("factory/CONTRACT.md") : "";
    const round = sinceRestart(readEvents(h.root)).filter((e) => e.event === "testcheck" && e.ok !== undefined).length + 1;
    const tmp = join(refHome(), "ref"); const planting = join(refHome(), "planting");
    let kept = opts.fresh ? null : refMeta();
    if (kept && (kept.contract !== contract || !existsSync(tmp) || existsSync(planting))) kept = null;
    const q = (f: string) => `'${f.replace(/'/g, "'\\''")}'`;
    // The tests as the project has them now: into a kept reference again, or with the copy of the project.
    const copyTests = async () => { const r = await shell(`tar -cf - ${[...tests, ...spec.support.filter((f) => existsSync(abs(f)))].map(q).join(" ")} | tar -xf - -C ${q(tmp)}`, h.root, 120_000); return r.code === 0 ? "" : r.out; };
    if (!kept) {
      dropReference(); mkdirSync(tmp, { recursive: true });
      // The project at HEAD as the working tree has it (a change starts clean, so that is HEAD), with factory/, tools/ and the tests.
      const extra = ["factory", "tools"].filter((d) => existsSync(abs(d))).map(q).join(" ");
      const copied = await shell(`git ls-files -z | tar --null -T - -cf - | tar -xf - -C ${q(tmp)}${extra ? ` && tar -cf - ${extra} | tar -xf - -C ${q(tmp)}` : ""}`, h.root, 600_000);
      const tested = copied.code === 0 ? await copyTests() : copied.out;
      for (const f of ["plan.json", "approvals.json", "planning.json", "progress.jsonl"]) rmSync(join(tmp, "factory", f), { force: true });
      // A history of one commit, so what the reference changed is a diff against it.
      const based = tested ? null : await shell("git init -q && git add -A && git -c user.name=pi-factory -c user.email=pi-factory@localhost commit -qm base --no-verify", tmp, 600_000);
      if (tested || based?.code) { dropReference(); return ctx.ui.notify(`factory: the test check cannot start: the copy of the project failed. ${tail(String(tested || based?.out || ""), 4)}`, "error"); }
    } else { const no = await copyTests(); if (no) return ctx.ui.notify(`factory: the test check cannot start: ${tail(no, 4)}`, "error"); }
    const noFile = await placeDownloads(tmp);
    if (noFile) { if (!kept) dropReference(); return ctx.ui.notify(`factory: the test check cannot start. ${noFile}`, "error"); }
    const given = declaredDownloads(h.plan, h.root).map((d) => d.to);
    const sums = () => tests.map((f) => createHash("sha256").update(readFileSync(join(tmp, f))).digest("hex")).join();
    const before = sums();
    const tcStart = Date.now(); const tcLimit = h.plan?.budget?.minutes ?? 30; h.checking++;
    const res: any = { tokensOut: 0, minutes: 0, verdict: kept?.verdict || "", failing: [], survivors: [], mutants: 0, killed: 0, round, required: cfg.required, acceptFloor: cfg.acceptFloor, reference: { kept: !!kept, round: kept ? kept.round : round } };
    if (!kept) {
      p.testcheck = { state: "building a reference", startedAt: tcStart, limitMin: tcLimit }; save(); log("testcheck", { phase: "reference" });
      h.modelArg = ctx.model?.provider && ctx.model?.id ? `${ctx.model.provider}/${ctx.model.id}` : "";
      const r = await runPi(stagePrompt("reference-change.md", { tests: tests.map((f) => `- ${f}`).join("\n"), run: spec.run,
        downloads: given.length ? `- These third-party files are already in the folder: ${given.join(", ")}. Use them as they are: do not fetch, rewrite or replace them.` : "" }, h.root), { PI_FACTORY_REFERENCE: "1" }, "reference", tcLimit, tmp);
      forgetSession(r.rec);
      if (r.end === "model-error") {
        dropReference(); h.checking--; p.testcheck = undefined; save(); log("testcheck", { phase: "model-error", why: r.why });
        return ctx.ui.notify(`factory: the test check did not run: ${r.why}. No test was judged. Run it again when the model answers`, "warning");
      }
      Object.assign(res, { tokensOut: r.tokensOut, minutes: Math.round(r.ms / 6000) / 10, verdict: tail(r.text.trim(), 14).slice(0, 2000) });
      // #199, point 7: a reference that was stopped at a limit is the early warning that the work is too big for one session.
      const big = referenceTooBig(r); if (big) { res.tooBig = big; log("testcheck", { phase: "too-big", why: big, round }); }
      if (before !== sums()) res.failing.push("The reference worker changed the tests");
      else if (!(await shell("git status --porcelain=v1 -uall", tmp, 120_000)).out.split("\n").some((l) => l.length > 3 && !/^(factory|tools)\//.test(l.slice(3)))) return notBuilt(ctx, res, r, round, cfg.required, p!);
    } else log("testcheck", { phase: "same-reference", round: kept.round });
    const TEST_MS = 300_000;
    p.testcheck = { state: "running the tests on the reference", startedAt: tcStart, done: 0, total: tests.length, kept: !!kept }; save();
    for (const f of tests) { const t = await shell(runTest(spec, f), tmp, TEST_MS); p.testcheck.done++; pushState(); if (t.code !== 0) res.failing.push(`${f}: ${(t.out.split("\n").filter((l) => /^\s*(FAIL|not ok|✗|E\s|ERROR)/.test(l)).slice(0, 3).join(" | ") || tail(t.out.trim(), 2)).slice(0, 400)}`); }
    let meta: RefMeta | null = kept;
    // Every test passed on the reference: that is the proof that a product can pass them as they are (#258).
    if (!res.failing.length) res.green = greenNow(tests, tmp);
    if (!res.failing.length) {
      p.testcheck = { state: "listing the bugs to plant", startedAt: tcStart, kept: !!kept }; save(); pushState(); await new Promise((r) => setImmediate(r));
      if (!meta) {
        const diff = await shell("git add -A && git diff --cached -U0 --no-color --no-renames --no-ext-diff", tmp, 300_000);
        const changed = changedCodeLines(diff.out, [...tests, ...given]); const skipped: string[] = [];
        let mutants = listMutants(tmp, Object.keys(changed), 24, 1, skipped, { lines: changed }); let planted: "structure" | undefined;
        // #258: lines without one of the small patterns still hold statements, loops and conditions: bugs of that shape are planted then.
        if (!mutants.length) { mutants = listStructureMutants(tmp, Object.keys(changed), 24, 1, [], { lines: changed }); if (mutants.length) planted = "structure"; }
        meta = { contract, round, at: Date.now(), verdict: res.verdict, reach: "changed", skipped, mutants, slowMutants: [], changed, ...(planted ? { planted } : {}) };
      }
      res.reach = meta.reach; if (meta.planted) res.planted = meta.planted;
      if (meta.skipped.length) { res.skipped = meta.skipped; log("testcheck", { phase: "mutants", skipped: meta.skipped }); }
      const py = (await shell("command -v python3", tmp, 10_000)).code === 0;
      const parses = async (file: string) => (mutationLanguage(file) === "py" && !py) || (await shell(syntaxCheck(file), tmp, syntaxLimit(file))).code === 0;
      const where = (mu: Mutant) => `${mu.file}:${mu.line} ${mu.name} — ${mu.before.slice(0, 90)}`;
      p.testcheck = { state: "running mutants", startedAt: tcStart, done: 0, total: meta.mutants.length, killed: 0, kept: !!kept }; save();
      for (const mu of meta.mutants) {
        const path = join(tmp, mu.file); const original = readFileSync(path, "utf8"); const lines = original.split("\n"); lines[mu.line - 1] = mu.after;
        writeFileSync(planting, mu.file); writeSource(tmp, mu.file, lines.join("\n")); let caught: boolean | null = null;
        if (await parses(mu.file)) { caught = false; for (const f of tests) if ((await shell(runTest(spec, f), tmp, TEST_MS)).code !== 0) { caught = true; break; } }
        writeSource(tmp, mu.file, original); rmSync(planting, { force: true });
        if (caught !== null) { res.mutants++; if (caught) res.killed++; else res.survivors.push(where(mu)); }
        p.testcheck.done++; p.testcheck.killed = res.killed; pushState();
      }
    }
    if (!kept && (res.failing.length || !meta)) dropReference(); else if (!kept) writeFileSync(join(refHome(), "meta.json"), JSON.stringify(meta));
    res.rate = res.mutants ? Math.round((100 * res.killed) / res.mutants) : 0;
    if (!res.failing.length && !res.mutants) res.noPlant = noPlantInChange(meta?.changed || {});
    res.ok = !res.failing.length && res.mutants > 0 && res.rate >= cfg.required; res.at = Date.now();
    h.checking--; p.testcheck = res;
    if (h.planning !== p) { log("testcheck", { phase: "dropped", round, why: "planning was started over while it ran" }); return; }
    log("testcheck", { ok: res.ok, rate: res.rate, mutants: res.mutants, failing: res.failing.length, tokensOut: res.tokensOut, round, required: cfg.required, reference: kept ? "same" : "new", refRound: res.reference.round, reach: "changed", ...(res.planted ? { planted: res.planted } : {}), ...(res.noPlant ? { noPlant: res.noPlant } : {}) });
    save(); await refreshProblems();
    const note = testcheckNote("change", null, res); ctx.ui.notify(note.text, note.level);
  }
  /**
   * A person accepts the rate the last round reached and goes on (#121). Like an approval or a sign-off it needs a person
   * at the keyboard: no tool reaches this, and `pi -p` and the sessions the factory starts are refused. It is recorded
   * in the log and in planning.json, and the approval carries it. Returns why not, or "".
   */
  async function acceptTestcheck(ctx: any, note: string, terminal = false, by = "human"): Promise<string> {
    const say = (no: string) => { ctx.ui.notify(`factory: the test check result is not accepted: ${no}`, "warning"); return no; };
    // Autopilot (#190) decides in the person's place: it needs no keyboard, and the record says it was autopilot, not a person.
    if ((!ctx.hasUI && by === "human") || SPAWNED || WORKER_FILES || READ_ONLY) return say("a person accepts it at the keyboard (interactive pi, or the window). It cannot be done with pi -p, or by a session the factory started");
    if (!h.planning?.active || h.planning.stage !== "testcheck") return say("there is no test check with planted bugs to accept at this stage");
    if (h.working) return say("wait until pi has finished its turn");
    const tc = h.planning.testcheck; const cfg = testcheckSettings(settings().testcheck);
    const st = tcStamp(); const no = acceptRefusal(tc, cfg.acceptFloor) || (st && st.at && st.changed > st.at + 2000 ? `${st.file} changed after the last round, so its rate is out of date. Run /factory testcheck again` : "");
    if (no) return say(no);
    const slow: SlowPass | undefined = tc.slow;
    if (terminal && !(await ctx.ui.confirm(`Accept ${tc.rate}% and go on?`, [`The tests caught ${tc.killed} of ${tc.mutants} planted bugs (${tc.rate}%; ${cfg.required}% needed).`, "No test noticed these:", ...tc.survivors.map((x: string) => `- ${x}`),
      ...(slow?.survivors.length ? ["In code only the slow tests reach:", ...slow.survivors.map((x) => `- ${x}`)] : []), note ? `note: ${note}` : ""].filter(Boolean).join("\n")))) return say("you did not confirm");
    const acc: TestcheckAccepted = { rate: tc.rate, mutants: tc.mutants, killed: tc.killed, survivors: tc.survivors, ...(slow ? { slow } : {}), round: tc.round || 0, note: note.trim().slice(0, 4000), user: by === "human" ? osUser() : by, at: new Date().toISOString() };
    h.planning.testcheck = { ...tc, accepted: acc }; savePlanning();
    log("testcheck-accepted", { rate: acc.rate, mutants: acc.mutants, survivors: acc.survivors, ...(slow ? { slowSurvivors: slow.survivors } : {}), round: acc.round, note: acc.note || undefined, user: acc.user, by });
    ctx.ui.notify(`factory: ${acceptedLine(acc)}. The approval will show it.`, "info");
    await nextStage(ctx);
    return "";
  }
  return { runQuick, dropReference, runTestcheck, acceptTestcheck };
}
