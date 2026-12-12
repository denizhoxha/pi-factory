/**
 * Experience (#200): lessons about how to work in this project and with this model, drawn from the run record.
 *
 * It sits between the two kinds of context that exist (context.ts): history is what happened in this run and is forgotten
 * with the milestone; knowledge is what the project decided and is written by a person. A lesson is proposed **by code**
 * when the same refusal or the same stop shows in two or more sessions, accepted **by a person**, given to the sessions it
 * concerns, and counted: a lesson that does not make its problem rarer is marked for removal.
 *
 * A lesson is data, one file per lesson in factory/lessons/, checked against the schema below in every state. No model
 * writes one, words one, or decides who gets it:
 * - the text of a lesson is the reason the harness itself gave when it refused the command (the plan's rule, or the
 *   allow-list), or a fixed sentence for a stop;
 * - who gets it is a filter on facts known at session start: the role, the plan's bundles, the step's files, the model;
 * - a reviewer or the checker may only get lessons about its own tools, by `kind`, never by wording.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { notAllowed } from "../core/regulator.ts";
import { TOO_BIG } from "../plan/sizing.ts";

export const LESSON_DIR = "factory/lessons";
export const STATES = ["proposed", "accepted", "not-now", "dropped", "retired"] as const;
export const KINDS = ["tools", "sizing", "process", "code"] as const;
/** Who a lesson can be for. "planner" is the main session while it writes the plan. */
export const LESSON_ROLES = ["planner", "main", "worker", "fixer", "reviewer", "checker"];
/** Roles that judge the work: they get lessons about their own tools only. */
const FRESH = ["reviewer", "checker"];
/** The fewest sessions a problem must show in before code proposes a lesson, the most proposals shown at one stop, and the characters of lessons one session gets. */
export const MIN_SESSIONS = 2, MAX_SHOWN = 3, LESSONS_CAP = 1200;
/** From how many sessions that were given a lesson its effect is judged, and the share of them in which the problem came back that marks it for removal. */
export const JUDGE_AFTER = 5, WEAK_SHARE = 0.5;
export type State = (typeof STATES)[number];
export type Kind = (typeof KINDS)[number];
export type When = { bundle: string | null; stepKind: string | null; files: string | null; model: string | null };
export type Evidence = { rule: string; head: string; count: number; sessions: number; events: { at: string; event: string; session: string; summary: string }[] };
export type Lesson = {
  schema: 1; id: string; state: State; scope: "project" | "model"; kind: Kind; title: string; text: string; for: string[]; when: When; evidence: Evidence;
  learnedOn: { piFactory: string; model: string; revision: number };
  history: { state: State; at: string; by: "harness" | "person"; note?: string }[];
  effect: { givenTo: number; recurredIn: number; lastSeen: string | null };
};
/** The state changes a record may make. accepted → accepted is a person changing the wording. */
const NEXT: Record<State, State[]> = { proposed: ["accepted", "not-now", "dropped"], accepted: ["accepted", "dropped", "retired"], "not-now": [], dropped: [], retired: [] };

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const whole = (v: unknown) => Number.isInteger(v) && (v as number) >= 0;
const text = (v: unknown, max: number) => typeof v === "string" && !!v.trim() && v.length <= max;

