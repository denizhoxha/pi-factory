/**
 * Autopilot (#190): the factory goes from Start to a finished run with nobody at the keyboard. Every point where it waits
 * for a person is answered here. Mechanical ways out are decided by code (one more try, more tokens, the test check's
 * rounds); judgement calls go to a decision model, a read-only pi session that runs on the model the person chose for it
 * ("decider" in factory/settings.json), else on the workers' model. So a benchmark measures the harness around one model,
 * not a stronger judge.
 *
 * Every decision is logged (`autopilot`) and said in Chat; what it approves or accepts is recorded with `by: "autopilot"`, so
 * nothing it decided reads as a person's decision. It ends with `autopilot-done` or `autopilot-gave-up`. A person who stops
 * the run, or turns it off, takes over: autopilot never decides after that.
 *
 * The harness's state and its ways out come in as an AutopilotHost (the window's buttons, by the same code).
 */
import { FINISH_STAGE } from "../sessions/mainwatch.ts";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inRequest } from "../planning/planning.ts";

// ---------- settings ----------
export type AutopilotSettings = { decisions: number; hours: number; addTokens: number; stageChanges: number; retries: number; reworks: number; retryMs: number; /** Questions of pi that reach the decision model in one task (#244). */ questions: number };
export const AUTOPILOT_DEFAULTS: AutopilotSettings = { decisions: 80, hours: 2, addTokens: 300_000, stageChanges: 2, retries: 3, reworks: 2, retryMs: 30_000, questions: 3 };
/**
 * `"autopilot"` in factory/settings.json: `true`, or an object with `on` and the limits. PI_FACTORY_AUTOPILOT=1 turns it on
 * for a process (headless runs). Unknown or bad values fall back to the defaults, with the fault named.
 */
export function autopilotSettings(raw: unknown, env: Record<string, string | undefined> = {}): { on: boolean; limits: AutopilotSettings; faults: string[] } {
  const faults: string[] = []; const limits = { ...AUTOPILOT_DEFAULTS };
  let on = env.PI_FACTORY_AUTOPILOT === "1" || env.PI_FACTORY_AUTOPILOT === "true";
  if (raw === true) on = true;
  else if (raw && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    if (o.on === true) on = true;
    for (const [k, v] of Object.entries(o)) {
      if (k === "on") continue;
      if (!(k in limits)) { faults.push(`autopilot.${k} is not a setting (use ${Object.keys(limits).join(", ")})`); continue; }
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0) { faults.push(`autopilot.${k} must be a number of 0 or more`); continue; }
      (limits as any)[k] = v;
    }
  } else if (raw !== undefined && raw !== false) faults.push("autopilot must be true, false or an object");
  const ms = Number(env.PI_FACTORY_AUTOPILOT_RETRY_MS); if (Number.isFinite(ms) && ms >= 0 && env.PI_FACTORY_AUTOPILOT_RETRY_MS !== undefined) limits.retryMs = ms;
  return { on, limits, faults };
}

// ---------- what the decision model is asked, and how its answer is read ----------
export type Point = "question" | "text-question" | "stage" | "rework" | "approach" | "plan-health" | "findings";
/** The last line of the answer each point needs. */
export const FORMATS: Record<Point, string> = {
  question: "ANSWER: <one of the option labels exactly as written, or your own short answer>  (or)  IN REQUEST: <the sentence of the request that answers the question, word for word>  (or)  LEAVE OUT",
  "text-question": "ANSWER: <your answer, in one paragraph>",
  stage: "ACCEPT  (or)  CHANGE: <what must change, in one paragraph>",
  rework: "ANSWER: <go ahead, or what to do instead, in one paragraph>",
  approach: "APPROVE  (or)  REDO: <what is wrong with the approach, in one paragraph>",
  "plan-health": "CHOICE: rework  (or)  CHOICE: proceed",
  findings: "CHOICE: accept  (or)  CHOICE: send back",
};
export type Decision = { choice: string; text: string };
/**
 * Read the decision from the model's answer: the last line in the point's form. Markdown around it (bold, quotes, a list
 * mark, backticks) is ignored. Returns null when no line has the form: the model is asked once more, then the fallback is used.
 */
export function parseDecision(point: Point, answer: string): Decision | null {
  const lines = String(answer || "").split("\n").map((l) => l.replace(/^[\s>*`#-]+/, "").replace(/[*`]+/g, "").trim()).filter(Boolean).reverse();
  for (const l of lines) {
    if (point === "question") { if (/^LEAVE OUT\b\.?$/i.test(l)) return { choice: "leave-out", text: "" }; const m = /^IN REQUEST:\s*(.+)$/i.exec(l); if (m) return { choice: "request", text: m[1].trim() }; }
    if (point === "question" || point === "text-question" || point === "rework") { const m = /^ANSWER:\s*(.+)$/i.exec(l); if (m) return { choice: "answer", text: m[1].trim() }; }
    if (point === "stage") { if (/^ACCEPT\b\.?$/i.test(l)) return { choice: "accept", text: "" }; const m = /^CHANGE:\s*(.+)$/i.exec(l); if (m) return { choice: "change", text: m[1].trim() }; }
    if (point === "approach") { if (/^APPROVE\b\.?$/i.test(l)) return { choice: "approve", text: "" }; const m = /^REDO:\s*(.+)$/i.exec(l); if (m) return { choice: "redo", text: m[1].trim() }; }
    if (point === "plan-health") { const m = /^CHOICE:\s*(rework|proceed)\b/i.exec(l); if (m) return { choice: m[1].toLowerCase(), text: "" }; }
    if (point === "findings") { const m = /^CHOICE:\s*(accept|send back)\b/i.exec(l); if (m) return { choice: m[1].toLowerCase(), text: "" }; }
  }
  return null;
}
/** The option a question's answer names: by its label (case and trailing dots ignored), else the answer as the model wrote it. */
export function pickOption(answer: string, options: { label: string }[]): string {
  const norm = (s: string) => s.toLowerCase().replace(/[.\s]+$/, "").trim();
  const hit = options.find((o) => norm(o.label) === norm(answer)) || options.find((o) => norm(answer).startsWith(norm(o.label)) && o.label.length >= 3);
  return hit ? hit.label : answer;
}
/** What is used when the model gives no answer in the form twice: the safe way on, never a stop. */
export function fallback(point: Point, opts: { recommended?: string; reworked?: boolean } = {}): Decision {
  if (point === "question") return { choice: "answer", text: opts.recommended || "Use your recommendation" };
  if (point === "text-question") return { choice: "answer", text: "Use your recommendation and record it as an assumption." };
  if (point === "rework") return { choice: "answer", text: "Go ahead with the change you proposed." };
  if (point === "stage") return { choice: "accept", text: "" };
  if (point === "approach") return { choice: "approve", text: "" };
  if (point === "plan-health") return { choice: opts.reworked ? "proceed" : "rework", text: "" };
  return { choice: "accept", text: "" };
}

