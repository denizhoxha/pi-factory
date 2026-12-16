/**
 * The Build screen's data: the pipeline every milestone passes through, the sessions that did the work,
 * and what each stage left behind. Derived from files only (plan.json, progress.jsonl, agents.jsonl),
 * so any pi session can show any run. No pi APIs here.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readEvents, readJsonl } from "./ui.ts";
import { stopKindOf } from "../store/db.ts";
import type { Allowed } from "../sessions/allowlist.ts";
import type { Loaded } from "../sessions/capabilities.ts";
import type { Context } from "../context/context.ts";
import { cmd, type Flow, flowPipeline, profileOf } from "../flow/flow.ts";

/** One stage between a green gate and the commit. `agent` stages are read-only reviewers; `command` stages are scripts. */
export type StageDef = {
  id: string; title: string; kind: "agent" | "command";
  /** Prompt file in stages/ (agent), with {id} {goal} {contract} {gate} {range}. */
  prompt?: string;
  /** Skills (a folder with SKILL.md) an agent stage's sessions load, as a flow's pipeline.add grants them (#49). */
  skills?: string[];
  /** Shell command (command); {milestone} is the milestone id. Exit 0 passes. */
  run?: string;
  /** A blocking stage must pass before the milestone is delivered. An advisory stage only reports. */
  blocking?: boolean;
  /** Run only for these milestones. */
  only?: string[];
  /** Agent stages: how many review rounds at most. A round that finds nothing new ends the search (default 3). */
  rounds?: number;
  /** How many fix-and-check cycles before the human is asked (default 3). */
  fixCycles?: number;
};
export const STAGE_TEMPLATES: Record<string, StageDef> = {
  review: { id: "review", title: "Review", kind: "agent", prompt: "review.md", blocking: true },
  e2e: { id: "e2e", title: "End to end", kind: "command", run: "node tools/e2e.mjs {milestone}", blocking: true },
  security: { id: "security", title: "Security", kind: "agent", prompt: "security.md", blocking: false },
};
export const DEFAULT_PIPELINE: StageDef[] = [STAGE_TEMPLATES.review];
/** The line a reviewer ends with when it found nothing (#122). The harness adds the request for it to every review prompt. */
export const NO_FINDINGS = "VERDICT: no findings";
/**
 * What a reviewer's answer says (#122). It holds a verdict only when it lists findings (MUST-FIX: or NOTE: lines) or has the
 * line that says there are none (`VERDICT: no findings`; the earlier forms `OK` and `NONE`, alone on a line, still count).
 * An answer without either (nothing printed, a cut-off answer, an error text) is no verdict: that review did not run.
 * A finding line that says there is nothing ("MUST-FIX: none found.", "NOTE: n/a") is not a finding: it says there are none
 * (bug #150, seen in a real run, where it sent a fixer to fix nothing).
 */
export function reviewVerdict(text: string): { must: string[]; notes: string[]; verdict: boolean } {
  const lines = text.split("\n").map((l) => l.trim());
  const empty = (l: string) => /^(?:MUST-FIX|NOTE):\s*(?:none|nothing|n\/a|no (?:findings?|issues?|problems?|must-fix(?:es)?|notes?))(?:\s+(?:found|to (?:fix|add|report)))?\s*(?:[.,;:!—–-]|$)/i.test(l.replace(/[*_`]/g, ""));
  const must = lines.filter((l) => /^MUST-FIX:/.test(l) && !empty(l)), notes = lines.filter((l) => /^NOTE:/.test(l) && !empty(l));
  return { must, notes, verdict: must.length + notes.length > 0 || lines.some((l) => empty(l) || /^(VERDICT:\s*no findings|OK|NONE)\.?$/i.test(l.replace(/[*`]/g, "").trim())) };
}
/** The checker's answer (#122): it has a verdict when it names a problem or says OK. */
export const checkerVerdict = (text: string): { problems: number; verdict: boolean } => {
  const problems = (text.match(/PROBLEM:/g) || []).length;
  return { problems, verdict: problems > 0 || /^\s*[-*]?\s*(OK\b|VERDICT:\s*no problems)/im.test(text) };
};
/**
 * The stages between a green gate and the commit: the plan's, or review alone. A plan that has an end-to-end stage from a
 * bundle (`e2e`, #134) gets it as the last blocking stage, unless its own pipeline already has a stage with that id.
 */
