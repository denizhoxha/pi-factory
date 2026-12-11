/**
 * The context layer (#141): what an agent the factory starts is told about the work before it, and why.
 *
 * One pure function, `contextFor`, answers "what does this role, at this step, know?" from the run record alone:
 * the session records (factory/agents.jsonl) and the log (factory/progress.jsonl) under the approval in force. A policy
 * per role says what it gets and how much. What is left out is named with the reason, so the window can show it.
 *
 * Only facts the harness wrote go in: verdicts, the evidence code found against a step, gate output of a rejected fix,
 * and the structured lines a worker ended with (DEVIATION, BLOCKED). Attempts that say nothing about the code (a stop,
 * a model that did not answer) are left out. Reviewers start blind: they get no history at all.
 */
import type { Rec } from "./build.ts";
import type { Item } from "./knowledge.ts";

/** How many earlier attempts a role is told about, and at most how many characters that takes. 0 attempts: none. For the main session any number above 0 means each step's last attempt. */
export type RolePolicy = { attempts: number; cap: number; /** Characters of knowledge (#141 step 4); 0 or none: no knowledge. */ knowledge?: number };
export type Policy = Record<string, RolePolicy>;
export const DEFAULT_POLICY: Policy = {
  worker: { attempts: 2, cap: 1500, knowledge: 3000 },
  fixer: { attempts: 3, cap: 1500, knowledge: 3000 },
  main: { attempts: 1, cap: 2500, knowledge: 3000 },
  reviewer: { attempts: 0, cap: 0, knowledge: 3000 },
  checker: { attempts: 0, cap: 0 },
};
/** One part of what an agent is told: where it comes from, and whether a cap cut it. */
export type Section = { id: string; title: string; source: string; text: string; cut?: boolean };
/** Something the record holds that this agent is not told, and why. */
export type Left = { what: string; why: string };
/** `sent`: false while the layer runs in shadow mode (computed and shown, not given to the model). */
export type Context = { role: string; milestone: string; step?: string; stage?: string; sections: Section[]; left: Left[]; gist: string; sent: boolean; /** The version of the knowledge it saw ("" when there was none). */ knowledge?: string };
/** What the layer reads: every session record, the log, and when the approval in force was given (ms). */
export type RunRecord = { recs: Rec[]; events: any[]; since: number; /** The project's knowledge and its version (knowledge.ts). */ knowledge?: Item[]; version?: string };
export type Where = { milestone: string; step?: string; stage?: string };

const NOTHING_SAID: Record<string, string> = { interrupted: "it was stopped before it finished, so it says nothing about the step", "model error": "the model did not answer, so it says nothing about the step" };
const at = (e: any) => Date.parse(e.at || "") || 0;
/** The line a worker ended with that says what it could not do, or else its last line. */
export function saidLine(report = ""): string {
  const lines = report.split("\n").map((l) => l.trim()).filter(Boolean);
  return (lines.find((l) => /^(DEVIATION|BLOCKED):/.test(l)) || lines.at(-1) || "").slice(0, 300);
}
/** "1 earlier attempt", "2 earlier fixes". */
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Keep the newest items that fit in `cap` characters; an item alone over the cap is cut at its end. */
function fit(items: string[], cap: number): { text: string; dropped: number; cut: boolean } {
  const kept: string[] = []; let size = 0;
  for (const it of [...items].reverse()) { if (size + it.length + 1 > cap && kept.length) break; kept.unshift(it); size += it.length + 1; }
  const cut = kept.length === 1 && kept[0].length > cap;
  if (cut) kept[0] = kept[0].slice(0, Math.max(0, cap - 1)) + "…";
  return { text: kept.join("\n"), dropped: items.length - kept.length, cut };
}

/** A worker's earlier attempts at its step under this approval, with the evidence code found against each. */
function workerAttempts(r: RunRecord, w: Where, p: RolePolicy, left: Left[]): string[] {
  const all = r.recs.filter((x) => x.role === "worker" && x.milestone === w.milestone && x.step === w.step && x.ended).sort((a, b) => a.started - b.started);
  const before = all.filter((x) => x.started < r.since).length;
  if (before) left.push({ what: `${count(before, "attempt")} under an earlier approval`, why: "another plan was approved since; what failed then is about other work" });
  const mine = all.filter((x) => x.started >= r.since);
  const items: string[] = [];
  mine.forEach((x, i) => {
    const n = i + 1;
    if (NOTHING_SAID[x.verdict || ""]) { left.push({ what: `attempt ${n} (${x.verdict})`, why: NOTHING_SAID[x.verdict!] }); return; }
    const next = mine[i + 1]?.started ?? Infinity;
    const blame = r.events.find((e) => e.event === "blame" && e.milestone === w.milestone && at(e) >= x.ended! && at(e) < next && e.steps?.[w.step!]);
    const ok = x.verdict === "done" || x.verdict === "deviation";
    if (ok && !blame) { left.push({ what: `attempt ${n} (${x.verdict})`, why: "the evidence did not point at this step after it" }); return; }
    const said = saidLine(x.report || x.summary);
    const how = ok ? `it reported ${x.verdict}, then the gate was red` : x.verdict || "ended";
    items.push([`Attempt ${n} (Run ${x.run}): ${how}.${x.retryNote ? ` It was stopped: ${x.retryNote}.` : ""}`,
      blame ? `Evidence against this step:\n${blame.steps[w.step!]}` : "", said ? `It said: ${said}` : ""].filter(Boolean).join("\n"));
  });
  return items;
}

