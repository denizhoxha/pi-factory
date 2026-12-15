/**
 * Steps too big for the model that builds them (#199). Everything here is decided by code:
 *
 * - **Noticing early.** A worker that reached a limit of turns or output tokens and has changed none of its step's files on
 *   disk is stopped with the verdict "step too big", long before its budget is gone.
 * - **A split.** The step is replaced by 2 to 6 chained stages, each with its own files and a check a worker can run. A model
 *   words the stages; the checks below decide whether the proposal may be shown to a person at all. The split is a file of
 *   its own (factory/splits/), approved by hash like an approach note. plan.json, the contract, the tests and the gate stay.
 * - **Stages in an approach note.** The same data, written as bullets under "## Stages", checked by the same code.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { judged } from "../core/regulator.ts";
import { mayWrite } from "../core/treeguard.ts";

// ---------- noticing early ----------
/** The verdict of a worker stopped for it, and of its session record. */
export const TOO_BIG = "step too big";
export type ProgressLimits = { turns: number; tokens: number };
export const PROGRESS_DEFAULTS: ProgressLimits = { turns: 12, tokens: 40_000 };
/**
 * `"progress"` in factory/settings.json: `false` turns the check off; a value that is not a positive number keeps its default.
 *
 * A stage of a split is not watched unless the person sets `"stages": { "turns", "tokens" }` there. In the cube run (#173) the
 * two stages that were built wrote their file after 55 turns and 169k output tokens, and after 26 turns and 135k: a model that
 * reasons probes long before it writes, and the step's limit would have stopped both. A stage cannot be split again, so its
 * budget is its limit.
 */
export function progressLimits(setting: unknown, stage = false): ProgressLimits | null {
  if (setting === false) return null;
  const s = (setting && typeof setting === "object" ? setting : {}) as Record<string, unknown>;
  const num = (v: unknown, d: number) => (typeof v === "number" && v > 0 ? v : d);
  if (!stage) return { turns: num(s.turns, PROGRESS_DEFAULTS.turns), tokens: num(s.tokens, PROGRESS_DEFAULTS.tokens) };
  const st = s.stages; if (!st || typeof st !== "object") return null;
  return { turns: num((st as any).turns, PROGRESS_DEFAULTS.turns), tokens: num((st as any).tokens, PROGRESS_DEFAULTS.tokens) };
}
/** The verdicts after which a stage's next attempt runs on the stronger model: it was too much for one session of the worker's model. */
export const TOO_MUCH = [TOO_BIG, "over budget", "thinking loop"];
const hashOf = (f: string) => createHash("sha256").update(readFileSync(f)).digest("hex");
/** What one entry of a step's file list looks like on disk now: a file's hash, a folder's files and their hashes, "" when it is not there. */
function mark(dir: string, entry: string): string {
  const p = join(dir, entry);
  if (!existsSync(p)) return "";
  if (!statSync(p).isDirectory()) return hashOf(p);
  const walk = (d: string): string[] => readdirSync(d).sort().flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [`${join(d, n)}:${hashOf(join(d, n))}`]));
  return createHash("sha256").update(walk(p).join("\n")).digest("hex");
}
/** The step's files as they are on disk when the worker starts. */
export const fileMarks = (dir: string, files: string[]): Record<string, string> => Object.fromEntries(files.map((f) => [f, mark(dir, f)]));
/** Whether any of the step's files is different from when the worker started: written, changed or removed. */
export const wroteAny = (dir: string, marks: Record<string, string>): boolean => Object.entries(marks).some(([f, m]) => mark(dir, f) !== m);
/**
 * Whether this attempt is watched: a first attempt always (it has something to write), a rework only while one of the
 * step's files does not exist yet. A rework of code that is there may rightly end without a change.
 */
export const watched = (rework: number, marks: Record<string, string>): boolean => !rework || Object.values(marks).some((m) => !m);
/** Why a worker that has written none of its files is stopped now, or "" while it is under both limits. */
export function noProgress(l: ProgressLimits, turns: number, tokensOut: number, files: string[]): string {
  const k = (n: number) => (n >= 2000 ? `${Math.round(n / 1000)}k` : String(n));
  const over = turns >= l.turns ? `${turns} turns` : tokensOut >= l.tokens ? `${k(tokensOut)} output tokens` : "";
  return over ? `after ${over} it had written none of its step's files (${files.join(", ")}); the limit is ${l.turns} turns or ${k(l.tokens)} tokens` : "";
}

