/**
 * The workers of a run (issue #149, split out of index.ts): a red milestone with steps is handed to parallel workers, wave
 * by wave, each in its own worktree; what stays red goes back to them with the gate's evidence, then to the main session.
 * Also the final checker, and advance(), which finds the next milestone to build. What it needs comes in as a WorkersHost.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { deriveWaves, stagePrompt } from "./planning.ts";
import { type Rec, checkerVerdict, gatePassCount, healthSignals, saveRec } from "./build.ts";
import { type Context, type Where, renderContext } from "./context.ts";
import { type StopKind } from "./db.ts";
import { type Ready as SearchReady, searchLine } from "./codesearch.ts";
import { type Worktree } from "./git.ts";
import type { End, GateResult, Meta, Milestone, Pause, Place, Plan, Step } from "./index.ts";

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
  const { BLAME_MAX, PASS_LINE, WORKER_FILES, abs, agents, approachApproved, budgetLeft, budgetStop, capNow, commandsLine, commitAll, dropWorktree, evDir, fanned, gate, gateWatches, graphRun, groupFaults, hasPast, healthWaived, home, kill, lastGuard, lightTriggers, lockBroken, log, makeWorktree, mergeWorktree, nextRed, pi, procLabel, procOf, procs, pushState, runGraph, runPi, rv, sessionBudget, stop, tail, told, verdicts } = h;
  async function runStep(m: Milestone, st: Step, rework?: string, round = 0, pl: Place = home()): Promise<void> {
    const approach = m.approach && existsSync(abs(`approach/${m.id}.md`)) ? `\nThe human approved this approach for the milestone (approach/${m.id}.md). Follow it; if it cannot work, say so and stop.\n${readFileSync(abs(`approach/${m.id}.md`), "utf8")}` : "";
    // What came before (#141): the context layer's account of the earlier attempts at this step, with the evidence against
    // each. The rework evidence of this round is the newest of them; it is given on its own only when the layer has nothing.
    const context = told("worker", { milestone: m.id, step: st.id }); const earlier = renderContext(context);
    const guard = lastGuard(`${m.id}/${st.id}`);
    const prompt = stagePrompt("worker.md", { id: `${m.id}/${st.id}`, goal: st.goal, contract: h.plan!.contract, files: st.files.join(", "),
      check: (st.check ? `Your step is done when this passes: ${st.check}` : "Check your own files (run them, test them).") + commandsLine() + searchLine(h.codeSearch, "worker"),
      rework: (guard ? `The previous attempt at this step was stopped: ${guard}. Do not plan the whole thing in your head. Work in small steps: write a small piece of code to a file, run it, read the result, then the next piece. Your first action must be a tool call within a minute.\n` : "")
        + (rework ? `This is a rework. Your step did not pass.${hasPast(context) ? "" : ` Evidence:\n\`\`\`\n${rework}\n\`\`\`\nDecide first whether your code is wrong, then fix only your files.`}\n` : "") + earlier }, h.root).replace(/\n\n+/g, "\n") + approach;
    const wt = await makeWorktree(`${m.id}-${st.id}${round ? `-r${round}` : ""}`.toLowerCase().replace(/[^a-z0-9-]/g, "-"), pl.dir);
    const r = await runPi(prompt, { PI_FACTORY_WORKER_FILES: JSON.stringify(st.files) }, `${m.id}/${st.id}`, h.plan!.budget?.minutes ?? 20, wt?.dir || pl.dir,
      { role: "worker", milestone: m.id, stage: "build", step: st.id, rework: round, context, files: st.files, worktree: wt?.dir, branch: wt?.branch, tokenCap: h.plan!.light ? h.plan!.budget?.tokens : undefined });
    // A worker that Stop (or pi closing) ended did not finish its step (#127): what it wrote so far is dropped with its worktree
    // and never merged. The steps that finished before the stop are merged already and stay; the next Run builds this step
    // again on them. A worker ended by an early green gate is another case: the run goes on, and its work is merged as before.
    const cut = r.end === "stopped" && !h.running;
    if (cut && wt) await dropWorktree(wt);
    const merged = wt && !cut ? await mergeWorktree(wt, `${rv()}${m.id}/${st.id}: ${st.goal}`.slice(0, 120), st.files, pl.dir) : { ok: true, commit: "", offPlan: [] as string[], changed: [] as string[] };
    const stoppedGreen = r.code !== 0 && !!gateWatches.get(m.id)?.pass;
    // "done" is something the worker has to say or the gate has to show. A worker that ended without a report did not finish.
    const verdict = r.end === "model-error" ? "model error" : cut ? "interrupted" : r.rec.verdict === "over budget" ? "over budget" : (r.rec.verdict === "thinking loop" || r.rec.verdict === "hung") && !stoppedGreen ? r.rec.verdict : r.rec.verdict === "timed out" && !stoppedGreen ? "timed out" : !merged.ok ? "merge-conflict" : /BLOCKED:/.test(r.text) ? "blocked" : /DEVIATION:/.test(r.text) ? "deviation"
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
    await commitAll(`${rv()}${m.id}: before workers`, false, pl.dir);
    await fanOut(m, pl);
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
      if (round > 2 || (h.plan!.light && (round > 1 || lightTriggers(m).length))) break;   // a light task gets one rework, and none once it has left its limits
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
    if (!green && h.plan!.light) {
      // A light plan promised a small change. It did not hold: stop here and offer the full plan, instead of growing the task.
      const reasons = [...lightTriggers(m), { title: "The gate is still red", detail: `after the build${rounds ? " and one rework" : ""}: ${counts[counts.length - 1] ?? 0} test${counts[counts.length - 1] === 1 ? "" : "s"} passing` }];
      log("escalate", { milestone: m.id, reasons }); stop(h.lastCtx, `${m.id}: this is bigger than a light task (${reasons.map((x) => x.title).join("; ")}), so it needs the human`, "warning", "light task escalated"); return { state: "halt" };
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
