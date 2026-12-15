/**
 * The workers of a run (issue #149, split out of index.ts): a red milestone with steps is handed to parallel workers, wave
 * by wave, each in its own worktree; what stays red goes back to them with the gate's evidence, then to the main session.
 * Also the final checker, and advance(), which finds the next milestone to build. What it needs comes in as a WorkersHost.
 */
import { pathOf } from "../flow/flow.ts";
import { redLines } from "../project/brownfield.ts";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { deriveWaves, stagePrompt } from "../planning/planning.ts";
import { type Rec, checkerVerdict, gatePassCount, healthSignals, saveRec } from "../view/build.ts";
import { type Context, NOTE_MAX, type Where, renderContext } from "../context/context.ts";
import { type Split, CHECK_MAX, GOAL_MAX, TOO_BIG, TOO_MUCH, cleanStages, dropStageTests, parseStages, readSplits, splitFile, stageFaults, stageTestDir, stageTestPath, writeStageTests } from "../plan/sizing.ts";
import { type StopKind } from "../store/db.ts";
import { type Ready as SearchReady, searchLine } from "../sessions/codesearch.ts";
import { type Worktree } from "./git.ts";
import type { End, GateResult, Meta, Milestone, Pause, Place, Plan, Step } from "../index.ts";

/** What this part of the run reads, changes and calls in the harness. */
export type WorkersHost = {
  current: number;
  gateWatch: { id: string; pass: boolean; at: number; } | null;
  readonly lastCtx: any;
  msStart: number;
  readonly plan: Plan | null;
  readonly root: string;
  readonly runNo: number;
  readonly running: boolean;
  readonly slots: { readonly active: number; readonly waiting: number; run<T>(fn: () => Promise<T>): Promise<T>; };
  tokensOut: number;
  BLAME_MAX: 2000;
  PASS_LINE: RegExp;
  WORKER_FILES: string[] | null;
  abs: (p: string) => string;
  agents: Rec[];
  approachApproved: (m: Milestone) => boolean;
  budgetLeft: (m: Milestone) => boolean;
  budgetStop: (m: Milestone, still: string) => string;
  capNow: () => number;
  commandsLine: () => string;
  /** The model the person set for steps that stayed too big after a split (#199), or "". */
  escalation: () => string;
  /** The verdict of the last attempt at this step under the approval in force ("" when there was none). */
  lastVerdict: (key: string) => string;
  /** Code search for this run (codesearch.ts, #168), null when there is none. */
  readonly codeSearch: SearchReady | null;
  commitAll: (msg: string, always?: boolean, dir?: string) => Promise<string>;
  dropWorktree: (wt: Worktree) => Promise<void>;
  evDir: (m: Milestone) => string;
  fanned: Set<string>;
  gate: (m: Milestone, dir?: string) => Promise<GateResult>;
  gateWatches: Map<string, { id: string; pass: boolean; at: number; }>;
  graphRun: () => boolean;
  groupFaults: (m: Milestone) => string[];
  hasPast: (c: Context) => boolean;
  healthWaived: (id: string) => boolean;
  home: () => Place;
  kill: (p: any) => void;
  lastGuard: (key: string) => string;
  lightTriggers: (m: Milestone) => { title: string; detail: string; }[];
  lockBroken: () => boolean;
  log: (event: string, data?: Record<string, unknown>) => void;
  makeWorktree: (name: string, from?: string) => Promise<Worktree | null>;
  mergeWorktree: (wt: Worktree, msg: string, allowed: string[], into?: string) => Promise<{ ok: boolean; commit: string; offPlan: string[]; changed: string[]; }>;
  nextRed: (from: number, known?: GateResult) => Promise<{ index: number; result?: GateResult; }>;
  pi: any;
  procLabel: Map<any, string>;
  procOf: Map<any, string>;
  procs: Set<any>;
  pushState: (extra?: Record<string, unknown>) => void;
  runGraph: () => Promise<{ index: number; result?: GateResult; }>;
  runPi: (prompt: string, env: Record<string, string>, label: string, timeoutMin: number, cwd?: string, meta?: Meta) => Promise<{ code: number; text: string; tokensOut: number; turns: number; ms: number; rec: Rec; end: End; why: string; }>;
  rv: () => string;
  sessionBudget: (id: string, idle?: boolean) => void;
  stop: (ctx: any, why: string, level: string, kind: StopKind) => void;
  tail: (s: string, n?: number) => string;
  told: (role: string, w: Where) => Context;
  verdicts: Map<string, string>;
};