/**
 * What a planning stage is told on autopilot, after its own prompt (#244): nobody answers, so the request is the only source
 * of requirements. "" for a stage with nothing to add.
 */
export function autopilotNote(stage: string, limits: Pick<AutopilotSettings, "questions">): string {
  if (stage === "interview") return ["## Nobody is at the keyboard",
    `An automatic decider answers in place of the person, and it knows only the request and the code. So ask only what the request does not answer and the work cannot go on without: at most ${limits.questions} question${limits.questions === 1 ? " is" : "s are"} answered, and a question the request answers is refused.`,
    "Decide everything else yourself from the request and the code, and write each decision with its reason in DECISIONS.md. Add nothing the request does not ask for: put it under Out of scope."].join("\n");
  if (stage === "fix") return ["## Nobody is at the keyboard",
    'The bug that is fixed must be the one that was reported. End the note\'s `## Bug` with a line `From the request: "<the sentence of the report that describes the bug, word for word>"`. The harness compares the quote with the report (the request, and the file it names), and refuses a note that quotes nothing from it.'].join("\n");
  if (stage === "contract" || stage === "light") return ["## Nobody is at the keyboard",
    `Every requirement must come from the request. End each requirement with \`From the request: "<the sentence of the request it comes from, word for word>"\`. The harness compares the quote with the request, and refuses a requirement that quotes nothing from it: move such a requirement to ${stage === "contract" ? "Out of scope" : "Not doing"}.`].join("\n");
  return "";
}
/** What each planning stage's review looks for, besides the general rule. */
const STAGE_LOOK: Record<string, string> = {
  discovery: "Check that the commands it found to build and test the project are right, and that it read the code the task touches.",
  interview: "Check that the decisions answer the task as it is stated, add no scope, and leave nothing open that the contract needs.",
  contract: "Look for a requirement that no product could meet, requirements that contradict each other, a requirement the task does not ask for, and anything the task asks for that no requirement covers.",
  tests: "Look for a test that no correct product could pass, a test that checks something the contract does not say, and a requirement no test checks.",
  plan: "Look for a gate that cannot turn green, steps whose files overlap, and a plan larger than the task needs.",
  light: "Check that the test checks what the request asks for, that the files are the ones that have to change, and that nothing goes beyond the request.",
  fix: "Check that the new test reproduces the bug the report describes and nothing else, that the cause the note names is what the code does, and that the files are the ones the cause is in.",
};
export type Situation = { point: Point; idea: string; body: string; files?: string[] };
/** The situation part of the decider prompt for one point, written by code. The prompt file (stages/decider.md) wraps it. */
export function situation(point: Point, d: Record<string, any>): string {
  const files = (d.files || []).length ? `\nFiles to read: ${(d.files as string[]).join(", ")}` : "";
  if (point === "question") return [`pi asks the person this question:`, `> ${d.question}`, "", "Options:", ...(d.options || []).map((o: any) => `- ${o.label}${o.description ? `: ${o.description}` : ""}`),
    d.recommended ? `pi recommends: ${d.recommended}` : "",
    "Nobody can be asked, so a question is answered only when the request does not answer it and the work cannot go on without an answer:",
    "- The request answers it: say IN REQUEST with the sentence of the request, word for word. pi is told to use it.",
    "- It is about something the request does not ask for: say LEAVE OUT. It is recorded under \"Not doing\" and not built.",
    "- Otherwise: ANSWER.", files].filter((x) => x !== "").join("\n");
  if (point === "text-question") return [`While planning (stage: ${d.stage}), pi stopped and wrote this to the person:`, "", quote(d.text), files].join("\n");
  if (point === "rework") return [`Planning was opened again because the build of ${d.milestone || "a milestone"} went wrong. pi was asked to propose the smallest change to the contract, the tests or the plan, and wrote:`, "", quote(d.text), "",
    "Say whether pi should make that change, or what it should do instead.", files].join("\n");
  if (point === "stage") return [`The planning stage "${d.title}" is written and its checks pass. Accept it, or ask for changes.`, STAGE_LOOK[d.stage] || "", "Ask for a change only for a real fault; style and wording are not faults.",
    // #258: what code measured is not open to a second opinion. The decider twice called a test impossible that code had just seen pass.
    d.stage === "tests" && d.mode === "change" ? "Code has run every test on the project as it is today: each characterisation test passes, and each acceptance test fails because the change is not built yet. So do not say that a characterisation test cannot pass: it does." : "",
    d.round ? `You asked for changes ${d.round} time${d.round === 1 ? "" : "s"} already at this stage.` : "", files].filter(Boolean).join("\n");
  if (point === "approach") return [`Before building ${d.milestone}, pi wrote an approach note (${d.file}). Approve it, or send it back once with what is wrong.`, files].join("\n");
  if (point === "plan-health") return [`The build of ${d.milestone} paused: the plan may be wrong, not the work. Signals:`, ...(d.signals || []).map((x: any) => `- ${x.title}: ${x.detail}`), "",
    "rework: planning opens again and pi proposes the smallest change to the contract, tests or plan. proceed: the plan stays, and the main session builds the milestone itself.", files].join("\n");
  return [`The ${d.title || d.stage} of ${d.milestone} still has open findings after every fix cycle:`, ...(d.findings || []).map((x: string) => `- ${x}`), "",
    "accept: the findings stay recorded and the milestone is committed as it is. send back: pi is told to fix them, then the stage runs again.", files].join("\n");
}
const quote = (t: string) => String(t || "").trim().slice(-3000).split("\n").map((l) => `> ${l}`).join("\n");