// ---------- the test check as the early warning (#199, point 7) ----------
/** How a session ended that was stopped at a limit instead of finishing: the same ends that make a step "too much". */
export const CUT_ENDS = ["timeout", "guard", "budget"];
/**
 * The reference of the test check is one session that builds the whole product (or the whole change). When it is stopped
 * at a limit, that is the build's problem seen early: the work is too big for one session of this model. Returns what to
 * say, or "" when the session ended by itself (or for a reason that says nothing about size: a stop, a model error).
 */
export function referenceTooBig(r: { end: string; why: string; turns: number; tokensOut: number; ms: number }): string {
  if (!CUT_ENDS.includes(r.end)) return "";
  const k = (n: number) => (n >= 2000 ? `${Math.round(n / 1000)}k` : String(n));
  return `${r.why || "it was stopped at a limit"}, after ${r.turns} turn${r.turns === 1 ? "" : "s"}, ${k(r.tokensOut)} output tokens and ${Math.max(1, Math.round(r.ms / 60_000))} min`;
}
/** What the test check says to a person about it, after its own result. */
export const tooBigNote = (why: string) => `Early warning about size: the reference worker did not finish in one session (${why}). The build will meet the same work, so plan it in small milestones and steps; the plan stage is told this.`;
/** The line the planner gets in its sizing table. */
export const tooBigLine = (why: string, mode: string) => `- the whole ${mode === "change" ? "change" : "product"} in one session (the test check's reference): too big (${why})`;

// ---------- a split ----------
/** `test`: a test file the planner wrote for this stage (#199, point 5). The harness writes it; the stage's check runs it. */
export type StageTest = { file: string; code: string };
export type Stage = { id: string; goal: string; files: string[]; check: string; test?: StageTest };
export const STAGE_TEST_MAX = 12_000;
/** `source`: a worker was stopped ("too-big"), or the stages of an approved approach note ("approach"). `step`: the step it replaces, as it was. */
export type Split = { schema: 1; milestone: string; step: { id: string; goal: string; files: string[]; needs?: string[] }; source: "too-big" | "approach"; why: string; stages: Stage[]; at: string };
export type PlanStepLike = { id: string; goal: string; files: string[]; needs?: string[]; check?: string; /** The step this stage is a part of (a split). */ of?: string };
export const SPLITS = "factory/splits";
export const MIN_STAGES = 2, MAX_STAGES = 6;
/**
 * How long a stage's goal and its check may be, in characters (#265). The split prompt names both numbers (`{goalMax}`,
 * `{checkMax}` in stages/split.md), and a refusal says how long the text was, so the planner can meet them. The goal's
 * limit only keeps a whole document out of a stage: a goal of a few sentences is what a worker needs.
 */
export const GOAL_MAX = 1200, CHECK_MAX = 400;
const safe = (s: string) => s.replace(/[^\w.-]/g, "-");
export const splitKey = (milestone: string, step: string) => `${milestone}.${step}`;
export const splitFile = (milestone: string, step: string) => `${SPLITS}/${safe(splitKey(milestone, step))}.json`;

/** The stages in a planner's answer: its last JSON block (fenced, or the last `{…}` holding "stages"). */
export function parseStages(answer: string): { stages: unknown; fault: string } {
  const text = String(answer || "");
  const fenced = [...text.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)].map((m) => m[1]);
  const at = [...text.matchAll(/\{\s*"stages"/g)].at(-1)?.index; const bare = at === undefined ? [] : [text.slice(at).trim()];
  for (const raw of [...fenced.reverse(), ...bare]) {
    try { const j = JSON.parse(raw.trim()); if (j && typeof j === "object" && "stages" in j) return { stages: (j as any).stages, fault: "" }; } catch { /* the next candidate */ }
  }
  return { stages: null, fault: 'the answer has no JSON block of the form {"stages": [...]} that can be read' };
}