/** What is wrong with a lesson record, by code. A record with a fault is never given to a session and never shown as a lesson. */
export function lessonFaults(l: unknown): string[] {
  if (!isObj(l)) return ["a lesson must be an object"];
  const p: string[] = [];
  if (l.schema !== 1) p.push('"schema" must be 1');
  if (typeof l.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,80}$/.test(l.id)) p.push('"id" must be a short name of lower-case letters, digits and "-"');
  if (!STATES.includes(l.state)) p.push(`"state" must be one of ${STATES.join(", ")}`);
  if (l.scope !== "project" && l.scope !== "model") p.push('"scope" must be "project" or "model"');
  if (!KINDS.includes(l.kind)) p.push(`"kind" must be one of ${KINDS.join(", ")}`);
  if (l.scope === "model" && l.kind !== "tools" && l.kind !== "sizing") p.push('only "tools" and "sizing" lessons may have the scope "model": what a project\'s code taught stays in the project');
  if (!text(l.title, 160)) p.push('"title" must be a line of at most 160 characters');
  if (!text(l.text, 600)) p.push('"text" must say in at most 600 characters what a session is told');
  if (!Array.isArray(l.for) || !l.for.length || l.for.some((r: unknown) => !LESSON_ROLES.includes(r as string))) p.push(`"for" must list one or more of ${LESSON_ROLES.join(", ")}`);
  else if (l.kind !== "tools" && l.for.some((r: string) => FRESH.includes(r))) p.push(`a ${l.for.filter((r: string) => FRESH.includes(r)).join(" or ")} may only get lessons of the kind "tools": it judges the work with fresh eyes, so nothing about the code or its history reaches it`);
  if (!isObj(l.when) || ["bundle", "stepKind", "files", "model"].some((k) => l.when[k] !== null && !text(l.when[k], 200)) || Object.keys(l.when).some((k) => !["bundle", "stepKind", "files", "model"].includes(k)))
    p.push('"when" must have exactly "bundle", "stepKind", "files" and "model", each null or a string');
  else if (l.when.stepKind !== null) p.push('"when.stepKind" must be null: a plan does not name kinds of steps yet, so nothing could match it');
  const e = l.evidence;
  if (!isObj(e) || !text(e.rule, 80) || typeof e.head !== "string" || !whole(e.count) || !whole(e.sessions) || !Array.isArray(e.events) || !e.events.length
    || e.events.some((x: unknown) => !isObj(x) || !text(x.at, 40) || !text(x.event, 40) || typeof x.session !== "string" || typeof x.summary !== "string")) p.push('"evidence" must have a rule, a head, counts and one or more event lines: a lesson without evidence cannot be proposed');
  else if (e.sessions < MIN_SESSIONS || e.count < e.sessions) p.push(`"evidence" must show the problem in ${MIN_SESSIONS} or more sessions`);
  if (!isObj(l.learnedOn) || typeof l.learnedOn.piFactory !== "string" || typeof l.learnedOn.model !== "string" || !whole(l.learnedOn.revision)) p.push('"learnedOn" must have "piFactory", "model" and "revision"');
  if (!isObj(l.effect) || !whole(l.effect.givenTo) || !whole(l.effect.recurredIn) || (l.effect.lastSeen !== null && typeof l.effect.lastSeen !== "string")) p.push('"effect" must have "givenTo", "recurredIn" and "lastSeen"');
  const h = l.history;
  if (!Array.isArray(h) || !h.length || h.some((x: unknown) => !isObj(x) || !STATES.includes(x.state) || !text(x.at, 40) || (x.by !== "harness" && x.by !== "person") || (x.note !== undefined && typeof x.note !== "string")))
    p.push('"history" must list every change of state with "state", "at" and "by" ("harness" or "person"): a model never appears here');
  else {
    if (h[0].state !== "proposed" || h[0].by !== "harness") p.push("the history must start with the harness proposing the lesson");
    for (let i = 1; i < h.length; i++) {
      if (!NEXT[h[i - 1].state as State].includes(h[i].state)) p.push(`the history goes from ${h[i - 1].state} to ${h[i].state}, which no lesson may do`);
      else if (h[i].state === "retired" ? h[i].by !== "harness" : h[i].by !== "person") p.push(`${h[i].state} is ${h[i].state === "retired" ? "the harness's" : "a person's"} to decide, not ${h[i].by === "person" ? "a person's" : "the harness's"}`);
    }
    if (h[h.length - 1].state !== l.state) p.push(`"state" is ${l.state}, but the history ends with ${h[h.length - 1].state}`);
  }
  return p;
}