export const pipelineOf = (plan: any): StageDef[] => {
  const base: StageDef[] = Array.isArray(plan?.pipeline) ? plan.pipeline : DEFAULT_PIPELINE;
  return plan?.e2e && !base.some((s) => s?.id === "e2e") ? [...base, STAGE_TEMPLATES.e2e] : base;
};

/** One model session the harness started or drove: a worker, a reviewer, a fixer, the checker, or the main session's share of a milestone. */
export type Rec = {
  id: string; run: number; label: string; role: string; milestone: string; stage: string; step?: string; rework?: number;
  model: string; /** The level of thinking it was started with (#280); none: pi's default. */ thinking?: string; started: number; ended?: number; turns: number; tokensIn: number; tokensOut: number; cost: number;
  verdict?: string; guard?: string; /** The provider's error, when the last model call of the session failed (#119). */ error?: string; worktree?: string; branch?: string; commit?: string; files?: string[]; offPlan?: string[];
  task?: string; lines: string[]; now: string; summary?: string;
  /** The session's last answer, longer than the summary (#141): what the next attempt at the same work can be told. */
  report?: string;
  /** Why this attempt was stopped, as the next attempt at the same step is told (#141). Empty when it ended by itself. */
  retryNote?: string;
  /** What the worker wrote down for the sessions after it (#199): its notes file, copied when it ended, however it ended. */
  notes?: string;
  /** What the context layer had for this session (#141): sections, what was left out and why, and whether it was sent. */
  context?: Context;
  /** Where this session lives: its saved pi session log, the folder it ran in, the pi session id (main sessions), and the files its commit changed. */
  logFile?: string; cwd?: string; piSession?: string; changed?: string[];
  /** What pi had loaded into this session: tools, skills, prompt templates, extensions, and what of it is beyond pi and pi-factory (capabilities.ts). */
  loaded?: Loaded;
  /** What the approved plan allowed this session to load beyond pi and pi-factory (allowlist.ts). */
  allowed?: Allowed;
  /** The pi session that started this one (the mother): the id of the main session the human talks to. Empty on main sessions. */
  parent?: string;
  /** While it runs: what the model is producing right now, from its stream. Not saved. */
  stream?: { kind: string; detail: string; chars: number; tail: string; since: number; at: number };
};
export const RECS = "factory/agents.jsonl";
export function saveRec(root: string, rec: Rec, file = join(root, RECS)): void {
  mkdirSync(join(root, "factory"), { recursive: true });
  appendFileSync(file, JSON.stringify({ ...rec, lines: rec.lines.slice(-12) }) + "\n");
}
/** Every record, the last write of each id winning. */
export function readRecs(root: string): Rec[] {
  const byId = new Map<string, Rec>();
  for (const r of readJsonl(join(root, RECS))) if (r && r.id) byId.set(r.id, r);
  return [...byId.values()];
}

/** `inFlight`: milestones being built in their own worktree now (graph runs, issue #2); several may be in flight at once. */
type Live = { running: boolean; current: number; working: boolean; agents: Rec[]; branch: string; gateWatch: { id: string; pass: boolean; at: number } | null; mainId: string; awaiting?: string; cap?: number; inFlight?: string[];
  /** The project's resolved flow (#47, #48): its build stages run after the plan's, and its beforeCommit hooks get a row before Commit. */
  flow?: Flow | null };
// A word marker needs a word boundary after it (PASS, not PASSED); ✓ and ✗ are not word characters, so `\b` after them never matches (#13).
const passCount = (out: string) => (out.match(/^\s*(?:(?:PASS|ok)\b|✓)/gm) || []).length;
const failCount = (out: string) => (out.match(/^\s*(?:(?:FAIL|not ok)\b|✗)/gm) || []).length;