/**
 * What is wrong with the stages proposed for `step`, by code alone. Nothing here judges whether the split is a good one:
 * that a stage fits one session shows when it is built. What can be checked is that the split changes nothing but the
 * order and size of the work: the same files, a chain, and for every stage a check that the plan's rules let a worker run.
 */
export function stageFaults(stages: unknown, step: { id: string; files: string[] }, rules: { id?: string; match?: string; decision?: string }[] = [], milestone = ""): string[] {
  if (!Array.isArray(stages)) return ['"stages" must be a list'];
  const p: string[] = [];
  if (stages.length < MIN_STAGES || stages.length > MAX_STAGES) p.push(`a split has ${MIN_STAGES} to ${MAX_STAGES} stages, this one has ${stages.length}`);
  const ids = new Set<string>(); const covered = new Set<string>();
  stages.forEach((raw, i) => {
    const s = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>; const name = typeof s.id === "string" && s.id ? s.id : `stage ${i + 1}`;
    if (typeof s.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,30}$/.test(s.id)) p.push(`${name}: "id" must be a short name of lower-case letters, digits and "-"`);
    else if (ids.has(s.id)) p.push(`${name}: another stage has the same id`);
    else ids.add(s.id);
    if (typeof s.goal !== "string" || !s.goal.trim()) p.push(`${name}: "goal" must say what this stage builds`);
    else if (s.goal.trim().length > GOAL_MAX) p.push(`${name}: "goal" has ${s.goal.trim().length} characters; say in at most ${GOAL_MAX} what this stage builds`);
    const files = Array.isArray(s.files) && s.files.every((f) => typeof f === "string" && f) ? (s.files as string[]) : null;
    if (!files?.length) p.push(`${name}: "files" must list the files this stage writes`);
    for (const f of files || []) { if (!mayWrite(f, step.files)) p.push(`${name}: ${f} is not a file of step ${step.id} (${step.files.join(", ")}); a split may not widen what is written`); else covered.add(f); }
    if (typeof s.check !== "string" || !s.check.trim() || /\n/.test(s.check.trim())) p.push(`${name}: "check" must be one command line (at most ${CHECK_MAX} characters) that fails now and passes when the stage is done`);
    else if (s.check.trim().length > CHECK_MAX) p.push(`${name}: "check" has ${s.check.trim().length} characters; it must be one command line of at most ${CHECK_MAX}. Put what does not fit into the stage's "test" file and run that`);
    else { const no = refusedBy(s.check, rules); if (no) p.push(`${name}: its check is refused by the plan's rule "${no}"; use a command a worker may run`); }
    if (s.test !== undefined) p.push(...stageTestFaults(s.test, name, typeof s.check === "string" ? s.check : "", milestone, step.id));
  });
  const tests = stages.map((raw) => (raw as any)?.test?.file).filter((f) => typeof f === "string");
  if (new Set(tests).size !== tests.length) p.push("two stages name the same test file; each stage's test has its own file");
  for (const f of step.files) if (!f.endsWith("/") && !covered.has(f)) p.push(`no stage writes ${f}, a file of step ${step.id}`);
  return p;
}
/** Where the harness puts the test files of a split's stages: next to the split's record, under factory/, so no worker can change them. */
export const stageTestDir = (milestone: string, step: string) => `${SPLITS}/${safe(splitKey(milestone, step))}`;
export const stageTestPath = (milestone: string, step: string, file: string) => `${stageTestDir(milestone, step)}/${file}`;
/**
 * What is wrong with a stage's test file (#199, point 5), by code: a bare file name, some code, not too long, and the
 * stage's check must run it. A test nobody runs proves nothing. Whether the test is a good one shows when the check is
 * run before the work: it must fail then, like every check.
 */
