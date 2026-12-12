/**
 * The flow's sign-offs during a run (issue #149, split out of index.ts; #113): a decision the flow asks a person for, before a
 * milestone's commit, before the run is done, or on the approval screen. The harness shows what is asked, records the answer
 * with the hashes of what was shown, and goes on, sends the milestone back, or waits. The records themselves are signoff.ts.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { type StageId } from "../planning/planning.ts";
import { RESOLVED, type Signoff, type SignoffField, projectFlow } from "../flow/flow.ts";
import { type Shown, type SignoffRecord, answerFaults, answerLine, cleanFields, diffStat, lastAnswer, osUser, readSignoffs, recordSignoff, sha256, signoffsAt, stands, writeJson } from "../flow/signoff.ts";
import { type Mode } from "../project/brownfield.ts";
import { type StageDef } from "../view/build.ts";
import type { Milestone, Pause, Place, Plan, Planning } from "../index.ts";

/** A sign-off that is asked for now: what the person is shown, and the hashes of it that go into the record. */
export type Due = { key: string; id: string; title: string; role: string; when: Signoff["when"]; fields: SignoffField[]; milestone: string; evidence: Record<string, unknown>; shown: Shown; last: SignoffRecord | null };
/** What this part of the run reads, changes and calls in the harness. */
export type SignoffRunHost = {
  readonly paused: Map<string, string>;
  readonly plan: Plan | null;
  planning: Planning | null;
  readonly root: string;
  readonly running: boolean;
  signoffsSeen: string | null;
  G: { readonly on: boolean; readonly branch: string };
  READ_ONLY: boolean;
  RUN_SIGNOFFS: string;
  SPAWNED: boolean;
  WORKER_FILES: string[] | null;
  abs: (p: string) => string;
  approvedHashes: (docs?: string[]) => Record<string, string>;
  budgetLeft: (m: Milestone) => boolean;
  budgetStop: (m: Milestone, still: string) => string;
  changeRange: (m: Milestone, pl?: Place, whole?: boolean) => string;
  checkApprovals: () => { ok: boolean; problems: string[]; };
  commitAll: (msg: string, always?: boolean, dir?: string) => Promise<string>;
  doRun: (ctx: any) => Promise<any>;
  evDir: (m: Milestone) => string;
  fanned: Set<string>;
  git: (args: string[], cwd?: string) => Promise<{ ok: boolean; out: string; }>;
  lastEvent: (pred: (e: any) => boolean) => Record<string, any> | null;
  lockBroken: () => boolean;
  log: (event: string, data?: Record<string, unknown>) => void;
  modeNow: () => Mode;
  pi: any;
  pushState: (extra?: Record<string, unknown>) => void;
  runFix: (m: Milestone, st: StageDef, findings: string, cycle: number, rejected: string, pl?: Place) => Promise<{ merged: boolean; text: string; why: string; }>;
  rv: () => string;
  savePlanning: () => void;
  say: (text: string, ctx: any) => void;
  signoffsRaw: () => string;
  sinceApproved: () => Record<string, any>[];
};

