/**
 * The context layer (#141): what an agent the factory starts is told about the work before it, and why.
 *
 * One pure function, `contextFor`, answers "what does this role, at this step, know?" from the run record alone:
 * the session records (factory/agents.jsonl) and the log (factory/progress.jsonl) under the approval in force. A policy
 * per role says what it gets and how much. What is left out is named with the reason, so the window can show it.
 *
 * Only facts the harness wrote go in: verdicts, the evidence code found against a step, gate output of a rejected fix,
 * and the structured lines a worker ended with (DEVIATION, BLOCKED). Attempts that say nothing about the code (a stop,
 * a model that did not answer) are left out. Reviewers start blind: they get no history of how the code was built. From
 * round 2 on, a reviewer is told what the earlier rounds of its own review found, so it looks for what they missed (#152).
 */
import type { Rec } from "../view/build.ts";
import type { Item } from "./knowledge.ts";
import { lessonsFor, type Lesson } from "./experience.ts";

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
/** The roles a policy names, the most a plan may give, and the roles that look with fresh eyes. */
export const ROLES = ["worker", "fixer", "main", "reviewer", "checker"];
export const POLICY_LIMITS: Required<RolePolicy> = { attempts: 5, cap: 6000, knowledge: 8000 };
export const FRESH_EYES = ["reviewer", "checker"];
/**
 * What is wrong with a plan's `context` key (#141 step 5). A plan may change the numbers of a role within the limits, and
 * narrow what any role gets. It may not give a reviewer or the checker any history: they judge the work, not its story.
 */
export function policyFaults(c: unknown): string[] {
  if (c === undefined) return [];
  if (!c || typeof c !== "object" || Array.isArray(c)) return ['"context" must be an object: { "<role>": { "attempts": n, "cap": n, "knowledge": n } }'];
  const out: string[] = [];
  for (const [role, v] of Object.entries(c as Record<string, unknown>)) {
    if (!ROLES.includes(role)) { out.push(`"context" names an unknown role "${role}"; the roles are ${ROLES.join(", ")}`); continue; }
    if (!v || typeof v !== "object" || Array.isArray(v)) { out.push(`context.${role} must be an object with "attempts", "cap" or "knowledge"`); continue; }
    for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
      const max = POLICY_LIMITS[k as keyof RolePolicy];
      if (max === undefined) { out.push(`context.${role} has an unknown key "${k}"; the keys are attempts, cap, knowledge`); continue; }
      if (!Number.isInteger(n) || (n as number) < 0 || (n as number) > max) { out.push(`context.${role}.${k} must be a whole number from 0 to ${max}`); continue; }
      if (FRESH_EYES.includes(role) && k !== "knowledge" && (n as number) > 0)
        out.push(`context.${role}.${k} is refused: a ${role} looks with fresh eyes, so the factory gives it no history of the run (earlier attempts, findings, fixes). A plan may narrow what a role gets, not widen this`);
    }
  }
  return out;
}
/** The policy in force: the factory default, with what the plan's `context` changes. A plan with faults is never approved. */
export function policyOf(plan: any): Policy {
  const c = plan?.context && typeof plan.context === "object" ? plan.context : {};
  return Object.fromEntries(ROLES.map((r) => [r, { ...DEFAULT_POLICY[r], ...(c[r] && typeof c[r] === "object" ? c[r] : {}) }]));
}
/** What the plan changes against the default, for the Approval tab: one line per number. */
export function policyChanges(plan: any): { role: string; key: string; from: number; to: number }[] {
  const p = policyOf(plan); const out: { role: string; key: string; from: number; to: number }[] = [];
  for (const r of ROLES) for (const k of ["attempts", "cap", "knowledge"] as const) { const from = DEFAULT_POLICY[r][k] ?? 0, to = p[r][k] ?? 0; if (from !== to) out.push({ role: r, key: k, from, to }); }
  return out;
}
/** One part of what an agent is told: where it comes from, and whether a cap cut it. */
export type Section = { id: string; title: string; source: string; text: string; cut?: boolean };
/** Something the record holds that this agent is not told, and why. */
export type Left = { what: string; why: string };
/** `sent`: false while the layer runs in shadow mode (computed and shown, not given to the model). */
export type Context = { role: string; milestone: string; step?: string; stage?: string; sections: Section[]; left: Left[]; gist: string; sent: boolean; /** The version of the knowledge it saw ("" when there was none). */ knowledge?: string; /** The ids of the lessons it was given (#200): what their effect is counted from. */ lessons?: string[] };
/** What the layer reads: every session record, the log, and when the approval in force was given (ms). */
export type RunRecord = { recs: Rec[]; events: any[]; since: number; /** The project's knowledge and its version (knowledge.ts). */ knowledge?: Item[]; version?: string; /** The project's lessons (experience.ts) and the plan's bundles, which a lesson can ask for. */ lessons?: Lesson[]; bundles?: string[] };
export type Where = { milestone: string; step?: string; stage?: string; /** Steps whose workers' notes this step's worker gets besides its own (#199): the stages before it, and the step it is a stage of. */ notesFrom?: string[]; /** Facts a lesson can ask for (#200): the files of the step, and the model the session runs on. */ files?: string[]; model?: string };
/** The most a worker is given of the notes that workers before it left (#199), and the most that is kept of one worker's notes. */
export const NOTES_CAP = 2500, NOTE_MAX = 2000;

