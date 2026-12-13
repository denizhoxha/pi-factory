/**
 * The pipeline stages of a milestone (issue #149, split out of index.ts): between its green gate and its commit, each stage
 * looks at the milestone with a read-only agent (or runs a command), and a fixer answers what a blocking stage found, for
 * a few cycles. What it needs from the harness comes in as a StagesHost.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { reviewRounds, stagePrompt } from "../planning/planning.ts";
import { NO_FINDINGS, type Rec, type StageDef, reviewVerdict, saveRec } from "../view/build.ts";
import { type Context, type Where, renderContext, reviewerPast } from "../context/context.ts";
import { type Ready as SearchReady, searchLine } from "../sessions/codesearch.ts";
import { type Worktree } from "./git.ts";
import { withBeat } from "../plan/clock.ts";
import type { End, Meta, Milestone, Place, Plan } from "../index.ts";

/** What this part of the run reads, changes and calls in the harness. */
export type StagesHost = {
  readonly plan: Plan | null;
  readonly root: string;
  readonly running: boolean;
  readonly slots: { readonly active: number; readonly waiting: number; run<T>(fn: () => Promise<T>): Promise<T>; };
  tokensOut: number;
  budgetLeft: (m: Milestone) => boolean;
  changeRange: (m: Milestone, pl?: Place, whole?: boolean) => string;
  commandsLine: () => string;
  /** Code search for this run (codesearch.ts, #168), null when there is none. */
  readonly codeSearch: SearchReady | null;
  dropOffList: (wt: Worktree, allowed: string[], staged?: string[]) => Promise<string[]>;
  dropWorktree: (wt: Worktree) => Promise<void>;
  evDir: (m: Milestone) => string;
  hasPast: (c: Context) => boolean;
  home: () => Place;
  log: (event: string, data?: Record<string, unknown>) => void;
  makeWorktree: (name: string, from?: string) => Promise<Worktree | null>;
  mergeWorktree: (wt: Worktree, msg: string, allowed: string[], into?: string) => Promise<{ ok: boolean; commit: string; offPlan: string[]; changed: string[]; }>;
  overCap: () => boolean;
  pi: any;
  runPi: (prompt: string, env: Record<string, string>, label: string, timeoutMin: number, cwd?: string, meta?: Meta) => Promise<{ code: number; text: string; tokensOut: number; turns: number; ms: number; rec: Rec; end: End; why: string; }>;
  rv: () => string;
  sessionBudget: (id: string, idle?: boolean) => void;
  tail: (s: string, n?: number) => string;
  told: (role: string, w: Where) => Context;
};

/** What a reviewer is told when its first answer had no verdict (#259): what was missing, and the shape of an answer the harness reads (#246). */
export const NO_VERDICT_AGAIN = `You answered this once already, and your answer was not a review: it had no MUST-FIX line, no NOTE line, and it did not end with the line \`${NO_FINDINGS}\`. Answer again. The harness reads only these shapes:
MUST-FIX: <file>:<line> — <what is wrong and why>
NOTE: <file>:<line> — <what you saw>
or, when you have neither, the single last line:
${NO_FINDINGS}`;