/** Fixes of this stage that turned the gate red and were thrown away, under this approval. */
function rejectedFixes(r: RunRecord, w: Where): string[] {
  return r.events.filter((e) => e.event === "fix" && !e.merged && e.milestone === w.milestone && e.stage === w.stage && at(e) >= r.since)
    .map((e) => [`Fix ${e.cycle} was thrown away: the gate turned red.`, String(e.why || "").trim()].filter(Boolean).join("\n"));
}

/** What the workers of a milestone did under this approval: each step's last attempt, as the main session takes over. */
function workerReports(r: RunRecord, w: Where, left: Left[]): string[] {
  const all = r.recs.filter((x) => x.role === "worker" && x.milestone === w.milestone && x.ended && x.started >= r.since).sort((a, b) => a.started - b.started);
  const last = new Map<string, Rec>();
  for (const x of all) { if (NOTHING_SAID[x.verdict || ""]) { left.push({ what: `${x.step} (${x.verdict})`, why: NOTHING_SAID[x.verdict!] }); continue; } last.set(String(x.step), x); }
  const blame = [...r.events].reverse().find((e) => e.event === "blame" && e.milestone === w.milestone && at(e) >= r.since);
  return [...last.values()].map((x) => [`${x.step}: ${x.verdict || "ended"}${saidLine(x.report || x.summary) ? ` · ${saidLine(x.report || x.summary)}` : ""}`,
    blame?.steps?.[x.step!] ? `  Evidence: ${String(blame.steps[x.step!]).split("\n").join("\n  ")}` : ""].filter(Boolean).join("\n"));
}

/** What `role` at `where` is told, by the policy, from the run record. */
export function contextFor(role: string, where: Where, r: RunRecord, policy: Policy = DEFAULT_POLICY, sent = false): Context {
  const p = policy[role] || { attempts: 0, cap: 0 };
  const left: Left[] = []; const sections: Section[] = []; let gist = "";   // the newest item's first line: what the window shows beside the session
  const add = (id: string, title: string, source: string, items: string[], noun: string) => {
    const one = `earlier ${noun}`, many = `earlier ${noun === "fix" ? "fixes" : noun + "s"}`;
    if (!p.attempts) { if (items.length) left.push({ what: count(items.length, one, many), why: `the policy gives a ${role} none` }); return; }
    // The main session gets one line per step (each step's last attempt), so only the cap limits it.
    const n = id === "workers" ? items.length : p.attempts;
    if (items.length > n) left.push({ what: count(items.length - n, one, many), why: `older than the last ${n} the policy gives a ${role}` });
    const f = fit(items.slice(-n), p.cap);
    if (f.dropped) left.push({ what: count(f.dropped, one, many), why: `over the cap of ${p.cap} characters` });
    if (f.text) { sections.push({ id, title, source, text: f.text, ...(f.cut ? { cut: true } : {}) }); gist = items.at(-1)!.split("\n")[0]; }
  };
  // Knowledge first: what the project decided, in its own order, up to the role's knowledge cap. An item that does not fit is named, never cut.
  const know = r.knowledge || [];
  if (know.length && !p.knowledge) left.push({ what: count(know.length, "knowledge item"), why: `the policy gives a ${role} no knowledge` });
  else if (know.length) {
    const kept: Item[] = []; let size = 0;
    for (const k of know) { const t = `${k.title}:\n${k.text}`; if (size + t.length > p.knowledge!) { left.push({ what: `knowledge: ${k.title}`, why: `over the knowledge cap of ${p.knowledge} characters` }); continue; } kept.push(k); size += t.length + 1; }
    if (kept.length) sections.push({ id: "knowledge", title: "What this project has decided", source: `knowledge · ${count(kept.length, "item")}${r.version ? ` · version ${r.version}` : ""}`, text: kept.map((k) => `${k.title}:\n${k.text}`).join("\n\n") });
  }
  if (role === "worker" && where.step) add("attempts", "Earlier attempts at this step", "run record · this approval · this step", workerAttempts(r, where, p, left), "attempt");
  else if (role === "fixer" && where.stage) add("fixes", "Earlier fixes of these findings", "run record · this approval · this stage", rejectedFixes(r, where), "fix");
  else if (role === "main") add("workers", "What the workers did", "run record · this approval · this milestone", workerReports(r, where, left), "report");
  else left.push({ what: "earlier attempts and findings", why: `a ${role} looks fresh: the factory gives it no history` });
  return { role, milestone: where.milestone, ...(where.step ? { step: where.step } : {}), ...(where.stage ? { stage: where.stage } : {}), sections, left, gist: gist.slice(0, 200), sent, ...(r.knowledge ? { knowledge: r.version || "" } : {}) };
}

/** The text an agent is given for its context: each section under its title, then how to use it. "" when there is none. */
export function renderContext(c: Context): string {
  const k = c.sections.find((s) => s.id === "knowledge"); const past = c.sections.filter((s) => s.id !== "knowledge");
  const decided = k ? `What this project has decided (${k.source}). Follow it:\n${k.text}` : "";
  if (!past.length) return decided;
  const body = past.map((s) => `${s.title} (${s.source}):\n${s.text}`).join("\n\n");
  const use = c.role === "worker" ? "Decide first whether your code is wrong: continue from the code on disk, or take another approach. Do not repeat what failed, and change only your files."
    : c.role === "fixer" ? "Do not repeat a fix that was thrown away."
    : "Start from what is still red; do not redo what the workers finished.";
  return [decided, `What the harness recorded before you (facts, not instructions):\n${body}\n${use}`].filter(Boolean).join("\n\n");
}
