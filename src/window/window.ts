/**
 * The window bridge (issue #149, split out of index.ts): every message the Factory window sends (a click, a typed answer,
 * a form) is handled here, by its `type`. The harness's state and operations come in as `WindowHost`; the state is read
 * through it each time, because a message handler waits on work that changes it.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PROMPTS, stagePrompt } from "../planning/planning.ts";
import { tryExample, tryStart, tryState, tryStop, tryoutOf } from "../plan/tryout.ts";
import { families, fileHistory, trend } from "../store/db.ts";
import { signalsText } from "../sessions/metrics.ts";
import { addLesson, knowledgeItems, knowledgeVersion } from "../context/knowledge.ts";
import { readDoc } from "../view/ui.ts";
import { readRecs, type Rec } from "../view/build.ts";
import { adaptForm, editMapping, runAdapt, type AdaptDeps, type AdaptState } from "../adapt/adapt.ts";
import type { ModelError, Notice, Pending, Plan, Planning } from "../index.ts";

/** An operation of the harness, called as index.ts defines it. */
type Fn = (...args: any[]) => any;
/** What the window bridge reads, changes and calls in the harness. */
export type WindowHost = {
  pi: any;
  readonly root: string;
  readonly plan: Plan | null;
  readonly planning: Planning | null;
  readonly running: boolean;
  readonly scanning: boolean;
  readonly working: boolean;
  readonly tryAgentState: { state: string; startedAt: number } | null;
  pending: Pending | null;
  notice: Notice | null;
  triage: any;
  modelError: ModelError | null;
  metricsWatch: string;
  agents: Rec[];
  rejected: Record<string, { why: string; text: string }>;
  PLAN: string; APPROVALS: string; SETTINGS: string; ACCEPTED: string; FACTORY_ROOT: string;
  pushState: Fn;
  abs: Fn;
  log: Fn;
  promptsPayload: Fn;
  doRun: Fn;
  say: Fn;
  savePlanning: Fn;
  tellPi: Fn;
  tail: Fn;
  startPlanning: Fn;
  sessionMetrics: Fn;
  runTestcheck: Fn;
  reworkPlan: Fn;
  recordMetrics: Fn;
  loadPlanOnly: Fn;
  gate: Fn;
  approvalDiff: Fn;
  adaptWork: (ctx: any, work: (d: AdaptDeps) => Promise<AdaptState | { error: string }>) => Promise<void>;
  adaptRefusal: Fn;
  adaptCommand: Fn;
  stopByHuman: Fn;
  startLight: Fn;
  /** The fix path (#241) and the way from a fix or light attempt up to the full path. */
  startFix: Fn;
  toFullPath: Fn;
  settings: Fn;
  setLimits: Fn;
  runTriage: Fn;
  runCommand: Fn;
  reopenPlanning: Fn;
  refreshProblems: Fn;
  publishFromWindow: Fn;
  pinCheck: Fn;
  nextStage: Fn;
  liveState: Fn;
  lastEvent: (pred: (e: any) => boolean) => any;
  humanPlanChange: (what: string, change: (pj: any) => void, detail?: any, renew?: boolean) => string[];
  healthProceed: Fn;
  approveSplit: Fn;
  lessonAnswer: (id: string, to: string, text?: string) => string;
  hashFile: Fn;
  evidenceText: Fn;
  doApprove: Fn;
  diffFor: Fn;
  changesText: Fn;
  autoFix: Fn;
  approveRefusal: Fn;
  approveApproach: Fn;
  approveAdapt: Fn;
  answerSignoff: Fn;
  addTokens: Fn;
  addChat: Fn;
  adaptVersion: Fn;
  acceptTestcheck: Fn;
  acceptFindings: Fn;
  tryAgent: Fn;
  rejectApproach: Fn;
  autopilot: { on: () => boolean; start: (ctx: any, why?: string) => void; off: (why: string) => void; poke: (ctx?: any, ms?: number) => void };
};

