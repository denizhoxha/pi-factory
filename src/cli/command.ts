/**
 * The /factory command (issue #149, split out of index.ts): what the person types in pi, `/factory <what> [args]`, read and
 * dispatched here. The harness's state and operations come in as a CommandHost, built when the command runs.
 */
import { FACTORY_HELP } from "../plan/commands.ts";
import { runMinutes } from "../plan/clock.ts";
import { type Mode } from "../project/brownfield.ts";
import { RESOLVED, type Signoff, type SignoffField, projectFlow } from "../flow/flow.ts";
import { downloadsOf } from "../plan/downloads.ts";
import { existsSync, mkdirSync, renameSync } from "node:fs";
import { flowPreview, validatePlan } from "../planning/planning.ts";
import { forgetProject, stats, whereSession } from "../store/db.ts";
import { isAbsolute, join } from "node:path";
import { parseAnswer, splitWords } from "../flow/signoff.ts";
import type { Due } from "../run/signoff-run.ts";
import type { GateResult, Milestone, Plan, Planning } from "../index.ts";

/** What the command reads, changes and calls in the harness. */
export type CommandHost = {
  ideaDraft: string;
  readonly plan: Plan | null;
  planning: Planning | null;
  readonly root: string;
  readonly running: boolean;
  readonly triage: any;
  win: any;
  readonly winTimer: any;
  APPROVALS: "factory/approvals.json";
  PLAN: "factory/plan.json";
  abs: (p: string) => string;
  acceptFindings: (ctx: any, id: string, stage: string) => Promise<string>;
  acceptTestcheck: (ctx: any, note: string, terminal?: boolean) => Promise<string>;
  adaptCommand: (rest: string, ctx: any) => Promise<any>;
  addTokens: (ctx: any, tokens: unknown) => Promise<string>;
  answerSignoff: (ctx: any, a: { id?: unknown; milestone?: unknown; decision?: unknown; fields?: unknown; note?: unknown; stage?: unknown; }) => Promise<string>;
  approveApproach: (id: string) => void;
  approveRefusal: () => string;
  approvedHashes: (docs?: string[]) => Record<string, string>;
  capNow: () => number;
  chat: { role: string; text: string; at: string; }[];
  checkApprovals: () => { ok: boolean; problems: string[]; };
  doApprove: () => number;
  doRun: (ctx: any) => Promise<any>;
  dueSignoff: (id: string, milestone?: string) => Due | undefined;
  fillChanged: () => Promise<void>;
  flowSettings: (rest: string, ctx: any) => any;
  gate: (m: Milestone, dir?: string) => Promise<GateResult>;
  healthOpen: () => string;
  healthProceed: (ctx: any, id: string) => Promise<string>;
  approveSplit: (ctx: any, id: string) => Promise<string>;
  lessonAnswer: (id: string, to: string, text?: string) => string;
  lessonList: () => { id: string; state: string; title: string; text: string }[];
  isDelivered: (m: Milestone) => boolean;
  loadPlan: (cwd: string) => void;
  loadPlanOnly: () => void;
  log: (event: string, data?: Record<string, unknown>) => void;
  modeNow: () => Mode;
  nextStage: (ctx: any, skip?: boolean) => Promise<any>;
  openWindow: (ctx: any) => Promise<any>;
  recordMetrics: (ctx: any, reason?: string) => void;
  reopenPlanning: (stage: string) => string;
  reworkPlan: (ctx: any, id: string) => void;
  runTestcheck: (ctx: any, opts?: { fresh?: boolean; slow?: boolean; }) => Promise<any>;
  runTriage: (idea: string, ctx: any) => Promise<any>;
  /** How a shell command is judged (#245). */
  why: (text: string) => string;
  /** The level of thinking per kind of agent (#280). */
  setThinking: (role: string, level: string) => { text: string; level: "info" | "warning" };
  thinkingView: () => { level: string; levels: Record<string, unknown>; forced: string; all: string[]; roles: string[] };
  savePlanning: () => void;
  setLimits: (msg: { cap?: unknown; tokens?: unknown; minutes?: unknown; turns?: unknown; runMinutes?: unknown; }) => { text: string; level: string; } | null;
  signoffView: () => { due: { shown: undefined; last: { decision: "approve" | "reject"; note: string; user: string; at: string; } | null; key: string; id: string; title: string; role: string; when: Signoff["when"]; fields: SignoffField[]; milestone: string; evidence: Record<string, unknown>; }[]; given: { id: string; title: string; when: "run" | "planning" | "milestone"; milestone: string; decision: "approve" | "reject"; line: string; }[]; };
  sinceApproved: () => Record<string, any>[];
  /** The fix path (#241), a path by its name, the path triage suggests (#242), and the way up to the full path. */
  /** The names of the paths besides the full one (#269): each is a command and a flag of `new`. */
  pathIds: () => string[];
  startPath: (path: string, idea: string, ctx: any, auto?: boolean) => Promise<any>;
  startByTriage: (idea: string, ctx: any, auto?: boolean) => Promise<any>;
  leavePath: (ctx: any, why: string, full?: boolean) => Promise<string>;
  startPlanning: (idea: string, ctx: any, chosen?: Mode, flowRef?: string, auto?: boolean) => Promise<any>;
  stopByHuman: (ctx: any) => void;
  autopilot: { on: () => boolean; start: (ctx: any, why?: string) => void; off: (why: string) => void; poke: (ctx?: any, ms?: number) => void; state: () => any; deciderModel: (ctx: any) => string };
};