// ---------- state, kept in factory/autopilot.json so a restarted pi goes on ----------
export type AutopilotState = { on: boolean; since: string; decisions: number; counts: Record<string, number>; handled: string; ended?: "done" | "gave-up" | "off"; why?: string; answered?: string; addedTokens: number; /** What pi asked about and the request does not ask for (#244): written under "Not doing" by code. */ leftOut?: string[] };
export const AUTOPILOT_FILE = "factory/autopilot.json";
export const freshState = (on: boolean): AutopilotState => ({ on, since: new Date().toISOString(), decisions: 0, counts: {}, handled: "", addedTokens: 0 });
export function readState(root: string): AutopilotState | null { try { return JSON.parse(readFileSync(join(root, AUTOPILOT_FILE), "utf8")); } catch { return null; } }
export function writeState(root: string, s: AutopilotState) { mkdirSync(join(root, "factory"), { recursive: true }); writeFileSync(join(root, AUTOPILOT_FILE), JSON.stringify(s, null, 1) + "\n"); }

// ---------- the policy for a stop of the run ----------
/** How often autopilot starts the run again after a review that gave no verdict (#259). */
export const NO_VERDICT_RUNS = 2;
/** How often a finding of the quick check goes back to the author of the tests, and how often a quick check without an answer is repeated (#258). */
export const QUICK_ROUNDS = 2;
export type StopAction = { act: "done" } | { act: "run" } | { act: "full"; why: string } | { act: "rework"; milestone: string } | { act: "add-tokens"; tokens: number } | { act: "ask"; point: "plan-health" | "findings" | "approach" }
  | { act: "retry-model" } | { act: "signoff" } | { act: "approve-split" } | { act: "give-up"; why: string } | { act: "off"; why: string };
/**
 * What autopilot does after the run stopped, by the stop's kind (#127). `tries` counts what was done before for this
 * milestone or kind; `limits` are the settings. Code decides everything here except the three judgement calls (`ask`).
 */
export function stopAction(kind: string, x: { reason: string; milestone: string; tries: number; reworks: number; added: number; modelError: boolean; signoffDue: boolean; notRun: boolean; /** A split of a too-big step, checked by code, waits for approval (#199). */ split?: boolean; /** The main session went silent (#216). */ stalled?: boolean; /** The task is on a path shorter than the full one (#242). */ short?: boolean }, limits: AutopilotSettings): StopAction {
  if (kind === "finished") return { act: "done" };
  if (kind === "you stopped it") return { act: "off", why: "a person stopped the run, so autopilot hands over" };
  if (kind === "pi was closed") return { act: "off", why: "pi was closed during the run" };
  if (kind === "locked file changed") return { act: "give-up", why: `an approved file was changed (${x.reason}); autopilot never overrides a lock` };
  // A task that outgrew the fix or the light path while it was built goes up to the full path (#242): each path's exit moves up.
  if (kind === "light task escalated") return { act: "full", why: x.reason };
  const rework = (why: string): StopAction => (x.reworks < limits.reworks && x.milestone ? { act: "rework", milestone: x.milestone } : { act: "give-up", why: `${why}, and the plan was reworked ${x.reworks} time${x.reworks === 1 ? "" : "s"} already` });
  if (kind === "gate still red" || kind === "budget used up") return x.tries < 1 ? { act: "run" } : rework(`${x.milestone || "a milestone"} is still red after one more try`);
  // The time cap is the limit on how long anything may go on unattended (#216): autopilot never extends it by itself.
  if (kind === "time cap") return { act: "give-up", why: x.reason };
  // The main session went silent and its turn was interrupted: the run is taken up again, a few times.
  if (x.stalled) return x.tries < limits.retries ? { act: "run" } : { act: "give-up", why: `pi's own session went silent ${x.tries} times: ${x.reason}` };
  // The token cap of a fix or a light plan is the size of its path: a task that used it up is more than the path, and more tokens are not added.
  if (kind === "token cap" && x.short) return { act: "full", why: "it used up the token cap of its path" };
  if (kind === "token cap") return x.added + 100_000 <= limits.addTokens ? { act: "add-tokens", tokens: 100_000 } : { act: "give-up", why: `the token cap is used up, and ${x.added} tokens were added already (autopilot.addTokens is ${limits.addTokens})` };
  // A split that passed the harness's checks is approved by code: what a person would check mechanically, code checked already.
  if (kind === "plan health" && x.split) return { act: "approve-split" };
  if (kind === "plan health") return x.tries < 2 ? { act: "ask", point: "plan-health" } : rework("the plan was doubted again");
  if (kind === "review findings left") return x.notRun ? (x.tries < limits.retries ? { act: "run" } : { act: "give-up", why: "a review gave no verdict again and again" }) : x.tries < 2 ? { act: "ask", point: "findings" } : { act: "give-up", why: "the review findings stayed open" };
  // A stage's agent ended without the line the harness reads (#259): the stop itself says that Run starts it again. Twice, then it ends.
  if (kind === "review gave no verdict") return x.tries < NO_VERDICT_RUNS ? { act: "run" } : { act: "give-up", why: `the run was started again ${x.tries} time${x.tries === 1 ? "" : "s"} and the review still gave no verdict: ${x.reason}` };
  if (kind === "approach approval") return x.tries < 2 ? { act: "ask", point: "approach" } : { act: "give-up", why: "the approach note was sent back and is not approved" };
  if (kind === "approach too long" || kind === "contract conflict") return rework(kind === "contract conflict" ? "the task conflicts with the contract" : "the approach note took too long");
  if (x.modelError) return x.tries < limits.retries ? { act: "retry-model" } : { act: "give-up", why: `the model did not answer ${x.tries} times: ${x.reason}` };
  if (x.signoffDue) return { act: "signoff" };
  return { act: "give-up", why: `the run stopped and autopilot has no way on: ${x.reason}` };
}