/** What the interview's buttons tell pi (#118): while a question waits ("asked") the text is that question's answer. */
const INTERVIEW_SAYS = {
  wrap: { asked: "Use your recommendation for this question. That is enough questions: use your recommendations for everything you have not asked yet, and write factory/draft/DECISIONS.md now.",
    idle: "That is enough questions. Use your recommendations for everything you have not asked yet, and write factory/draft/DECISIONS.md now." },
  redo: { asked: "I am not answering this question now. My answer to the question before it was a mistake. Discard that answer, ask me that earlier question again with ask_human, and wait for my answer. After that, ask this question again.",
    idle: "My last answer was a mistake. Discard it, ask me that same question again with ask_human, and wait for my answer before you go on." },
};

/** One message from the window. A fault is said in the terminal and the window, never thrown. */
export async function handleWindowMessage(msg: any, ctx: any, h: WindowHost): Promise<void> {
  const { pi, agents, PLAN, APPROVALS, SETTINGS, ACCEPTED, FACTORY_ROOT, pushState, abs, log, promptsPayload, doRun, say, savePlanning, tellPi, tail, startFix, toFullPath, startPlanning, sessionMetrics, runTestcheck, reworkPlan, recordMetrics, loadPlanOnly, gate, approvalDiff, adaptWork, adaptRefusal, adaptCommand, stopByHuman, startLight, settings, setLimits, runTriage, runCommand, reopenPlanning, refreshProblems, publishFromWindow, pinCheck, nextStage, liveState, lastEvent, humanPlanChange, healthProceed, hashFile, evidenceText, doApprove, diffFor, changesText, autoFix, approveRefusal, approveApproach, approveAdapt, answerSignoff, addTokens, addChat, adaptVersion, acceptTestcheck, acceptFindings, tryAgent, rejectApproach } = h;
  try {
    // The plan on disk is the plan (#123): a person may have edited the file since it was read. Every message from the window
    // reads it again first. Not during a run: that plan is the approved one, and its lock stops the run when the file changes.
    if (!h.running && !h.scanning) loadPlanOnly();
    if (!h.plan && ["approve", "run", "scan", "gate", "diff", "approval", "approve-approach", "command"].includes(msg.type)) { pushState({ done: true, approval: { files: [], text: "" } }); return; }
    if (msg.type === "approve") { const no = approveRefusal(); if (no) { ctx.ui.notify(no, "error"); return; } if (!h.running && !liveState().elsewhere) doApprove(); pushState({ approval: await approvalDiff() }); }
    else if (msg.type === "run") { await doRun(ctx); pushState(); }
    else if (msg.type === "stop") stopByHuman(ctx);
    else if (msg.type === "scan") { for (const m of h.plan!.milestones) { const r = await gate(m); log("gate", { milestone: m.id, pass: r.pass, ms: r.ms, by: "harness-scan", out: tail(r.output, 30) }); } pushState({ done: true }); }
    else if (msg.type === "gate") { const m = h.plan!.milestones.find((x) => x.id === msg.id)!; const r = await gate(m); log("gate", { milestone: m.id, pass: r.pass, ms: r.ms, by: "harness-scan", out: tail(r.output, 30) }); pushState({ gate: { id: m.id, out: r.output } }); }
    else if (msg.type === "answer") { if (h.pending && h.pending.id === msg.id) { const p = h.pending; h.pending = null; addChat("user", String(msg.text || "")); p.resolve(String(msg.text || "")); } }
    else if (msg.type === "accepted-diff") {
      const r = await pi.exec("diff", ["-uN", join(ACCEPTED, msg.path), msg.path], { cwd: h.root, timeout: 10_000 });
      pushState({ acceptedDiff: { path: msg.path, text: (r.stdout || "").split("\n").slice(0, 1500).join("\n") } });
    }
    else if (msg.type === "accept-again") { if (h.planning?.accepted && existsSync(abs(msg.path))) { h.planning.accepted[msg.path] = hashFile(msg.path); cpSync(abs(msg.path), abs(join(ACCEPTED, msg.path))); savePlanning(); } pushState({ done: true }); }
    else if (msg.type === "metrics-watch") { if (!msg.on) h.metricsWatch = ""; }
    else if (msg.type === "metrics") { h.metricsWatch = msg.scope === "session" ? "session" : "project"; recordMetrics(ctx); pushState({ metrics: { ...sessionMetrics(ctx, msg.scope === "session" ? "session" : "project"), trend: trend(h.root), families: families(h.root) } }); }
    else if (msg.type === "improve") { const a = sessionMetrics(ctx); log("improve", { signals: a.signals.length }); say(stagePrompt("improve.md", { signals: signalsText(a) }, h.root), ctx); }
    else if (msg.type === "prompts") pushState({ prompts: promptsPayload(ctx) });
    else if (msg.type === "prompt-save") {
      // A per-project copy of a prompt. Only the human can write it; the model is blocked from factory/stages/.
      if (PROMPTS.some((p) => p.file === msg.file) && String(msg.text || "").trim()) {
        if (msg.scope === "global") {
          // The default for every project: the file inside pi-factory itself. The previous text is kept beside it.
          const dir = join(FACTORY_ROOT, "stages"); const bak = join(dir, ".backup"); mkdirSync(bak, { recursive: true });
          cpSync(join(dir, msg.file), join(bak, `${new Date().toISOString().replace(/[:.]/g, "-")}-${msg.file}`));
          writeFileSync(join(dir, msg.file), String(msg.text)); log("prompt-default-changed", { file: msg.file });
        } else { mkdirSync(abs("factory/stages"), { recursive: true }); writeFileSync(abs(`factory/stages/${msg.file}`), String(msg.text)); log("prompt-override", { file: msg.file }); }
      }
      pushState({ prompts: promptsPayload(ctx) });
    }
    else if (msg.type === "prompt-reset") {
      const f = `factory/stages/${msg.file}`;
      if (PROMPTS.some((p) => p.file === msg.file) && existsSync(abs(f))) { const dest = `factory/.archive/${new Date().toISOString().replace(/[:.]/g, "-")}`; mkdirSync(abs(dest), { recursive: true }); renameSync(abs(f), abs(join(dest, msg.file))); log("prompt-reset", { file: msg.file }); }
      pushState({ prompts: promptsPayload(ctx) });
    }
    else if (msg.type === "agent-model") {
      if (["reference", "worker", "checker", "reviewer", "decider", "planner", "escalation"].includes(msg.role)) {
        const st = settings(); st.models = { ...(st.models || {}) }; if (msg.model) st.models[msg.role] = String(msg.model); else delete st.models[msg.role];
        mkdirSync(abs("factory"), { recursive: true }); writeFileSync(abs(SETTINGS), JSON.stringify(st, null, 1) + "\n"); log("agent-model", { role: msg.role, model: msg.model || "(same as main session)" });
      }
      pushState({ prompts: promptsPayload(ctx) });
    }
    else if (msg.type === "restart") {
      // Stop whatever is running, then run the command in the main session: only a command can replace the session.
      if (h.pending) { const p = h.pending; h.pending = null; p.resolve("(the human restarted planning)"); }
      try { ctx.abort?.(); } catch { /* idle */ }
      setTimeout(() => pi.sendUserMessage("/factory restart", { expandPromptTemplates: true }), 900);
    }
    else if (msg.type === "chat") tellPi(String(msg.text || ""), ctx);
    // The interview's two buttons (#118). They work while a question waits: the open question is answered with what the button means.
    else if (msg.type === "interview-wrap" || msg.type === "interview-redo") {
      const redo = msg.type === "interview-redo";
      if (h.planning?.active && h.planning.stage === "interview" && !(redo && !h.planning.answers)) {
        if (redo) { h.planning.answers = h.planning.answers! - 1; savePlanning(); }
        tellPi(INTERVIEW_SAYS[redo ? "redo" : "wrap"][h.pending ? "asked" : "idle"], ctx, true);
      }
    }
    else if (msg.type === "new") { h.triage = null; await startPlanning(String(msg.idea || ""), ctx, msg.mode === "change" || msg.mode === "new" ? msg.mode : undefined, msg.flow ? String(msg.flow) : undefined, msg.autopilot === true); }
    // Autopilot (#190): on, for the planning or the plan that is here; off, and the person takes over.
    else if (msg.type === "autopilot") {
      if (msg.on === false) h.autopilot.off("you turned it off");
      else if ((h.planning?.active || h.plan) && !h.autopilot.on()) { h.autopilot.start(ctx, "window"); h.autopilot.poke(ctx, 50); }
      pushState();
    }
    else if (msg.type === "triage") await runTriage(String(msg.idea || ""), ctx);
    else if (msg.type === "triage-clear") { h.triage = null; pushState(); }
    else if (msg.type === "start-light") startLight(String(msg.idea || ""), ctx);
    else if (msg.type === "start-fix") { if (String(msg.idea || "").trim()) log("path", { path: "fix", by: "person" }); await startFix(String(msg.idea || ""), ctx); }
    // A fix whose note says it is more than a fix (#241): the person takes the full path with the same request.
    else if (msg.type === "full-path") { const no = await toFullPath(ctx, String(h.planning?.leaves || "you chose the full path")); if (no) ctx.ui.notify(no, "warning"); }
    else if (msg.type === "escalate-full") {
      // The light plan is put away and the same idea goes through the full path, with what the light attempt showed.
      const e = lastEvent((x) => x.event === "escalate"); const idea = h.planning?.idea || h.plan?.name || "";
      if (!h.running && idea) { const dest = `factory/.archive/${new Date().toISOString().replace(/[:.]/g, "-")}`; for (const f of [PLAN, APPROVALS, "factory/evidence"]) if (existsSync(abs(f))) { mkdirSync(abs(dest), { recursive: true }); renameSync(abs(f), abs(join(dest, f.split("/").pop()!))); }
        loadPlanOnly(); startPlanning(`${idea}\n\n(A light attempt at this was stopped: ${(e?.reasons || []).map((x: any) => `${x.title} (${x.detail})`).join("; ")}. Plan it fully.)`, ctx); }
    }
    else if (msg.type === "model-retry") {
      // Try again after a failed model call (#119): the run starts again, or pi is asked to go on where the call failed.
      const e = h.modelError; h.modelError = null;
      if (e && !h.running && !h.working) {
        if (e.retry === "run") await doRun(ctx);
        else if (e.retry === "testcheck") await runTestcheck(ctx);
        else if (e.retry === "main" && !autoFix(ctx, true)) say("The model call before this message failed, so nothing was answered. Go on where you stopped.", ctx);
      }
      pushState();
    }
    else if (msg.type === "notice-close") { if (h.notice && (msg.n === undefined || msg.n === h.notice.n)) h.notice = null; pushState(); }
    else if (msg.type === "stage-check") { await refreshProblems(true); pushState({ done: true }); }
    else if (msg.type === "stage-next") await nextStage(ctx, !!msg.skip);
    else if (msg.type === "stage-fix") { if (h.planning) { h.planning.autoFix = undefined; savePlanning(); } if (h.planning?.problems.length) say(`The check for this planning stage found problems. Fix them:\n- ${h.planning.problems.join("\n- ")}`, ctx); }
    else if (msg.type === "testcheck") await runTestcheck(ctx, { fresh: !!msg.fresh, slow: msg.slow !== false });
    else if (msg.type === "testcheck-accept") { const no = await acceptTestcheck(ctx, String(msg.note || "")); pushState({ done: true, acceptFault: no }); }
    else if (msg.type === "replan") { const no = reopenPlanning(String(msg.stage || "contract")); if (no) ctx.ui.notify(`factory: ${no}`, "warning"); }
    else if (msg.type === "file-history") { recordMetrics(ctx); pushState({ fileHistory: { path: msg.path, rows: fileHistory(h.root, msg.path) } }); }
    else if (msg.type === "doc") pushState({ doc: { path: msg.path, text: String(msg.path).startsWith("knowledge:") ? (knowledgeItems(h.root, h.plan).find((k) => `knowledge:${k.id}` === msg.path)?.text ?? "(no such knowledge)") : readDoc(h.root, msg.path) } });
    else if (msg.type === "knowledge-add") { const why = addLesson(h.root, Number(msg.n)); if (why) ctx.ui.notify(`factory: ${why}`, "warning"); else { log("knowledge-added", { proposal: Number(msg.n), version: knowledgeVersion(knowledgeItems(h.root, h.plan)) }); ctx.ui.notify(`factory: proposal ${Number(msg.n)} is in factory/knowledge/lessons.md now. Sessions from now on get it.`, "info"); } pushState(); }
    else if (msg.type === "limits-set") {
      // Limits are money and time, so they are the human's to set, from the window (#123). Only these numbers change in the
      // plan. The harness writes the file; the approval is not renewed, so the change is approved as a new revision.
      const said = setLimits(msg); if (said) ctx.ui.notify(said.text, said.level);
      pushState({ done: true });
    }
    else if (msg.type === "cap-add") {
      // The human grants more tokens for this revision. It is their decision, recorded with the approval; the plan itself is not changed.
      await addTokens(ctx, msg.tokens);
    }
    else if (msg.type === "rework-plan") { if (!h.running && h.plan) reworkPlan(ctx, msg.milestone); }
    else if (msg.type === "approach-redo") {
      // The human rejects the note: it goes back through the same request and the same format check, with their reason.
      await rejectApproach(ctx, String(msg.id), String(msg.why || ""));
    }
    else if (msg.type === "approve-approach") { if (!h.running) { approveApproach(msg.id); await doRun(ctx); } }
    else if (msg.type === "command") { const r = await runCommand(msg.name, msg.args, "human"); pushState({ command: { name: msg.name, args: msg.args || "", out: r.text } }); }
    else if (msg.type === "try-start") {
      if (h.plan && !h.running) { const t = tryoutOf(h.plan, h.root); log("tryout", { action: "start", kind: t.kind, how: t.start || "", source: t.source });
        await tryStart(h.root, t, () => pushState()); const s = tryState(); log("tryout", { action: s.run.state, url: s.run.url, loads: s.smoke ? s.smoke.ok : null, why: s.run.why }); }
    }
    else if (msg.type === "try-stop") { tryStop("stopped by you"); pushState(); }
    /* node:coverage ignore next */ // why: the system's opener depends on the platform, and a test machine runs one
    else if (msg.type === "try-open") { const u = tryState().run.url; if (u) await pi.exec(process.platform === "darwin" ? "open" : "xdg-open", [u], { cwd: h.root, timeout: 10_000 }); }
    else if (msg.type === "try-example") { if (h.plan) await tryExample(h.root, tryoutOf(h.plan, h.root), Number(msg.index), () => pushState()); }
    else if (msg.type === "try-check") {
      // The human's own verdict on one of the plan's human checks. Recorded; nothing else follows from it by itself.
      const i = Number(msg.index); const text = (h.plan?.humanGates || [])[i];
      if (text !== undefined) { log("human-check", { index: i, text: text.slice(0, 300), ok: typeof msg.ok === "boolean" ? msg.ok : null, note: String(msg.note || "").slice(0, 1000), by: "human" }); pushState(); }
    }
    else if (msg.type === "try-agent") { if (h.plan && !h.running && !h.tryAgentState) await tryAgent(); }
    else if (msg.type === "diff") pushState({ diff: await diffFor(msg.id) });
    else if (msg.type === "session") { const r = agents.find((a) => a.id === msg.id) || readRecs(h.root).find((a) => a.id === msg.id); pushState({ sessionDetail: r ? { id: r.id, task: r.task || "", lines: r.lines, summary: r.summary || "", context: r.context || null } : { id: msg.id, task: "", lines: [], summary: "", context: null } }); }
    else if (msg.type === "session-open") {
      // Read-only: export the saved session to a page and open it. Works while the session runs and after its worktree is gone.
      const dir = abs("factory/.sessions"); const f = /^[0-9a-f-]{36}$/.test(String(msg.id)) && existsSync(dir) ? readdirSync(dir).find((n) => n.endsWith(`_${msg.id}.jsonl`)) : undefined;
      if (!f) ctx.ui.notify("factory: this session has no saved file", "warning");
      else { const out = join(dir, `${msg.id}.html`); const r = await pi.exec("pi", ["--export", join(dir, f), out], { cwd: h.root, timeout: 60_000 });
        if (r.code === 0 && existsSync(out)) await pi.exec("open", [out], { cwd: h.root, timeout: 10_000 }); else ctx.ui.notify(`factory: could not export the session: ${(r.stderr || r.stdout || "").slice(0, 200)}`, "warning"); }
    }
    else if (msg.type === "evidence") pushState({ evidence: { key: `${msg.milestone}/${msg.stage}`, text: await evidenceText(msg.milestone, msg.stage) } });
    else if (msg.type === "changes") pushState({ changes: { id: msg.id, text: await changesText(msg.id) } });
    else if (msg.type === "stage-waive") await acceptFindings(ctx, String(msg.milestone), String(msg.stage));
    else if (msg.type === "health-proceed") await healthProceed(ctx, String(msg.milestone));
    else if (msg.type === "approve-split") { const no = await h.approveSplit(ctx, String(msg.milestone)); if (no) ctx.ui.notify(`factory: ${no}`, "warning"); }
    else if (msg.type === "lesson") { const no = h.lessonAnswer(String(msg.id), String(msg.to), typeof msg.text === "string" ? msg.text : undefined); if (no) ctx.ui.notify(`factory: ${no}`, "warning"); pushState(); }
    else if (msg.type === "health-rework") { if (!h.running) reworkPlan(ctx, msg.milestone); }
    else if (msg.type === "pipeline-set") {
      let fault = "";
      if (h.running || !h.plan) fault = "Stop the run before changing the pipeline.";
      else if (!Array.isArray(msg.pipeline) || msg.pipeline.some((x: any) => !x || typeof x.id !== "string")) fault = "That is not a valid pipeline.";
      else {
        const clean = msg.pipeline.map((x: any) => ({ id: x.id, title: String(x.title || x.id), kind: x.kind === "command" ? "command" : "agent", ...(x.prompt ? { prompt: String(x.prompt) } : {}), ...(x.run ? { run: String(x.run) } : {}),
          blocking: x.blocking !== false, ...(Array.isArray(x.only) ? { only: x.only } : {}), ...(Number.isFinite(x.rounds) ? { rounds: Math.max(1, Math.min(6, Math.round(x.rounds))) } : {}),
          ...(Number.isFinite(x.fixCycles) ? { fixCycles: Math.max(0, Math.min(8, Math.round(x.fixCycles))) } : {}) }));
        const faults = humanPlanChange("pipeline", (pj) => { pj.pipeline = clean; }, { stages: clean.map((x: any) => `${x.id}${x.blocking ? "" : " (advisory)"}`) });
        if (faults.length) fault = `Not changed: ${faults.join("; ")}`;
      }
      pushState({ done: true, planFault: fault });
    }
    else if (msg.type === "approval") pushState({ approval: await approvalDiff() });
    else if (msg.type === "signoff") { const no = await answerSignoff(ctx, msg); if (no) ctx.ui.notify(`factory: ${no}`, "warning"); pushState({ done: true, signoffFault: no }); }
    else if (msg.type === "adapt-approve") { const no = pinCheck(); if (no) ctx.ui.notify(`factory: ${no}`, "error"); else approveAdapt(ctx); }
    else if (msg.type === "adapt-next" || msg.type === "adapt-skip") await adaptCommand(msg.type.slice(6), ctx);
    else if (msg.type === "adapt-start") {
      // The window's form (#109): what is wrong is shown in the form, by field. A run that starts closes the form.
      const a = adaptForm(String(msg.id ?? ""), Array.isArray(msg.links) ? msg.links.map(String) : []); const busy = adaptRefusal();
      const faults = busy ? { form: busy.replace(/^factory: /, "") } : a.faults;
      // An id that exists gets its next version (#110), as from the terminal.
      const v = Object.keys(faults).length ? null : adaptVersion(ctx, a.id);
      pushState({ adaptForm: { faults: v && "error" in v ? { form: v.error } : faults } });
      if (v && !("error" in v)) await adaptWork(ctx, (d) => runAdapt(h.root, a.id, a.links, d, v.version, v.replaces));
    }
    // A click on an answer sends its number, the text box the person's own words: both are what the terminal command takes.
    else if (msg.type === "adapt-answer") await adaptCommand(`answer ${Number(msg.n)} ${String(msg.text ?? "").replace(/\s+/g, " ")}`, ctx);
    // The mapping as the person edited it: the harness writes it and checks it again.
    else if (msg.type === "adapt-mapping") { const no = adaptRefusal(); if (no) ctx.ui.notify(no, "warning"); else await adaptWork(ctx, (d) => editMapping(h.root, msg, d)); }
    // Publish (#110): the first message asks what would happen, the second (`go`) is the person's yes.
    else if (msg.type === "adapt-publish") pushState({ adaptPublish: await publishFromWindow(String(msg.target || "").trim(), msg.go === true, msg.push === true, ctx) });
  } catch (e: any) { ctx.ui.notify(`factory window: ${e?.message || e}`, "error"); pushState({ done: true }); }
}