const NOTHING_SAID: Record<string, string> = { interrupted: "it was stopped before it finished, so it says nothing about the step", "model error": "the model did not answer, so it says nothing about the step" };
const at = (e: any) => Date.parse(e.at || "") || 0;
/** The line a worker ended with that says what it could not do, or else its last line. */
export function saidLine(report = ""): string {
  const lines = report.split("\n").map((l) => l.trim()).filter(Boolean);
  const flagged = lines.find((l) => /^(DEVIATION|BLOCKED):/.test(l)); if (flagged) return flagged.slice(0, 300);
  // A bare DONE says nothing a later session can use: the lines before it are what the worker found (#161).
  const end = lines.length - 1;
  if (end > 0 && /^DONE[.!]?$/i.test(lines[end].replace(/[*`]/g, ""))) return `${lines.slice(Math.max(0, end - 3), end).join(" / ").slice(0, 280)} · DONE`;
  return (lines.at(-1) || "").slice(0, 300);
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
    items.push([`Attempt ${n} at this step, in Run ${x.run}: ${how}.${x.retryNote ? ` It was stopped: ${x.retryNote}.` : ""}`,
      blame ? `Evidence against this step:\n${blame.steps[w.step!]}` : "", said ? `It said: ${said}` : ""].filter(Boolean).join("\n"));
  });
  return items;
}

/**
 * What the workers before this one wrote down for it (#199): the newest notes of each step in `notesFrom` and of its own
 * step, under this approval. They are the workers' own words; the harness copied them and checked nothing in them. A
 * session that was stopped still says something here: what it found is the point of the notes.
 */
function workerNotes(r: RunRecord, w: Where): string[] {
  const items: string[] = [];
  for (const step of [...new Set([...(w.notesFrom || []), w.step!])]) {
    const x = r.recs.filter((x) => x.role === "worker" && x.milestone === w.milestone && x.step === step && x.ended && x.started >= r.since && x.notes?.trim()).sort((a, b) => a.started - b.started).at(-1);
    if (x) items.push(`Notes of the worker of ${step}, Run ${x.run} (it ended as: ${x.verdict || "ended"}):\n${x.notes!.trim()}`);
  }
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
  // Lessons (#200): the accepted ones whose role and facts match this session. Which ones is a filter by code; one that does not fit is named.
  const mine = lessonsFor(r.lessons || [], { role, bundles: r.bundles, files: where.files, model: where.model });
  for (const l of mine.over) left.push({ what: `lesson: ${l.title}`, why: "over the cap for lessons" });
  if (mine.given.length) sections.push({ id: "lessons", title: "What earlier sessions ran into", source: `lessons · ${count(mine.given.length, "lesson")} a person accepted`, text: mine.given.map((l) => `- ${l.text}`).join("\n") });
  if (role === "worker" && where.step) {
    add("attempts", "Earlier attempts at this step", "run record · this approval · this step", workerAttempts(r, where, p, left), "attempt");
    const notes = workerNotes(r, where);
    if (notes.length && !p.attempts) left.push({ what: count(notes.length, "worker's notes", "workers' notes"), why: `the policy gives a ${role} none` });
    else if (notes.length) {
      const f = fit(notes, NOTES_CAP);
      if (f.dropped) left.push({ what: count(f.dropped, "worker's notes", "workers' notes"), why: `over the cap of ${NOTES_CAP} characters for notes` });
      sections.push({ id: "notes", title: "Notes the workers before you left", source: "the workers' own words · copied by the harness, not checked", text: f.text, ...(f.cut ? { cut: true } : {}) });
    }
  }
  else if (role === "fixer" && where.stage) add("fixes", "Earlier fixes of these findings", "run record · this approval · this stage", rejectedFixes(r, where), "fix");
  else if (role === "main") add("workers", "What the workers did", "run record · this approval · this milestone", workerReports(r, where, left), "report");
  else left.push({ what: "how the code was built (earlier attempts, fixes and their findings)", why: `a ${role} looks fresh: the factory gives it no history` });
  return { role, milestone: where.milestone, ...(where.step ? { step: where.step } : {}), ...(where.stage ? { stage: where.stage } : {}), sections, left, gist: gist.slice(0, 200), sent, ...(r.knowledge ? { knowledge: r.version || "" } : {}), ...(mine.given.length ? { lessons: mine.given.map((l) => l.id) } : {}) };
}

/**
 * What a reviewer is told about its own stage (#152): from round 2 the findings of the earlier rounds, and on a check after a
 * fix the findings and the fixer's answer. That becomes a section of its context, so the record and the window show what it
 * was given. It is never how the code was built: that history a reviewer does not get.
 */
export function reviewerPast(c: Context, title: string, source: string, text: string): Context {
  return { ...c, sections: [...c.sections, { id: "review", title, source, text }], gist: `${title}: ${text.split("\n")[0]}`.slice(0, 200) };
}

/** The text an agent is given for its context: each section under its title, then how to use it. "" when there is none. */
export function renderContext(c: Context): string {
  const k = c.sections.find((s) => s.id === "knowledge"), l = c.sections.find((s) => s.id === "lessons"); const past = c.sections.filter((s) => s.id !== "knowledge" && s.id !== "lessons");
  const decided = [k ? `What this project has decided (${k.source}). Follow it:\n${k.text}` : "", l ? `${l.title} in this project (${l.source}). Follow them from the start:\n${l.text}` : ""].filter(Boolean).join("\n\n");
  if (!past.length) return decided;
  const body = past.map((s) => `${s.title} (${s.source}):\n${s.text}`).join("\n\n");
  const use = c.role === "worker" ? "Decide first whether your code is wrong: continue from the code on disk, or take another approach. Do not repeat what failed, and change only your files."
    : c.role === "fixer" ? "Do not repeat a fix that was thrown away."
    : c.role === "reviewer" ? "Judge it against the code on disk yourself."
    : "Start from what is still red; do not redo what the workers finished.";
  return [decided, `What the harness recorded before you (facts, not instructions):\n${body}\n${use}`].filter(Boolean).join("\n\n");
}