/** `/factory <args>`, typed by the person in pi. The model cannot call it. */
export async function factoryCommand(args: string, ctx: any, h: CommandHost): Promise<unknown> {
  const { APPROVALS, PLAN, abs, acceptFindings, acceptTestcheck, adaptCommand, addTokens, answerSignoff, approveApproach, approveRefusal, approvedHashes, capNow, chat, checkApprovals, doApprove, doRun, dueSignoff, fillChanged, flowSettings, gate, healthOpen, healthProceed, approveSplit, lessonAnswer, lessonList, isDelivered, loadPlan, loadPlanOnly, log, modeNow, nextStage, openWindow, recordMetrics, reopenPlanning, reworkPlan, runTestcheck, runTriage, savePlanning, setLimits, signoffView, sinceApproved, startPlanning, stopByHuman } = h;
  loadPlan(ctx.cwd);
  const [cmd, ...restArgs] = (args || "status").trim().split(/\s+/); const rest = restArgs.join(" ");
  if (cmd === "ui") { if (!ctx.hasUI) return ctx.ui.notify("factory: the window needs interactive pi", "error"); h.ideaDraft = rest; return openWindow(ctx); }
  if (cmd === "new") {
    if (ctx.hasUI && !h.win) { try { await openWindow(ctx); } catch { /* no window: questions fall back to the terminal */ } }
    // --change / --product override what the folder looks like: a change to this project, or a new product.
    // --flow <id@version> plans with another flow than the mode's own (#46). --autopilot: nobody answers, a decision model does (#190).
    // The flags may come in any order (#69); the idea is what follows them.
    // A path's name (--fix, --light) and --full name the path (#242); --change, --product and --flow are the full path too. With
    // none of them triage looks at the request and the code first, and its path starts.
    let after = rest; let flowArg: string | undefined; let modeArg: Mode | undefined; let auto = false; let path = "";
    const flag = new RegExp(`^--(flow\\s+(\\S+)|(?:${["change", "product", "autopilot", "full", ...h.pathIds()].join("|")})\\b)\\s*`);
    for (let m: RegExpExecArray | null; (m = flag.exec(after)); after = after.slice(m[0].length))
      if (m[2]) flowArg = m[2]; else if (m[1] === "autopilot") auto = true; else if (m[1] === "full" || h.pathIds().includes(m[1])) path = m[1]; else modeArg = m[1] === "change" ? "change" : "new";
    if (path && path !== "full") return h.startPath(path, after, ctx, auto);
    if (path || modeArg || flowArg) return startPlanning(after, ctx, modeArg, flowArg, auto);
    return h.startByTriage(after, ctx, auto);
  }
  if (cmd === "restart") {
    if (!h.planning?.idea) return ctx.ui.notify("factory: nothing to restart (use /factory new <idea>)", "warning");
    if (existsSync(abs(APPROVALS))) return ctx.ui.notify("factory: this project is approved. Use Reopen planning to change it; restart is for planning that was never approved.", "warning");
    // Nothing is deleted: the drafts move to factory/.archive/<time>/.
    const dest = `factory/.archive/${new Date().toISOString().replace(/[:.]/g, "-")}`;
    for (const f of ["factory/draft", "factory/CONTRACT.md", "factory/acceptance", "factory/plan.json"]) if (existsSync(abs(f))) { mkdirSync(abs(dest), { recursive: true }); renameSync(abs(f), abs(join(dest, f.split("/").pop()!))); }
    // A flow that left the interview out starts again at its own first stage (#111).
    const again = projectFlow(h.root, h.planning.mode || "new"); const first = again.stages.some((x) => x.id === "interview") ? "interview" : again.stages[0].id;
    h.planning = { active: true, idea: h.planning.idea, stage: first, problems: [`the ${first} has not finished yet`], autostart: true, ...(first === "interview" ? {} : { mode: h.planning.mode, flow: h.planning.flow }) };
    mkdirSync(abs("factory/draft"), { recursive: true }); savePlanning(); log("planning-restart", { archived: dest });
    chat.length = 0; clearInterval(h.winTimer); try { h.win?.close(); } catch { /* closed */ } h.win = null;
    await ctx.newSession({});
    return;
  }
  if (cmd === "triage") { await runTriage(rest, ctx); return ctx.ui.notify(h.triage?.state === "done" ? `factory: suggested path: ${h.triage.path} (${h.triage.confidence}% sure${h.triage.forced ? `; ${h.triage.forced}` : ""})\n${(h.triage.reasons || []).map((x: any) => `- ${x.label}: ${x.text}`).join("\n")}\nStart it with /factory ${h.triage.path === "light" ? "light" : "new"} <idea>` : "factory: no suggestion", "info"); }
  if (h.pathIds().includes(cmd)) { if (ctx.hasUI && !h.win) { try { await openWindow(ctx); } catch { /* no window */ } } return h.startPath(cmd, rest, ctx); }
  // #278: `bigger` goes to the smallest path that takes the task, `full` to the full path whatever the reason.
  if (cmd === "full" || cmd === "bigger") { const no = await h.leavePath(ctx, h.planning?.leaves || `you chose ${cmd === "full" ? "the full" : "a bigger"} path`, cmd === "full"); return no ? ctx.ui.notify(no, "warning") : undefined; }
  if (cmd === "next" && /^accept(\s|$)/.test(rest)) return acceptTestcheck(ctx, rest.slice(6).trim(), true);
  if (cmd === "next") return nextStage(ctx, rest === "skip");
  if (cmd === "adapt") return adaptCommand(rest, ctx);
  if (cmd === "autopilot") {
    // Autopilot (#190): on for the planning or plan that is here, off (the person takes over), or what it is doing.
    const a = h.autopilot;
    if (rest === "off") { if (!a.on()) return ctx.ui.notify("factory: autopilot is not on", "info"); a.off("you turned it off"); return; }
    if (rest === "on") {
      if (a.on()) return ctx.ui.notify("factory: autopilot is already on", "info");
      if (!h.planning?.active && !h.plan) return ctx.ui.notify("factory: nothing to drive yet. Start with /factory new --autopilot <idea>", "warning");
      a.start(ctx, "command"); a.poke(ctx, 50); return;
    }
    const s = a.state();
    return ctx.ui.notify(s ? `factory: autopilot ${s.ended ? (s.ended === "done" ? "is done" : s.ended === "gave-up" ? "gave up" : "is off") : "is on"}${s.why ? `: ${s.why}` : ""}. ${s.decisions} decision${s.decisions === 1 ? "" : "s"} by ${a.deciderModel(ctx) || "the workers' model"} since ${s.since}. Use /factory autopilot on|off`
      : "factory: autopilot has not run in this project. Start with /factory new --autopilot <idea>, or /factory autopilot on", "info");
  }
  if (cmd === "testcheck" && /^accept(\s|$)/.test(rest)) return acceptTestcheck(ctx, rest.slice(6).trim(), true);
  if (cmd === "testcheck") return runTestcheck(ctx, { fresh: rest === "new", slow: rest !== "fast" });
  if (cmd === "flow" && /^(sources|add|default)(\s|$)/.test(rest)) return flowSettings(rest, ctx);
  if (cmd === "flow") { loadPlanOnly(); if (!h.plan) return ctx.ui.notify("factory: no plan yet", "warning"); const f = flowPreview(h.plan, existsSync(abs(RESOLVED)) ? projectFlow(h.root, modeNow()) : null); return ctx.ui.notify([...f.lines, ...f.faults.map((x) => `FAULT: ${x}`)].join("\n"), f.faults.length ? "warning" : "info"); }
  if (cmd === "db") {
    if (rest === "rebuild") { forgetProject(h.root); await fillChanged(); recordMetrics(ctx); }
    else recordMetrics(ctx);
    const st = stats(h.root);
    return ctx.ui.notify(st ? `factory: ${rest === "rebuild" ? "rebuilt from this project's logs. " : ""}store ${st.file} (schema ${st.version})\nthis project: ${st.here.sessions} sessions, ${st.here.files} changed-file links, ${st.here.events} events, ${st.here.stops} data points\nmodels here: ${st.models.map((m: any) => `${m.model} (${m.sessions} session${m.sessions === 1 ? "" : "s"})`).join(", ") || "none recorded yet"}\nall projects: ${st.projects} projects, ${st.all.sessions} sessions, ${st.all.events} events` : "factory: the store is not available (this Node has no built-in SQLite)", st ? "info" : "warning");
  }
  if (cmd === "where") {
    recordMetrics(ctx); const rows = whereSession(rest);
    if (!rows.length) return ctx.ui.notify(`factory: no session starts with "${rest}" (give at least 4 characters of its id)`, "warning");
    return ctx.ui.notify(rows.map((r: any) => [`${r.id}  ${r.project} · ${[r.milestone, r.stage, r.step].filter(Boolean).join("/")} · ${r.role}${r.verdict ? ` · ${r.verdict}` : ""}`, `  model:  ${r.model || "unknown"}`,
      `  log:    ${r.log_file ? (isAbsolute(r.log_file) ? r.log_file : join(r.root, r.log_file)) : "not saved"}`, `  folder: ${join(r.root, r.cwd || ".")}${r.worktree ? " (worktree, removed after the merge)" : ""}`,
      `  branch: ${r.branch || "-"}${r.commit_sha ? `  commit: ${r.commit_sha}` : ""}`, r.parent ? `  started by: pi session ${r.parent}` : "", r.files.length ? `  changed: ${r.files.map((f: any) => f.path + (f.off_plan ? " (off plan)" : "")).join(", ")}` : "",
      `  open:   cd '${r.root}' && pi ${r.role === "main" ? `--session ${r.pi_session}` : `--session-dir factory/.sessions --${r.worktree ? "fork" : "session"} ${r.id}`}`].filter(Boolean).join("\n")).join("\n\n"), "info");
  }
  if (cmd === "thinking") {   // #280: thinking [<kind of agent>] [<level> | default]
    const w = rest.split(/\s+/).filter(Boolean); const v = h.thinkingView();
    if (!w.length) return ctx.ui.notify([`factory: level of thinking, all agents: ${v.level || "pi's default"}`, ...Object.entries(v.levels).map(([r, l]) => `- ${r}: ${l}`),
      ...(v.forced ? [`PI_FACTORY_THINKING=${v.forced} is set and wins over these.`] : []), `Set one with /factory thinking [${v.roles.join(" | ")}] <${v.all.join(" | ")} | default>.`].join("\n"), "info");
    const said = w.length === 1 ? h.setThinking("", w[0]) : h.setThinking(w[0], w[1]); return ctx.ui.notify(said.text, said.level);
  }
  if (cmd === "why") return ctx.ui.notify(h.why(rest), "info");
  if (cmd === "validate") { const f = validatePlan(h.root); return ctx.ui.notify(f.length ? `factory: plan faults:\n- ${f.join("\n- ")}` : "factory: plan.json: no fault", f.length ? "warning" : "info"); }
  // A subcommand that does not exist is answered with the list of those that do, with or without a plan (#98).
  if (!["approve-approach", "approve-split", "lesson", "approve", "signoff", "stop", "run", "status", "accept", "proceed", "rework", "limits", "reopen"].includes(cmd)) return ctx.ui.notify(`factory: unknown command "${cmd}". Use ${FACTORY_HELP.replace(/^factory /, "")}`, "warning");
  // A sign-off asked for while planning has no plan yet is not a missing project: say when it will be asked (#113).
  if (!h.plan && cmd === "signoff" && h.planning?.active) return ctx.ui.notify("factory: no sign-off is waiting yet. The flow's planning sign-offs are asked once the plan is written, at the Approve stage", "info");
  if (!h.plan) return ctx.ui.notify(`factory: no ${PLAN} here yet. Start with /factory new <idea>, or /factory ui`, "warning");
  if (cmd === "approve-approach") { if (h.running) return ctx.ui.notify("factory: stop the run first", "warning"); approveApproach(rest); return doRun(ctx); }

  if (cmd === "approve") {
    const no = approveRefusal(); if (no) return ctx.ui.notify(no, "error");
    const files = approvedHashes();
    if (!ctx.hasUI) return ctx.ui.notify("factory: approval needs a human at the keyboard (interactive pi)", "error");
    // The downloads are part of what is approved: the harness fetches exactly these at the start of a run.
    const dls = downloadsOf(h.plan); const dlNote = dls.length ? `${dls.length} download${dls.length === 1 ? "" : "s"} the harness will fetch at the start of a run` : "";
    const ok = await ctx.ui.confirm("Approve the contract, plan and acceptance tests?", [...Object.keys(files), ...(dlNote ? [`${dlNote}:`, ...dls.map((d) => `  ${d.url} → ${d.to}${d.sha256 ? " (sha256 pinned)" : " (hash recorded at first fetch)"}`)] : [])].join("\n"));
    if (!ok) return ctx.ui.notify("factory: not approved", "warning");
    return ctx.ui.notify(`factory: approved ${doApprove()} files${dlNote ? `, and ${dlNote}` : ""}`, "info");
  }

  if (cmd === "signoff") {
    // The terminal path of a sign-off (#113), for a session without the window. It needs a person: pi -p is refused.
    const p = parseAnswer(rest); const x = p ? dueSignoff(p.id, p.milestone) : undefined;
    if (!p) { const s = signoffView(); return ctx.ui.notify(`factory: use /factory signoff <id>[@<milestone>] approve|reject [field=value …] [note…]. Rejecting a planning sign-off, stage=<id> in front of the note reopens that stage\n${s.due.length ? `Waiting now:\n${s.due.map((d) => `- ${d.id}${d.milestone ? `@${d.milestone}` : ""}: ${d.title}${d.role ? ` (${d.role})` : ""}${d.fields.length ? `, fields: ${d.fields.map((f) => f.id).join(", ")}` : ""}`).join("\n")}` : "No sign-off is waiting."}`, "info"); }
    const w = x ? splitWords({ id: x.id, title: x.title, when: x.when, fields: x.fields }, p.words) : { fields: {}, note: p.words.join(" ") };
    // Rejecting a planning sign-off may name the stage to reopen: `stage=contract` in front of the reason.
    const reopen = x?.when === "planning" && p.decision === "reject" ? (/^stage=(\S+)\s*/.exec(w.note) || [])[1] : undefined;
    if (reopen) w.note = w.note.replace(/^stage=\S+\s*/, "");
    if (x && ctx.hasUI) {
      // Fields that were not typed are asked for, and the decision is confirmed with what it covers in view.
      for (const f of x.fields) if (!w.fields[f.id] && p.decision === "approve" && ctx.ui.input) w.fields[f.id] = String((await ctx.ui.input(`${f.label || f.id}${f.required ? "" : " (optional)"}`)) || "");
      const ev: any = x.evidence; const about = [x.milestone ? `Milestone ${x.milestone}` : x.when === "planning" ? `${(ev.documents || []).length} documents to approve` : "The whole run",
        ...(ev.files || []).slice(0, 30).map((f: any) => `${f.file}  +${f.add} -${f.del}`), ev.gate ? `gate: ${ev.gate.pass ? "green" : "red"}` : "", w.note ? `note: ${w.note}` : ""].filter(Boolean).join("\n");
      if (!(await ctx.ui.confirm(`${p.decision === "reject" ? "Reject" : "Approve"} the sign-off "${x.title}"${x.role ? ` as ${x.role}` : ""}?`, about))) return ctx.ui.notify("factory: the sign-off was not answered", "warning");
    }
    const no = await answerSignoff(ctx, { id: p.id, milestone: p.milestone, decision: p.decision, fields: w.fields, note: w.note, stage: reopen });
    return no ? ctx.ui.notify(`factory: ${no}`, "error") : undefined;
  }
  if (cmd === "stop") return stopByHuman(ctx);
  // The ways out of a pause, for a session without the window (#127). Each one is the window's button, by the same code.
  const refused = (no: string) => (no ? ctx.ui.notify(`factory: ${no}`, "warning") : undefined);
  if (cmd === "accept") {
    const [id, stage] = restArgs; if (id && stage) return refused(await acceptFindings(ctx, id, stage));
    const open = [...new Set(sinceApproved().filter((e) => e.event === "stage-blocked" && e.stage !== "beforeCommit" && !e.notRun).map((e) => `${e.milestone} ${e.stage}`))];
    return refused(`use /factory accept <milestone> <stage>. It records that you accept the open findings of that stage, and the run goes on${open.length ? `. Stages that stopped with findings: ${open.join(", ")}` : ""}`);
  }
  if (cmd === "proceed") return refused(await healthProceed(ctx, restArgs[0] || healthOpen()));
  if (cmd === "approve-split") return refused(await approveSplit(ctx, restArgs[0] || healthOpen()));
  if (cmd === "lesson") {
    const [id, to, ...words] = restArgs;
    if (!id) { const all = lessonList(); return ctx.ui.notify(all.length ? `factory: lessons (factory/lessons/):\n${all.map((l) => `- ${l.id} (${l.state}): ${l.title}\n  ${l.text}`).join("\n")}\nAnswer one with /factory lesson <id> accept [other wording]|not-now|drop` : "factory: no lesson yet. The harness proposes one when the same refusal or stop shows in two or more sessions", "info"); }
    const no = lessonAnswer(id, to || "", words.length ? words.join(" ") : undefined);
    return no ? refused(no) : ctx.ui.notify(`factory: ${id}: ${to === "accept" ? "accepted. Sessions it matches get it from now on" : to === "drop" ? "dropped. It is not given to any session and not proposed again" : "not now. It is not proposed again"}`, "info");
  }
  if (cmd === "rework") {
    const id = restArgs[0] || healthOpen(); const m = h.plan.milestones.find((x) => x.id === id);
    if (h.running) return refused("stop the run first");
    if (!m) return refused(`${id ? `${id} is not a milestone of the plan` : "say which milestone's plan to rework"}: /factory rework <${h.plan.milestones.map((x) => x.id).join("|")}>`);
    if (isDelivered(m)) return refused(`${id} is delivered. To change what is built, use /factory reopen`);
    reworkPlan(ctx, id); return ctx.ui.notify(`factory: planning is open again for ${id}. pi has the evidence and proposes the smallest change; you approve the result as a new revision`, "info");
  }
  if (cmd === "reopen") {
    const ids = projectFlow(h.root, modeNow()).stages.map((x) => x.id); const stage = restArgs[0] || "contract";
    if (restArgs[0] && !ids.includes(stage)) return refused(`"${stage}" is not a stage of this project's flow. Use /factory reopen [${ids.join("|")}]`);
    const no = reopenPlanning(stage); if (no) return refused(no);
    return ctx.ui.notify(`factory: planning is open again at the stage ${stage}${h.planning!.mode === "change" ? ", as a change to this project" : ""}${h.planning!.flow ? `, with the flow ${h.planning!.flow}` : ""}. Tell pi what to change; /factory next moves on, and you approve the result as a new revision`, "info");
  }
  if (cmd === "limits") {
    const usage = "/factory limits [cap=<n>] [runMinutes=<n>] [tokens=<n>] [minutes=<n>] [turns=<n>], or /factory limits add <tokens>";
    if (restArgs[0] === "add") return refused(await addTokens(ctx, restArgs[1]));
    const now = () => `cap ${h.plan!.cap?.runTokens ? `${h.plan!.cap.runTokens} output tokens for this revision${capNow() > h.plan!.cap.runTokens ? ` plus ${capNow() - h.plan!.cap.runTokens} you added` : ""}` : "none"}; ${runMinutes(h.plan!) ? `a run stops after ${runMinutes(h.plan!)} minutes` : "no time cap for a run"}; per milestone ${h.plan!.budget?.tokens ?? "no limit on"} output tokens, ${h.plan!.budget?.minutes ?? "no limit on"} minutes, ${h.plan!.budget?.turns ?? "no limit on"} turns`;
    if (!rest) return ctx.ui.notify(`factory: limits: ${now()}. Change them with ${usage}`, "info");
    const vals: Record<string, number> = {};
    for (const w of restArgs) { const x = /^(cap|runMinutes|tokens|minutes|turns)=(\d+)$/.exec(w); if (!x) return refused(`"${w}" is not a limit. Use ${usage}`); vals[x[1]] = Number(x[2]); }
    const said = setLimits(vals);
    return ctx.ui.notify(said ? said.text : `factory: limits: ${now()}`, said ? said.level : "info");
  }
  if (cmd === "run") return doRun(ctx);

  if (cmd === "status") {
    const lock = checkApprovals();
    const lines = [`approvals: ${lock.ok ? "ok" : lock.problems.join("; ")}`];
    for (const m of h.plan.milestones) lines.push(`${(await gate(m)).pass ? "✅" : "❌"} ${m.id} ${m.goal}`);
    return ctx.ui.notify(lines.join("\n"), "info");
  }
}