/** The lesson after a change of state (or, for an accepted one, of its wording), or why that is refused. */
export function move(l: Lesson, to: State, by: "harness" | "person", at: string, o: { note?: string; text?: string } = {}): { lesson?: Lesson; fault?: string } {
  if (!NEXT[l.state].includes(to)) return { fault: `a lesson that is ${l.state} cannot become ${to}` };
  if (o.text !== undefined && to !== "accepted") return { fault: "the wording can only be changed when a lesson is accepted" };
  if (to === "accepted" && l.state === "accepted" && (o.text === undefined || o.text.trim() === l.text)) return { fault: "the lesson is accepted already" };
  const next: Lesson = { ...l, state: to, ...(o.text !== undefined ? { text: o.text.trim() } : {}),
    history: [...l.history, { state: to, at, by, ...(o.note || (o.text !== undefined && o.text.trim() !== l.text) ? { note: o.note || "the wording was changed" } : {}) }] };
  const faults = lessonFaults(next);
  return faults.length ? { fault: faults[0] } : { lesson: next };
}

// ---------- the records on disk ----------
/** The lesson files of one folder: the ones that pass the schema, by id, and the ones that do not, with their faults. */
function readDir(dir: string, label: string): { lessons: Lesson[]; refused: { file: string; faults: string[] }[] } {
  const lessons: Lesson[] = []; const refused: { file: string; faults: string[] }[] = [];
  if (!existsSync(dir)) return { lessons, refused };
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".json")).sort()) {
    let l: unknown; try { l = JSON.parse(readFileSync(join(dir, f), "utf8")); } catch { refused.push({ file: `${label}/${f}`, faults: ["it is not valid JSON"] }); continue; }
    const faults = lessonFaults(l); if (!faults.length && (l as Lesson).id !== f.replace(/\.json$/, "")) faults.push(`its "id" is not the file's name`);
    if (faults.length) refused.push({ file: `${label}/${f}`, faults }); else lessons.push(l as Lesson);
  }
  return { lessons, refused };
}
/** Every lesson of the project that passes the schema, by id, and the files that do not, with their faults. */
export const readLessons = (root: string) => readDir(join(root, LESSON_DIR), LESSON_DIR);
export function writeLesson(root: string, l: Lesson): void {
  mkdirSync(join(root, LESSON_DIR), { recursive: true }); writeFileSync(join(root, LESSON_DIR, `${l.id}.json`), JSON.stringify(l, null, 1) + "\n");
}
/** A short hash of the lessons in force: the same accepted lessons with the same wording, the same version. "" when there is none. */
export function lessonsVersion(lessons: Lesson[]): string {
  const on = lessons.filter((l) => l.state === "accepted"); if (!on.length) return "";
  return createHash("sha256").update(on.map((l) => `${l.id}\n${l.text}\n${l.for.join(",")}`).sort().join("\n\0")).digest("hex").slice(0, 12);
}

// ---------- code proposes, from repetition ----------
/** What the harness says for a refusal it decides itself (guard.ts), as a session is told up front. */
const BUILT_IN: Record<string, string> = {
  "disk-scan": "Search inside the project folder only (for example: find . -name ...). A search of the whole disk or the home folder is refused.",
  "bare-wait-loop": "Do not wait in a loop that only sleeps. Run the thing you are waiting for directly, in the foreground.",
  "delete-outside": "Delete only inside the project folder or a temp folder. A delete anywhere else is refused.",
  "off-list": "Write only the files your step lists, and scratch/. A write to any other file is refused, and what a shell command wrote there is dropped.",
};
const ROLE_NAME: Record<string, string> = { planner: "The planner", main: "The main session", worker: "Workers", fixer: "Fixers", reviewer: "Reviewers", checker: "The checker" };
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
/** The first two sentences of a reason, without the line that only says not to try again. */
const short = (reason: string) => reason.replace(/\s*Do not try another way of running the same thing\..*$/s, "").replace(/^\[[\w-]+\]\s*/, "").trim().slice(0, 500);
export type Facts = { plan: { rules?: { id?: string; match?: string; reason?: string }[]; [k: string]: any } | null; root: string; piFactory: string; revision: number; now: string; models: Record<string, string> };