export function makeSignoffRun(h: SignoffRunHost) {
  const { G, READ_ONLY, RUN_SIGNOFFS, SPAWNED, WORKER_FILES, abs, approvedHashes, budgetLeft, budgetStop, changeRange, checkApprovals, commitAll, doRun, evDir, fanned, git, lastEvent, lockBroken, log, modeNow, pi, pushState, runFix, rv, savePlanning, say, signoffsRaw, sinceApproved } = h;
  // ---------- sign-offs (#113): a decision the flow asks a person for, recorded by the harness ----------
  /** The sign-offs a paused run waits for, by `<id>@<milestone>`. A new run asks again for what is still open. */
  const waiting = new Map<string, Due>();
  const flowSignoffs = (): Signoff[] => (existsSync(abs(RESOLVED)) ? projectFlow(h.root, modeNow()).signoffs || [] : []);
  /** Answers count from the last approval on: a new revision is signed anew. */
  const approvedSince = () => Date.parse(lastEvent((e) => e.event === "approved")?.at || "") || 0;
  const dueOf = (d: Signoff, milestone: string, evidence: Record<string, unknown>, shown: Shown, last: SignoffRecord | null): Due =>
    ({ key: `${d.id}@${milestone}`, id: d.id, title: d.title, role: d.role || "", when: d.when, fields: d.fields || [], milestone, evidence, shown, last });
  /** The run waits for this sign-off: the window shows its card. Returns the line that says how to answer. */
  function ask(x: Due): string {
    waiting.set(x.key, x);
    log("signoff-needed", { signoff: x.id, title: x.title, role: x.role || undefined, milestone: x.milestone || undefined, when: x.when, shown: x.shown });
    return `the sign-off "${x.title}"${x.role ? ` (${x.role})` : ""} is needed. Answer it in the window, or with /factory signoff ${x.id}${x.milestone ? `@${x.milestone}` : ""} approve|reject [note]`;
  }
  /** What a person is shown before a milestone's commit: the files it changed, the gate, and what every stage left behind. */
  async function milestoneEvidence(m: Milestone, pl: Place): Promise<{ evidence: Record<string, unknown>; shown: Shown }> {
    await commitAll(`${rv()}${m.id}: before sign-off`, false, pl.dir);   // so the changes include files that are new
    const range = changeRange(m, pl, true);
    const diff = range.startsWith("(") ? "" : (await pi.exec("bash", ["-c", range], { cwd: pl.dir, timeout: 60_000 })).stdout || "";
    const g = lastEvent((e) => e.event === "gate" && e.milestone === m.id);
    const dir = join(pl.dir, evDir(m)); const files: Record<string, string> = {}; const stages: { id: string; text: string }[] = [];
    for (const n of existsSync(dir) ? readdirSync(dir).filter((x) => x.endsWith(".txt")).sort() : []) {
      const text = readFileSync(join(dir, n), "utf8"); files[`${evDir(m)}/${n}`] = sha256(text); stages.push({ id: n.replace(/\.txt$/, ""), text: text.slice(0, 20_000) });
    }
    const commit = G.on ? (await git(["rev-parse", "--short", "HEAD"], pl.dir)).out : "";
    return { evidence: { files: diffStat(diff).slice(0, 300), diff: diff.slice(0, 60_000), gate: g ? { pass: !!g.pass, out: g.out || "" } : null, stages },
      shown: { ...(commit ? { commit } : {}), diff: sha256(diff), files } };
  }
  /**
   * The flow's sign-offs before a milestone's commit. "ok": each is approved for the changes as they are now. "rework": a
   * rejection was sent back as a fix (the same fixer a review finding gets) and merged, so the stages run again and the
   * person is asked again. "halt": the run waits for the person.
   */
  async function milestoneSignoffs(m: Milestone, pl: Place, pause: Pause): Promise<"ok" | "rework" | "halt"> {
    const defs = signoffsAt(flowSignoffs(), "milestone", m.id);
    if (!defs.length) return "ok";
    if (lockBroken()) return "halt";   // the record is read now: it must be as the harness left it
    const ev = await milestoneEvidence(m, pl); const since = approvedSince();
    for (const d of defs) {
      const last = lastAnswer(readSignoffs(h.root), d.id, m.id, since);
      if (stands(last, { diff: ev.shown.diff, files: {} })) continue;
      // A rejection is answered by a rework that was merged. One that failed the gate changed nothing (#127): the person is
      // not asked again about the code they rejected; the next Run starts with the rework.
      const reworked = last && lastEvent((e) => e.event === "signoff-rework" && e.merged && e.milestone === m.id && e.signoff === d.id && Date.parse(e.at) >= Date.parse(last.at));
      if (last?.decision === "reject" && !reworked) {
        if (!budgetLeft(m)) { pause(budgetStop(m, `the sign-off "${d.title}" was rejected`), "budget used up"); return "halt"; }
        const n = sinceApproved().filter((e) => e.event === "signoff-rework" && e.milestone === m.id).length + 1;
        const fx = await runFix(m, { id: `signoff-${d.id}`, title: `Sign-off: ${d.title}`, kind: "agent" }, `${d.role || "The person who was asked"} rejected the sign-off "${d.title}" and gave this reason:\n${last.note}`, n, "", pl);
        if (!h.running) return "halt";
        log("signoff-rework", { milestone: m.id, signoff: d.id, merged: fx.merged });
        if (!fx.merged) { pause(`${m.id}: the rework after the rejected sign-off "${d.title}" did not pass the gate, so it needs the human`); return "halt"; }
        return "rework";
      }
      pause(`${m.id}: ${ask(dueOf(d, m.id, ev.evidence, ev.shown, last))}`); return "halt";
    }
    return "ok";
  }
  /** The flow's sign-offs before the run is done: asked once every milestone is delivered. Returns why the run waits, or "". */
  async function runSignoffs(): Promise<string> {
    const defs = signoffsAt(flowSignoffs(), "run"); if (!defs.length) return "";
    const delivered = sinceApproved().filter((e) => e.event === "delivered");
    // An approval stands until something more is delivered.
    const since = Math.max(approvedSince(), Date.parse(delivered.at(-1)?.at || "") || 0);
    for (const d of defs) {
      const last = lastAnswer(readSignoffs(h.root), d.id, "", since);
      if (stands(last, { files: {} })) continue;
      const commit = G.on ? (await git(["rev-parse", "--short", "HEAD"])).out : "";
      const start = G.on ? sinceApproved().find((e) => e.event === "git" && e.on)?.commit || "" : "";
      const stat = start ? (await git(["diff", "--numstat", start, "HEAD", "--", ".", ":(exclude)factory"])).out.split("\n").filter(Boolean).map((l) => { const [add, del, file] = l.split("\t"); return { file, add: Number(add) || 0, del: Number(del) || 0 }; }) : [];
      return ask(dueOf(d, "", { files: stat.slice(0, 300), milestones: h.plan!.milestones.map((m) => ({ id: m.id, goal: m.goal, commit: delivered.findLast((e) => e.milestone === m.id)?.commit || "" })) },
        { ...(commit ? { commit } : {}), files: {} }, lastAnswer(readSignoffs(h.root), d.id, "", approvedSince())));
    }
    // Every sign-off of the run is given. A copy of the answers is kept with the evidence and committed, as a milestone's are (#115).
    writeJson(abs(RUN_SIGNOFFS), readSignoffs(h.root).filter((r) => r.when === "run" && Date.parse(r.at) >= approvedSince()));
    await commitAll(`${rv()}factory: sign-offs of the run`);
    return "";
  }
  /** The flow's planning sign-offs that are not given for the documents as they are now. They are asked on the approval screen. */
  function planningDue(): Due[] {
    if (!h.plan || h.running) return [];
    const defs = signoffsAt(flowSignoffs(), "planning");
    if (!defs.length || checkApprovals().ok) return [];
    const files = approvedHashes(); const recs = readSignoffs(h.root); const since = approvedSince();
    return defs.map((d) => dueOf(d, "", { documents: Object.keys(files) }, { files }, lastAnswer(recs, d.id, "", since))).filter((x) => !stands(x.last, x.shown));
  }
  const signoffView = () => ({
    due: [...waiting.values(), ...planningDue()].map((x) => ({ ...x, shown: undefined, last: x.last ? { decision: x.last.decision, note: x.last.note, user: x.last.user, at: x.last.at } : null })),
    given: readSignoffs(h.root).filter((r) => Date.parse(r.at) >= approvedSince()).slice(-40).map((r) => ({ id: r.id, title: r.title, when: r.when, milestone: r.milestone || "", decision: r.decision, line: answerLine(r) })),
  });
  /** The sign-off that is asked for under this id (and milestone, when one is named). */
  const dueSignoff = (id: string, milestone = "") => [...waiting.values(), ...planningDue()].find((w) => w.id === id && (!milestone || w.milestone === milestone));
  /**
   * A person's answer to a sign-off, from the window or from `/factory signoff`. No tool reaches this, and a session
   * without a person at the keyboard is refused, so a model cannot sign. The harness writes the record itself; then the run
   * continues (approve), the milestone goes back with the reason (reject), or planning stays open. Returns why not, or "".
   */
  async function answerSignoff(ctx: any, a: { id?: unknown; milestone?: unknown; decision?: unknown; fields?: unknown; note?: unknown; stage?: unknown }, by = "human"): Promise<string> {
    if ((!ctx.hasUI && by === "human") || SPAWNED || WORKER_FILES || READ_ONLY) return "a sign-off is given by a person at the keyboard (interactive pi, or the window). It cannot be given with pi -p, or by a session the factory started";
    const x = dueSignoff(String(a.id || ""), String(a.milestone || ""));
    const open = [...waiting.values(), ...planningDue()].map((w) => `${w.id}${w.milestone ? `@${w.milestone}` : ""}`);
    if (!x) return open.length ? `no sign-off "${a.id}" is waiting. Waiting now: ${open.join(", ")}` : `no sign-off is waiting. ${flowSignoffs().length ? "A sign-off is asked for when its moment comes: before the approval, before a milestone's commit, or before the run is done" : "This project's flow declares none"}`;
    const def: Signoff = { id: x.id, title: x.title, when: x.when, fields: x.fields };
    const fields = cleanFields(def, a.fields); const note = String(a.note ?? "").trim().slice(0, 4000);
    const faults = answerFaults(def, a.decision, fields, note);
    if (faults.length) return `the sign-off "${x.title}" is not recorded: ${faults.join("; ")}`;
    const rec: SignoffRecord = { id: x.id, title: x.title, when: x.when, ...(x.role ? { role: x.role } : {}), ...(x.milestone ? { milestone: x.milestone } : {}),
      decision: a.decision as SignoffRecord["decision"], fields, note, at: new Date().toISOString(), user: by === "human" ? osUser() : by, shown: x.shown };
    recordSignoff(h.root, rec); h.signoffsSeen = signoffsRaw(); waiting.delete(x.key);
    log("signoff", { signoff: x.id, title: x.title, milestone: x.milestone || undefined, when: x.when, decision: rec.decision, user: rec.user, note: note.slice(0, 300) || undefined, by });
    const said = `factory: the sign-off "${x.title}"${x.milestone ? ` for ${x.milestone}` : ""} is recorded: ${answerLine(rec)}`;
    if (x.when === "planning") {
      const left = planningDue().length;
      // A rejection may name the stage to reopen; pi is told the reason. Without one, planning stays where it is.
      const stage = rec.decision === "reject" ? projectFlow(h.root, modeNow()).stages.find((st) => st.id === a.stage && st.id !== "approve") : undefined;
      if (stage) {
        h.planning = { idea: h.plan?.name || "", ...(h.planning || {}), active: true, stage: stage.id as StageId, problems: [], autoFix: undefined }; savePlanning();
        log("replan", { stage: stage.id, why: "signoff-rejected", signoff: x.id });
        say(`${x.role || "The person who was asked"} rejected the sign-off "${x.title}" on the plan and gave this reason:\n${note}\n\nPlanning is open again at ${stage.title}. Do not change any file yet. Say in a few lines what you would change, and ask me with ask_human where the decision is mine.`, ctx);
      }
      ctx.ui.notify(`${said}${rec.decision === "reject" ? (stage ? `. Planning is open again at ${stage.title}` : ". The plan is not approved; change what the reason names, then the sign-off is asked again") : left ? `. ${left} more to answer before the approval` : ". You can approve now"}`, "info");
      return "";
    }
    // Other milestones are still building (a graph run). The milestone only waited for this answer: it is no longer paused,
    // so the scheduler takes it up again by itself (approve: it is delivered; reject: it goes back with the reason) (#115).
    if (h.running) {
      const resumes = !!x.milestone && h.paused.delete(x.milestone);
      if (resumes) fanned.delete(x.milestone);   // as at the start of a run: its workers' work is on its branch, and it is picked up there
      ctx.ui.notify(`${said}. Other milestones are still building; ${resumes ? `the run takes ${x.milestone} up again by itself, no new Run is needed` : "it takes effect when the run is started again"}`, "info");
      pushState(); return "";
    }
    if (x.when === "run" && rec.decision === "reject") { ctx.ui.notify(`${said}. The run is not done. Tell pi in Chat what to change or reopen planning; Run asks for the sign-off again`, "warning"); return ""; }
    ctx.ui.notify(`${said}. ${rec.decision === "approve" ? "The run continues" : `${x.milestone} goes back for rework with this reason`}`, "info");
    await doRun(ctx);
    return "";
  }
  return { waiting, approvedSince, ask, milestoneSignoffs, runSignoffs, planningDue, signoffView, dueSignoff, answerSignoff };
}