// ---------- the driver: one decision at a time, whenever the factory waits ----------
export type AutopilotHost = {
  readonly root: string;
  readonly plan: { milestones: { id: string }[]; mode?: string } | null;
  /** The request in full (#244): the idea and the text of the files it names. */
  request: () => string;
  readonly planning: { active: boolean; idea: string; mode?: string; stage: string; leaves?: string; problems: string[]; testcheck?: any; quick?: any; rework?: { milestone: string }; autoFix?: { stage: string; n: number }; ran?: { state: string } } | null;
  readonly busy: boolean;          // a run, a scan, a test check or a model turn of the main session is going on
  readonly turnPending: boolean;   // a message was sent to the main session and its turn has not ended yet
  readonly modelError: { text: string; retry: string } | null;
  readonly lastAssistant: string;
  env: Record<string, string | undefined>;
  settings: () => Record<string, any>;
  log: (event: string, data?: Record<string, unknown>) => void;
  chat: (text: string) => void;
  say: (text: string, ctx: any) => void;
  /** One read-only session of the decision model. */
  decide: (prompt: string, ctx: any) => Promise<{ text: string; why: string; session: string; model: string }>;
  prompt: (vars: Record<string, string>) => string;
  stageTitle: (stage: string) => string;
  stageFiles: (stage: string) => string[];
  piAsks: () => boolean;
  interviewOpen: () => boolean;
  events: () => any[];
  // the ways out, by the same code as the window's buttons
  nextStage: (ctx: any, skip?: boolean) => Promise<any>;
  runTestcheck: (ctx: any, opts?: { fresh?: boolean }) => Promise<any>;
  acceptTestcheck: (ctx: any, note: string, by: string) => Promise<string>;
  testcheckFloor: () => number;
  approveRefusal: () => string;
  approvalsOk: () => boolean;
  approve: (by: string) => number;
  run: (ctx: any) => Promise<any>;
  reworkPlan: (ctx: any, id: string) => void;
  reopenPlanning: (stage: string) => string;
  healthOpen: () => string;
  healthProceed: (ctx: any, id: string, by: string) => Promise<string>;
  splitsOpen: (id: string) => number;
  approveSplit: (ctx: any, id: string, by: string) => Promise<string>;
  acceptFindings: (ctx: any, id: string, stage: string, by: string) => Promise<string>;
  addTokens: (ctx: any, n: number, by: string) => Promise<string>;
  approveApproach: (id: string, by: string) => void;
  rejectApproach: (ctx: any, id: string, why: string) => Promise<void>;
  signoffsDue: () => { id: string; milestone: string; title: string }[];
  answerSignoff: (ctx: any, a: { id: string; milestone: string; decision: string; note: string }, by: string) => Promise<string>;
  clearModelError: () => void;
  /** A task that is more than its path goes up to the bigger one (#269). Returns why not, or "". */
  leave: (ctx: any, why: string) => Promise<string>;
  /** The path a task that left its planning path would go to now (#278), or "" when nothing says why it left. */
  above: () => string;
  /** The kind of path the project is on: fix, light or full. */
  profile: () => string;
  /** Write what was left out under "Not doing" of the contract, when there is a contract (#244). */
  notDoing: (items: string[]) => void;
  /** Forget the quick check's last answer, so the next skip looks again (#258). */
  dropQuick: () => void;
  /** Take away the window's notice of a stop autopilot handles. */
  clearNotice: () => void;
  firstOpenMilestone: () => string;
};