export function stageTestFaults(test: unknown, name: string, check: string, milestone: string, step: string): string[] {
  const t = (test && typeof test === "object" ? test : {}) as Record<string, unknown>; const p: string[] = [];
  if (!milestone) return [`${name}: a stage of an approach note cannot carry a test file`];
  if (typeof t.file !== "string" || !/^[A-Za-z0-9_][\w.-]{0,60}$/.test(t.file) || t.file.endsWith(".json")) p.push(`${name}: "test.file" must be a bare file name (letters, digits, ".", "-", "_"; not .json), the harness chooses the folder`);
  if (typeof t.code !== "string" || !t.code.trim() || t.code.length > STAGE_TEST_MAX) p.push(`${name}: "test.code" must be the test's code, at most ${STAGE_TEST_MAX} characters`);
  if (!p.length && !check.includes(stageTestPath(milestone, step, t.file as string))) p.push(`${name}: its check does not run its test file; the check must name ${stageTestPath(milestone, step, t.file as string)}`);
  return p;
}
/** Write the test files of a split's stages into `dir` (the project, or the worktree the stages are built in). Returns the paths written. */
export function writeStageTests(dir: string, milestone: string, step: string, stages: Stage[]): string[] {
  const out: string[] = [];
  for (const s of stages) {
    if (!s.test) continue;
    const rel = stageTestPath(milestone, step, s.test.file); mkdirSync(join(dir, stageTestDir(milestone, step)), { recursive: true });
    writeFileSync(join(dir, rel), s.test.code.endsWith("\n") ? s.test.code : s.test.code + "\n"); out.push(rel);
  }
  return out;
}
/** Take away the test files of a proposal that was refused. */
export function dropStageTests(dir: string, milestone: string, step: string) { rmSync(join(dir, stageTestDir(milestone, step)), { recursive: true, force: true }); }
/** The id of the plan's deny rule that refuses this command, or "". The same forms of the command are judged as for a worker (guard.ts). */
export function refusedBy(cmd: string, rules: { id?: string; match?: string; decision?: string }[]): string {
  for (const seg of judged(cmd)) {
    const rule = rules.find((r) => { if (r.match === undefined) return false; try { return new RegExp(r.match, "s").test(seg); } catch { return false; } });
    if (rule?.decision === "deny") return String(rule.id || rule.match);
  }
  return "";
}
/** The stages as the checks passed them: only the four keys, trimmed. */
export const cleanStages = (stages: any[]): Stage[] => stages.map((s) => ({ id: s.id, goal: String(s.goal).trim(), files: [...s.files], check: String(s.check).trim(),
  ...(s.test ? { test: { file: String(s.test.file), code: String(s.test.code) } } : {}) }));

/** What a person approves: the stages, and the step they replace. A change to either needs a new approval. */
export const splitHash = (s: Pick<Split, "milestone" | "step" | "stages">): string =>
  createHash("sha256").update(JSON.stringify([s.milestone, s.step.id, s.step.files, s.stages.map((x) => [x.id, x.goal, x.files, x.check, ...(x.test ? [x.test.file, x.test.code] : [])])])).digest("hex");

/** Every split file of the project that can be read. */
export function readSplits(root: string): Split[] {
  const dir = join(root, SPLITS); if (!existsSync(dir)) return [];
  const out: Split[] = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".json")).sort()) {
    try { const s = JSON.parse(readFileSync(join(dir, f), "utf8")); if (s?.schema === 1 && s.milestone && s.step?.id && Array.isArray(s.stages)) out.push(s); } catch { /* not a split */ }
  }
  return out;
}
/** The steps a stage list becomes: a chain, named after the step, the first one waiting for what the step waited for. */
export function stageSteps(step: { id: string; needs?: string[] }, stages: Stage[]): PlanStepLike[] {
  return stages.map((s, i) => ({ id: `${step.id}.${s.id}`, goal: s.goal, files: s.files, check: s.check, of: step.id,
    ...(i ? { needs: [`${step.id}.${stages[i - 1].id}`] } : step.needs?.length ? { needs: step.needs } : {}) }));
}
/**
 * Whether a split is in force for the plan: a person (or autopilot) approved exactly these stages for exactly this step,
 * and the step is still in the plan with the same files.
 */