/** Verdicts and stops that are a way of working, not a refusal: what a session is told, who is told, and how the title reads. All fixed, by code. */
const PROCESS: Record<string, { say: string; for: string[]; what: string }> = {
  deviation: { say: "Build exactly what your step says. If it cannot be built as written, end with BLOCKED and the reason; do not build something else in its place.", for: ["worker"], what: "built something other than their step" },
  blocked: { say: "Workers ended with BLOCKED on steps that needed something their step did not give them. Give every step the files and the interfaces it depends on, and order the steps so that what a step needs exists before it.", for: ["planner"], what: "said BLOCKED" },
};
export const FIX_RULE = "fix-not-merged";
export type Problem = { rule: string; head: string; summary: string; kind: Kind };
/** The problem an event of the log shows, if it is one a lesson can be drawn from: the rule that refused (or the verdict, or the stage a fix left red), and what it was about. */
export function problemOf(e: any): Problem | null {
  if (e?.event === "regulated" && typeof e.rule === "string" && e.rule !== "fetch-hosts") return { rule: e.rule, head: e.rule === "not-allowed" ? String(e.head || "") : "", summary: String(e.command || "").slice(0, 160), kind: "tools" };
  if (e?.event === "off-list") return { rule: "off-list", head: "", summary: String(e.path || "").slice(0, 160), kind: "tools" };
  if (e?.event === "worker" && e.verdict === TOO_BIG) return { rule: TOO_BIG, head: "", summary: `${e.milestone}/${e.step}: ${e.tokensOut} output tokens, ${e.turns} turns, no file of the step written`, kind: "sizing" };
  if (e?.event === "worker" && PROCESS[e.verdict]) return { rule: e.verdict, head: "", summary: `${e.milestone}/${e.step}: ${String(e.summary || "").replace(/\s+/g, " ").slice(0, 120)}`, kind: "process" };
  // A fix that was thrown away because its stage was still red after it. One that the person's stop ended is not a problem.
  if (e?.event === "fix" && e.merged === false && typeof e.stage === "string" && e.stage && e.why !== "the run was stopped") return { rule: FIX_RULE, head: e.stage, summary: `${e.milestone}, cycle ${e.cycle}: ${String(e.why || "").replace(/\s+/g, " ").slice(0, 120)}`, kind: "code" };
  return null;
}
/** The role of the session an event came from: its own word, else what the event is about. */
const roleOf = (e: any): string => e.role || (e.event === "worker" ? "worker" : e.event === "fix" ? "fixer" : "");
const sameProblem = (l: Lesson, e: any) => { const p = problemOf(e); return !!p && p.rule === l.evidence.rule && p.head === l.evidence.head; };

/**
 * The lessons code draws from the log: one for each problem that shows in MIN_SESSIONS or more sessions. Only events that
 * name their session count (an agent the harness started writes it; older logs do not have it). The wording comes from
 * the harness's own reason for the refusal, so a problem the harness has no fixed reason for gets no lesson.
 */