export function makeWorkers(h: WorkersHost) {
  /** The project is on a shorter path (#269): its flow says so, not the plan. */
  const short = () => pathOf(h.root) !== "full";
  const { BLAME_MAX, PASS_LINE, WORKER_FILES, abs, agents, approachApproved, budgetLeft, budgetStop, capNow, commandsLine, escalation, lastVerdict, commitAll, dropWorktree, evDir, fanned, gate, gateWatches, graphRun, groupFaults, hasPast, healthWaived, home, kill, lastGuard, lightTriggers, lockBroken, log, makeWorktree, mergeWorktree, nextRed, pi, procLabel, procOf, procs, pushState, runGraph, runPi, rv, sessionBudget, stop, tail, told, verdicts } = h;
  /** The steps whose workers' notes a step's worker gets: every step it waits for, directly or not, and the step it is a stage of. */
  function before(m: Milestone, st: Step): string[] {
    const out = new Set<string>(st.of ? [st.of] : []); const todo = [...(st.needs || [])];
    while (todo.length) { const id = todo.pop()!; if (out.has(id)) continue; out.add(id); todo.push(...(m.steps!.find((x) => x.id === id)?.needs || [])); }
    return [...out];
  }
  async function runStep(m: Milestone, st: Step, rework?: string, round = 0, pl: Place = home()): Promise<void> {
    const approach = m.approach && existsSync(abs(`approach/${m.id}.md`)) ? `\nThe human approved this approach for the milestone (approach/${m.id}.md). Follow it; if it cannot work, say so and stop.\n${readFileSync(abs(`approach/${m.id}.md`), "utf8")}` : "";
    // What came before (#141): the context layer's account of the earlier attempts at this step, with the evidence against
    // each. The rework evidence of this round is the newest of them; it is given on its own only when the layer has nothing.
    const context = told("worker", { milestone: m.id, step: st.id, notesFrom: before(m, st), files: st.files }); const earlier = renderContext(context);
    // What the worker finds out it writes down as it goes (#199): the harness copies the file when the session ends, however it
    // ends, and the next attempt and the stages after it start with it instead of finding the same facts again.
    const notesFile = `scratch/notes/${`${m.id}-${st.id}`.replace(/[^\w.-]/g, "-")}.md`;
    // A stage that was too much for one session even after the split (stopped early, over its budget, or a thinking loop) is
    // tried on the stronger model the person named, if any (#199).
    const stronger = st.of && TOO_MUCH.includes(lastVerdict(`${m.id}/${st.id}`)) && escalation() ? "escalation" : undefined;
    if (stronger) log("escalated", { milestone: m.id, step: st.id, model: escalation() });
    const guard = lastGuard(`${m.id}/${st.id}`);
    const prompt = stagePrompt("worker.md", { id: `${m.id}/${st.id}`, goal: st.goal, contract: h.plan!.contract, files: st.files.join(", "),
      check: (st.check ? `Your step is done when this passes: ${st.check}` : "Check your own files (run them, test them).") + commandsLine() + searchLine(h.codeSearch, "worker")
        + `\nKeep ${notesFile} up to date while you work: at most 20 short lines of facts you found that the next session would otherwise have to find again (what works, what does not, what you would do next). The harness hands it to the sessions after you.`,
      rework: (guard ? `The previous attempt at this step was stopped: ${guard}. Do not plan the whole thing in your head. Work in small steps: write a small piece of code to a file, run it, read the result, then the next piece. Your first action must be a tool call within a minute.\n` : "")
        + (rework ? `This is a rework. Your step did not pass.${hasPast(context) ? "" : ` Evidence:\n\`\`\`\n${rework}\n\`\`\`\nDecide first whether your code is wrong, then fix only your files.`}\n` : "") + earlier }, h.root).replace(/\n\n+/g, "\n") + approach;
    const wt = await makeWorktree(`${m.id}-${st.id}${round ? `-r${round}` : ""}`.toLowerCase().replace(/[^a-z0-9-]/g, "-"), pl.dir);
    const r = await runPi(prompt, { PI_FACTORY_WORKER_FILES: JSON.stringify(st.files) }, `${m.id}/${st.id}`, h.plan!.budget?.minutes ?? 20, wt?.dir || pl.dir,
      { role: "worker", milestone: m.id, stage: "build", step: st.id, rework: round, context, files: st.files, worktree: wt?.dir, branch: wt?.branch, ...(stronger ? { modelRole: stronger } : {}), ...(st.of ? { stageOf: st.of } : {}), tokenCap: short() ? h.plan!.budget?.tokens : undefined });
    // A worker that Stop (or pi closing) ended did not finish its step (#127): what it wrote so far is dropped with its worktree
    // and never merged. The steps that finished before the stop are merged already and stay; the next Run builds this step
    // again on them. A worker ended by an early green gate is another case: the run goes on, and its work is merged as before.
    try { const notes = readFileSync(join(wt?.dir || pl.dir, notesFile), "utf8").trim(); if (notes) r.rec.notes = notes.slice(0, NOTE_MAX); } catch { /* it kept none */ }
    const cut = r.end === "stopped" && !h.running;
    if (cut && wt) await dropWorktree(wt);
    const merged = wt && !cut ? await mergeWorktree(wt, `${rv()}${m.id}/${st.id}: ${st.goal}`.slice(0, 120), st.files, pl.dir) : { ok: true, commit: "", offPlan: [] as string[], changed: [] as string[] };
    const stoppedGreen = r.code !== 0 && !!gateWatches.get(m.id)?.pass;
    // "done" is something the worker has to say or the gate has to show. A worker that ended without a report did not finish.
    const verdict = r.end === "model-error" ? "model error" : cut ? "interrupted" : r.rec.verdict === "over budget" ? "over budget" : (r.rec.verdict === "thinking loop" || r.rec.verdict === "hung" || r.rec.verdict === TOO_BIG) && !stoppedGreen ? r.rec.verdict : r.rec.verdict === "timed out" && !stoppedGreen ? "timed out" : !merged.ok ? "merge-conflict" : /BLOCKED:/.test(r.text) ? "blocked" : /DEVIATION:/.test(r.text) ? "deviation"
      : stoppedGreen || (r.code === 0 && /\bDONE\b/.test(r.text)) ? "done" : r.code === 0 ? "no report" : "failed";
    h.tokensOut += r.tokensOut; sessionBudget(m.id); verdicts.set(`${m.id}/${st.id}`, verdict);
    r.rec.retryNote = r.rec.guard && verdict === r.rec.verdict ? r.rec.guard : verdict === "timed out" || verdict === "no report" ? `it ${verdict === "timed out" ? "ran out of time" : "ended"} without changing its files` : undefined;
    r.rec.verdict = verdict; r.rec.commit = merged.commit; r.rec.offPlan = merged.offPlan; r.rec.changed = merged.ok ? merged.changed : []; saveRec(h.root, r.rec);
    // A worker stopped because the gate turned green counts as done; the event says so (#163).
    log("worker", { milestone: m.id, step: st.id, verdict, ...(stoppedGreen ? { stoppedByGreenGate: true } : {}), rework: !!rework, code: r.code, turns: r.turns, tokensOut: r.tokensOut, ms: r.ms, session: r.rec.id, summary: tail(r.text, 3).slice(0, 300) });
  }
  const overCap = () => !!capNow() && h.tokensOut >= capNow();
  async function runWave(m: Milestone, steps: Step[], evidence?: Map<string, string>, round = 0, pl: Place = home()): Promise<void> {
    const limit = Math.max(1, h.plan!.parallel ?? 3); let next = 0;
    const lane = async () => { while (next < steps.length && h.running && !overCap()) { const st = steps[next++]; await h.slots.run(() => runStep(m, st, evidence?.get(st.id), round, pl)); } };
    await Promise.all(Array.from({ length: Math.min(limit, steps.length) }, lane));
  }
  /** Run the waves in the order code derived. */
  async function fanOut(m: Milestone, pl: Place = home()): Promise<void> {
    const w = deriveWaves(m);
    log("fanout", { milestone: m.id, steps: m.steps!.length, waves: w.waves.map((x) => x.map((st) => st.id)), derived: w.derived });
    gateWatches.delete(m.id); if (h.gateWatch?.id === m.id) h.gateWatch = null; let checking = false, greens = 0, early = false;
    // The gate is the definition of done. If it is green on two checks in a row while agents are still working,
    // their remaining work is not needed: stop them and move on, instead of paying for extra polishing.
    const watch = setInterval(async () => { if (checking || early) return; checking = true;
      try {
        if (lockBroken()) return;
        const g = await gate(m, pl.dir); h.gateWatch = { id: m.id, pass: g.pass, at: Date.now() }; gateWatches.set(m.id, h.gateWatch); greens = g.pass ? greens + 1 : 0; pushState();
        const mine = [...procs].filter((p) => procOf.get(p) === m.id);
        if (greens >= 2 && mine.length) { early = true; log("early-green", { milestone: m.id, agentsStopped: mine.length, sessions: mine.map((p) => procLabel.get(p)) }); for (const p of mine) kill(p); }
      } finally { checking = false; } }, 45_000);
    try { for (const wave of w.waves) { if (!h.running || overCap() || early) return; await runWave(m, wave, undefined, 0, pl); } }
    finally { clearInterval(watch); }
  }
  /**
   * After a red gate: find the steps that failed, by evidence only. A step is suspect when its own check fails,
   * its worker did not report DONE, or the gate output names one of its files. No model decides this.
   */
  async function failedSteps(m: Milestone, gateOutput: string, dir = h.root): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (const st of m.steps || []) {
      const why: string[] = [];
      if (st.check) { const r = await pi.exec("bash", ["-c", st.check], { cwd: dir, timeout: 300_000 }); if (r.code !== 0) why.push(`$ ${st.check}\n${tail(`${r.stdout || ""}${r.stderr || ""}`.trim(), 15)}`); }
      const v = verdicts.get(`${m.id}/${st.id}`); if (v && v !== "done" && v !== "deviation") why.push(`the last worker ended as: ${v}`);
      // Only lines that are not a pass name a culprit: `ok 1 - a.js parses` or `PASS a.js` says the step's part works (#14).
      const named = gateOutput.split("\n").filter((l) => !PASS_LINE.test(l) && st.files.some((f) => l.includes(f)));
      if (named.length) why.push(`the gate output names your files:\n${named.slice(0, 8).join("\n")}`);
      if (why.length) out.set(st.id, why.join("\n"));
    }
    return out;
  }
  async function runChecker(): Promise<void> {
    const prompt = stagePrompt("checker.md", { contract: h.plan!.contract }, h.root);
    const last = h.plan!.milestones[h.plan!.milestones.length - 1];
    const r = await runPi(prompt, { PI_FACTORY_READONLY: "1" }, "checker", 15, h.root, { role: "checker", milestone: last.id, stage: "checker", context: told("checker", { milestone: last.id }) });
    // The checker's report counts only when it ended by itself with a verdict (#122): a stop or an empty answer is "not run", not "0 problems".
    const v = checkerVerdict(r.text); const why = r.why || (v.verdict ? "" : "the checker ended without a verdict: no OK and no PROBLEM: line");
    h.tokensOut += r.tokensOut; r.rec.verdict = why ? (r.end === "stopped" ? "interrupted" : "no verdict") : `${v.problems} problems`; saveRec(h.root, r.rec); sessionBudget(last.id);
    mkdirSync(abs(evDir(last)), { recursive: true }); writeFileSync(abs(`${evDir(last)}/checker.txt`), (why ? `--- ${r.end === "stopped" ? "Interrupted" : "Not run"}: ${why}. The checker gave no verdict. It runs again at the end of the next Run.\n` : "") + r.text + "\n");
    if (h.running) await commitAll("factory: checker report");
    log("checker", { problems: v.problems, ...(why ? { ran: false, why } : {}), turns: r.turns, tokensOut: r.tokensOut, ms: r.ms, summary: r.text.slice(0, 1500) });
  }
  /**
   * A step was too big for one session (#199): a read-only planner session words a split into stages, and code decides
   * whether it may be shown to the person: the stage checks of sizing.ts, then every check run once and found red. It is
   * asked again once with what was wrong. The proposal is written to factory/splits/ and changes nothing until it is approved.
   */
  async function proposeSplit(m: Milestone, st: Step, pl: Place): Promise<{ ready: boolean; stages: number; faults: string[] }> {
    const last = [...agents].reverse().find((a) => a.milestone === m.id && a.step === st.id && a.verdict === TOO_BIG);
    const why = last?.guard || "it wrote none of its files";
    const note = m.approach && existsSync(abs(`approach/${m.id}.md`)) ? `The approach the human approved for this milestone (approach/${m.id}.md); stages it names are a good split:\n${readFileSync(abs(`approach/${m.id}.md`), "utf8")}\n` : "";
    const known = note + (last?.notes ? `What the worker wrote down before it was stopped (its own words, not checked):\n${last.notes}\n` : "");
    const vars = { id: `${m.id}/${st.id}`, key: stageTestDir(m.id, st.id).split("/").pop()!, why, goal: st.goal, files: st.files.join(", "), gate: m.gate, contract: h.plan!.contract, known, commands: commandsLine(), goalMax: String(GOAL_MAX), checkMax: String(CHECK_MAX) };
    let faults: string[] = []; let session = "";
    for (let attempt = 1; attempt <= 2 && h.running; attempt++) {
      const prompt = stagePrompt("split.md", vars, h.root) + (faults.length ? `\n\nYour last answer was refused by the harness. Fix exactly this and answer again in the same form:\n- ${faults.join("\n- ")}` : "");
      const r = await runPi(prompt, { PI_FACTORY_READONLY: "1" }, `split ${m.id}/${st.id}`, 10, pl.dir, { role: "planner", milestone: m.id, stage: "split", step: st.id });
      h.tokensOut += r.tokensOut; sessionBudget(m.id); session = r.rec.id;
      const parsed = parseStages(r.text);
      faults = r.why ? [`the planner session gave no answer: ${r.why}`] : parsed.fault ? [parsed.fault] : stageFaults(parsed.stages, st, h.plan!.rules || [], m.id);
      if (!faults.length) {
        // A check that passes before the work proves nothing: each one is run now, in the place the stages will be built.
        const stages = cleanStages(parsed.stages as any[]);
        // The planner's test files (#199, point 5) are written by the harness, where no worker can change them, before the
        // checks that run them are proven red. A proposal that is refused takes them away again.
        const places = [...new Set([pl.dir, h.root])];
        for (const d of places) { dropStageTests(d, m.id, st.id); writeStageTests(d, m.id, st.id, stages); }
        for (const s of stages) { const c = await pi.exec("bash", ["-c", s.check], { cwd: pl.dir, timeout: 120_000 }); if (c.code === 0) faults.push(`${s.id}: its check passes already, before any work (\`${s.check}\`); it must fail until the stage is built`); }
        if (!faults.length) {
          const split: Split = { schema: 1, milestone: m.id, step: { id: st.id, goal: st.goal, files: st.files, ...(st.needs?.length ? { needs: st.needs } : {}) }, source: "too-big", why, stages, at: new Date().toISOString() };
          mkdirSync(dirname(abs(splitFile(m.id, st.id))), { recursive: true }); writeFileSync(abs(splitFile(m.id, st.id)), JSON.stringify(split, null, 1) + "\n");
          r.rec.verdict = `${stages.length} stages`; saveRec(h.root, r.rec);
          log("split-proposed", { milestone: m.id, step: st.id, ready: true, stages: stages.map((s) => s.id), tests: stages.filter((s) => s.test).map((s) => stageTestPath(m.id, st.id, s.test!.file)), attempt, session, file: splitFile(m.id, st.id) });
          return { ready: true, stages: stages.length, faults: [] };
        }
        for (const d of places) dropStageTests(d, m.id, st.id);
      }
      r.rec.verdict = "refused"; saveRec(h.root, r.rec);
      log("split-refused", { milestone: m.id, step: st.id, attempt, session, faults: faults.slice(0, 12) });
    }
    log("split-proposed", { milestone: m.id, step: st.id, ready: false, faults: faults.slice(0, 12), session });
    return { ready: false, stages: 0, faults };
  }
  /** Whether workers may build this milestone. Otherwise it is the main session's: no steps, an approach not approved yet, or the human went on despite a plan warning. */
  function workerMilestone(m: Milestone): boolean {
    // No worker starts before the human approved the approach, and none restarts after the human chose to go on despite a plan warning.
    if (!m.steps?.length || fanned.has(m.id) || WORKER_FILES || (m.approach && !approachApproved(m)) || healthWaived(m.id)) return false;
    const faults = groupFaults(m);
    if (faults.length) { log("plan-fault", { milestone: m.id, problems: faults }); return false; }
    return true;
  }
  /**
   * Workers build a red milestone in `pl`, then the bounded rework rounds. "done": the caller gates it again (green moves on,
   * red goes to the main session). "halt": the run stopped, or the milestone paused for the human through `pause`.
   */
  /** "done" carries the gate of the tree as the workers left it (#35): the caller reuses it instead of running gate and baseline again. */
  async function buildWithWorkers(m: Milestone, pl: Place, pause: Pause): Promise<{ state: "done" | "halt"; last?: GateResult }> {
    if (lockBroken()) return { state: "halt" };
    fanned.add(m.id);
    // The test files of this milestone's splits are in the tree the stages are built in, as the split's record has them.
    for (const s of readSplits(h.root).filter((x) => x.milestone === m.id)) writeStageTests(pl.dir, m.id, s.step.id, s.stages);
    await commitAll(`${rv()}${m.id}: before workers`, false, pl.dir);
    await fanOut(m, pl);
    // A step that was too big for one session is not paid for again as it is (#199): a split is proposed, once per step, and
    // the person decides. A stage of a split is never split again: it goes to the rework rounds (and the stronger model, if set).
    const big = m.steps!.filter((st) => !st.of && verdicts.get(`${m.id}/${st.id}`) === TOO_BIG);
    if (big.length && h.running && !overCap() && !lockBroken()) {
      const splits: { step: string; ready: boolean; stages: number; faults: string[] }[] = [];
      for (const st of big) splits.push({ step: st.id, ...(await proposeSplit(m, st, pl)) });
      if (!h.running) return { state: "halt" };
      const guard = (st: Step) => [...agents].reverse().find((a) => a.milestone === m.id && a.step === st.id && a.verdict === TOO_BIG)?.guard || "";
      const signals = big.map((st) => ({ title: `Step ${st.id} is too big for one worker session`, detail: guard(st) }));
      log("plan-health", { milestone: m.id, signals, splits });
      const ready = splits.filter((x) => x.ready);
      pause(`${m.id}: ${big.length === 1 ? `step ${big[0].id} is` : `${big.length} steps are`} too big for one worker session${ready.length === splits.length ? `; a split into stages is ready to approve` : ready.length ? "; a split is ready for some of them" : "; no split could be written that passes the harness's checks"}, so it needs the human`, "plan health");
      return { state: "halt" };
    }
    // Rework rounds: only the steps that evidence points at run again.
    const counts: number[] = []; let rounds = 0, green = false; let last: GateResult | undefined;
    for (let round = 1; round <= 3 && h.running && !overCap(); round++) {
      if (lockBroken()) break;
      const g = await gate(m, pl.dir); counts.push(gatePassCount(g.output)); last = g;
      log("gate", { milestone: m.id, pass: g.pass, ms: g.ms, by: "harness-scan", out: tail(g.output, 30) });
      if (g.pass) { green = true; break; }
      // Which steps the evidence points at is kept in the run record every red round (#141), also when no rework follows:
      // the next attempt at a step, in this Run or a later one, is told why its step failed.
      const bad = await failedSteps(m, g.output, pl.dir);
      log("blame", { milestone: m.id, round, steps: Object.fromEntries([...bad].map(([k, v]) => [k, v.slice(0, BLAME_MAX)])) });
      if (round > 2 || (short() && (round > 1 || lightTriggers(m).length))) break;   // a light task gets one rework, and none once it has left its limits
      if (!budgetLeft(m)) break;   // the budget is used up: no more rework is paid for (#92)
      // Before paying for another round: if the workers already say they are blocked and the gate did not move, it is the plan.
      if (round === 2 && healthSignals(agents.filter((a) => a.run === h.runNo && a.milestone === m.id && a.role === "worker"), counts, rounds).length >= 2) break;
      if (!bad.size) { log("rework", { milestone: m.id, round, steps: [], note: "no step can be blamed from the evidence" }); break; }
      log("rework", { milestone: m.id, round, steps: [...bad.keys()] }); rounds = round;
      const order = deriveWaves(m).waves.map((wave) => wave.filter((st) => bad.has(st.id))).filter((wave) => wave.length);
      last = undefined;   // the tree changes: the next round gates it again
      for (const wave of order) { if (!h.running || overCap()) break; await runWave(m, wave, bad, round, pl); }
    }
    if (!h.running) return { state: "halt" };
    if (overCap()) { log("cap", { tokensOut: h.tokensOut, cap: capNow() }); stop(h.lastCtx, `the run reached its cap of ${capNow()} output tokens, so it needs the human`, "warning", "token cap"); return { state: "halt" }; }
    if (!green && short()) {
      // A light plan promised a small change. It did not hold: stop here and offer the full plan, instead of growing the task.
      // #254: the reason names what is red (the milestone's own test, or an existing test the change broke), not only that something is.
      const red = redLines(last?.output || "");
      const reasons = [...lightTriggers(m), { title: "The gate is still red", detail: `after the build${rounds ? " and one rework" : ""}: ${counts[counts.length - 1] ?? 0} test${counts[counts.length - 1] === 1 ? "" : "s"} passing${red ? `. Red: ${red}` : ""}` }];
      log("escalate", { milestone: m.id, reasons }); stop(h.lastCtx, `${m.id}: this is bigger than a light task (${reasons.map((x) => x.title).join("; ")}${red ? `: ${red}` : ""}), so it needs the human`, "warning", "light task escalated"); return { state: "halt" };
    }
    if (!green && !budgetLeft(m)) { pause(budgetStop(m, "its gate is still red"), "budget used up"); return { state: "halt" }; }
    if (!green) {
      // Still red: is it the work or the plan? Code counts the signs. Two or more: the human decides, before more tokens are spent.
      const signals = healthSignals(agents.filter((a) => a.run === h.runNo && a.milestone === m.id && a.role === "worker"), counts, rounds);
      if (signals.length >= 2) { log("plan-health", { milestone: m.id, signals }); pause(`${m.id}: the plan may be wrong (${signals.map((x) => x.title).join("; ")}), so it needs the human`, "plan health"); return { state: "halt" }; }
    }
    return { state: "done", last };
  }
  /** Like nextRed, but a red milestone with steps is first handed to parallel workers; the main session only gets what is still red. */
  async function advance(from: number): Promise<{ index: number; result?: GateResult }> {
    if (graphRun()) return runGraph();
    let i = from; let known: GateResult | undefined;
    while (true) {
      const next = await nextRed(i, known); known = undefined;
      if (next.index < 0) return next;
      const m = h.plan!.milestones[next.index];
      if (!workerMilestone(m)) return next;
      h.current = next.index; h.msStart = Date.now();
      const w = await buildWithWorkers(m, home(), (why, kind = "other") => stop(h.lastCtx, why, "warning", kind));
      if (w.state === "halt") return next;
      i = next.index; known = w.last;   // the workers' last gate decides: green moves on, red goes to the main session
    }
  }
  return { overCap, runChecker, workerMilestone, buildWithWorkers, advance };
}