export function inForce(s: Split, plan: { milestones?: { id: string; steps?: PlanStepLike[] }[]; rules?: any[] }, approved: Record<string, string> | undefined): boolean {
  const step = plan.milestones?.find((m) => m.id === s.milestone)?.steps?.find((x) => x.id === s.step.id);
  return !!step && approved?.[splitKey(s.milestone, s.step.id)] === splitHash({ ...s, step: { ...s.step, files: step.files } }) && !stageFaults(s.stages, step, plan.rules || [], s.milestone).length;
}
/**
 * The plan with its approved splits applied: each split step is replaced by its stages, and a step that waited for it
 * waits for its last stage. The plan on disk is not changed.
 */
export function applySplits<P extends { milestones?: { id: string; steps?: PlanStepLike[] }[]; rules?: any[] }>(plan: P, splits: Split[], approved: Record<string, string> | undefined): P {
  const live = splits.filter((s) => inForce(s, plan, approved)); if (!live.length) return plan;
  return { ...plan, milestones: plan.milestones!.map((m) => {
    const mine = live.filter((s) => s.milestone === m.id); if (!mine.length) return m;
    const last = new Map(mine.map((s) => [s.step.id, `${s.step.id}.${s.stages[s.stages.length - 1].id}`]));
    return { ...m, steps: m.steps!.flatMap((st) => {
      const s = mine.find((x) => x.step.id === st.id);
      // A split step that waited for another split step waits for that one's last stage too (#270).
      const waits = { ...st, ...(st.needs ? { needs: st.needs.map((n) => last.get(n) || n) } : {}) };
      return s ? stageSteps(waits, s.stages) : [waits];
    }) };
  }) };
}

// ---------- stages in an approach note ----------
/** The heading under which an approach note may name stages, and the form of one bullet. */
export const STAGES_HEADING = "Stages";
export const STAGE_BULLET = "- <id> | <what this stage builds> | files: <a, b> | check: <one command>";
const BULLET = /^\s*[-*]\s+`?([^|`]+?)`?\s*\|\s*(.+?)\s*\|\s*files:\s*(.+?)\s*\|\s*check:\s*(.+?)\s*$/i;
/**
 * The "## Stages" section of a note: the note without it (so the other headings are checked as before), the stages its
 * bullets name, and the bullets that are not in the form. `stages` is null when the note has no such section.
 */
export function noteStages(md: string): { rest: string; stages: Stage[] | null; faults: string[] } {
  const lines = md.split("\n");
  const start = lines.findIndex((l) => new RegExp(`^##\\s+${STAGES_HEADING}\\s*$`, "i").test(l.trim()));
  if (start < 0) return { rest: md, stages: null, faults: [] };
  let end = start + 1; while (end < lines.length && !/^##\s/.test(lines[end])) end++;
  const stages: Stage[] = []; const faults: string[] = [];
  for (const l of lines.slice(start + 1, end)) {
    if (!l.trim()) continue;
    const m = BULLET.exec(l);
    if (!m) { faults.push(`a line under "## ${STAGES_HEADING}" is not in the form \`${STAGE_BULLET}\`: ${l.trim().slice(0, 80)}`); continue; }
    stages.push({ id: m[1].trim(), goal: m[2].trim(), files: m[3].split(",").map((f) => f.trim().replace(/^`|`$/g, "")).filter(Boolean), check: m[4].trim().replace(/^`(.*)`$/, "$1") });
  }
  return { rest: [...lines.slice(0, start), ...lines.slice(end)].join("\n"), stages, faults };
}
/** What is wrong with the stages of an approach note for a milestone: the bullets' form, then the same checks as any split. */
export function noteStageFaults(md: string, m: { id: string; steps?: { id: string; files: string[]; of?: string }[] }, rules: any[] = []): string[] {
  const n = noteStages(md); if (!n.stages) return [];
  if ((m.steps || []).some((s) => s.of)) return [];   // the stages are the steps already: the note was approved
  if ((m.steps || []).length !== 1) return [`"## ${STAGES_HEADING}" can only replace a milestone's single step; ${m.id} has ${(m.steps || []).length} steps. Remove the section`];
  return [...n.faults, ...(n.faults.length ? [] : stageFaults(n.stages, m.steps![0], rules).map((f) => `"## ${STAGES_HEADING}": ${f}`))];
}