export function makeAutopilot(h: AutopilotHost) {
  let state: AutopilotState | null = null;
  let ticking = false, again = false, timer: any = null; let lastCtx: any = null; let lastSaid = "";
  const cfg = () => autopilotSettings(h.settings().autopilot, h.env);
  const load = () => { if (!state) state = readState(h.root); return state; };
  const save = () => { if (state) writeState(h.root, state); };
  /** Whether autopilot decides for this project now. */
  const on = () => { const s = load(); return !!s?.on && !s.ended; };
  const count = (key: string, add = 0) => { const s = load()!; s.counts[key] = (s.counts[key] || 0) + add; if (add) save(); return s.counts[key]; };
  /** A wrapped context: what the harness tells the person is kept, so a refusal (a run that does not start) can be read. */
  const wrap = (ctx: any) => ({ ...ctx, ui: { ...ctx.ui, notify: (text: string, level?: string) => { lastSaid = String(text); try { ctx.ui.notify(text, level); } catch { /* no terminal */ } }, confirm: async () => true } });

  function start(ctx: any, why = "") {
    state = freshState(true); lastCtx = ctx;
    // A run a person stopped (or pi closed) is theirs to hand over: turning autopilot on means run on from there.
    const last = h.events().filter((e) => e.event === "stop").at(-1);
    if (last && (last.kind === "you stopped it" || last.kind === "pi was closed")) { state.handled = last.at; state.counts.resume = 1; }
    save();
    const model = deciderModel(ctx);
    h.log("autopilot-on", { model, why: why || undefined }); h.chat(`Autopilot is on. Decisions are made by ${model || "the workers' model"}, and each one is written here.`);
  }
  function deciderModel(ctx: any): string {
    const m = h.settings().models || {}; return m.decider || m.worker || (ctx?.model?.provider && ctx?.model?.id ? `${ctx.model.provider}/${ctx.model.id}` : "");
  }
  function end(kind: "done" | "gave-up" | "off", why: string) {
    const s = load(); if (!s || s.ended) return; s.ended = kind; s.why = why; s.on = kind !== "off" ? s.on : false; save();
    h.log(kind === "done" ? "autopilot-done" : kind === "gave-up" ? "autopilot-gave-up" : "autopilot-off", { why, decisions: s.decisions });
    h.chat(kind === "done" ? `Autopilot is done: ${why}` : kind === "gave-up" ? `Autopilot gave up: ${why}. The project is as the factory left it; you can take over from here.` : `Autopilot is off: ${why}.`);
    try { lastCtx?.ui.notify(`factory: autopilot ${kind === "done" ? "is done" : kind === "gave-up" ? "gave up" : "is off"}: ${why}`, kind === "gave-up" ? "warning" : "info"); } catch { /* no terminal */ }
  }
  /** Over its limits: too many decisions, or too long. */
  function overLimits(): string {
    const s = load()!; const l = cfg().limits;
    if (s.decisions >= l.decisions) return `it made ${s.decisions} decisions, its limit (autopilot.decisions)`;
    if (Date.now() - Date.parse(s.since) > l.hours * 3_600_000) return `it ran for more than ${l.hours} hours, its limit (autopilot.hours)`;
    return "";
  }
  /** Ask the decision model; the answer is read in the point's form, asked once more, then the fallback is used. */
  async function ask(point: Point, d: Record<string, any>, ctx: any, fb: Decision): Promise<Decision> {
    const s = load()!; s.decisions++; save();
    let why = ""; let dec: Decision | null = null; let session = ""; let model = "";
    for (let i = 0; i < 2 && !dec; i++) {
      const prompt = h.prompt({ format: FORMATS[point], again: i ? "- Your last answer did not end with a line in the required form. Answer again, and end with that line.\n" : "", idea: h.request().slice(0, 12_000), situation: situation(point, d) });
      const r = await h.decide(prompt, ctx); session = r.session; model = r.model; why = r.why;
      dec = r.why ? null : parseDecision(point, r.text);
      if (r.why) break;   // the model did not answer: no second try here, the fallback keeps the run going
    }
    const used = dec || fb;
    h.log("autopilot", { point, choice: used.choice, text: used.text.slice(0, 600) || undefined, model, session, ...(dec ? {} : { fallback: true, why: why || "no answer in the required form" }) });
    h.chat(`Autopilot (${point}): ${used.choice}${used.text ? `: ${used.text.slice(0, 400)}` : ""}${dec ? "" : " (fallback: the decision model gave no usable answer)"}`);
    return used;
  }
  /** A mechanical decision, by code: logged like the others. */
  function did(point: string, choice: string, detail: Record<string, unknown> = {}) {
    const s = load(); if (s) { s.decisions++; save(); }
    h.log("autopilot", { point, choice, by: "code", ...detail }); h.chat(`Autopilot (${point}): ${choice}`);
  }

  /** The question pi asked with ask_human: the decision model answers it. */
  /**
   * The question pi asked with ask_human (#244). Code counts the questions and refuses those over the limit. The decision
   * model answers the others, or says that the request answers it already (its quote is checked against the request), or
   * that the request does not ask for it: pi is then told to use the request, or to leave the thing out.
   */
  async function answerQuestion(p: { question: string; options: { label: string; description?: string }[]; recommended?: string }, ctx: any): Promise<{ text: string; refused: boolean }> {
    lastCtx = ctx;
    const why = overLimits(); if (why) { end("gave-up", why); return { text: `No human is available. Go with your recommendation${p.recommended ? `: ${p.recommended}` : ""}.`, refused: false }; }
    const refuse = (reason: string, direction: string) => {
      h.log("question-refused", { question: p.question.slice(0, 200), reason, direction }); h.chat(`Autopilot (question): not answered, ${reason}. ${direction}`);
      return { text: direction, refused: true };
    };
    const cap = cfg().limits.questions;
    if (count("questions", 1) > cap) return refuse(`${cap} question${cap === 1 ? " was" : "s were"} asked already (autopilot.questions)`, `${cap} question${cap === 1 ? " is" : "s are"} asked. Decide the rest from the request and the code, and write each decision with its reason in DECISIONS.md.`);
    const d = await ask("question", { question: p.question, options: p.options, recommended: p.recommended, files: knownFiles() }, ctx, fallback("question", { recommended: p.recommended }));
    if (d.choice === "leave-out") {
      const s = load()!; s.leftOut = [...new Set([...(s.leftOut || []), p.question.replace(/\s+/g, " ").trim().slice(0, 300)])]; save();
      return refuse("the request does not ask for it", 'This is not in the request: leave it out. It is recorded under "Not doing". Do not build it, and do not ask about it again.');
    }
    if (d.choice === "request") {
      // The quote is checked by code: only a sentence that is in the request is a reason not to answer.
      if (inRequest(h.request(), d.text)) return refuse("the request answers it", `The request says: '${d.text.replace(/^["'“]+|["'”]+$/g, "")}'. Do not ask; use it.`);
      return { text: p.recommended || "Use your recommendation, and record it as an assumption.", refused: false };
    }
    return { text: pickOption(d.text, p.options), refused: false };
  }
  const knownFiles = () => ["factory/DISCOVERY.md", "factory/draft/DECISIONS.md", "factory/CONTRACT.md", "factory/plan.json"].filter((f) => existsSync(join(h.root, f)));

  /** Look again soon: after the harness settled, a stop, or an action of autopilot's own that started no model turn. */
  function poke(ctx?: any, ms = 0) {
    if (ctx) lastCtx = ctx;
    if (!on() || !lastCtx) return;
    clearTimeout(timer); timer = setTimeout(() => { timer = null; void tick(lastCtx); }, ms);
  }
  async function tick(ctx: any) {
    if (ticking) { again = true; return; }
    ticking = true;
    try { do { again = false; await step(wrap(ctx)); } while (again && on()); }
    catch (e: any) { h.log("autopilot-error", { why: String(e?.stack || e).slice(0, 600) }); end("gave-up", `an error in autopilot: ${String(e?.message || e).slice(0, 200)}`); }
    finally { ticking = false; }
  }
  /** One look at the factory, and at most one action. */
  async function step(ctx: any): Promise<void> {
    if (!on() || h.busy || h.turnPending) return;
    const limit = overLimits(); if (limit) return end("gave-up", limit);
    const l = cfg().limits;
    // The model did not answer: wait, then do what Try again does.
    if (h.modelError) {
      const n = count("model-error", 1);
      if (n > l.retries) return end("gave-up", `the model did not answer ${n - 1} times in a row: ${h.modelError.text}`);
      const retry = h.modelError.retry; did("model error", `try again in ${Math.round(l.retryMs / 1000)} s`, { error: h.modelError.text, try: n });
      await new Promise((r) => setTimeout(r, l.retryMs)); h.clearModelError();
      if (retry === "testcheck") await h.runTestcheck(ctx); else if (retry === "main") h.say("The model call before this message failed, so nothing was answered. Go on where you stopped.", ctx);
      else if (retry === "run") await h.run(ctx);
      return poke(ctx);
    }
    const p = h.planning;
    if (p?.active) return planningStep(ctx, p, l);
    if (!h.plan) return;
    // A plan that is not approved (the first time, or after a rework or a limits change): approve it, then run.
    if (!h.approvalsOk()) return approveAndRun(ctx);
    return afterRun(ctx, l);
  }

  async function planningStep(ctx: any, p: NonNullable<AutopilotHost["planning"]>, l: AutopilotSettings): Promise<void> {
    if (p.ran?.state === "running") return;
    const st = p.stage;
    // A task that is more than its path goes up (#241, #242).
    if (p.leaves) return leave(ctx, h.profile(), p.leaves);
    if (st === "approve") return approveAndRun(ctx);
    if (st === "testcheck") return testcheckStep(ctx, p);
    // pi asked the person something in plain words: the decision model answers in Chat.
    const said = h.lastAssistant.trim();
    if (said && said !== load()!.answered && h.piAsks()) {
      load()!.answered = said; save();
      const point: Point = p.rework && !count(`rework-answer:${p.rework.milestone}`) ? "rework" : "text-question";
      if (point === "rework") count(`rework-answer:${p.rework!.milestone}`, 1);
      const d = await ask(point, { stage: st, text: said, milestone: p.rework?.milestone, files: knownFiles() }, ctx, fallback(point));
      h.say(point === "rework" ? `${d.text}\nMake the change now, then stop.` : d.text, ctx); return;
    }
    // A reworked plan: pi proposed a change and stopped without a question. Let it make the change.
    if (p.rework && said && said !== load()!.answered && !count(`rework-answer:${p.rework.milestone}`)) {
      load()!.answered = said; count(`rework-answer:${p.rework.milestone}`, 1);
      const d = await ask("rework", { text: said, milestone: p.rework.milestone, files: knownFiles() }, ctx, fallback("rework"));
      h.say(`${d.text}\nMake the change now, then stop.`, ctx); return;
    }
    if (p.problems.length) {
      // The interview waits for answers it never asked with ask_human: use the recommendations and write the decisions.
      if (st === "interview" && h.interviewOpen()) {
        if (count("interview-wrap", 1) > 2) return end("gave-up", "the interview did not write factory/draft/DECISIONS.md");
        did("interview", "use the recommendations and write the decisions"); h.say("That is enough questions. Use your recommendations for everything you have not asked yet, and write factory/draft/DECISIONS.md now.", ctx); return;
      }
      // The harness's own automatic checks are used up (3 per stage): ask pi to finish, twice, then give up.
      if (p.autoFix && p.autoFix.stage === st && p.autoFix.n < 3) return;   // an automatic check round is still to come
      if (count(`finish:${st}`, 1) > 2) return end("gave-up", `the planning stage ${h.stageTitle(st)} does not close: ${p.problems.slice(0, 3).join("; ")}`);
      did("planning", `ask pi to finish ${h.stageTitle(st)}`, { problems: p.problems.slice(0, 6) });
      h.say(`This planning step is not done yet. The harness check says:\n- ${p.problems.join("\n- ")}\nFix these, then stop.`, ctx); return;
    }
    // What the request does not ask for is under "Not doing" before anybody reviews the contract (#244).
    if (load()!.leftOut?.length) h.notDoing(load()!.leftOut!);
    // The stage is written and its checks pass: the decision model reviews it like the person would, then it is accepted.
    const round = count(`stage:${st}`);
    if (round < l.stageChanges) {
      const d = await ask("stage", { stage: st, mode: p.mode, title: h.stageTitle(st), round, files: [...h.stageFiles(st), ...knownFiles()].filter((f, i, a) => a.indexOf(f) === i) }, ctx, fallback("stage"));
      if (d.choice === "change") { count(`stage:${st}`, 1); h.say(`I reviewed this stage and it needs a change before I accept it:\n${d.text}\nChange only that, then stop.`, ctx); return; }
    } else did("planning", `accept ${h.stageTitle(st)} after ${round} changes asked`);
    await h.nextStage(ctx);
    if (h.planning?.active && h.planning.stage === st && !h.busy && !h.turnPending) return end("gave-up", `the planning stage ${h.stageTitle(st)} was not accepted: ${lastSaid.replace(/^factory: /, "").slice(0, 300)}`);
    poke(ctx);
  }

  async function testcheckStep(ctx: any, p: NonNullable<AutopilotHost["planning"]>): Promise<void> {
    const tc = p.testcheck;
    // A new product and a change have the same check (#134): a reference, the tests on it, and planted bugs.
    const result = tc && tc.ok !== undefined ? tc : null;
    // Not run yet, or pi changed the tests since: run it (a new reference when autopilot asked for one).
    if (!result || count("tc-need")) {
      const runs = count("testcheck", 1);
      if (runs > 6) return end("gave-up", "the test check ran 6 times without a result autopilot can go on with");
      count("tc-need", -count("tc-need"));
      const fresh = count("tc-fresh") > count("tc-fresh-used"); if (fresh) count("tc-fresh-used", 1);
      did("test check", fresh ? "run it with a new reference" : runs > 1 ? "run it again" : "run it");
      await h.runTestcheck(ctx, { fresh }); return poke(ctx);
    }
    const fixes = count("tc-fixed");
    const sendBack = (choice: string, text: string) => { count("tc-fixed", 1); count("tc-need", 1); did("test check", choice); h.say(text, ctx); };
    if (tc.ok) { did("test check", `accept: ${tc.rate}% of planted bugs caught`); await h.nextStage(ctx); return skipped(ctx); }
    // #199, point 7: a reference that was stopped at a limit and gave no usable result is not built again: another one costs
    // the same session and meets the same size. The check is skipped past, and the plan stage is told to plan small.
    if (tc.tooBig && (tc.notBuilt || tc.failing.length)) { did("test check", "skip: the reference was too big for one session", { why: tc.tooBig }); await h.nextStage(ctx, true); return skipped(ctx); }
    // The reference was not built (#180): another one, twice; then the check is skipped past (the quick look still runs).
    if (tc.notBuilt) { if (count("tc-notbuilt", 1) <= 2) { count("tc-need", 1); return poke(ctx); } did("test check", "skip: the reference could not be built", { why: tc.notBuilt }); await h.nextStage(ctx, true); return skipped(ctx); }
    // Nothing could be planted (a stack the mutants do not cover, #134): the check proves nothing either way, so it is skipped past.
    if (!tc.failing.length && !tc.mutants) { did("test check", "skip: no bug could be planted", { why: tc.noPlant }); await h.nextStage(ctx, true); return skipped(ctx); }
    if (tc.failing.length) {
      // Tests fail on a product built from the contract: pi fixes them twice; then one new reference; then the skip.
      if (fixes < 2) return sendBack("ask pi to fix the tests that fail on the reference", `The test check built a product from the contract alone, and these tests fail on it:\n- ${tc.failing.join("\n- ")}\nDecide for each whether the test or the contract is wrong, fix that, then stop.`);
      if (!count("tc-fresh")) { count("tc-fresh", 1); count("tc-need", 1); return poke(ctx); }
      did("test check", "skip it"); await h.nextStage(ctx, true); return skipped(ctx);
    }
    // Under the required rate: pi closes the gaps twice, then the rate is accepted at or above the floor, else skipped past.
    if (fixes < 2) return sendBack(`ask pi to close the gaps (${tc.rate}% of ${tc.required}%)`, `The tests caught ${tc.killed} of ${tc.mutants} planted bugs (${tc.rate}%, ${tc.required}% needed). No test noticed these:\n- ${(tc.survivors || []).join("\n- ")}\nWrite sharper tests for these lines, then stop.`);
    if (tc.rate >= h.testcheckFloor()) { const no = await h.acceptTestcheck(ctx, `autopilot: accepted after ${fixes} rounds of closing gaps`, "autopilot"); if (!no) { did("test check", `accept ${tc.rate}%`); return poke(ctx); } }
    did("test check", "skip it"); await h.nextStage(ctx, true); return skipped(ctx);
  }
  /**
   * After leaving the test check: still there means the harness refused. What the quick check said is not the end (#258):
   * a look without an answer is repeated, and a finding goes back to the author of the tests, each twice. A finding about a
   * test that passed on the reference never gets here: code dropped it. Only then autopilot has nothing more to try.
   */
  function skipped(ctx: any) {
    const p = h.planning;
    if (!(p?.active && p.stage === "testcheck" && !h.busy && !h.turnPending)) return poke(ctx);
    const q = p.quick; const tc = p.testcheck;
    if (q?.state === "failed" && count("quick-again", 1) <= QUICK_ROUNDS) { did("test check", "repeat the quick check: it gave no answer", { why: String(q.findings?.[0] || "").slice(0, 300) }); h.dropQuick(); return poke(ctx, 50); }
    if (q?.state === "done" && q.findings?.length && count("quick-fixed", 1) <= QUICK_ROUNDS) {
      did("test check", "ask pi to look at the tests the quick check doubts", { findings: q.findings.slice(0, 6) });
      // The next look is a new one, and where a reference exists the tests run on it again first: a test that passes there is proven.
      h.dropQuick(); if (tc && !tc.notBuilt && !tc.tooBig) count("tc-need", 1);
      h.say(`A read-only look at the tests says that no correct product could pass these:\n- ${q.findings.join("\n- ")}\nCheck each one against the test file and the contract. Where it is right, fix the test (or the contract, when that is what is wrong). Where it is wrong, leave the test as it is and say why in one line. Then stop.`, ctx); return;
    }
    const tried = [count("quick-fixed") > QUICK_ROUNDS ? `its findings went back to pi ${QUICK_ROUNDS} times` : "", count("quick-again") > QUICK_ROUNDS ? `the quick check was repeated ${QUICK_ROUNDS} times` : ""].filter(Boolean).join(", ");
    return end("gave-up", `the test check could not be passed or skipped${tried ? ` (${tried})` : ""}: ${lastSaid.replace(/^factory: /, "").slice(0, 300)}`);
  }

  /**
   * Up to a bigger path, with the reason on the record (#278): the smallest path that takes the task, so a fix may go to
   * the light path and from there to the full one. A task that leaves the same path twice ends, and so does one whose
   * bigger path cannot start.
   */
  async function leave(ctx: any, from: string, why: string): Promise<void> {
    if (count(`path-left:${from}`, 1) > 1) return end("gave-up", `the task left the ${from} path twice: ${why}`);
    const to = h.above() || "bigger";
    did("path", `leave the ${from} path for the ${to} path`, { why: why.slice(0, 300) });
    const no = await h.leave(ctx, why);
    if (no) return end("gave-up", `the ${to} path could not start: ${no.replace(/^factory: /, "").slice(0, 300)}`);
    poke(ctx, 50);
  }
  async function approveAndRun(ctx: any): Promise<void> {
    for (const s of h.signoffsDue()) {
      const no = await h.answerSignoff(ctx, { id: s.id, milestone: s.milestone, decision: "approve", note: "autopilot" }, "autopilot");
      if (no) return end("gave-up", `the sign-off "${s.title}" could not be given: ${no}`);
      did("sign-off", `approve "${s.title}"`);
    }
    const no = h.approveRefusal(); if (no) return end("gave-up", no.replace(/^factory: /, ""));
    const n = h.approve("autopilot"); did("approve", `approve ${n} files`);
    return startRun(ctx);
  }
  async function startRun(ctx: any) {
    lastSaid = "";
    await h.run(ctx);
    if (h.busy || h.turnPending) return;
    // The run did not start, or ended at once: a stop is read at the next look. A refusal is only a line in the terminal.
    const stopNow = h.events().filter((e) => e.event === "stop").at(-1);
    if (stopNow && stopNow.at !== load()!.handled) return poke(ctx);
    if (/baseline/.test(lastSaid) && count("baseline", 1) <= 2) {
      did("run refused", "reopen the plan: the baseline is red", { why: lastSaid.slice(0, 300) });
      h.reopenPlanning("plan"); h.say(`The run could not start: ${lastSaid.replace(/^factory: /, "")}\nChange the plan's baseline so it holds only tests that pass now, then stop.`, ctx); return;
    }
    // Files planning left in the project (#239): the plan stage is opened once more, and its check names each file and what
    // to do with it (restore it, delete it, or list it as a support file of the tests). A second refusal ends the task.
    // Only in a change: it starts on a clean tree, so the files are planning's. In a new project they may be the person's own work.
    if (h.plan?.mode === "change" && /uncommitted changes/.test(lastSaid) && count("dirty", 1) <= 1) {
      did("run refused", "reopen the plan: planning left files in the project", { why: lastSaid.slice(0, 300) });
      const no = h.reopenPlanning("plan");
      if (!no) { h.say(`The run could not start: ${lastSaid.replace(/^factory: /, "")}\nThese files were written or changed while planning. Restore every file of the project that was changed (\`git checkout -- <file>\`): planning never changes the project's code, and what has to change in it is a step of the plan. A new file the tests cannot run without (a package's __init__.py, a conftest.py, a fixture) goes under "support" in factory/tests.json and into "approved" and "locked" of the plan; delete any other. Then stop.`, ctx); return; }
    }
    // Only a refusal ends it; anything else (a run that is still being set up) is looked at again shortly.
    if (/cannot run|cannot use|already active/.test(lastSaid)) return end("gave-up", `the run did not start: ${lastSaid.replace(/^factory: /, "").slice(0, 400)}`);
    if (count("no-start", 1) > 20) return end("gave-up", `the run did not start: ${lastSaid.replace(/^factory: /, "").slice(0, 400) || "no reason was given"}`);
    count("resume", 1); return poke(ctx, 250);
  }

  async function afterRun(ctx: any, l: AutopilotSettings): Promise<void> {
    const s = load()!;
    const ev = h.events(); const last = ev.filter((e) => e.event === "stop").at(-1);
    if (!last) return startRun(ctx);
    if (last.at === s.handled) {
      // Sent back to pi with findings: once its turn ended, run again.
      if (count("send-back-open")) { count("send-back-open", -count("send-back-open")); return startRun(ctx); }
      if (count("resume")) { count("resume", -1); return startRun(ctx); }
      return;
    }
    s.handled = last.at; save();
    const kind = String(last.kind || "other"); const milestone = String(last.milestone || h.healthOpen() || lastBlocked(ev)?.milestone || h.firstOpenMilestone() || "");
    const blocked = kind === "review findings left" ? lastBlocked(ev) : null;
    const key = `stop:${kind}:${milestone}`;
    const a = stopAction(kind, { reason: String(last.reason || ""), milestone, tries: count(key), reworks: count("reworks"), added: s.addedTokens, modelError: /did not answer/.test(String(last.reason || "")), stalled: /gave no sign of life/.test(String(last.reason || "")), signoffDue: h.signoffsDue().length > 0, short: h.profile() !== "full", notRun: !!blocked?.notRun, split: kind === "plan health" && h.splitsOpen(milestone) > 0 }, l);
    count(key, 1);
    // The stop's notice says it needs the person; autopilot takes it, so it goes (it stays when autopilot hands over or gives up).
    if (a.act !== "give-up" && a.act !== "off" && a.act !== "done") h.clearNotice();
    if (a.act === "done") return end("done", String(last.reason || "every gate is green"));
    if (a.act === "off") return end("off", a.why);
    if (a.act === "give-up") return end("gave-up", a.why);
    if (a.act === "full") return leave(ctx, h.profile(), a.why);
    if (a.act === "run") { did(kind, "one more try"); return startRun(ctx); }
    if (a.act === "retry-model") { did(kind, `try again in ${Math.round(l.retryMs / 1000)} s`); await new Promise((r) => setTimeout(r, l.retryMs)); h.clearModelError(); return startRun(ctx); }
    if (a.act === "add-tokens") { s.addedTokens += a.tokens; save(); did(kind, `add ${a.tokens} tokens`); const no = await h.addTokens(ctx, a.tokens, "autopilot"); if (no) return end("gave-up", no); return; }
    if (a.act === "rework") return rework(ctx, a.milestone, kind);
    if (a.act === "signoff") return approveAndRun(ctx);
    if (a.act === "approve-split") { did(kind, `approve the split of ${milestone} into stages (checked by code)`); const no = await h.approveSplit(ctx, milestone, "autopilot"); if (no) return end("gave-up", no); return; }
    if (a.point === "plan-health") {
      const sig = [...ev].reverse().find((e) => e.event === "plan-health" && e.milestone === milestone);
      const d = await ask("plan-health", { milestone, signals: sig?.signals || [], files: knownFiles() }, ctx, fallback("plan-health", { reworked: count("reworks") > 0 }));
      if (d.choice === "proceed") { const no = await h.healthProceed(ctx, milestone, "autopilot"); if (no) return end("gave-up", no); return; }
      return rework(ctx, milestone, kind);
    }
    if (a.point === "findings") {
      const d = await ask("findings", { milestone: blocked?.milestone || milestone, stage: blocked?.stage, title: blocked?.title, findings: findingsOf(blocked), files: knownFiles() }, ctx, fallback("findings"));
      if (d.choice === "accept") { const no = await h.acceptFindings(ctx, String(blocked?.milestone || milestone), String(blocked?.stage || ""), "autopilot"); if (no) return end("gave-up", no); return; }
      count("send-back-open", 1);
      h.say(`The ${blocked?.title || "review"} of ${blocked?.milestone || milestone} has findings that are still open:\n- ${findingsOf(blocked).join("\n- ")}\nFix them in the code, then stop. The stage runs again after that.`, ctx); return;
    }
    // The approach note: approve it, or send it back once.
    const file = `approach/${milestone}.md`;
    const d = await ask("approach", { milestone, file, files: [file, ...knownFiles()] }, ctx, fallback("approach"));
    if (d.choice === "redo" && count(`approach-redo:${milestone}`) < 1) { count(`approach-redo:${milestone}`, 1); return h.rejectApproach(ctx, milestone, d.text); }
    h.approveApproach(milestone, "autopilot"); return startRun(ctx);
  }
  /** The open findings of a blocked stage: its text, without the line that says how many fix cycles ran. */
  const findingsOf = (b: any): string[] => String(b?.text || "").split("\n").map((l) => l.trim()).filter((l) => l && !/^Still open after/.test(l));
  function lastBlocked(ev: any[]) { return [...ev].reverse().find((e) => e.event === "stage-blocked"); }
  async function rework(ctx: any, milestone: string, why: string) {
    // The plan of a fix or a light task is not reworked: a plan that needs rework is more than its path.
    if (h.profile() !== "full") return leave(ctx, h.profile(), `${why} (${milestone})`);
    count("reworks", 1); did(why, `rework the plan for ${milestone}`);
    h.reworkPlan(ctx, milestone);
  }

  /**
   * The main session's turn was interrupted: it went silent (#216), or a guard of the planning stage held it (`held`, #273:
   * thinking in a loop, the stage's budget used up). In planning it is told to go on, twice in one stage; a run's stop is answered by the policy.
   */
  function stalled(ctx: any, why: string, running: boolean, held = false) {
    if (!on() || running) return;
    // Counted for the stage it is in, on the path it is on (#287): a stage that ends after it was told to is not a task that is stuck.
    if (count(`main-stalled:${h.profile()}:${h.planning?.active ? h.planning.stage : ""}`, 1) > 2) return end("gave-up", `pi's own session ${held ? "was interrupted" : "went silent"} 3 times in one stage: ${why}`);
    did(held ? "main session held" : "main session silent", held ? "tell pi to finish the stage" : "tell pi to go on", { why: why.slice(0, 300) });
    setTimeout(() => { if (on()) h.say(held ? FINISH_STAGE : "Your last turn was interrupted because nothing came from you for a long time. Go on where you stopped.", ctx); }, 1000);
  }
  return {
    on, start, end, poke, tick, answerQuestion, deciderModel, stalled,
    /** Why autopilot is over its limits now ("" when it is not, or is off): read by the harness's clock while work goes on (#216). */
    overtime: () => (on() ? overLimits() : ""),
    state: () => load(),
    /** The person takes over: autopilot stops deciding. */
    off: (why: string) => { if (on()) end("off", why); },
    /** Forget what is cached, for a project folder that changed. */
    reset: () => { state = null; },
  };
}
export type Autopilot = ReturnType<typeof makeAutopilot>;