/**
 * What the Build stage of a milestone left behind, for the window's Result pane: what each of its sessions reported. Only the
 * sessions of the approval that is in force (`since`, its time) are this milestone's (#94): a new task's M1 is not the M1 of
 * the task before it.
 */
export function buildResult(recs: Rec[], id: string, since: number): string {
  // A worker's attempts at its step are counted as the session list counts them (#141): "attempt 2" is the step's second worker.
  const tries = new Map<string, number>();
  return [...new Map(recs.map((r) => [r.id, r])).values()].filter((r) => r.milestone === id && r.stage === "build" && r.started >= since).sort((a, b) => a.started - b.started)
    .map((r) => { const n = r.role === "worker" && r.step ? (tries.set(r.step, (tries.get(r.step) || 0) + 1), tries.get(r.step)!) : 0;
      return `${r.step || r.label}${n > 1 ? ` · attempt ${n}` : ""}: ${r.verdict || (r.ended ? "ended" : "running")}\n${(r.summary || "").trim()}`; }).join("\n\n") || "No session has worked on this milestone yet.";
}

export function buildView(root: string, plan: any, live: Live) {
  const all = readEvents(root);
  // Only what happened under the plan as it is approved now. Earlier attempts under the same approval stay visible.
  const from = Math.max(0, all.map((e) => e.event).lastIndexOf("approved"));
  const events = all.slice(from); const since = all[from]?.event === "approved" ? Date.parse(all[from].at) : 0;
  const custom = flowPipeline(pipelineOf(plan), live.flow || null);
  const hooks = (live.flow?.hooks?.beforeCommit || []).map(cmd);
  // The flow's sign-offs before a milestone's commit (#113) get a row of their own, after the stages and before the hooks.
  const asks = (live.flow?.signoffs || []).filter((a) => a.when === "milestone");
  const stages = [{ id: "build", title: "Build", kind: "workers" }, { id: "gate", title: "Gate", kind: "command" },
    ...custom.map((s) => ({ id: s.id, title: s.title, kind: s.kind, advisory: s.blocking === false, only: s.only })),
    ...(asks.length ? [{ id: "signoff", title: "Sign-off", kind: "human", asks: asks.map((a) => `${a.title}${a.role ? ` (${a.role})` : ""}`) }] : []),
    ...(hooks.length ? [{ id: "beforeCommit", title: "Before commit", kind: "hook", runs: hooks.map((h) => h.run) }] : []), { id: "commit", title: "Commit", kind: "harness" }];
  const byId = new Map<string, Rec>();
  // Stage results, a milestone's sessions and its cost come from the current revision only. Work done under an earlier
  // revision was still paid for and still explains the code, so its sessions stay in the list, marked with their revision.
  const approvedAt = all.filter((e) => e.event === "approved").map((e) => Date.parse(e.at));
  const revision = approvedAt.length; const firstApproved = approvedAt[0] ?? since;
  for (const r of readRecs(root)) if (r.started >= firstApproved) byId.set(r.id, r);
  for (const r of live.agents) byId.set(r.id, r);
  const recs = [...byId.values()].filter((r) => r.role !== "triage" && r.stage !== "triage" && r.stage !== "planning").sort((a, b) => a.started - b.started)
    .map((r) => { const rev = approvedAt.filter((t) => t <= r.started).length; return rev && rev < revision ? { ...r, rev } : r; });
  // A worker's attempt at its step, counted over every Run of this approval (#141): "attempt 3" says the step failed twice before.
  const tries = new Map<string, number>();
  for (let i = 0; i < recs.length; i++) { const r: any = recs[i]; if (r.role !== "worker" || r.rev || !r.step) continue;
    const k = `${r.milestone}/${r.step}`; tries.set(k, (tries.get(k) || 0) + 1); if (tries.get(k)! > 1) recs[i] = { ...r, attempt: tries.get(k) }; }
  const curMs = live.running && live.current >= 0 ? plan.milestones[live.current]?.id : "";
  // The main session's record is closed after every turn. While pi is still working on the current milestone it is not finished.
  for (let i = recs.length - 1; i >= 0; i--) { const r: any = recs[i];
    if (r.role === "main" && r.milestone === curMs && !r.rev && live.working) { recs[i] = { ...r, ended: undefined, approach: live.awaiting === curMs, now: live.awaiting === curMs ? "writing its approach for your approval" : "building" } as any; break; } }
  const runs = events.filter((e) => e.event === "run").length;
  const lastOf = (pred: (e: any) => boolean) => { for (let i = events.length - 1; i >= 0; i--) if (pred(events[i])) return events[i]; return null; };
  const lastStop = lastOf((e) => e.event === "stop"); const lastRun = lastOf((e) => e.event === "run");
  const curId = live.running && live.current >= 0 ? plan.milestones[live.current]?.id : "";
  const flying = live.running ? live.inFlight || [] : [];
  const busyMs = (id: string) => id === curId || flying.includes(id);

  const milestones = (plan.milestones || []).map((m: any) => {
    // Only this revision's sessions are this milestone's (#94): a new task's M1 is not the M1 of the task before it.
    // What earlier revisions did under the same id is kept apart, as earlier work.
    const mine = recs.filter((r: any) => r.milestone === m.id && !r.rev); const old = recs.filter((r: any) => r.milestone === m.id && r.rev);
    const g = lastOf((e) => e.event === "gate" && e.milestone === m.id);
    const done = lastOf((e) => e.event === "delivered" && e.milestone === m.id);
    const st: Record<string, any> = {};
    const waitsApproach = live.awaiting === m.id;
    // A gate that is red because nothing was built yet is not a failure: it is the starting point.
    const built = !!g && mine.some((r) => r.stage === "build" && r.ended && r.ended > Date.parse(g.at) - 1000 && !(r.role === "main" && (waitsApproach || !!m.steps?.length)));
    const counts = g ? `${passCount(g.out || "")} of ${passCount(g.out || "") + failCount(g.out || "")} pass` : "";
    st.gate = { status: g ? (g.pass ? "pass" : built || !busyMs(m.id) ? "fail" : "none") : "none", note: g ? (g.pass ? "" : built || !busyMs(m.id) ? counts : `not built yet · ${counts}`) : "", at: g?.at };
    const nSteps = m.steps?.length ? `${m.steps.length} step${m.steps.length > 1 ? "s" : ""}` : "main session";
    st.build = { status: g?.pass ? "pass" : busyMs(m.id) ? "run" : mine.some((r) => r.stage === "build") ? "fail" : "none",
      note: waitsApproach ? `approach note first, then ${nSteps}` : nSteps };
    for (const s of custom) {
      const e = lastOf((x) => x.event === "stage" && x.milestone === m.id && x.stage === s.id);
      const busy = mine.some((r) => r.stage === s.id && !r.ended);
      const skipped = s.only && !s.only.includes(m.id);
      // A stage that was cut off or ended without a verdict did not run (#122): it is not passed, and the next Run starts it again.
      st[s.id] = { status: busy ? "run" : skipped ? "skip" : !e || e.status === "interrupted" ? "none" : e.status === "waived" ? "waived" : e.pass ? "pass" : s.blocking === false ? "advisory" : "fail",
        note: e ? [e.mustFix ? `${e.mustFix} must-fix` : "", e.notes ? `${e.notes} note${e.notes > 1 ? "s" : ""}` : "", e.status === "waived" ? "accepted by you" : "",
          e.status === "interrupted" ? "interrupted · runs again at the next Run" : "", e.status === "not-run" ? `did not run: ${e.why}` : ""].filter(Boolean).join(", ") : "",
        // What the window calls it instead of "Failed" or "Not reached": the stage gave no verdict.
        ...(!busy && !skipped && (e?.status === "interrupted" || e?.status === "not-run") ? { ran: e.status } : {}) };
    }
    if (asks.length) {
      const mine = asks.filter((a) => !a.only || a.only.includes(m.id)).length;
      const a = lastOf((e) => (e.event === "signoff" || e.event === "signoff-needed") && e.milestone === m.id);
      st.signoff = !mine ? { status: "skip", note: "" } : done ? { status: "pass", note: `${mine} sign-off${mine > 1 ? "s" : ""} given` } : !a ? { status: "none", note: "" }
        : a.event === "signoff-needed" ? { status: "none", note: `waiting for you: ${a.title}` } : a.decision === "reject" ? { status: "fail", note: `${a.title}: rejected by ${a.user}` } : { status: "pass", note: `${a.title}: approved by ${a.user}` };
    }
    if (hooks.length) {
      const no = lastOf((e) => e.event === "hook-refused" && e.hook === "beforeCommit" && e.milestone === m.id);
      st.beforeCommit = done ? { status: "pass", note: `${hooks.length} hook${hooks.length > 1 ? "s" : ""} passed` } : no ? { status: "fail", note: no.why || "refused" } : { status: "none", note: "" };
    }
    // Graph runs: built and committed in its worktree, it waits for its turn to merge (plan order), so the branch never depends on timing.
    const waitsToMerge = !done && !!lastOf((e) => e.event === "built" && e.milestone === m.id);
    st.commit = { status: done ? "pass" : "none", note: done?.commit || (waitsToMerge ? "built · waits for its turn to merge" : "") };
    const sum = (k: "tokensOut" | "cost" | "tokensIn", of = mine) => of.reduce((a, r) => a + (r[k] || 0), 0);
    const ms = mine.reduce((a, r) => a + ((r.ended || Date.now()) - r.started), 0);
    return { id: m.id, goal: m.goal, gate: m.gate, approach: !!m.approach, steps: (m.steps || []).map((x: any) => x.id), waitsApproach, stages: st, inFlight: flying.includes(m.id), waitsToMerge, needs: Array.isArray(m.needs) ? m.needs : [], delivered: !!done, commit: done?.commit || "",
      tokensOut: sum("tokensOut"), tokensIn: sum("tokensIn"), cost: sum("cost"), ms, budget: plan.budget?.tokens || 0, gateOut: g?.out || "",
      earlier: old.length ? { sessions: old.length, tokensOut: sum("tokensOut", old), cost: sum("cost", old) } : null };
  });

  const health = (() => {
    const h = lastOf((e) => e.event === "plan-health" || e.event === "plan-health-waived" || e.event === "replan" || e.event === "split-approved");
    return h && h.event === "plan-health" ? { milestone: h.milestone, signals: h.signals || [], ...(h.splits ? { splits: h.splits } : {}) } : null;
  })();
  // A blocking stage still open, until that milestone's stages run again or it is delivered. Other milestones' events do not clear it.
  const blocked = (() => {
    const e = lastOf((x) => x.event === "stage-blocked"); if (!e || live.running) return null;
    const later = events.slice(events.lastIndexOf(e) + 1).some((x) => (x.event === "stage" || x.event === "delivered") && x.milestone === e.milestone);
    return later ? null : { milestone: e.milestone, stage: e.stage, title: e.title, text: e.text || "", ...(e.notRun ? { notRun: String(e.notRun) } : {}) };
  })();

  // A sign-off the run waits for (#113), until it is answered. The run is not broken: a person is asked to decide.
  const signoff = (() => {
    const e = lastOf((x) => x.event === "signoff-needed"); if (!e || live.running) return null;
    const later = events.slice(events.lastIndexOf(e) + 1).some((x) => x.event === "signoff" && x.signoff === e.signoff && (x.milestone || "") === (e.milestone || ""));
    return later ? null : { id: e.signoff, milestone: e.milestone || "", title: e.title, role: e.role || "" };
  })();

  const escalate = (() => {
    const e = lastOf((x) => ["escalate", "run", "replan", "planning", "delivered"].includes(x.event));
    return e && e.event === "escalate" && !live.running ? { milestone: e.milestone, reasons: e.reasons || [] } : null;
  })();
  // Why the last run stopped, when it is still stopped: every stop that needs the human gets its actions in the window.
  const stopped = !live.running && lastStop && lastRun && Date.parse(lastStop.at) >= Date.parse(lastRun.at)
    ? { kind: stopKindOf(lastStop), reason: String(lastStop.reason || "").split("\n")[0].slice(0, 200), milestone: (String(lastStop.reason || "").match(/^(M\d+\w*)\b/) || [])[1] || plan.milestones.find((m: any) => !milestones.find((x: any) => x.id === m.id)?.delivered)?.id || "" } : null;
  const busy = recs.filter((r) => !r.ended && r.role !== "main");
  const allDone = milestones.length > 0 && milestones.every((m: any) => m.delivered);
  const rework = lastOf((e) => e.event === "rework" || e.event === "fanout");
  const stageTitle = (id: string) => stages.find((s) => s.id === id)?.title || id;
  let now: { state: string; title: string; sub: string };
  if (live.running) {
    const a = busy[busy.length - 1];
    now = a ? { state: "run", title: `${a.milestone} · ${stageTitle(a.stage)} · ${a.step || a.role}: ${a.now}`.slice(0, 150),
        sub: [flying.length > 1 ? `${flying.length} milestones in flight: ${flying.join(", ")}` : "", busy.length > 1 ? `${busy.length} sessions working` : "", rework?.event === "rework" && rework.milestone === a.milestone ? `rework round ${rework.round} of 2` : "",
          live.gateWatch && live.gateWatch.id === a.milestone ? `gate ${live.gateWatch.pass ? "green" : "red"} ${Math.max(0, Math.round((Date.now() - live.gateWatch.at) / 1000))} s ago` : a.stage === "build" ? "the gate is checked every 45 s" : ""].filter(Boolean).join(" · ") }
      : live.awaiting && live.awaiting === curId ? { state: "run", title: `${curId} · pi is writing how it wants to build this, for your approval`, sub: "No code is written yet. When the note is ready, this screen pauses and asks you. Chat shows it thinking." }
      : flying.length ? { state: "run", title: `${flying.join(", ")} · the harness is checking`, sub: "Built milestones merge in plan order" }
      : { state: "run", title: curId ? `${curId} · ${live.working ? "the main session is building" : "the harness is checking"}` : "The harness is checking the gates", sub: live.working ? "See Chat for what it writes" : "No model call" };
  } else if (escalate) now = { state: "pause", title: "Paused for you · this is bigger than a light task", sub: "Switch to the full plan, or try once more as it is" };
  else if (health) now = { state: "pause", title: `Paused for you · ${health.milestone}: ${(health as any).splits ? "a step is too big for one worker session" : "the plan may be wrong"}`, sub: (health as any).splits?.some((x: any) => x.ready) ? "A split into stages is ready for your approval" : "No worker starts until you decide" };
  else if (signoff) now = { state: "pause", title: `Your sign-off is needed · ${signoff.milestone ? `${signoff.milestone}: ` : ""}${signoff.title}`, sub: signoff.milestone ? "Approve to deliver the milestone, or reject to send it back with your reason" : "Approve to finish the run, or reject with your reason" };
  else if (blocked) now = { state: "pause", title: `Paused for you · ${blocked.milestone}: ${blocked.title} did not pass`, sub: blocked.stage === "beforeCommit" ? "Your flow's hook can only be passed: do what its message names, then Run" : blocked.notRun ? "It gave no verdict, so there is nothing to accept: click Run to start it again" : "Send it back, or accept the findings and continue" };
  else if (allDone) now = { state: "done", title: "Every milestone is delivered", sub: "Next: try the product yourself. Nothing is merged yet" };
  else if (lastStop && lastRun && Date.parse(lastStop.at) >= Date.parse(lastRun.at)) now = { state: "pause", title: `Stopped · ${String(lastStop.reason || "").split("\n")[0].slice(0, 140)}`, sub: "Run continues from the first milestone that is not delivered" };
  else now = { state: "idle", title: "The plan is locked. Nothing is running", sub: "Run starts the build. Delivered milestones are skipped" };

  // The totals are this revision's; what earlier revisions spent is counted apart.
  const mineNow = recs.filter((r: any) => !r.rev); const before = recs.filter((r: any) => r.rev);
  const tot = (k: "tokensOut" | "cost", of = mineNow) => of.reduce((a, r) => a + (r[k] || 0), 0);
  return {
    stages, milestones, now, health, blocked, signoff, escalate, runs, revision, stopped, light: profileOf(live.flow) !== "full",
    sessions: recs.map((r) => ({ ...r, task: undefined, report: undefined, context: undefined, ...(r.context ? { knew: r.context.gist, knewSent: r.context.sent } : {}), lines: r.ended ? r.lines.slice(-3) : r.lines })),
    totals: { tokensOut: tot("tokensOut"), cost: tot("cost"), cap: live.cap ?? (plan.cap?.runTokens || 0), planCap: plan.cap?.runTokens || 0, capUsed: tot("tokensOut"), ms: mineNow.filter((r) => r.role !== "main").reduce((a, r) => a + ((r.ended || Date.now()) - r.started), 0),
      sessions: mineNow.length, earlier: before.length ? { sessions: before.length, tokensOut: tot("tokensOut", before), cost: tot("cost", before) } : null },
    git: { branch: live.branch || lastOf((e) => e.event === "git")?.branch || "", base: lastOf((e) => e.event === "git" && e.base)?.base || "", commits: milestones.filter((m: any) => m.commit).map((m: any) => ({ id: m.id, hash: m.commit })) },
    mainId: live.mainId,
  };
}