export function drafts(events: any[], f: Facts): Lesson[] {
  const groups = new Map<string, Problem & { events: any[] }>();
  for (const e of events) {
    const p = problemOf(e); if (!p || !e.session || !LESSON_ROLES.includes(roleOf(e))) continue;
    const k = `${p.rule}\0${p.head}`; if (!groups.has(k)) groups.set(k, { ...p, events: [] }); groups.get(k)!.events.push(e);
  }
  const out: Lesson[] = [];
  for (const g of groups.values()) {
    const sessions = [...new Set(g.events.map((e) => String(e.session)))]; if (sessions.length < MIN_SESSIONS) continue;
    const from = LESSON_ROLES.filter((r) => g.events.some((e) => roleOf(e) === r));
    const sizing = g.kind === "sizing"; const last = g.events[g.events.length - 1]; const proc = g.kind === "process" ? PROCESS[g.rule] : undefined;
    const roles = proc ? proc.for : from;   // who is told: the sessions it happened in, or for a way of working the role that can change it
    const planRule = (f.plan?.rules || []).find((r) => r.id === g.rule);
    const say = sizing ? "Write a first version of your step's file within your first turns, then test and refine it. Sessions that explored first had written nothing when they were stopped."
      : proc ? proc.say
      : g.kind === "code" ? `A fix for the stage "${g.head}" is thrown away when the stage is still red after it. Before you end, run that stage's own check with the \`check\` tool and read its output; end only when it passes, or say what keeps it red.`
      : g.rule === "not-allowed" ? short(notAllowed(String(last.command || g.head), f.plan, f.root)?.reason || "") : short(planRule?.reason || BUILT_IN[g.rule] || "");
    if (!say) continue;
    const what = sizing ? "ran out of their limit before they wrote a file of their step" : proc ? proc.what : g.kind === "code" ? `left the stage "${g.head}" red after a fix`
      : g.rule === "off-list" ? "tried to write a file outside their step" : `were refused ${g.head ? `\`${g.head}\`` : `a command by the rule "${g.rule}"`}`;
    const who = from.map((r) => ROLE_NAME[r]).join(" and ");
    const models = sessions.map((s) => f.models[s]).filter(Boolean); const model = [...new Set(models)].sort((a, b) => models.filter((x) => x === b).length - models.filter((x) => x === a).length)[0] || "";
    out.push({ schema: 1, id: slug(`${g.kind}-${g.rule}${g.head ? `-${g.head}` : ""}`), state: "proposed", scope: "project", kind: g.kind,
      title: `${who} ${what} ${g.events.length} times in ${sessions.length} sessions`, text: say, for: roles, when: { bundle: null, stepKind: null, files: null, model: null },
      evidence: { rule: g.rule, head: g.head, count: g.events.length, sessions: sessions.length,
        events: g.events.slice(-5).map((e) => ({ at: String(e.at), event: String(e.event), session: String(e.session).slice(0, 8), summary: problemOf(e)!.summary })) },
      learnedOn: { piFactory: f.piFactory, model, revision: f.revision }, history: [{ state: "proposed", at: f.now, by: "harness" }], effect: { givenTo: 0, recurredIn: 0, lastSeen: String(last.at) } });
  }
  return out.sort((a, b) => b.evidence.sessions - a.evidence.sessions || a.id.localeCompare(b.id));
}
/**
 * Write the drafts that are new. A lesson that exists, in any state, is not proposed again: "not now" and "dropped" are a
 * person's answer to this evidence. Returns the ones written.
 */
export function propose(root: string, events: any[], f: Facts): Lesson[] {
  const have = new Set([...readLessons(root).lessons.map((l) => l.id), ...readLessons(root).refused.map((r) => r.file.replace(/^.*\/|\.json$/g, ""))]);
  const fresh = drafts(events, f).filter((l) => !have.has(l.id) && !lessonFaults(l).length);
  for (const l of fresh) writeLesson(root, l);
  return fresh;
}

// ---------- who gets a lesson ----------
export type Who = { role: string; bundles?: string[]; files?: string[]; model?: string };
const glob = (pattern: string) => new RegExp(`^${pattern.split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
/** Whether an accepted lesson is for this session: its role, and every fact its `when` names. */
export function matches(l: Lesson, w: Who): boolean {
  if (l.state !== "accepted" || !l.for.includes(w.role)) return false;
  if (l.when.bundle !== null && !(w.bundles || []).some((b) => b.split("@")[0] === l.when.bundle)) return false;
  if (l.when.files !== null && !(w.files || []).some((x) => glob(l.when.files!).test(x))) return false;
  return l.when.model === null || l.when.model === w.model;
}
/**
 * The lessons a session starts with, and the ones that match but do not fit. When more match than fit, the ones whose
 * problem was seen last go first, then the ones seen most often.
 */
export function lessonsFor(lessons: Lesson[], w: Who, cap = LESSONS_CAP): { given: Lesson[]; over: Lesson[] } {
  const mine = lessons.filter((l) => matches(l, w)).sort((a, b) => String(b.effect.lastSeen || "").localeCompare(String(a.effect.lastSeen || "")) || b.evidence.count - a.evidence.count || a.id.localeCompare(b.id));
  const given: Lesson[] = []; const over: Lesson[] = []; let size = 0;
  for (const l of mine) { if (size + l.text.length + 3 > cap) { over.push(l); continue; } given.push(l); size += l.text.length + 3; }
  return { given, over };
}

// ---------- whether a lesson earns its place ----------
/**
 * For each accepted lesson: how many sessions were given it (each session's record names the lessons it got), in how many
 * of those its problem came back, and when the problem was seen last. `weak`: given often enough to judge, and the problem
 * came back in half of those sessions or more. A person decides whether it goes.
 */
export function effects(lessons: Lesson[], recs: { id: string; context?: { lessons?: string[] } }[], events: any[]): Record<string, { givenTo: number; recurredIn: number; lastSeen: string | null; weak: boolean }> {
  const out: Record<string, { givenTo: number; recurredIn: number; lastSeen: string | null; weak: boolean }> = {};
  for (const l of lessons.filter((x) => x.state === "accepted")) {
    // The main session has no record: the harness logs what it gave it ("lessons-given").
    const given = new Set([...recs.filter((r) => r.context?.lessons?.includes(l.id)).map((r) => r.id), ...events.filter((e) => e.event === "lessons-given" && e.session && Array.isArray(e.lessons) && e.lessons.includes(l.id)).map((e) => String(e.session))]);
    const seen = events.filter((e) => sameProblem(l, e));
    const again = new Set(seen.filter((e) => given.has(String(e.session))).map((e) => String(e.session)));
    out[l.id] = { givenTo: given.size, recurredIn: again.size, lastSeen: seen.length ? String(seen[seen.length - 1].at) : l.effect.lastSeen, weak: given.size >= JUDGE_AFTER && again.size / given.size >= WEAK_SHARE };
  }
  return out;
}
/** Store what was counted on the accepted lessons whose numbers changed. Returns their ids. */
export function recordEffects(root: string, recs: { id: string; context?: { lessons?: string[] } }[], events: any[]): string[] {
  const { lessons } = readLessons(root); const now = effects(lessons, recs, events); const changed: string[] = [];
  for (const l of lessons) {
    const e = now[l.id]; if (!e || (e.givenTo === l.effect.givenTo && e.recurredIn === l.effect.recurredIn && e.lastSeen === l.effect.lastSeen)) continue;
    writeLesson(root, { ...l, effect: { givenTo: e.givenTo, recurredIn: e.recurredIn, lastSeen: e.lastSeen } }); changed.push(l.id);
  }
  return changed;
}

// ---------- lessons that travel with the model ----------
/**
 * A lesson about the harness's own rules (a built-in refusal, or "step too big") is about the model, not about this
 * project: when a person accepts it, a copy goes to the factory's home folder, in `lessons/<model>/`, and every other
 * project that works with that model starts with it. What a project's plan, command list or code taught stays there.
 */
export const travels = (l: Lesson): boolean => (l.kind === "tools" || l.kind === "sizing") && (l.evidence.rule === TOO_BIG || l.evidence.rule in BUILT_IN) && !!modelOf(l);
const modelOf = (l: Lesson): string => l.when.model || l.learnedOn.model;
export const HOME_LESSONS = "lessons";
const homeDir = (home: string, model: string) => join(home, HOME_LESSONS, slug(model) || "model");
/** The lessons the home folder holds for a model that pass the schema. */
export const homeLessons = (home: string, model: string): Lesson[] => (model ? readDir(homeDir(home, model), HOME_LESSONS).lessons.filter((l) => l.scope === "model" && l.when.model === model) : []);
const writeHome = (home: string, l: Lesson) => { const d = homeDir(home, l.when.model!); mkdirSync(d, { recursive: true }); writeFileSync(join(d, `${l.id}.json`), JSON.stringify(l, null, 1) + "\n"); };
/** An accepted lesson that travels is copied to the home folder, for its model. Returns whether it was. */
export function share(home: string, l: Lesson): boolean {
  if (l.state !== "accepted" || !travels(l)) return false;
  const copy: Lesson = { ...l, scope: "model", when: { ...l.when, model: modelOf(l) }, effect: { givenTo: 0, recurredIn: 0, lastSeen: l.effect.lastSeen } };
  if (lessonFaults(copy).length) return false;
  writeHome(home, copy); return true;
}
/** A lesson a person dropped, or the harness retired because it did not help, stops travelling: the home copy gets the same end. */
export function unshare(home: string, l: Lesson, to: "dropped" | "retired", at: string, note: string): boolean {
  const mine = homeLessons(home, modelOf(l)).find((x) => x.id === l.id && x.state === "accepted"); if (!mine) return false;
  // An accepted lesson may always be dropped by a person or retired by the harness, so the move gives a lesson.
  writeHome(home, move(mine, to, to === "retired" ? "harness" : "person", at, { note }).lesson!); return true;
}
/**
 * The home folder's lessons for the models this project works with come into the project, once: a file in factory/lessons/
 * like any other, so the approval names it, it is counted here, and a person can drop it here. A project that has a
 * lesson of that id already, in any state, keeps its own. Returns the ones written.
 */
export function adopt(root: string, home: string, models: string[]): Lesson[] {
  const have = new Set([...readLessons(root).lessons.map((l) => l.id), ...readLessons(root).refused.map((r) => r.file.replace(/^.*\/|\.json$/g, ""))]);
  const out: Lesson[] = [];
  for (const m of [...new Set(models.filter(Boolean))]) for (const l of homeLessons(home, m)) {
    if (l.state !== "accepted" || have.has(l.id)) continue;
    const mine: Lesson = { ...l, effect: { givenTo: 0, recurredIn: 0, lastSeen: null } };
    writeLesson(root, mine); have.add(l.id); out.push(mine);
  }
  return out;
}

// ---------- the harness retires ----------
/** From how many sessions that were given a lesson the harness itself retires one that does not help. Between JUDGE_AFTER and this it is only marked. */
export const RETIRE_AFTER = 10;
/**
 * Why an accepted lesson is retired, or "": what it warns of can no longer happen (the plan has no such rule any more, or
 * the command is on the list now), or it was given to RETIRE_AFTER sessions or more and the problem came back in half of them.
 * A lesson whose problem stopped stays: that is the lesson working.
 */
export function retireWhy(l: Lesson, fx: { givenTo: number; recurredIn: number } | undefined, f: Pick<Facts, "plan" | "root">): { why: string; weak: boolean } | null {
  if (l.state !== "accepted") return null;
  const r = l.evidence.rule;
  if (l.kind === "tools" && r === "not-allowed") { if (l.evidence.head && !notAllowed(l.evidence.head, f.plan, f.root)) return { why: `\`${l.evidence.head}\` is on the command list now, so nothing refuses it`, weak: false }; }
  else if (l.kind === "tools" && !(r in BUILT_IN) && !(f.plan?.rules || []).some((x) => x.id === r)) return { why: `the plan has no rule "${r}" any more`, weak: false };
  if (fx && fx.givenTo >= RETIRE_AFTER && fx.recurredIn / fx.givenTo >= WEAK_SHARE) return { why: `it was given to ${fx.givenTo} sessions and the problem came back in ${fx.recurredIn} of them`, weak: true };
  return null;
}
/** Retire what retireWhy names. The harness writes the reason into the lesson's history. Returns the retired ones with the reason. */
export function retire(root: string, home: string, recs: { id: string; context?: { lessons?: string[] } }[], events: any[], f: Pick<Facts, "plan" | "root" | "now">): { id: string; why: string }[] {
  const { lessons } = readLessons(root); const fx = effects(lessons, recs, events); const out: { id: string; why: string }[] = [];
  for (const l of lessons) {
    const w = retireWhy(l, fx[l.id], f); if (!w) continue;
    writeLesson(root, move(l, "retired", "harness", f.now, { note: w.why }).lesson!); out.push({ id: l.id, why: w.why });
    if (w.weak) unshare(home, l, "retired", f.now, w.why);
  }
  return out;
}

// ---------- the planner: what this model managed before ----------
/**
 * What the planner is told when it sizes steps: for each step workers built in this project, whether one session did it,
 * from the session records. One line per step, the newest last, at most `max`. "" when no worker has run.
 */
export function sizingTable(recs: { role: string; milestone: string; step?: string; files?: string[]; verdict?: string; turns: number; tokensOut: number; started: number; model: string }[], max = 12): string {
  const k = (n: number) => (n >= 2000 ? `${Math.round(n / 1000)}k` : String(n));
  const steps = new Map<string, typeof recs>();
  for (const r of recs.filter((x) => x.role === "worker" && x.step && x.verdict && x.verdict !== "interrupted" && x.verdict !== "model error").sort((a, b) => a.started - b.started)) {
    const key = `${r.milestone}/${r.step}`; steps.set(key, [...(steps.get(key) || []), r]);
  }
  const lines = [...steps].map(([key, rs]) => {
    const first = rs[0]; const files = first.files?.length ? `${first.files.length} file${first.files.length === 1 ? "" : "s"}` : "files not recorded";
    const big = rs.find((r) => r.verdict === TOO_BIG);
    const how = big ? `too big for one session (stopped after ${k(big.tokensOut)} output tokens and ${big.turns} turns with no file written)`
      : first.verdict === "done" && rs.length === 1 ? `done in one session (${first.turns} turns, ${k(first.tokensOut)} output tokens)`
      : `${rs.length} sessions (${rs.map((r) => r.verdict).join(", ")}; ${k(rs.reduce((n, r) => n + r.tokensOut, 0))} output tokens in all)`;
    return `- ${key} (${files}${first.model ? `, ${first.model}` : ""}): ${how}`;
  });
  return lines.slice(-max).join("\n");
}

// ---------- what the window shows ----------
/** The lessons as the window lists them: the proposals that wait (the first MAX_SHOWN), the ones in force with their effect, and the records the schema refuses. */
export function lessonsView(root: string, recs: { id: string; context?: { lessons?: string[] } }[], events: any[]) {
  const { lessons, refused } = readLessons(root); const fx = effects(lessons, recs, events);
  const card = (l: Lesson) => ({ id: l.id, kind: l.kind, title: l.title, text: l.text, for: l.for, when: l.when, evidence: l.evidence });
  const waiting = lessons.filter((l) => l.state === "proposed").sort((a, b) => b.evidence.sessions - a.evidence.sessions || a.id.localeCompare(b.id));
  return { proposed: waiting.slice(0, MAX_SHOWN).map(card), more: Math.max(0, waiting.length - MAX_SHOWN),
    accepted: lessons.filter((l) => l.state === "accepted").map((l) => ({ ...card(l), effect: fx[l.id], scope: l.scope })),
    retired: lessons.filter((l) => l.state === "retired").map((l) => ({ id: l.id, title: l.title, why: l.history[l.history.length - 1].note || "" })), version: lessonsVersion(lessons), refused };
}