export function makeStages(h: StagesHost) {
  const { budgetLeft, changeRange, commandsLine, dropOffList, dropWorktree, evDir, hasPast, home, log, makeWorktree, mergeWorktree, overCap, pi, runPi, rv, sessionBudget, tail, told } = h;
  /** One read-only look by the stage's agent. `extra` tells it what kind of look this is. */
  /**
   * A look counts only when the reviewer ended by itself with a verdict the harness can read (#122): its findings, or the
   * line that says there are none. `why` says why it does not count (a stop, a kill, a time limit, no verdict); "" when it does.
   */
  async function look(m: Milestone, st: StageDef, label: string, pl: Place, past?: { title: string; source: string; text: string; ask: string }): Promise<{ why: string; text: string; must: string[]; notes: string[] }> {
    // Knowledge, and what this stage found before (past): a reviewer gets no history of how the code was built (#141, #152).
    const fresh = told("reviewer", { milestone: m.id, stage: st.id }), context = past ? reviewerPast(fresh, past.title, past.source, past.text) : fresh; const decided = renderContext(context);
    const prompt = stagePrompt(st.prompt || "review.md", { id: m.id, goal: m.goal, contract: h.plan!.contract, gate: m.gate, range: changeRange(m, pl) }, h.root) + (decided ? `\n\n${decided}` : "") + (past ? `\n\n${past.ask}` : "")
      // One rule, said once both ways: a model that had a NOTE wondered whether it still owed the verdict line (#165).
      + `\n\nIf your answer has a MUST-FIX or NOTE line, those lines are your verdict: write no VERDICT line. Only when it has neither, end with the line \`${NO_FINDINGS}\`. An answer with neither and without that line counts as no review.`;
    const ask = (text: string) => h.slots.run(() => runPi(text, { PI_FACTORY_READONLY: "1" }, `${m.id}/${st.id}`, 15, pl.dir, { role: "reviewer", milestone: m.id, stage: st.id, step: label, skills: st.skills, context }));
    let r = await ask(prompt); h.tokensOut += r.tokensOut; sessionBudget(m.id);
    let v = reviewVerdict(r.text);
    // #259: a reviewer that ended by itself without a line the harness can read is asked once more, and told what was missing
    // and its shape. A session that failed, or that the run's stop or a limit ended, is not asked again here.
    if (!r.why && !v.verdict && h.running && !overCap()) {
      r.rec.verdict = "no verdict"; saveRec(h.root, r.rec); log("review-again", { milestone: m.id, stage: st.id, step: label, session: r.rec.id });
      r = await ask(`${prompt}\n\n${NO_VERDICT_AGAIN}`); h.tokensOut += r.tokensOut; sessionBudget(m.id); v = reviewVerdict(r.text);
    }
    const must = v.must.length, notes = v.notes.length;
    const why = r.why || (v.verdict ? "" : "the reviewer ended without a verdict: no findings, and no line that says there are none");
    r.rec.verdict = why ? (r.end === "stopped" ? "interrupted" : r.end === "self" ? "no verdict" : r.rec.verdict || "failed") : must ? `${must} must-fix` : notes ? `${notes} note${notes > 1 ? "s" : ""}` : "ok"; saveRec(h.root, r.rec);
    return { why, text: r.text, must: v.must, notes: v.notes };
  }
  /**
   * A fix is build work, not the human's: a fixer changes the code in its own worktree, the harness runs the gate there,
   * and only a green result is merged. A red one is thrown away and reported to the next attempt.
   */
  async function runFix(m: Milestone, st: StageDef, findings: string, cycle: number, rejected: string, pl: Place = home()): Promise<{ merged: boolean; text: string; why: string }> {
    const files = [...new Set((m.steps || []).flatMap((x) => x.files))];
    const context = told("fixer", { milestone: m.id, stage: st.id }); const earlier = renderContext(context);   // the fixes thrown away before (#141)
    const prompt = stagePrompt("fix.md", { id: m.id, goal: m.goal, contract: h.plan!.contract, gate: m.gate, stage: st.title, findings,
      files: (files.length ? `You may write only: ${files.join(", ")} (scratch files go in scratch/).` : "") + commandsLine() + searchLine(h.codeSearch, "fixer") }, h.root)
      + (earlier ? `\n\n${earlier}` : "") + (!hasPast(context) && rejected ? `\n\nAn earlier fix attempt was thrown away because it turned the gate red:\n\`\`\`\n${rejected}\n\`\`\`\nDo not repeat that.` : "");
    const wt = await makeWorktree(`${m.id}-fix-${st.id}-${cycle}`.toLowerCase().replace(/[^a-z0-9-]/g, "-"), pl.dir);
    const r = await h.slots.run(() => runPi(prompt, files.length ? { PI_FACTORY_WORKER_FILES: JSON.stringify(files) } : {}, `${m.id}/fix-${st.id}`, h.plan!.budget?.minutes ?? 20, wt?.dir || pl.dir,
      { role: "fixer", milestone: m.id, stage: st.id, step: `fix ${cycle}`, context, files, worktree: wt?.dir, branch: wt?.branch }));
    h.tokensOut += r.tokensOut; sessionBudget(m.id);
    // A fixer the run's stop ended is treated as a stopped worker (#127): its half-made fix is dropped, not gated and merged.
    if (wt && r.end === "stopped" && !h.running) { await dropWorktree(wt); r.rec.verdict = "interrupted"; saveRec(h.root, r.rec); log("fix", { milestone: m.id, stage: st.id, cycle, merged: false, session: r.rec.id, why: "the run was stopped" }); return { merged: false, text: r.text, why: "the run was stopped" }; }
    if (wt) await dropOffList(wt, files);   // the gate judges only what can be merged
    const g = await withBeat<any>({ what: `the gate of ${m.id}`, cmd: m.gate, limitMs: 600_000 }, { log }, () => pi.exec("bash", ["-c", m.gate], { cwd: wt?.dir || pl.dir, timeout: 600_000 }));
    const gateOut = tail(`${g.stdout || ""}${g.stderr || ""}`.trim(), 20);
    let merged = g.code === 0, why = "";
    if (wt) {
      if (merged) { const mr = await mergeWorktree(wt, `${rv()}${m.id}: fix ${st.title} findings (${cycle})`, files.length ? files : [], pl.dir); merged = mr.ok; r.rec.commit = mr.commit; r.rec.changed = mr.ok ? mr.changed : []; r.rec.offPlan = files.length ? mr.offPlan : []; if (!mr.ok) why = "the fix could not be merged"; }
      else { why = gateOut; await dropWorktree(wt); }
    } else if (!merged) why = gateOut;
    r.rec.verdict = r.end === "model-error" ? "model error" : !merged ? "rejected: gate red" : /BLOCKED:/.test(r.text) ? "blocked" : /DEVIATION:/.test(r.text) ? "deviation" : "done"; saveRec(h.root, r.rec);
    log("fix", { milestone: m.id, stage: st.id, cycle, merged, session: r.rec.id, ...(merged ? {} : { why: why.slice(0, 3000) }) });
    return { merged, text: r.text, why };
  }
  /**
   * Run one pipeline stage to the end. For an agent stage: look until a round finds nothing new (so every finding is on the table
   * before anything is fixed), fix them all, then check the fix; repeat while something is open. Returns what is still open.
   */
  async function runStage(m: Milestone, st: StageDef, pl: Place = home()): Promise<{ pass: boolean; text: string; notRun?: string }> {
    const cycles = st.fixCycles ?? 3; let report = "", open: string[] = [], notes: string[] = [], found = 0;
    // An agent stage that was cut off, or whose agent gave no verdict, did not run (#122): it is logged as that, never as
    // passed, its evidence says so, and the next Run starts it again. `notRun` is why.
    let notRun = "", looks = 0;
    const cutOff = (attempt: number) => {
      const status = !h.running || overCap() ? "interrupted" : "not-run";
      report += `--- ${status === "interrupted" ? "Interrupted" : "Not run"}: ${notRun}. This stage did not pass. It runs again at the next Run.\n`;
      log("stage", { milestone: m.id, stage: st.id, title: st.title, pass: false, status, why: notRun, mustFix: open.length, found, notes: notes.length, attempt, blocking: st.blocking !== false });
      save(); return { pass: false, text: report, notRun };
    };
    // The evidence is written where the milestone is built, so it is committed with it.
    const save = () => { mkdirSync(join(pl.dir, evDir(m)), { recursive: true }); writeFileSync(join(pl.dir, `${evDir(m)}/${st.id}.txt`), report.trim() + "\n"); };
    const cmd = async () => { const line = String(st.run || "false").split("{milestone}").join(m.id); const r = await withBeat<any>({ what: `the stage ${st.id} of ${m.id}`, cmd: line, limitMs: 600_000 }, { log }, () => pi.exec("bash", ["-c", line], { cwd: pl.dir, timeout: 600_000 })); return { pass: r.code === 0, text: tail(`${r.stdout || ""}${r.stderr || ""}`.trim(), 80) || `exit ${r.code}` }; };
    if (st.kind === "command") {
      const r = await cmd(); report = `$ ${st.run}\n${r.text}`; open = r.pass ? [] : [r.text];
      log("stage", { milestone: m.id, stage: st.id, title: st.title, pass: r.pass, attempt: 1, blocking: st.blocking !== false });
    } else {
      // An advisory stage only reports: one look by default (#92). A blocking stage looks until a round finds nothing new.
      const rounds = reviewRounds(st);
      for (let round = 1; round <= rounds && h.running && !overCap() && (round === 1 || budgetLeft(m)); round++) {
        const r = await look(m, st, `round ${round}`, pl, round === 1 ? undefined : { title: "Findings of earlier rounds of this review", source: `this stage · rounds 1-${round - 1}`, text: [...open, ...notes].join("\n") || "(nothing)",
          ask: `This is review round ${round}. Look for what the earlier rounds missed: other files, other requirements, edge cases. Report ONLY findings that are not in the list above. If you find nothing new, answer with the single line: ${NO_FINDINGS}` });
        report += `--- Review round ${round}\n${r.text.trim() || "(no answer)"}\n\n`;
        if (r.why) { notRun = r.why; break; }
        const must = r.must.filter((l) => !open.includes(l)), nts = r.notes.filter((l) => !notes.includes(l));
        open.push(...must); notes.push(...nts); looks++;
        if (round >= 2 && !must.length) break;   // always a second look; after that, a round with nothing new ends the search
      }
      found = open.length;
      // A stop or the cap between two rounds, or before the first, cut the search short: what was seen so far is not a review.
      if (!notRun && (!h.running || !looks)) notRun = h.running ? "the run reached its token cap before the review" : "the run was stopped";
      if (notRun) return cutOff(1);
      log("stage", { milestone: m.id, stage: st.id, title: st.title, pass: !open.length, mustFix: open.length, found, notes: notes.length, attempt: 1, blocking: st.blocking !== false });
    }
    save();
    if (st.blocking === false) return { pass: !open.length, text: report };
    let rejected = "";
    for (let cycle = 1; open.length && cycle <= cycles && h.running && !overCap() && budgetLeft(m); cycle++) {
      const fx = await runFix(m, st, open.join("\n"), cycle, rejected, pl);
      if (!h.running) break;
      report += `--- Fix ${cycle}: ${fx.merged ? "merged, the gate is green" : "thrown away, the gate turned red"}\n${tail(fx.text.trim(), 12)}\n${fx.merged ? "" : fx.why + "\n"}\n`;
      if (!fx.merged) { rejected = fx.why; save(); continue; }
      rejected = "";
      if (st.kind === "command") { const r = await cmd(); open = r.pass ? [] : [r.text]; report += `--- Check after fix ${cycle}\n${r.text}\n\n`; }
      else {
        const r = await look(m, st, `check ${cycle}`, pl, { title: "The findings this fix was for, and the fixer's answer", source: `this stage · fix ${cycle}`, text: `${open.join("\n")}\nThe fixer answered:\n${tail(fx.text.trim(), 12)}`,
          ask: `This is a check after a fix. For each finding, decide: is it fixed now, or did the fixer show it was not a defect? Then look at what the fix changed for anything it broke. Repeat a MUST-FIX line only if it is still true, add one only for a defect the fix introduced. Do not add NOTE lines. If nothing is open, answer: ${NO_FINDINGS}` });
        report += `--- Check after fix ${cycle}\n${r.text.trim() || "(no answer)"}\n\n`;
        if (r.why) { notRun = r.why; return cutOff(cycle + 1); }   // the findings stay open: nobody said they are fixed
        open = r.must;
      }
      log("stage", { milestone: m.id, stage: st.id, title: st.title, pass: !open.length, mustFix: open.length, found, notes: notes.length, attempt: cycle + 1, blocking: true });
      save();
    }
    if (!h.running && open.length) { report += "--- Interrupted: the run was stopped while the findings were being fixed. This stage did not pass. It runs again at the next Run.\n"; save(); }
    return { pass: !open.length, text: open.length ? `Still open after ${cycles} fix cycle${cycles > 1 ? "s" : ""}:\n${open.join("\n")}` : report };
  }
  return { look, runFix, runStage };
}