/** Signs that the plan is wrong rather than the work. Counted by code; two or more pause the run for the human. */
export function healthSignals(recs: Rec[], passCounts: number[], rounds: number): { title: string; detail: string }[] {
  const out: { title: string; detail: string }[] = [];
  const stuck = recs.filter((r) => ["deviation", "blocked", "timed out", "no report", "over budget", "thinking loop", "hung", "step too big"].includes(r.verdict || ""));
  if (stuck.length >= 2) {
    // Say what actually happened: a worker that never acted is not a worker that reported a blocker.
    const kinds = new Map<string, number>(); for (const r of stuck) kinds.set(r.verdict!, (kinds.get(r.verdict!) || 0) + 1);
    const said = stuck.every((r) => r.verdict === "deviation" || r.verdict === "blocked");
    const last = stuck[stuck.length - 1];
    out.push({ title: said ? `${stuck.length} workers reported a blocker` : `${stuck.length} workers did not finish (${[...kinds].map(([k, n]) => `${n} ${k}`).join(", ")})`,
      detail: last.guard || (last.summary || "").split("\n").find((l) => /DEVIATION|BLOCKED/.test(l))?.slice(0, 220) || (last.summary || "").slice(0, 220) });
  }
  if (rounds >= 1 && passCounts.length >= 2 && passCounts[passCounts.length - 1] <= passCounts[0]) out.push({ title: "No gate progress", detail: `${rounds} rework round${rounds > 1 ? "s" : ""}, still ${passCounts[passCounts.length - 1]} test${passCounts[passCounts.length - 1] === 1 ? "" : "s"} passing` });
  const off = [...new Set(recs.flatMap((r) => r.offPlan || []))];
  if (off.length) out.push({ title: "Changes outside the plan", detail: `${off.length} file${off.length > 1 ? "s" : ""} no step lists: ${off.slice(0, 6).join(", ")}` });
  return out;
}
export const gatePassCount = passCount;
export const gateFailCount = failCount;
