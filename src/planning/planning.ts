/** Planning: stage checks, the plan validator and the mutation engine. Pure code, no model calls. */
import { capabilityFaults } from "../sessions/allowlist.ts";
import { runMinutes, runMinutesFaults } from "../plan/clock.ts";
import { tooBigNote } from "../plan/sizing.ts";
import { policyFaults } from "../context/context.ts";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT } from "../core/paths.ts";
import { tryoutFaults } from "../plan/tryout.ts";
import { downloadFaults, draftFaults } from "../plan/downloads.ts";
import { pipelineOf } from "../view/build.ts";
import { milestoneGraph, stageGraph } from "../plan/graph.ts";
import { type Flow, type Limits, INSTALLED_FLOWS, RESOLVED, byNote, cmd, flowFor, flowPipeline, profileOf, projectFlow } from "../flow/flow.ts";
import { DERIVED, derivable, deriveBundle, deriveFaults, scaffoldFaults } from "../project/scaffold.ts";
import { type LayerTable, DESIGN, DESIGN_DOC, bundleFitFaults, coverFaults, designExample, designFaults, designTable, outsideDesign, planFaults, projectFitFaults, readDesign, writeDesignDoc } from "../project/design.ts";
import { TOOLS_DIR, VENV, parseRef, bundleFaults, bundlePrompt, catalog, installBundles, installedBundles, offlineOf, selfTest, toolchainFaults } from "../project/bundles.ts";
import { type Mode, COMMAND_KEYS, brokenTest, isFactoryPaper, DISCOVERY_HEADS, FIX_HEADS, CHANGE_HEADS, FIX_ASSERTS, leaveFault, sizeLeave, type Leave, type NoteKind, pathsIn, readFixNote, baselineFaults, changeContractFaults, changePlanFaults, changeSupportFiles, changeTestFiles, checkChangeTests, checkDiscovery, noteFaults, notePlan, sizeFaults, testsRed, moduleOf, nearbyGreen, newTestsFaults, planningStrays, projectMode, readTests, runTest, takesTest } from "../project/brownfield.ts";

const TESTS_FILE = "factory/tests.json";
const here = ROOT;   // the package root: the shipped folders are there, not next to this file (#211)
export const PLANNING = "factory/planning.json";
/**
 * The planning stages are data: flows/<id>/flow.json, resolved by flow.ts (issue #45). These are the stages of each mode,
 * kept under their old names for the callers that predate flows.
 */
export const stagesFor = (mode: Mode) => flowFor(mode).stages;
/** Every stage of either mode, Discovery first. */
export const STAGES = flowFor("change").stages;
export type StageId = string;
/** The prompt a stage sends in a mode ("" for a stage that sends none). */
export const promptFor = (stage: string, mode: Mode): string => flowFor(mode).stages.find((x) => x.id === stage)?.prompt || "";

/** The prompt a pack of the flow's chain ships in tools/flow/<id>/stages/<file>, the pack nearest the project first (#51); "" when none does. */
export function packPrompt(root: string, file: string, chain?: string[]): string {
  if (!chain) { try { chain = JSON.parse(readFileSync(join(root, RESOLVED), "utf8")).chain; } catch { chain = []; } }
  for (const ref of chain || []) { const f = join(root, INSTALLED_FLOWS, ref.split("@")[0], "stages", file); if (existsSync(f)) return f; }
  return "";
}
/**
 * A project can replace any built-in prompt with its own copy in factory/stages/<file>. After that come the plan's bundles,
 * then the packs of the flow's chain (`chain`, else the one in factory/flow.resolved.json), then pi-factory's own.
 */
export const promptPath = (file: string, root = "", chain?: string[]) => {
  const own = root ? join(root, "factory/stages", file) : "";
  if (own && existsSync(own)) return own;
  return (root && (bundlePrompt(root, file) || packPrompt(root, file, chain))) || join(here, "stages", file);
};
export const stagePrompt = (file: string, vars: Record<string, string>, root = "") =>
  Object.entries(vars).reduce((s, [k, v]) => s.split(`{${k}}`).join(v), readFileSync(promptPath(file, root), "utf8"));

/** Everything the factory says to a model, with who gets it, when, and where the idea came from. */
export const PROMPTS = [
  { file: "0-discovery.md", kind: "instruction", title: "Discovery", agent: "main pi session, read-only", when: "Change to an existing project: planning stage 1, before the interview",
    origin: "Written for pi-factory (issue #4). Code gives it a summary of the tracked files; code then runs the commands it found." },
  { file: "1-interview-change.md", kind: "instruction", title: "Interview (change)", agent: "main pi session", when: "Change to an existing project: planning stage 2",
    origin: "The interview, asked about a change instead of a product, with what must not change." },
  { file: "2-contract-change.md", kind: "instruction", title: "Contract (change)", agent: "main pi session", when: "Change to an existing project: planning stage 3",
    origin: "The contract with ## Change and ## Must not change (issue #4)." },
  { file: "3-tests-change.md", kind: "instruction", title: "Tests (change)", agent: "main pi session", when: "Change to an existing project: planning stage 5",
    origin: "Acceptance tests and characterisation tests in the project's own folder and runner. Characterisation tests: Michael Feathers, Working Effectively with Legacy Code." },
  { file: "5-plan-change.md", kind: "instruction", title: "Plan (change)", agent: "main pi session", when: "Change to an existing project: planning stage 7",
    origin: "The plan, with a baseline gate (the existing suite) and the commands a change may allow." },
  { file: "bugfix.md", kind: "instruction", title: "Bug fix", agent: "main pi session", when: "The fix path: /factory fix, or a bug report that triage sends there",
    origin: "Own design (#241), from the first benchmark tasks: a bug needs a test that reproduces it and a short note, not an interview and a plan. The harness writes the plan." },
  { file: "1-interview.md", kind: "instruction", title: "Interview", agent: "main pi session", when: "Planning stage 1: /factory new, or Start planning",
    origin: "Written for pi-factory. Idea of one question at a time with a recommended answer: Matt Pocock's grill-me / grilling skills. Next / Later / Never and anti-goals: Gojko Adzic's lights-on /impact-analysis." },
  { file: "2-contract.md", kind: "instruction", title: "Contract", agent: "main pi session", when: "Planning stage 2",
    origin: "Written for pi-factory. Problem / Solution and agreed test seams: Matt Pocock's to-spec. Numbered requirements with examples and verification: lights-on /impact-analysis." },
  { file: "design.md", kind: "instruction", title: "Design", agent: "main pi session", when: "Planning stage 3",
    origin: "Own design (#277): the target architecture as data a person approves. Modules with one owner per file and one direction of use: the layer tables of the bundles, taken down to this product. Decisions with the way not taken: architecture decision records (Michael Nygard)." },
  { file: "design-change.md", kind: "instruction", title: "Design (change)", agent: "main pi session", when: "Change to an existing project: planning stage 4",
    origin: "The design of a change: the modules that exist where the change goes, and the ones it adds (#277)." },
  { file: "3-tests.md", kind: "instruction", title: "Acceptance tests", agent: "main pi session", when: "Planning stage 4",
    origin: "Written for pi-factory. Test at seams, no tautological tests, expected values from an independent source: Matt Pocock's tdd skill." },
  { file: "testsanity.md", kind: "agent", title: "Quick test check", agent: "one fresh read-only process", when: "Planning stage 5, when you skip the full test check",
    origin: "Own design, from a cube run where a test listed U' as both legal and illegal and the skipped check let it reach the build." },
  { file: "reference.md", kind: "agent", title: "Reference builder", agent: "fresh worker process in a temp folder", when: "Planning stage 5 (Test the tests)",
    origin: "Own design, from this project's lesson that tests must be tested. The mutation step after it is code, not a prompt." },
  { file: "reference-change.md", kind: "agent", title: "Reference change", agent: "fresh worker process in a copy of the project", when: "Planning stage Test the tests, in a change",
    origin: "Own design (#134): a change gets the same test of its tests as a new product. Bugs are planted by code in the lines this change wrote." },
  { file: "5-plan.md", kind: "instruction", title: "Plan", agent: "main pi session", when: "Planning stage 6",
    origin: "Written for pi-factory. Steps with file lists, order derived by code: lights-on /plan-execution. Vertical slices that fit one context: Matt Pocock's to-tickets." },
  { file: "approach.md", kind: "instruction", title: "Approach note", agent: "main pi session", when: "Build: before a milestone marked approach",
    origin: "Own design, from the M6 solver run that drifted without approval." },
  { file: "worker.md", kind: "agent", title: "Worker", agent: "one fresh worker process per step", when: "Build: milestones with steps; also reworks",
    origin: "Written for pi-factory, modelled on the lights-on workflow-worker role (one step, own files only, DONE / DEVIATION / BLOCKED)." },
  { file: "split.md", kind: "agent", title: "Split a step", agent: "one fresh read-only process", when: "Build: after a worker was stopped because its step is too big for one session",
    origin: "Own design (#199), from a cube run where one step, the whole solver, used 233k tokens and wrote no file. The model words the stages; code checks them before you see the proposal." },
  { file: "triage.md", kind: "agent", title: "Triage", agent: "one fresh read-only process", when: "Entry: Suggest a path, before any planning",
    origin: "Written for pi-factory. Routing by situation: Matt Pocock's ask-matt skill (one session → implement, more → spec and tickets). Size limit of one topic and four files: a step in lights-on /plan-execution." },
  { file: "light.md", kind: "instruction", title: "Light plan", agent: "main pi session", when: "Planning, light path: after you accept the light suggestion",
    origin: "Written for pi-factory. lights-on lets a small, clear change skip the analysis but never the validated plan; this is that path." },
  { file: "light-change.md", kind: "instruction", title: "Light change", agent: "main pi session", when: "The light path in a project with tests of its own: a small change, or a fix that grew",
    origin: "Own design (#278): the fix path's note with wider limits, so a task that is more than a fix has a step before the full plan." },
  { file: "review.md", kind: "agent", title: "Reviewer", agent: "one fresh read-only process per milestone", when: "Build: after a milestone's gate is green, before the commit (pipeline stage Review)",
    origin: "Written for pi-factory. Two axes, spec and standards: Matt Pocock's code-review skill. Runs before the commit, as in his implement skill." },
  { file: "security.md", kind: "agent", title: "Security reviewer", agent: "one fresh read-only process per milestone", when: "Build: only when the plan's pipeline has the Security stage",
    origin: "Written for pi-factory, as an example of a stage a project adds to the standard pipeline." },
  { file: "fix.md", kind: "agent", title: "Fixer", agent: "one fresh worker process", when: "Build: when a blocking pipeline stage fails; one round, then the run pauses for you",
    origin: "Written for pi-factory." },
  { file: "checker.md", kind: "agent", title: "Checker", agent: "one fresh read-only process", when: "Build: after all gates are green, when the plan sets checker",
    origin: "Written for pi-factory, modelled on the lights-on workflow-check role (tries to refute, writes nothing)." },
  { file: "decider.md", kind: "agent", title: "Decision model (autopilot)", agent: "one fresh read-only process per decision", when: "Autopilot only: wherever the factory would wait for you (answers, stage reviews, approach notes, pauses)",
    origin: "Own design (#190), for runs with nobody at the keyboard, such as a benchmark. Code decides the mechanical ways out; this prompt is used only for judgement calls." },
  { file: "tryout.md", kind: "agent", title: "Explorer", agent: "one fresh read-only process", when: "Try it: when you ask an agent to try the running product before you do",
    origin: "Written for pi-factory. It may send requests to the running product only, and answers per human check." },
  { file: "adapt-read.md", kind: "agent", title: "Adapt: read and map", agent: "one fresh read-only process, network only to the hosts you named", when: "/factory adapt: reads a framework and your way of working, answers with the mapping",
    origin: "Written for pi-factory (issue #50). Code saves its answer as factory/adapt/MAPPING.md and checks it: every refused step names a rule and an alternative." },
  { file: "adapt-generate.md", kind: "agent", title: "Adapt: write the pack", agent: "one fresh worker process, no network, writes only factory/adapt/pack/<id>/", when: "/factory adapt: after the mapping passed; up to 3 rounds of fixes",
    origin: "Written for pi-factory (issue #50). Code validates the pack against the rules and runs its self-test." },
  { file: "improve.md", kind: "instruction", title: "Improve the factory", agent: "main pi session", when: "Metrics tab: Ask pi to propose improvements",
    origin: "Own design, after Gojko Adzic's practice in lights-on: when the agent keeps doing something mechanical, turn it into a command, a lint rule or a regulator rule." },
] as const;
export const TOOLS = [
  { name: "ask_human", what: "The model asks you one question with options; you answer on a card in the window.", origin: "Own design." },
  { name: "check", what: "The model runs a named project command from plan.json instead of writing a script.", origin: "From lights-on: commands over scripts." },
];
export function promptList(root: string) {
  return PROMPTS.map((p) => { const path = promptPath(p.file, root); return { ...p, source: root && path.startsWith(join(root, "factory")) ? "project" : root && path.startsWith(join(root, "tools/bundle")) ? "bundle" : root && path.startsWith(join(root, INSTALLED_FLOWS)) ? "pack" : "built-in", text: readFileSync(path, "utf8") }; });
}

const read = (root: string, p: string) => (existsSync(join(root, p)) ? readFileSync(join(root, p), "utf8") : "");
const section = (md: string, heading: string) => {
  const lines = md.split("\n");
  const start = lines.findIndex((l) => new RegExp(`^##\\s+${heading}\\s*$`, "i").test(l));
  if (start < 0) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^##\s/.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n").trim();
};
/** The acceptance tests: factory/acceptance/*.test.mjs (or .test.py, #134), then the files a change lists in factory/tests.json. */
export const testFiles = (root: string) => {
  const d = join(root, "factory/acceptance");
  const own = existsSync(d) ? readdirSync(d).filter((f) => /\.test\.(m?js|py)$/.test(f)).sort().map((f) => `factory/acceptance/${f}`) : [];
  return [...new Set([...own, ...changeTestFiles(root)])];
};
/** The test files the quick check reads (#31): a change keeps its tests in the project's own folder, listed in tests.json. */
export const testList = (root: string) => testFiles(root).map((f) => `- ${f}`).join("\n") || "- (no test files yet)";
/**
 * What to do in a stage that has no prompt to send (#30): without the window, nobody would know which command continues it.
 * "" for a stage that speaks for itself (a prompt, or a command that runs).
 */
export function stageHint(st: { id: string; title: string; kind: string; prompt?: string; run?: string }, mode = "new"): string {
  if (st.prompt || (st.kind === "command" && st.run)) return "";
  if (st.id === "testcheck") return mode === "change"
    ? `factory: now in ${st.title}. Run /factory testcheck (a reference change and bugs planted in the lines it wrote), or /factory next skip for a quick read-only look only.`
    : `factory: now in ${st.title}. Run /factory testcheck (a reference build and mutants), or /factory next skip for a quick read-only look only.`;
  if (st.kind === "human") return `factory: now in ${st.title}. Read the contract, the tests and the plan, then run /factory approve.`;
  return `factory: now in ${st.title}. Run /factory next when it is done.`;
}
/** A test check result as the notes read it: the fast round, the slow pass (#120) and an acceptance (#121). */
export type TestcheckResult = { ok?: boolean; rate?: number; mutants?: number; killed?: number; failing?: string[]; survivors?: string[]; skipped?: string[]; interrupted?: boolean; state?: string;
  required?: number; acceptFloor?: number; reach?: "coverage" | "all" | "changed"; unreached?: Unreached[]; slow?: SlowPass; reference?: { kept: boolean; round: number }; accepted?: unknown;
  /** Set when every test passed on the reference and no bug could be planted (#126): why, in one sentence. */ noPlant?: string;
  /** "structure" when the changed lines held none of the small patterns and the bugs are of the code's shape (#258). */ planted?: "structure";
  /** The test files that passed on the reference, each with the hash it had then (#258): proof that a correct product can pass them. */ green?: GreenTests;
  /** Set when the reference worker wrote nothing (#180): how it ended. No test was judged. */ notBuilt?: string;
  /** Set when the reference worker was stopped at a limit (#199, point 7): how. The work is too big for one session of this model. */ tooBig?: string };
export type SlowPass = { tests: number; mutants: number; killed: number; survivors: string[]; note?: string };
/** The slow pass in one line: "slow tests: caught 4 of 6 …", or why it did not run. */
export const slowLine = (slow: SlowPass) => slow.note && !slow.mutants ? `slow tests: ${slow.note}`
  : `slow tests: caught ${slow.killed} of ${slow.mutants} bugs planted in code the fast tests do not run${slow.note ? ` (${slow.note})` : ""}`;
/** One line per file the fast tests do not fully run: "js/main.js: 212 of 240 code lines". */
export const unreachedLines = (rows: Unreached[]) => rows.map((u) => `${u.file}: ${u.missed === u.lines ? `none of its ${u.lines} code lines` : `${u.missed} of ${u.lines} code lines`}`);
/** Test files that passed on the reference: the hash of each, and one hash over the support files they ran with. */
export type GreenTests = { files: Record<string, string>; support: string };
/**
 * Why no bug could be planted in a change (#258), from what the reference changed: `lines` per file are the lines of code
 * it wrote that the check can read (its tests, the factory's folders and other languages left out).
 */
export function noPlantInChange(lines: Record<string, number[]>): string {
  const files = Object.keys(lines); const n = files.reduce((a, f) => a + lines[f].length, 0);
  if (!n) return "The reference changed no line of code outside the tests that the check can read (JavaScript, TypeScript, Python, Go or Java).";
  const some = files.slice(0, 4).join(", ") + (files.length > 4 ? ` and ${files.length - 4} more` : "");
  return `The reference changed ${n} line${n === 1 ? "" : "s"} of code in ${some}, and none of them holds a pattern the check can plant a bug in: no comparison, no and/or, no number, no statement, loop or condition of one line.`;
}
/** What the reference is made of when no bug could be planted in it (#126): its own script files, its HTML, and the files the harness fetched. */
export type NoPlant = { own: number; html: string[]; fetched: string[] };
/** Why the check could plant no bug, in one sentence. The window and the terminal say the same one. */
export function noPlantWhy(n: NoPlant): string {
  const some = (xs: string[]) => xs.slice(0, 4).join(", ") + (xs.length > 4 ? ` and ${xs.length - 4} more` : "");
  if (n.own) return `The fast tests run no line that the check could change in the reference's ${n.own} script file${n.own === 1 ? "" : "s"}.`;
  const where = [n.html.length ? `in HTML (${some(n.html)}), which the check does not change` : "", n.fetched.length ? `in fetched files (${some(n.fetched)}), which are other people's code and are left out` : ""].filter(Boolean);
  return `The reference has no .js file of its own${where.length ? `: its code is ${where.join(", and ")}` : ", and bugs are planted only in JavaScript, TypeScript, Python, Go and Java files"}.`;
}
/** What a person can do when no bug could be planted. Running the same check again is not one of them: it gives the same result. */
export const NO_PLANT_CHOICES = ["ask pi to move the behaviour into a .js file that the fast tests run (the contract and the tests say so), so that the check has something to test",
  "build a new reference, which another worker may write with such a file", "skip this check, which is recorded and shown with the approval"] as const;
/** The result of a test check, said to the human (#32): the window shows it, a terminal-only pi would not learn it otherwise. */
export function testcheckNote(mode: string, quick: { findings?: string[]; state?: string } | null | undefined, full?: TestcheckResult): { text: string; level: "info" | "warning" } {
  const n = testcheckNoteOf(mode, quick, full);
  return full?.tooBig && !full.interrupted ? { level: "warning", text: `${n.text}\n${tooBigNote(full.tooBig)}` } : n;
}
function testcheckNoteOf(mode: string, quick: { findings?: string[]; state?: string } | null | undefined, full?: TestcheckResult): { text: string; level: "info" | "warning" } {
  if (!full) {
    if (!quick || quick.state !== "done") return { text: "factory: the quick test check gave no clear answer. Run /factory testcheck again.", level: "warning" };
    if (quick.findings?.length) return { text: `factory: the quick test check found tests that cannot pass:\n- ${quick.findings.join("\n- ")}\nFix the tests, then run /factory testcheck again.`, level: "warning" };
    return { text: "factory: the quick test check found no test that cannot pass. Continue with /factory next.", level: "info" };
  }
  if (full.interrupted) return { text: "factory: the test check was interrupted: pi ended while it ran. Run /factory testcheck again.", level: "warning" };
  if (full.notBuilt) return { text: `factory: the test check could not test the tests: the reference worker wrote nothing (${full.notBuilt}). No test was judged. Run it again (/factory testcheck builds a new reference), or /factory next skip.`, level: "warning" };
  const need = full.required ?? TESTCHECK_DEFAULTS.required;
  // What the required rate does not cover is said apart from it (#120): the slow pass, and the code no fast test runs.
  const notRead = full.skipped?.length ? `\nNot read for bugs to plant:\n- ${full.skipped.join("\n- ")}` : "";
  const left = notRead
    + (full.reference?.kept ? `\nSame reference as round ${full.reference.round}: the same bugs were planted, so the rate compares with that round.` : "")
    + (full.reach === "all" ? "\nNode's coverage saw no product file run by the fast tests, so bugs were planted in every file." : "")
    + (full.reach === "changed" ? "\nBugs were planted only in the lines the reference change wrote." : "")
    + (full.planted === "structure" ? "\nThose lines hold no comparison, no and/or and no number, so the bugs are of the code's shape: a statement left out, a loop that makes no round, a condition turned around." : "")
    + (full.slow ? `\nNot counted in the rate: ${slowLine(full.slow)}.` : "")
    + (full.unreached?.length ? `\nNot checked by planted bugs: reached only by slow tests or by no test:\n- ${unreachedLines(full.unreached).join("\n- ")}` : "");
  if (full.noPlant && !full.failing?.length) return { level: "warning", text: `factory: the test check could plant no bug, so it says nothing about the tests. Every fast test passes on the reference. ${full.noPlant} `
    + `Running the same check again gives the same result. Your choices:\n- ${NO_PLANT_CHOICES[0]}; then /factory testcheck\n- ${NO_PLANT_CHOICES[1]}: /factory testcheck new\n- ${NO_PLANT_CHOICES[2]}: /factory next skip${notRead}` };
  if (full.ok) return { text: `factory: the test check passed: the reference passes every test, and the tests caught ${full.rate}% of ${full.mutants} mutants. Continue with /factory next.${left}`, level: "info" };
  const why = [...(full.failing || []).map((f) => `the reference fails ${f}`), ...(full.survivors || []).slice(0, 5).map((s) => `a mutant survived: ${s}`)];
  const accept = acceptRefusal(full, full.acceptFloor ?? TESTCHECK_DEFAULTS.acceptFloor) ? "" : ` accept ${full.rate}% with /factory testcheck accept [note],`;
  return { text: `factory: the test check did not pass (${full.rate ?? 0}% of ${full.mutants ?? 0} mutants caught; ${need}% needed)${why.length ? `:\n- ${why.join("\n- ")}` : ""}${left}\nStrengthen the tests,${accept} or /factory next skip.`, level: "warning" };
}

/**
 * Which findings of the quick check stand against what code measured (#258). The quick check is a model reading the tests
 * for one that "no correct product could pass"; a test file that passed on the reference, and has not changed since, is
 * passed by a product, so such a finding about it is wrong and is dropped. `now` are today's hashes, in the form of `green`.
 * A finding that names no test file is dropped only when every test file is proven.
 */
export function quickFindings(findings: string[], green: GreenTests | undefined, now: GreenTests): { stand: string[]; dropped: { finding: string; why: string }[] } {
  const proven = Object.keys(now.files).filter((f) => green && green.support === now.support && green.files[f] === now.files[f]);
  const all = proven.length > 0 && proven.length === Object.keys(now.files).length;
  const stand: string[] = []; const dropped: { finding: string; why: string }[] = [];
  for (const x of findings) {
    const named = Object.keys(now.files).filter((f) => x.includes(f) || x.includes(f.slice(f.lastIndexOf("/") + 1)));
    if (named.length ? named.every((f) => proven.includes(f)) : all) dropped.push({ finding: x, why: `${named.length ? named.join(", ") : "every test file"} passed on the reference of the test check, unchanged since` });
    else stand.push(x);
  }
  return { stand, dropped };
}
/** Whether the reference proves every test file passable as it is now (#258): then the quick check has nothing to ask a model. */
export const allProven = (green: GreenTests | undefined, now: GreenTests) => !!green && Object.keys(now.files).length > 0 && green.support === now.support && Object.keys(now.files).every((f) => green.files[f] === now.files[f]);
/** The events since planning was last started over (#179): the rounds of an earlier attempt are not this attempt's. */
export const sinceRestart = <T extends { event?: string }>(events: T[]): T[] => events.slice(events.map((e) => e.event).lastIndexOf("planning-restart") + 1);

// ---------- the test check's settings and the person's acceptance of a rate (#121) ----------
export const TESTCHECK_DEFAULTS = { required: 80, acceptFloor: 30, slowBugs: 6 };
export type TestcheckSettings = { required: number; acceptFloor: number; slowBugs: number; faults: string[] };
const TESTCHECK_LIMITS: Record<string, [number, number]> = { required: [1, 100], acceptFloor: [0, 100], slowBugs: [0, 24] };
/**
 * `"testcheck"` in factory/settings.json: the rate the tests must reach (`required`), the rate under which a person
 * cannot accept the result (`acceptFloor`), and how many bugs the slow pass plants (`slowBugs`, 0 switches it off).
 * A value that is not valid is named in `faults` and its default is used.
 */
export function testcheckSettings(raw: unknown): TestcheckSettings {
  const out: TestcheckSettings = { ...TESTCHECK_DEFAULTS, faults: [] };
  if (raw === undefined) return out;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) { out.faults.push('"testcheck" must be an object like { "required": 80, "acceptFloor": 30 }'); return out; }
  const o = raw as Record<string, unknown>;
  for (const [k, v] of Object.entries(o)) {
    const lim = TESTCHECK_LIMITS[k];
    if (!lim) { out.faults.push(`"testcheck" has an unknown key "${k}" (known: ${Object.keys(TESTCHECK_LIMITS).join(", ")})`); continue; }
    if (typeof v !== "number" || !Number.isInteger(v) || v < lim[0] || v > lim[1]) { out.faults.push(`"testcheck.${k}" must be a whole number from ${lim[0]} to ${lim[1]}; ${TESTCHECK_DEFAULTS[k as "required"]} is used`); continue; }
    out[k as "required"] = v;
  }
  if (out.acceptFloor > out.required) {
    // A floor the person wrote above the required rate is a fault; the default floor just follows a lower required rate.
    if (o.acceptFloor === out.acceptFloor) out.faults.push(`"testcheck.acceptFloor" (${out.acceptFloor}) must not be above "required" (${out.required}); ${out.required} is used`);
    out.acceptFloor = out.required;
  }
  return out;
}
/** Why a person cannot accept the rate the last round reached, or "" when they can. */
export function acceptRefusal(tc: TestcheckResult | null | undefined, floor: number): string {
  if (!tc || tc.state || tc.interrupted || tc.mutants === undefined) return "no round of the test check has finished yet. Run /factory testcheck first";
  if (tc.failing?.length) return "the reference failed a test in the last round, so no rate was measured. Fix the tests and run the check again";
  if (tc.notBuilt) return "the reference was not built in the last round, so no rate was measured. Run the check again";
  if (!tc.mutants) return "no bug could be planted in the last round, so there is no rate to accept";
  if (tc.ok) return "the test check passed. Continue with /factory next";
  if ((tc.rate ?? 0) < floor) return `the tests caught ${tc.rate ?? 0}% of the planted bugs, and under ${floor}% the result cannot be accepted ("testcheck.acceptFloor" in factory/settings.json). Sharpen the tests, or /factory next skip`;
  return "";
}
export type TestcheckAccepted = { rate: number; mutants: number; killed: number; survivors: string[]; slow?: SlowPass; round: number; note: string; user: string; at: string };
/** The acceptance in one line, as the approval shows it. */
export const acceptedLine = (a: TestcheckAccepted) => `test check: ${a.rate}% of ${a.mutants} planted bugs caught, accepted by ${a.user} on ${a.at.slice(0, 10)}`;
export const isSlow = (root: string, file: string) => /^(\/\/|#) @slow/.test(read(root, file));
/**
 * How the harness runs an acceptance test (#134). A file that factory/tests.json lists runs with that file's own runner
 * (`run`, with {file}): that is how a Go, Java or TypeScript product is tested. Any other file runs by its language.
 */
export const runFile = (file: string, root?: string) => {
  const spec = root ? readTests(root) : null;
  if (spec && takesTest(spec.run) && [...spec.acceptance, ...spec.characterisation].includes(file)) return runTest(spec, file);
  return /\.py$/.test(file) ? `python3 '${file}'` : `node '${file}'`;
};
/**
 * Whether a file of code still parses, or for a compiled language still compiles (#134): a planted bug that does not is
 * not a bug a test could catch, so it is not counted. Go builds the module; Java compiles with Maven, offline, when the
 * project has a pom.xml; TypeScript is checked by the project's own tsc when it has one. Without those the answer is yes.
 */
export const syntaxCheck = (file: string) => {
  const lang = mutationLanguage(file);
  if (lang === "py") return `python3 -c 'import ast,sys; ast.parse(open(sys.argv[1], encoding="utf-8").read())' '${file}'`;
  if (lang === "ts") return "if [ -x node_modules/.bin/tsc ] && [ -f tsconfig.json ]; then node_modules/.bin/tsc --noEmit -p .; fi";
  if (/\.go$/.test(file)) return "go build ./...";
  if (/\.java$/.test(file)) return "if [ -f pom.xml ]; then mvn -o -q -B compile; fi";
  return `node --check '${file}'`;
};
/** How long that check may take: a parse is quick, a compiler is not. */
export const syntaxLimit = (file: string) => (["js", "py"].includes(mutationLanguage(file)) ? 20_000 : 180_000);
/** The same for a test file before anything is built: only where a parse needs no project around it. Another language's test file is judged by failing first. */
export const testSyntaxCheck = (file: string) => (/\.(m?js|cjs|py)$/.test(file) ? syntaxCheck(file) : "true");
export const requirementIds = (contract: string) => [...new Set([...(section(contract, "Requirements") || "").matchAll(/^\s*(?:[-*]\s*)?\**(R\d+)\b/gm)].map((m) => m[1]))];

/**
 * Every requirement id a contract defines, in order, with repeats: the lines of each `## Requirements` or `### Requirements`
 * section (a light plan appends `## Change: …` with its own `### Requirements`, #95).
 */
export function requirementDefs(contract: string): string[] {
  const out: string[] = []; let inside = false;
  for (const l of contract.split("\n")) {
    if (/^#{1,3}\s/.test(l)) { inside = /^#{2,3}\s+Requirements\s*$/i.test(l); continue; }
    const m = inside ? /^\s*(?:[-*]\s*)?\**(R\d+)\b/.exec(l) : null;
    if (m) out.push(m[1]);
  }
  return out;
}
const num = (id: string) => Number(id.slice(1));
/** The first requirement number a contract has not used yet: 1 for a new contract, 13 after R1 to R12. */
export const nextRequirement = (contract: string): number => Math.max(0, ...requirementDefs(contract).map(num)) + 1;
/** A requirement id names one requirement in the whole contract (#95): a test's `[R1]` must not mean two things. */
export function duplicateRequirements(contract: string): string[] {
  const ids = requirementDefs(contract); const twice = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  return twice.map((id) => `Requirement ${id} is numbered twice in CONTRACT.md: every requirement has its own number, so number the new ones from R${nextRequirement(contract)}`);
}

// ---------- on autopilot, a requirement comes from the request (#244) ----------
/** A text as it is compared: lower case, one kind of quote mark (a quote inside a quote is often written with the other kind), no Markdown marks, one space between words. */
const plain = (s: string) => String(s || "").toLowerCase().replace(/["“”„«»‘’]/g, "'").replace(/[*_`#>]/g, "").replace(/\s+/g, " ").trim();
/**
 * Whether `quote` is in the request, word for word (case, Markdown marks, line breaks and the quotes around it aside).
 * It must be at least three words long, or as long as the whole request when that is shorter: one word proves nothing.
 */
export function inRequest(request: string, quote: string): boolean {
  const r = plain(request); const q = plain(quote).replace(/^['(\s]+|[').,;\s]+$/g, "").replace(/^(?:\.\.\.|…)\s*|\s*(?:\.\.\.|…)$/g, "");
  if (!q || !r) return false;
  return q.split(" ").length >= Math.min(3, r.split(" ").length) && r.includes(q);
}
/** Each requirement of a contract with its text: its line, and the lines under it up to the next requirement or heading. */
export function requirementBlocks(contract: string): { id: string; text: string }[] {
  const out: { id: string; text: string }[] = []; let inside = false;
  for (const l of contract.split("\n")) {
    if (/^#{1,3}\s/.test(l)) { inside = /^#{2,3}\s+Requirements\s*$/i.test(l); continue; }
    if (!inside) continue;
    const m = /^\s*(?:[-*]\s*)?\**(R\d+)\b/.exec(l);
    if (m) out.push({ id: m[1], text: l }); else if (out.length) out[out.length - 1].text += `\n${l}`;
  }
  return out;
}
/** The words that open a requirement's quote of the request. */
export const SOURCE_MARK = "From the request:";
/**
 * With nobody to ask, a requirement that the request does not state is an invention (#244). Each requirement ends with
 * `From the request: "<the sentence it comes from>"`, and the quote must be in the request. Returns one fault per requirement.
 */
export function requirementSourceFaults(contract: string, request: string): string[] {
  const tail = "Quote the sentence it comes from, or move it to Not doing.";
  return requirementBlocks(contract).flatMap(({ id, text }) => {
    const m = /From the request:\s*(.+)$/im.exec(text);
    if (!m) return [`${id} quotes nothing from the request. ${tail}`];
    return inRequest(request, m[1]) ? [] : [`${id} quotes nothing from the request (${m[1].trim().slice(0, 120)} is not in it, word for word). ${tail}`];
  });
}
/**
 * The request as the person gave it (#244): the idea, and the text of each file of the project the idea names. An issue
 * kept in a file (`Resolve the issue described in ISSUE.md`) is the request too, so a quote from it counts. Files of the
 * factory's own folder do not count: they are what planning wrote. A file over 200 KB or outside the project is left out.
 */
export function fullRequest(idea: string, root: string): string {
  const texts: string[] = [];
  for (const name of new Set(idea.match(/[\w./-]+\.(?:md|txt|rst)\b/gi) || [])) {
    const rel = relative(root, resolve(root, name));
    if (!root || rel.startsWith("..") || isAbsolute(rel) || rel.split(/[\\/]/)[0] === "factory") continue;
    try { if (statSync(join(root, rel)).size <= 200_000) texts.push(readFileSync(join(root, rel), "utf8")); } catch { /* no such file: a word that looks like one */ }
  }
  return [idea, ...texts].join("\n\n");
}
/** The same for the note of a fix (#241): its "## Bug" quotes the report, so the bug that is fixed is the one that was reported. */
export function fixSourceFaults(note: string, request: string): string[] {
  const m = /From the request:\s*(.+)$/im.exec(section(note, "Bug") || "");
  const p = m && inRequest(request, m[1]) ? [] : [`The note's "## Bug" quotes nothing from the request${m ? ` (${m[1].trim().slice(0, 120)} is not in it, word for word)` : ""}. End it with a line ${SOURCE_MARK} "<the sentence of the report that describes the bug, word for word>".`];
  // #254: an existing test may change only where the request says its assertion is wrong, so each such test quotes the request too.
  const asserts = section(note, FIX_ASSERTS) || "";
  for (const f of readFixNote(note).asserts) {
    const from = asserts.slice(asserts.indexOf(f)); const next = readFixNote(note).asserts.map((o) => (o === f ? -1 : from.indexOf(o))).filter((i) => i > 0);
    const q = /From the request:\s*(.+)$/im.exec(next.length ? from.slice(0, Math.min(...next)) : from);
    if (!q || !inRequest(request, q[1])) p.push(`The note's "## ${FIX_ASSERTS}" lists ${f} without a quote from the request${q ? ` (${q[1].trim().slice(0, 120)} is not in it, word for word)` : ""}. An existing test changes only where the request says today's behaviour is wrong: end its entry with ${SOURCE_MARK} "<that sentence, word for word>", or take the test out of the section.`);
  }
  return p;
}
/** What autopilot left out because the request does not ask for it, written into the contract by code: under "Not doing", else "Out of scope", else a new "Not doing" section. */
export function withNotDoing(contract: string, items: string[]): string {
  const lines = items.map((x) => `- Not in the request, left out: ${x.replace(/\s+/g, " ").trim()}`).filter((l) => !contract.includes(l));
  if (!lines.length) return contract;
  const all = contract.replace(/\s+$/, "").split("\n");
  let at = all.findIndex((l) => /^#{2,3}\s+Not doing\b/i.test(l)); if (at < 0) at = all.findIndex((l) => /^##\s+Out of scope\s*$/i.test(l));
  if (at < 0) return [...all, "", "## Not doing", ...lines, ""].join("\n");
  let end = all.findIndex((l, i) => i > at && /^#{1,3}\s/.test(l)); if (end < 0) end = all.length;
  while (end > at + 1 && !all[end - 1].trim()) end--;
  return [...all.slice(0, end), ...lines, ...all.slice(end), ""].join("\n");
}

type Exec = (cmd: string, cwd: string, timeoutMs: number) => Promise<{ code: number; out: string }>;

/** `limits`: the numbers of the flow the stage belongs to (#269). */
type Ctx = { root: string; exec: Exec; limits?: Limits };
/**
 * One named check of a stage's output. `halts`: when it finds something, the stage's later checks do not run (they would
 * only repeat it). `ifClean`: it runs only when the checks before it found nothing (it is slow, or needs a valid plan).
 */
export type Check = { about: string; run: (c: Ctx) => string[] | Promise<string[]>; halts?: boolean; ifClean?: boolean };
const sectionFaults = (c: string, heads: string[]) => heads.filter((h) => section(c, h) === null).map((h) => `CONTRACT.md has no "## ${h}" section`);
const contract = (root: string) => read(root, "factory/CONTRACT.md");
const planJson = (root: string): any => { try { return JSON.parse(read(root, "factory/plan.json")); } catch { return null; } };
/** The sections of a contract, by path: what the checks ask for, and what the example of the expected shape shows (#246). */
export const CONTRACT_HEADS: Record<Mode, string[]> = {
  new: ["Problem", "Solution", "Requirements", "Seams", "Decisions", "Out of scope"],
  change: ["Problem", "Change", "Must not change", "Requirements", "Seams", "Decisions", "Out of scope"],
};
/** The two sections only a change has: their own check (contract-change) asks for them. */
const CHANGE_ONLY = ["Change", "Must not change"];
export const LIGHT_HEADS = ["Task", "Not doing", "Requirements"];
/** The checks a flow's stages name, by name. Each is code: deterministic, no model. */
export const CHECKS: Record<string, Check> = {
  discovery: { about: "DISCOVERY.md has its sections, and the install, build and test commands it found really run", run: ({ root, exec }) => checkDiscovery(root, exec) },
  decisions: { about: "DECISIONS.md has decisions, out of scope, anti-goals and no open questions", run: ({ root }) => {
    const d = read(root, "factory/draft/DECISIONS.md");
    if (!d) return ["factory/draft/DECISIONS.md does not exist yet"];
    const p: string[] = [];
    for (const h of ["Decisions", "Out of scope", "Anti-goals", "Open questions"]) if (section(d, h) === null) p.push(`DECISIONS.md has no "## ${h}" section`);
    const open = section(d, "Open questions");
    if (open && !/^\W*none\W*$/i.test(open)) p.push("Open questions are left: answer them or move them out of scope");
    if ((section(d, "Decisions") || "").split("\n").filter((l) => /^\s*\d+[.)]/.test(l)).length < 3) p.push("Fewer than 3 numbered decisions");
    return p;
  } },
  "contract-exists": { about: "CONTRACT.md exists", halts: true, run: ({ root }) => (contract(root) ? [] : ["factory/CONTRACT.md does not exist yet"]) },
  "contract-sections": { about: "CONTRACT.md has Problem, Solution, Requirements, Seams, Decisions and Out of scope",
    run: ({ root }) => sectionFaults(contract(root), CONTRACT_HEADS.new) },
  "contract-sections-change": { about: "CONTRACT.md has Problem, Requirements, Seams, Decisions and Out of scope",
    run: ({ root }) => sectionFaults(contract(root), CONTRACT_HEADS.change.filter((h) => !CHANGE_ONLY.includes(h))) },
  "contract-change": { about: "CONTRACT.md says what changes and what must not change", run: ({ root }) => changeContractFaults(contract(root)) },
  "requirements-numbered": { about: "At least 3 requirements, numbered R1, R2, … without gaps, and no number used twice", run: ({ root }) => {
    const ids = requirementIds(contract(root)); const p: string[] = [];
    if (ids.length < 3) p.push(`Only ${ids.length} numbered requirements (R1., R2., …)`);
    ids.forEach((id, i) => { if (id !== `R${i + 1}`) p.push(`Requirement numbering jumps at ${id} (expected R${i + 1})`); });
    return [...p, ...duplicateRequirements(contract(root))];
  } },
  "contract-not-vague": { about: "No TBD, TODO, etc. or as needed in CONTRACT.md", run: ({ root }) => contract(root).split("\n").map((l, i) => [l, i + 1] as const)
    // A placeholder is written TBD or TODO in capitals (#38): "todo" is an ordinary word, and nothing inside a code span is prose.
    .filter(([l]) => { const prose = l.replace(/`[^`]*`/g, ""); return /\b(TBD|TODO)\b/.test(prose) || /\b(etc\.|and so on|as needed|if possible)(?=\W|$)/i.test(prose); }).slice(0, 5).map(([l, n]) => `CONTRACT.md:${n} is vague: "${l.trim().slice(0, 70)}"`) },
  "requirements-examples": { about: "Every requirement has a concrete example (input → output)", run: ({ root }) =>
    (section(contract(root), "Requirements") || "").split("\n").filter((l) => /^\s*(?:[-*]\s*)?\**R\d+/.test(l))
      .filter((line) => !/[`"“]|→|->|=>|\be\.g\.|: \S|\b(results? in|returns?|becomes?|equals?|equal to|shows?|is \d)/i.test(line)).map((line) => `${line.match(/R\d+/)![0]} has no concrete example (input → output)`) },
  "tests-change": { about: "The change's tests are in the project's own runner, cover every requirement, and fail before the change", run: ({ root, exec }) => checkChangeTests(root, requirementIds(contract(root)), exec) },
  "tests-exist": { about: "There are acceptance tests", halts: true, run: ({ root }) => (testFiles(root).length ? [] : ["No test files in factory/acceptance/ (name them m1-<topic>.test.mjs, or m1-<topic>.test.py for a Python product; for Go, Java or TypeScript list them in factory/tests.json with the command that runs one)"]) },
  "tests-cover-requirements": { about: "Every requirement has a test that names it ([R1])", run: ({ root }) => {
    const all = testFiles(root).map((f) => read(root, f)).join("\n");
    return requirementIds(contract(root)).filter((id) => !new RegExp(`\\[${id}\\]`).test(all)).map((id) => `${id} has no test (put [${id}] in a test name)`);
  } },
  "tests-fail-first": { about: "Every test file is valid and fails while nothing is built", run: async ({ root, exec }) => {
    const p: string[] = [];
    for (const f of testFiles(root)) {
      const syn = await exec(testSyntaxCheck(f), root, 20_000);
      if (syn.code !== 0) { p.push(`${f}: syntax error: ${syn.out.split("\n").find((l) => /Error/.test(l)) || ""}`); continue; }
      if (isSlow(root, f)) continue;
      const r = await exec(runFile(f, root), root, 120_000);
      if (r.code === 0) p.push(`${f} passes although nothing is implemented, so it tests nothing`);
    }
    return p;
  } },
  // The plan's bundles are copied into tools/bundle/ now, so what the human approves is what the run will use.
  // A toolchain a bundle asks for (Go, a JDK) is checked here, never installed (#134 A): the fault says where to get it.
  "plan-bundles": { about: "The plan's bundles exist and are copied into tools/bundle/, and the toolchains they need are installed", run: async ({ root, exec }) => {
    deriveBundle(root, planJson(root), catalog());   // the project's own layer table on a shipped bundle's tools (#135)
    const p = installBundles(root, planJson(root), catalog());
    return p.length ? p : toolchainFaults(installedBundles(root, planJson(root)), exec, root);
  } },
  "plan-valid": { about: "plan.json is valid: milestones, gates, steps, files, pipeline, capabilities, downloads", run: ({ root }) => validatePlan(root) },
  // A built-in bundle is tested in pi-factory's CI; a bundle from elsewhere proves its examples here, before approval.
  "bundle-self-test": { about: "Every bundle from outside pi-factory passes its own examples", ifClean: true, run: async ({ root, exec }) => {
    const p: string[] = [];
    for (const b of installedBundles(root, planJson(root)).filter((x) => x.source !== "built-in")) p.push(...await selfTest(root, b, exec));
    return p;
  } },
  // New plans say how a person tries the result; older approved plans without it still run (the harness then goes by the files).
  "plan-tryout": { about: "plan.json says how a person tries the result", run: ({ root }) =>
    (planJson(root) && planJson(root).tryout === undefined ? ['plan.json has no "tryout": say how a person starts and tries the finished product (kind web, api, cli or none)'] : []) },
  // The fix path (#241): its checks say nothing until the ones before them have nothing left to say, so each can be named alone.
  // A note in place of the contract and the plan (#241, #278): a fix's, or a light change's to an existing project.
  "note": { about: "The note has its sections, is one page, and names the files and the command for the tests nearby", run: ({ root, limits }) => noteFaults(root, limits, noteKind(root)) },
  "new-tests": { about: "factory/tests.json lists the new tests, as many as the path takes, in the project's own runner", run: ({ root, limits }) => newTestsFaults(root, limits, noteKind(root)) },
  "size": { about: "The task is no more than its path takes: few files, no new dependency, no open design decision", run: ({ root, limits }) => sizeFaults(root, limits, noteKind(root)) },
  "tests-red": { about: "Every new test fails now, because the behaviour is wrong or missing", run: ({ root, exec, limits }) => testsRed(root, exec, limits, noteKind(root)) },
  "nearby-green": { about: "The existing tests around the change pass now: they are its baseline", run: ({ root, exec, limits }) => nearbyGreen(root, exec, limits, noteKind(root)) },
  // The solution design (#277): whole against the contract, inside the bundle's layers, and followed by the plan.
  "design-valid": { about: "design.json names the modules, the files each owns and what it uses, without two owners of a file or a circle", halts: true, run: ({ root }) => designFaults(root) },
  "design-covers-contract": { about: "Every requirement and every seam of the contract has a module, and nothing comes from outside that the contract does not name", run: ({ root }) => {
    const d = readDesign(root); const c = contract(root);
    return d ? coverFaults(d, { requirements: requirementIds(c), seams: section(c, "Seams") || "", text: c }) : [];
  } },
  "design-fits-bundle": { about: "Each module lies in one layer of the bundle and uses only what that layer may use", run: ({ root }) => { const d = readDesign(root); return d ? layerTables(root).flatMap((t) => bundleFitFaults(d, t)) : []; } },
  "design-fits-project": { about: "The modules said to exist are in the project, and every change area of Discovery has a module", run: ({ root }) => {
    const d = readDesign(root); return d ? projectFitFaults(root, d, pathsIn(section(read(root, "factory/DISCOVERY.md"), "Change areas") || "", root)) : [];
  } },
  "plan-follows-design": { about: "Every file a step writes has a module of the design, and the plan's own layer table is the design's", run: ({ root }) => {
    const d = readDesign(root); const plan = planJson(root); if (!d || !plan) return [];
    const p = planFaults(d, plan, designDerive(root));
    for (const f of [DESIGN, DESIGN_DOC]) if (!(plan.approved || []).includes(f)) p.push(`"approved" must include ${f}: the design is part of what the human approves`);
    return p;
  } },
  // A shorter path writes no design; where the project has one, its files stay inside it (#277).
  "in-design": { about: "Where the project has a design, the task changes only files its modules own", run: ({ root }) => { const l = designLeave(root); return l ? [leaveFault(noteKind(root), l)] : []; } },
  "light-plan": { about: "A light plan: a short contract, exactly one milestone, and a file list within the path's limit", run: ({ root, limits }) => lightPlanFaults(root, limits) },
  "light-gate-red": { about: "The gate of the light plan is red now, because the behaviour is missing", ifClean: true, run: async ({ root, exec }) => {
    const gate = planJson(root)?.milestones?.[0]?.gate; if (!gate) return [];
    const r = await exec(gate, root, 120_000);
    if (r.code === 0) return ["The gate already passes. The new test must fail until the behaviour is built"];
    const broken = brokenTest(r.out) || (/Cannot find module .*acceptance.*/.exec(r.out)?.[0] || "").slice(0, 200);
    return broken ? [`The gate fails because the test itself is broken, not because the behaviour is missing. Its run printed: ${broken}`] : [];
  } },
  "plan-baseline": { about: "The existing suite (the baseline) is green before the change", ifClean: true, run: ({ root, exec }) => baselineFaults(root, exec) },
};

/** The kind of note, and of words, a shorter path uses: a fix's, or a light change's. */
const noteKind = (root: string): NoteKind => (profileOf(projectFlow(root, projectMode(root))) === "fix" ? "fix" : "light");
/** Why a task leaves its path for the design's sake (#277): it changes a file that no module of the project's design owns. */
function designLeave(root: string): Leave | null {
  const d = readDesign(root); if (!d) return null;
  const out = outsideDesign(d, [...new Set([...readFixNote(contract(root), root).files, ...stepFiles(planJson(root))])]);
  return out.length ? { kind: "design", count: out.length, text: `it changes ${out.join(", ")}, which no module of the design (${DESIGN}) owns, and a new module is a design decision` } : null;
}
/** Why the task of the open planning is more than its path, as a fact (#278): the size of its note first, then the design. */
export const leaveOf = (root: string, limits: Limits = {}): Leave | null => sizeLeave(root, limits, noteKind(root)) || designLeave(root);
const stepFiles = (plan: any): string[] => (Array.isArray(plan?.milestones) ? plan.milestones : []).flatMap((m: any) => (Array.isArray(m?.steps) ? m.steps : []).flatMap((st: any) => (Array.isArray(st?.files) ? st.files : [])));
/** The bundle the interview decided on (`Bundle: <id>@<version>` in DECISIONS.md), or "". */
export const decidedBundle = (root: string): string => /^[^\n]*\bBundle:\s*`?([\w-]+@\d+\.\d+\.\d+)/m.exec(read(root, "factory/draft/DECISIONS.md"))?.[1] || "";
/** The bundle whose layers and tools the project builds on: the one its own table is derived from, else the plan's first, else the interview's choice. */
const baseBundle = (root: string): string => { const plan = planJson(root); return String(plan?.derive?.from || (Array.isArray(plan?.bundles) ? plan.bundles : []).find((b: string) => parseRef(b)?.id !== DERIVED) || decidedBundle(root)); };
/** The layer tables a design must fit: the plan's bundles as installed, and the shipped bundle the project builds on. */
function layerTables(root: string): LayerTable[] {
  const out: LayerTable[] = installedBundles(root, planJson(root)).filter((b) => b.id !== DERIVED).map((b) => ({ id: b.id, layers: b.m.layers || {}, allow: b.m.allow || [] }));
  const base = catalog().find((b) => `${b.id}@${b.version}` === baseBundle(root) && !out.some((t) => t.id === b.id));
  const m = base ? JSON.parse(readFileSync(join(base.dir, "bundle.json"), "utf8")) : null;
  return [...out, ...(m ? [{ id: base!.id, layers: m.layers || {}, allow: m.allow || [] }] : [])].filter((t) => Object.keys(t.layers).length);
}
/**
 * The plan's own layer table when the design's modules can be one (#277): each module one folder, and the project builds
 * on a bundle whose tools can carry a table (`derive`, scaffold.ts). Then every gate checks the imports between the modules.
 */
export function designDerive(root: string): { from: string; layers: Record<string, string>; allow: [string, string][] } | null {
  const d = readDesign(root); const t = d && designTable(d); const from = baseBundle(root);
  return t && derivable(catalog()).includes(from) ? { from, ...t } : null;
}

/** What planning may leave in a project it changes: the tests and their support files, and what the plan on disk approves (tools/, a bundle's package files). */
export function planningOwn(root: string): string[] {
  const plan = planJson(root); const approved = Array.isArray(plan?.approved) ? plan.approved.filter((x: unknown) => typeof x === "string") : [];
  return [...changeTestFiles(root), ...changeSupportFiles(root), ...approved, ...(Array.isArray(plan?.bundles) && plan.bundles.length ? ["package.json", "package-lock.json"] : [])];
}
/** Problems that block leaving a stage: the checks of the project's flow (flow.ts projectFlow), in order. An empty list means the output is acceptable to code; the human still decides. */
export async function checkStage(root: string, stage: StageId, exec: Exec): Promise<string[]> {
  const flow = projectFlow(root, projectMode(root)); const limits = flow.limits || {};
  const at = flow.stages.findIndex((s) => s.id === stage); const st = flow.stages[at];
  // A download declared before the plan exists (factory/draft/downloads.json, written in the contract stage) is checked in every
  // stage and under every flow, by the rules of the plan's own list: the test check fetches from it.
  const p: string[] = draftFaults(root);
  writeDesignDoc(root);   // DESIGN.md is what design.json says, whichever stage changed the design last (#277)
  // In a change, planning writes tests and the plan's own tools, never the project's code (#239): held in every stage and
  // under every flow, so a stray file is repaired by the stage that made it and not found when the run refuses to start.
  if (projectMode(root) === "change" && planJson(root)?.git !== false) p.push(...await planningStrays(root, exec, planningOwn(root)));
  for (const name of st?.checks || []) {
    if (typeof name !== "string") {   // a project's own check (#47): a command, exit 0 passes
      const r = await exec(name.run, root, (name.timeoutSec ?? 120) * 1000);
      if (r.code !== 0) p.push(`${name.about || name.run} failed (exit ${r.code}): ${r.out.trim().split("\n").slice(-5).join(" | ").slice(0, 400)}`);
      continue;
    }
    const c = CHECKS[name];
    if (!c) { p.push(`the flow names the check "${name}", which does not exist`); continue; }
    if (c.ifClean && p.length) continue;
    const found = await c.run({ root, exec, limits });
    p.push(...found);
    if (c.halts && found.length) break;
  }
  // An engine stage that follows (#269) is code's own work on what this stage wrote: its action runs now, and its checks
  // count as this stage's once this stage has nothing left to say. Nobody accepts an engine stage on its own.
  const next = at < 0 ? undefined : flow.stages[at + 1];
  if (next?.kind === "engine" && next.action && ACTIONS[next.action]?.(root) && !p.length) p.push(...await checkStage(root, next.id, exec));
  return p;
}
/** The first stage after `stage` that somebody works on or accepts: engine stages in between are code's (#269). */
export function stageAfter(flow: Pick<Flow, "stages">, stage: StageId): Flow["stages"][number] {
  const rest = flow.stages.slice(flow.stages.findIndex((s) => s.id === stage) + 1);
  return rest.find((s) => s.kind !== "engine") || rest.at(-1) || flow.stages.at(-1)!;
}
/**
 * What an engine stage does (#269), by the name a flow gives it (`ACTIONS` in flow.ts). Each returns whether it ran: an
 * action whose input is not written yet does nothing, and its stage's checks wait. The numbers of the path (attempts,
 * budget, cap) are in the plan already: the start of planning writes them from the flow's limits.
 */
export const ACTIONS: Record<string, (root: string) => boolean> = {
  /** The plan of a fix or a light change is written by code from the note and factory/tests.json, each time they are checked: the model writes none. */
  "note-plan": (root) => {
    if (!existsSync(join(root, "factory/CONTRACT.md")) || !existsSync(join(root, TESTS_FILE))) return false;
    writeFileSync(join(root, "factory/plan.json"), JSON.stringify(notePlan(root, planJson(root) || {}, noteKind(root)), null, 2) + "\n");
    return true;
  },
};

/** Structural faults of factory/plan.json. The plan's meaning is the human's to judge; its shape is checked here. */
/** What makes a plan a light one: a short contract, one milestone, and a file list within the path's limit. The plan's own shape is plan-valid's. */
export function lightPlanFaults(root: string, limits: Limits = {}): string[] {
  const plan = planJson(root); if (!plan) return [];
  const p: string[] = [];
  const c = read(root, "factory/CONTRACT.md");
  if (!c) p.push("factory/CONTRACT.md does not exist yet");
  else for (const h of LIGHT_HEADS) if (!new RegExp(`^#{2,3}\\s+${h}\\b`, "m").test(c)) p.push(`CONTRACT.md has no "${h}" section`);
  p.push(...duplicateRequirements(c));
  const ms = plan.milestones || [];
  if (ms.length !== 1) p.push(`A light plan has exactly one milestone (found ${ms.length})`);
  const m = ms[0]; if (!m) return p;
  const files = [...new Set((m.steps || []).flatMap((x: any) => x.files || []))];
  if (!(m.steps || []).length) p.push("The milestone needs 1 or 2 steps with their files: the file list is what the build may write");
  if (limits.files !== undefined && files.length > limits.files) p.push(`A light plan may write at most ${limits.files} files (this one lists ${files.length}). If it needs more, it is not a light task: say so`);
  return p;
}
// ---------- the expected shape, as a filled example (#246) ----------
/**
 * A check that failed twice on the form of a file says what is wrong but not what right looks like. From the second failed
 * check on, the message carries a filled example of the file, built here from the same lists the checks read (the section
 * names, the command keys, the keys of tests.json and of a milestone), and a test runs every example through its check.
 */
export type Shape = "plan" | "tests" | "contract" | "discovery" | "design";
export const SHAPE_FILE: Record<Shape, string> = { plan: "factory/plan.json", tests: TESTS_FILE, contract: "factory/CONTRACT.md", discovery: "factory/DISCOVERY.md", design: DESIGN };
/** Which file a problem of a stage's check is about, by its wording; null when it names none of the four. */
export function shapeOf(problem: string): Shape | null {
  if (/design\.json|\bmodules? "|\bmodule of the design|^(external|decision) "/.test(problem)) return "design";
  if (/plan\.json|"approved"|"locked"|"baseline|\bgate\b|[Mm]ilestone|a step lacks|"tryout/.test(problem)) return "plan";
  if (/tests\.json/.test(problem)) return "tests";
  if (/CONTRACT\.md|numbered requirements|Requirement numbering|Requirement R\d+ is numbered|Must-not-change|"## Must not change"|has no concrete example|quotes nothing from the request/.test(problem)) return "contract";
  return /DISCOVERY\.md/.test(problem) ? "discovery" : null;
}
const SECTION_SAMPLE: Record<string, string[]> = {
  Problem: ["People who use the text helpers upper-case a text by hand, because there is no function for it."],
  Solution: ["One function, `shout(text)`, in `src/text.mjs`."],
  Change: ["- Adds `shout(text)` to `src/text.mjs`."],
  "Must not change": ['- K1. `greet("Ada")` still returns `"Hello, Ada!"`.'],
  Seams: ["- `src/text.mjs` exports `shout(text: string): string`."],
  Decisions: ["1. A plain ES module, like the other files in `src/`."],
  "Out of scope": ["- Never: languages other than English."],
  Task: ["Add `shout(text)` to `src/text.mjs`."],
  "Not doing": ["- No other language than English."],
};
const REQUIREMENT_SAMPLE = ['`shout("hi")` returns `"HI"`.', '`shout("")` returns `""`.', '`shout("a1")` returns `"A1"`: digits stay as they are.'];
/** The first words of the request, as a requirement quotes it on autopilot (#244). */
const sourceOf = (request: string) => { const w = request.trim().split(/\s+/).slice(0, 12).join(" "); return w ? ` ${SOURCE_MARK} "${w.replace(/"/g, "'")}"` : ""; };
/** A whole contract in the shape its checks ask for. `light`: the short contract of the light path. `request`: on autopilot, each requirement quotes it. */
export function contractExample(mode: Mode, o: { light?: boolean; request?: string } = {}): string {
  const reqs = REQUIREMENT_SAMPLE.map((r, i) => `- R${i + 1}. ${r}${sourceOf(o.request || "")}`);
  return ["# Contract: shout", ...(o.light ? LIGHT_HEADS : CONTRACT_HEADS[mode]).flatMap((h) => ["", `## ${h}`, ...(h === "Requirements" ? reqs : SECTION_SAMPLE[h])]), ""].join("\n");
}
const DISCOVERY_SAMPLE: Record<(typeof DISCOVERY_HEADS)[number], string[]> = {
  Stack: ["Node 22, plain ES modules, npm. No framework."],
  Commands: COMMAND_KEYS.map((k) => `- ${k}: ${{ install: "`npm ci`", build: "none", test: "`npm test`", lint: "none" }[k]}`),
  "Test suite": ["`test/*.test.mjs`, run by `node --test`; about 40 tests, all fast. One file: `node --test test/text.test.mjs`."],
  Layout: ["- `src/`: the modules, one per topic.", "- `test/`: one test file per module."],
  Conventions: ["Named exports, no default export. Errors are thrown as `TypeError` with a message. Two spaces, semicolons."],
  "Change areas": ["- `src/text.mjs`: the new function goes here, next to `greet`."],
};
export const discoveryExample = (): string => ["# Discovery", ...DISCOVERY_HEADS.flatMap((h) => ["", `## ${h}`, ...DISCOVERY_SAMPLE[h]]), ""].join("\n");
/** factory/tests.json of a change: the runner with {file}, the new tests, and the tests of what must not change. */
export const testsExample = (): string => JSON.stringify({ run: "node --test {file}", acceptance: ["test/shout.test.mjs"], characterisation: ["test/greet-keeps.test.mjs"], support: [] }, null, 2) + "\n";
/** The part of factory/plan.json that planning writes: every other key is the harness's starter and stays as it is. */
export function planExample(mode: Mode): Record<string, any> {
  const steps = [{ id: "shout", goal: "Write shout(text) and export it", files: ["src/text.mjs"] }];
  return mode === "change"
    ? { name: "shout", milestones: [{ id: "M1", goal: "shout(text) returns the text in capitals", gate: "node --test test/shout.test.mjs && node --test test/greet-keeps.test.mjs", steps }], baseline: { run: "node --test test/greet-keeps.test.mjs" }, tryout: { kind: "none" } }
    : { name: "shout", milestones: [{ id: "M1", goal: "shout(text) returns the text in capitals", gate: "node factory/acceptance/m1-shout.test.mjs", steps }], tryout: { kind: "cli", examples: [{ title: "Shout hi", run: "node src/cli.mjs hi" }] } };
}
const planExampleText = (mode: Mode) => `${JSON.stringify(planExample(mode), null, 2)}\nThese are the keys you write. Keep every other key that is in factory/plan.json now (approved, locked, lint, rules, commands, budget, cap) as the harness wrote it.`;
/**
 * What is added to the message that sends a stage back: for each of the four files its problems name, the file's expected
 * shape as a filled example. "" when the problems name none of them.
 */
/** The note of a fix (#241) or of a light change (#278), filled: the headings its check reads, and the quote autopilot's check asks for. */
export function noteExample(request = "", kind: NoteKind = "fix"): string {
  const quote = sourceOf(request) ? [sourceOf(request).trim()] : [];
  const s: Record<string, string[]> = {
    Bug: ['`shout("a1")` returns `"A"`: the digit is lost. It should return `"A1"`.', ...quote],
    Cause: ["`shout` in `src/text.mjs` filters the text with `/[a-z]/g` before it upper-cases it, so every character that is not a letter is dropped."],
    Change: ["`shout` upper-cases a text today. It gets a second argument that says how many `!` to add."],
    Requirements: [`R1. \`shout(text, n)\` adds \`n\` exclamation marks, for example \`shout("a", 2)\` returns \`"A!!"\`.${quote.length ? ` ${quote[0]}` : ""}`],
    Files: [kind === "fix" ? "- `src/text.mjs`: `shout` keeps every character and upper-cases the letters." : "- `src/text.mjs`: `shout` takes the count and adds the marks."],
    "Must not change": ['- `shout("ab")` still returns `"AB"`.'],
    "Nearby tests": ["`node test/text.test.mjs`"],
    "New dependencies": ["none"],
    "Open decisions": ["none"],
  };
  return [kind === "fix" ? "# Fix: shout drops digits" : "# Change: shout adds exclamation marks", "", ...(kind === "fix" ? FIX_HEADS : CHANGE_HEADS).flatMap((h) => [`## ${h}`, ...s[h], ""])].join("\n");
}
/** factory/tests.json of a note: the new tests (a fix has the one that reproduces the bug). */
export const noteTestsExample = (kind: NoteKind = "fix"): string => JSON.stringify({ run: "node {file}", acceptance: [kind === "fix" ? "test/shout-digits.test.mjs" : "test/shout-marks.test.mjs"], characterisation: [], support: [] }, null, 2) + "\n";
export function shapeText(problems: string[], mode: Mode, o: { light?: boolean; /** The path plans by a note of this kind. */ note?: NoteKind; request?: string } = {}): string {
  const shapes = [...new Set(problems.map(shapeOf).filter((x): x is Shape => !!x))].filter((sh) => !o.note || sh === "contract" || sh === "tests");   // the plan of a note is code's
  const example = (sh: Shape) => (o.note ? (sh === "tests" ? noteTestsExample(o.note) : noteExample(o.request, o.note)) : sh === "plan" ? planExampleText(mode) : sh === "tests" ? testsExample() : sh === "contract" ? contractExample(mode, o) : sh === "design" ? designExample() : discoveryExample());
  return shapes.map((sh) => `This is the shape the check expects of ${SHAPE_FILE[sh]}, filled with an example of another task. Keep the shape; the content is this task's:\n\`\`\`\n${example(sh).trimEnd()}\n\`\`\``).join("\n\n");
}

/** A path that may be linked into a worktree: relative, inside the project, and not the factory's own folders. */
const linkable = (l: unknown): l is string => typeof l === "string" && !!l.trim() && !isAbsolute(l) && !l.split(/[\\/]/).includes("..") && !/^(factory|\.git|\.worktrees)(\/|$)/.test(l.replace(/^\.\//, ""));
/** What is linked from the project folder into every worktree (#40): node_modules and the folders the bundles' tools are installed in (.venv, .tools; #220) always, and what plan.worktreeLinks adds. */
export const worktreeLinks = (plan: any): string[] =>
  [...new Set(["node_modules", VENV, TOOLS_DIR, ...(Array.isArray(plan?.worktreeLinks) ? plan.worktreeLinks.filter(linkable).map((l: string) => l.replace(/^\.\//, "").replace(/\/+$/, "")) : [])])];
export function worktreeLinkFaults(plan: any): string[] {
  if (plan?.worktreeLinks === undefined) return [];
  if (!Array.isArray(plan.worktreeLinks)) return ['"worktreeLinks" must be a list of folders to link into each worktree, e.g. [".cache", ".venv"]'];
  return plan.worktreeLinks.filter((l: unknown) => !linkable(l)).map((l: unknown) => `"worktreeLinks": ${JSON.stringify(l)} must be a path inside the project, outside factory/, .git and .worktrees`);
}
export function validatePlan(root: string): string[] {
  const raw = read(root, "factory/plan.json");
  if (!raw) return ["factory/plan.json does not exist yet"];
  let plan: any; try { plan = JSON.parse(raw); } catch (e: any) { return [`plan.json is not valid JSON: ${e.message}`]; }
  const p: string[] = [];
  for (const k of ["name", "contract", "approved", "locked", "maxAttempts", "milestones"]) if (plan[k] === undefined) p.push(`plan.json has no "${k}"`);
  if (!plan.budget?.minutes || !plan.budget?.tokens) p.push('plan.json needs "budget" with "minutes" and "tokens" (per milestone)');
  if (!plan.cap?.runTokens) p.push('plan.json needs "cap": { "runTokens": … } (hard limit for a whole run)');
  p.push(...runMinutesFaults(plan));
  if (!Array.isArray(plan.milestones) || !plan.milestones.length) return [...p, "plan.json has no milestones"];
  for (const a of ["factory/CONTRACT.md", "factory/plan.json", "factory/acceptance/**"]) if (!(plan.approved || []).includes(a)) p.push(`"approved" must include ${a}`);
  if (!(plan.locked || []).includes("factory/**")) p.push('"locked" must include factory/**');
  // The files that name the product's dependencies (go.mod, pom.xml), where a bundle fetches them (#134 B): approved and locked, so what the harness downloads is what a person approved.
  for (const f of offlineOf(installedBundles(root, plan)).manifests.filter((x) => existsSync(join(root, x)))) for (const k of ["approved", "locked"]) if (!(plan[k] || []).includes(f)) p.push(`"${k}" must include ${f}: it names the product's dependencies, which the harness fetches when the run starts. A new dependency is a change to the plan`);
  // A test that factory/tests.json lists outside factory/ (#134) is approved and locked by name, like the tests in factory/acceptance/. A change has its own rule for this (changePlanFaults).
  if (plan.mode !== "change") for (const f of changeTestFiles(root).filter((x) => !x.startsWith("factory/"))) for (const k of ["approved", "locked"]) if (!(plan[k] || []).includes(f)) p.push(`"${k}" must include ${f}: ${TESTS_FILE} lists it as a test, and a test is not the worker's to change`);
  // Deterministic checks must be in place before the build starts.
  if (!Array.isArray(plan.lint) || !plan.lint.length) p.push('plan.json has no "lint" (the starter linter must stay)');
  for (const l of plan.lint || []) { const f = String(l.run || "").match(/(tools\/[\w.\-/]+)/); if (f && !existsSync(join(root, f[1]))) p.push(`lint command uses ${f[1]}, which does not exist`); }
  for (const id of ["no-network", "inline-script"]) if (!(plan.rules || []).some((r: any) => r.id === id)) p.push(`plan.json "rules" lost the starter rule "${id}"`);
  for (const r of plan.rules || []) {
    if ((r.match === undefined) === (r.tool === undefined)) p.push(`rule "${r.id}" needs either "match" (a shell command regex) or "tool" (a tool name glob)`);
    else if (r.match !== undefined) { try { new RegExp(r.match); } catch { p.push(`rule "${r.id}" has an invalid regex`); } }
    if (!r.reason) p.push(`rule "${r.id}" needs a reason that says what to do instead`);
  }
  p.push(...capabilityFaults(plan, root));
  p.push(...worktreeLinkFaults(plan));
  p.push(...policyFaults(plan.context));   // what each role is told about earlier work (#141)
  p.push(...downloadFaults(plan));
  if (plan.tryout !== undefined) p.push(...tryoutFaults(plan.tryout));
  for (const c of ["lint", "gates"]) if (!plan.commands?.[c]) p.push(`plan.json "commands" lost the starter command "${c}"`);
  if (existsSync(join(root, "tools"))) for (const k of ["approved", "locked"]) if (!(plan[k] || []).includes("tools/**")) p.push(`"${k}" must include tools/** (the linter and command scripts are part of what you approve)`);
  if (existsSync(join(root, "tools/lint-rules.mjs")) && !/export default/.test(read(root, "tools/lint-rules.mjs"))) p.push("tools/lint-rules.mjs must `export default` an array of rules");
  // The pipeline is part of what the human approves: every stage must be able to run.
  if (plan.pipeline !== undefined && !Array.isArray(plan.pipeline)) p.push('"pipeline" must be a list of stages');
  for (const st of Array.isArray(plan.pipeline) ? plan.pipeline : []) {
    if (!st.id || !st.title || !["agent", "command"].includes(st.kind)) { p.push(`A pipeline stage lacks id, title or kind (agent | command): ${JSON.stringify(st).slice(0, 60)}`); continue; }
    if (["build", "gate", "commit"].includes(st.id)) p.push(`Pipeline stage id "${st.id}" is reserved`);
    if (st.kind === "agent" && !(st.prompt && existsSync(promptPath(st.prompt, root)))) p.push(`Pipeline stage "${st.id}" needs a prompt file that exists (factory/stages/${st.prompt || "…"} or a built-in one)`);
    if (st.kind === "command") { if (!st.run) p.push(`Pipeline stage "${st.id}" needs a "run" command`); const f = String(st.run || "").match(/(tools\/[\w.\-/]+)/); if (f && !existsSync(join(root, f[1]))) p.push(`Pipeline stage "${st.id}" runs ${f[1]}, which does not exist. Write it, or remove the stage`); }
  }
  if (plan.mode === "change") p.push(...changePlanFaults(plan, root, byNote(projectFlow(root, "change"))));
  p.push(...deriveFaults(plan, catalog()), ...bundleFaults(root, plan), ...scaffoldFaults(root, plan));
  const listed = changeTestFiles(root);
  const used = new Set<string>(); const ids = new Set<string>();
  for (const m of plan.milestones) {
    if (!m.id || !m.goal || !m.gate) { p.push(`A milestone lacks id, goal or gate: ${JSON.stringify(m).slice(0, 60)}`); continue; }
    if (ids.has(m.id)) p.push(`Milestone id ${m.id} is used twice`); ids.add(m.id);
    // A gate names its test files; one that factory/tests.json lists may also be named by its folder (a Go package) or by its class (Java).
    const files = [...new Set([...[...String(m.gate).matchAll(/factory\/acceptance\/[\w.\-]+/g)].map((x) => x[0]).filter((f) => !listed.some((l) => l.startsWith(`${f}/`))), ...listed.filter((f) => gateNames(String(m.gate), f))])];
    if (!files.length) p.push(`${m.id}: the gate runs no file from factory/acceptance/${listed.length ? ` and none from ${TESTS_FILE}` : ""}`);
    for (const f of files) { if (!existsSync(join(root, f))) p.push(`${m.id}: gate file ${f} does not exist`); used.add(f); }
    for (const s of m.steps || []) {
      if (!s.id || !s.goal || !s.files?.length) p.push(`${m.id}: a step lacks id, goal or files`);
      for (const f of s.files || []) if (f.startsWith("factory/")) p.push(`${m.id}/${s.id}: ${f} is under factory/, which is locked`);
    }
    if (m.steps?.length) p.push(...deriveWaves(m).faults);
  }
  for (const f of testFiles(root)) if (!used.has(f)) p.push(`${f} is not used by any gate`);
  // Dependencies between milestones and between stages (issue #2): unknown, itself, listed after it, a circle, an advisory need.
  p.push(...milestoneGraph(plan).faults, ...(Array.isArray(plan.pipeline) ? stageGraph(plan.pipeline).faults : []));
  return p;
}

/** Whether a gate command runs a listed test file: it names the file, the folder the file is in, or the file's name without its ending as a word. */
export const gateNames = (gate: string, file: string): boolean => {
  const dir = file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : ""; const base = file.slice(file.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "");
  // A runner that takes dotted modules (#239: Django, unittest): `app.tests.test_x`, or the end of it from any folder on (`tests.test_x`).
  const parts = moduleOf(file).split("."); const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const dotted = parts.slice(0, -1).map((_, i) => parts.slice(i).join(".")).some((mod) => new RegExp(`(^|[^\\w.])${esc(mod)}($|[^\\w])`).test(gate));
  return dotted || gate.includes(file) || (!!dir && new RegExp(`(^|[\\s'"=])(\\./)?${dir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(/\\.\\.\\.)?/?($|[\\s'"])`).test(gate)) || new RegExp(`(^|[^\\w.])${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\w.])`).test(gate);
};
// ---------- mutation engine: mechanical changes, no model ----------
const MUTATORS: [string, RegExp, string][] = [
  ["=== → !==", /===/, "!=="], ["!== → ===", /!==/, "==="], ["< → >=", / < /, " >= "], ["> → <=", / > /, " <= "],
  ["+ → -", / \+ /, " - "], ["- → +", / - /, " + "], ["&& → ||", /&&/, "||"], ["|| → &&", /\|\|/, "&&"],
  ["true → false", /\btrue\b/, "false"], ["false → true", /\bfalse\b/, "true"], ["n → n+1", /\b(\d+)\b(?!\s*[:\]])/, "$INC"],
];
/** Python's (#134): its own spelling of the same small bugs. `n → n+1` leaves out slice bounds and dict keys, as for JS. */
const PY_MUTATORS: [string, RegExp, string][] = [
  ["== → !=", /(?<![=!<>])==(?!=)/, "!="], ["!= → ==", /!=/, "=="], ["< → >=", / < /, " >= "], ["> → <=", / > /, " <= "],
  ["<= → >", / <= /, " > "], [">= → <", / >= /, " < "], ["+ → -", / \+ /, " - "], ["- → +", / - /, " + "],
  ["and → or", /\band\b/, "or"], ["or → and", /\bor\b/, "and"], ["not → (removed)", /\bnot\s+(?!in\b)/, ""],
  ["True → False", /\bTrue\b/, "False"], ["False → True", /\bFalse\b/, "True"], ["n → n+1", /\b(\d+)\b(?!\s*[:\]])/, "$INC"],
];
/** Go and Java (#134): the same small bugs in C's spelling. Both compare with == and !=, and neither has ===. */
const C_MUTATORS: [string, RegExp, string][] = [
  ["== → !=", /(?<![=!<>])==(?!=)/, "!="], ["!= → ==", /!=(?!=)/, "=="], ["< → >=", / < /, " >= "], ["> → <=", / > /, " <= "],
  ["<= → >", / <= /, " > "], [">= → <", / >= /, " < "], ["+ → -", / \+ /, " - "], ["- → +", / - /, " + "], ["&& → ||", /&&/, "||"], ["|| → &&", /\|\|/, "&&"],
  ["true → false", /\btrue\b/, "false"], ["false → true", /\bfalse\b/, "true"], ["n → n+1", /\b(\d+)\b(?!\s*[:\]])/, "$INC"],
];
/**
 * The languages bugs are planted in, by file name: JavaScript, Python, TypeScript ("ts": JavaScript's bugs, without the
 * lines that only declare types) and the C family ("c": Go and Java). A file of another language is not read.
 */
export const mutationLanguage = (file: string): "js" | "py" | "ts" | "c" | "" =>
  /\.(m?js|cjs|jsx)$/.test(file) ? "js" : /\.py$/.test(file) ? "py" : /\.d\.[cm]?ts$/.test(file) ? "" : /\.([cm]?ts|tsx)$/.test(file) ? "ts" : /\.(go|java)$/.test(file) ? "c" : "";
export type Mutant = { file: string; line: number; name: string; before: string; after: string };
/** A line longer than this is not read for mutants (#112): it is minified code or data, and nobody can read a mutant in it. */
export const MAX_MUTANT_LINE = 2000;
/** A file larger than this is not read for mutants (#112). */
export const MAX_MUTANT_FILE = 1_000_000;
/**
 * A line with its string literals blanked, at the same length. The two branches inside a literal are exclusive (an
 * escape, or one character that is neither the quote nor a backslash), so a quote without its partner cannot make
 * the engine try every way to read the backslashes after it (#112).
 */
export const maskStrings = (code: string) => code.replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, (m) => " ".repeat(m.length));
/**
 * One line of Python read left to right: strings blanked at the same length, and the triple quote still open at its end
 * ("" when none). `open` is the triple quote a line before it left open. A `#` outside a string ends the scan, so the
 * comment stays as it is (pyCodeOf cuts it).
 */
export function scanPy(line: string, open = ""): { masked: string; open: string } {
  const out = line.split(""); let i = 0;
  const blank = (from: number, to: number) => { for (let k = from; k < to; k++) out[k] = " "; };
  while (i < line.length) {
    if (open) { const at = line.indexOf(open, i); if (at < 0) { blank(i, line.length); return { masked: out.join(""), open }; } blank(i, at + 3); i = at + 3; open = ""; continue; }
    const c = line[i];
    if (c === "#") break;
    if (c === '"' || c === "'") {
      if (line.startsWith(c.repeat(3), i)) { open = c.repeat(3); blank(i, i + 3); i += 3; continue; }
      let k = i + 1; while (k < line.length && line[k] !== c) k += line[k] === "\\" ? 2 : 1;
      blank(i, Math.min(k + 1, line.length)); i = k + 1; continue;
    }
    i++;
  }
  return { masked: out.join(""), open };
}
/** A line of Python with its strings blanked, at the same length. */
export const maskPyStrings = (code: string) => scanPy(code).masked;
/** The code of a line without its `//` comment; "" for a blank line, an import, a re-export or a comment line. */
const codeOf = (text: string) => { const code = text.replace(/\/\/.*$/, ""); return !code.trim() || /^\s*(import|export\s+\{|\/\*|\*)/.test(code) ? "" : code; };
/** The same for TypeScript, where a line that only declares a type has nothing a test could catch. */
const tsCodeOf = (text: string) => (/^\s*(export\s+)?(declare\s+)?(type|interface)\s/.test(text) ? "" : codeOf(text));
/** The same for Go and Java: also "" for the package line and an annotation. */
const cCodeOf = (text: string) => { const code = codeOf(text); return /^\s*(package\s|@)/.test(code) ? "" : code; };
/**
 * Which lines of a Go file belong to a raw string of several lines (between back quotes): no bug is planted there. Every
 * line from the one that opens it to the one that closes it; a raw string on one line leaves its line readable.
 */
export function rawStringLines(body: string): Set<number> {
  const inside = new Set<number>(); let open = false;
  body.split("\n").forEach((text, i) => {
    const ticks = (open ? text : text.replace(/"(?:\\.|[^"\\])*"/g, "").replace(/\/\/.*$/, "")).split("`").length - 1;
    const was = open; if (ticks % 2) open = !open; if (was || open) inside.add(i + 1);
  });
  return inside;
}
/** The same for Python: "" for a blank line, a comment, an import or a decorator. The `#` comment is found outside strings. */
const pyCodeOf = (text: string) => { const masked = maskPyStrings(text); const at = masked.search(/#/); const code = at < 0 ? text : text.slice(0, at); return !code.trim() || /^\s*(import\s|from\s+\S+\s+import\s|@)/.test(code) ? "" : code; };
/**
 * Which lines of a Python file belong to a string of several lines (a docstring): no bug is planted there. That is every
 * line from the one that opens it to the one that closes it. A triple-quoted string that opens and closes on one line
 * leaves its line readable: the string itself is masked like any other.
 */
export function pyStringLines(body: string): Set<number> {
  const inside = new Set<number>(); let open = "";
  body.split("\n").forEach((text, i) => { const was = open; open = scanPy(text, open).open; if (was || open) inside.add(i + 1); });
  return inside;
}
/**
 * `reach` limits the bugs to the lines it names for each file (#120): the lines the fast tests run, or with `outside`
 * every other line. A file it does not name has no line inside.
 */
export function listMutants(root: string, files: string[], max: number, seed = 1, skipped: string[] = [], reach?: { lines: Record<string, number[]>; outside?: boolean }): Mutant[] {
  return pickMutants(collectMutants(root, files, skipped, reach, (text, masked, lang) => {
    const out: { name: string; after: string }[] = [];
    for (const [name, re, to] of lang === "py" ? PY_MUTATORS : lang === "c" ? C_MUTATORS : MUTATORS) {
      const m = re.exec(masked); if (!m) continue;
      const piece = to === "$INC" ? String(+m[0] + 1) : m[0].replace(re, to);
      out.push({ name, after: text.slice(0, m.index) + piece + text.slice(m.index + m[0].length) });
    }
    return out;
  }), max, seed);
}
type Lang = "js" | "py" | "ts" | "c";
/** The lines of `files` a bug may be planted in, each given to `plant` with its strings and comments masked: what it returns are the bugs of that line. */
function collectMutants(root: string, files: string[], skipped: string[], reach: { lines: Record<string, number[]>; outside?: boolean } | undefined,
  plant: (text: string, masked: string, lang: Lang, file: string, depth: number) => { name: string; after: string }[]): Mutant[] {
  const all: Mutant[] = [];
  for (const file of files) {
    const body = read(root, file); const inside = reach ? new Set(reach.lines[file] || []) : null;
    if (body.length > MAX_MUTANT_FILE) { skipped.push(`${file}: larger than ${MAX_MUTANT_FILE / 1000} kB`); continue; }
    const lang: Lang = mutationLanguage(file) || "js";
    const py = lang === "py"; const docs = py ? pyStringLines(body) : file.endsWith(".go") ? rawStringLines(body) : null;
    let long = 0, depth = 0;   // depth: the brackets still open when the line starts (a line inside a call of several lines is no statement)
    body.split("\n").forEach((text, i) => {
      if (text.length > MAX_MUTANT_LINE) { long++; return; }
      const code = docs?.has(i + 1) ? "" : py ? pyCodeOf(text) : lang === "ts" ? tsCodeOf(text) : lang === "c" ? cCodeOf(text) : codeOf(text);
      // Mask string literals and comments, so a mutant changes code, never the text of a message.
      const masked = code ? (py ? maskPyStrings(code) : maskStrings(code)).padEnd(text.length, " ") : "";
      const before = depth; depth = Math.max(0, depth + brackets(masked));
      if (!code || (inside && inside.has(i + 1) === !!reach!.outside)) return;
      for (const m of plant(text, masked, lang, file, before)) if (m.after !== text) all.push({ file, line: i + 1, name: m.name, before: text.trim(), after: m.after });
    });
    if (long) skipped.push(`${file}: ${long} line${long > 1 ? "s" : ""} longer than ${MAX_MUTANT_LINE} characters`);
  }
  return all;
}
/** Brackets a piece of masked code opens, minus those it closes. */
const brackets = (masked: string) => (masked.match(/[([{]/g) || []).length - (masked.match(/[)\]}]/g) || []).length;
/** At most `max` of the bugs, in an order that depends only on the seed. */
function pickMutants(all: Mutant[], max: number, seed: number): Mutant[] {
  let a = seed; const rnd = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
  return all.slice(0, max);
}
/**
 * Bugs in the shape of the code, for lines that hold none of the small patterns (#258: a change of 37 lines of Python with
 * no `==`, no `and`, no number): a statement that is left out, a loop that makes no round, a condition that is turned
 * around. Used by the test check of a change when `listMutants` finds nothing in the lines the reference wrote. A bug
 * that no longer parses or compiles is thrown away by the check, as for the small patterns.
 */
export function listStructureMutants(root: string, files: string[], max: number, seed = 1, skipped: string[] = [], reach?: { lines: Record<string, number[]>; outside?: boolean }): Mutant[] {
  return pickMutants(collectMutants(root, files, skipped, reach, (text, masked, lang, file, depth) => {
    const out: { name: string; after: string }[] = []; const indent = /^\s*/.exec(text)![0]; const code = masked.trimEnd(); const go = file.endsWith(".go");
    const cut = (from: number, to: number, put: string) => text.slice(0, from) + put + text.slice(to);
    if (lang === "py") {
      if (depth) return out;
      const loop = /^(\s*for\s+.+?\s+in\s+)(.+):$/.exec(code);
      if (loop && !brackets(code)) out.push({ name: "loop → no rounds", after: cut(loop[1].length, code.length - 1, "()") });
      const cond = /^(\s*(?:el)?if\s+|\s*while\s+)(.+):$/.exec(code);
      if (cond && !brackets(code)) out.push({ name: "condition → turned around", after: cut(cond[1].length, code.length - 1, `not (${text.slice(cond[1].length, code.length - 1)})`) });
      // A whole statement on one line: not a block's first line, not a line that goes on, not one that is nothing already.
      if (code.trim() && !brackets(code) && !/[:,\\]$/.test(code) && !/^\s*(pass|def|class|global|nonlocal|else|try|finally|except)\b/.test(code)) out.push({ name: "statement → left out", after: `${indent}pass` });
      return out;
    }
    const cond = go ? /^(\s*(?:\}\s*else\s+)?if\s+)([^;{]+?)(\s*\{)$/.exec(code) : /^(\s*(?:\}\s*else\s+)?(?:if|while)\s*\()(.*)(\)\s*\{?)$/.exec(code);
    if (cond && !brackets(cond[2])) { const from = cond[1].length, to = from + cond[2].length; out.push({ name: "condition → turned around", after: cut(from, to, `!(${text.slice(from, to)})`) }); }
    const loop = go ? null : /^(\s*for\s*\(.*\s+of\s+)(.+)(\)\s*\{?)$/.exec(code);
    if (loop && !brackets(loop[2])) out.push({ name: "loop → no rounds", after: cut(loop[1].length, loop[1].length + loop[2].length, "[]") });
    // A call or an assignment that is a statement of its own. A declaration is left alone: without it the file would not compile.
    if (!brackets(code) && (go ? /^\s*[A-Za-z_][\w.\[\]]*\s*(\(.*\)|[-+*\/]?=(?!=)\s*.+|\+\+|--)$/ : /^\s*(await\s+)?[A-Za-z_$][\w$.\[\]]*\s*(\(.*\)|[-+*\/]?=(?![=>])\s*.+|\+\+|--);$/).test(code)) out.push({ name: "statement → left out", after: indent });
    return out;
  }), max, seed);
}
/** A test file by its name, in any of the languages a change may be written in: these are never planted in (#134). */
export const isTestPath = (f: string) => /(^|\/)(tests?|testing|__tests__)\//.test(f) || /(^|\/)(test_[^/]*\.py|[^/]*_test\.py|conftest\.py)$/.test(f) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(f)
  || /(^|\/)[^/]*_test\.go$/.test(f) || /(^|\/)src\/test\//.test(f) || /(^|\/)[^/]*(Test|Tests|IT)\.java$/.test(f);
/**
 * The lines a change wrote, per file, from `git diff -U0` (#134): the new side of every hunk. Left out: files the engine
 * cannot plant in, the factory's own folders, test files and the files `skip` names (the tests, downloads).
 */
export function changedCodeLines(diff: string, skip: string[] = []): Record<string, number[]> {
  const out: Record<string, number[]> = {}; let file = "";
  for (const line of diff.split("\n")) {
    const f = /^\+\+\+ (?:b\/(.*)|\/dev\/null)$/.exec(line);
    if (f) { const p = f[1] || ""; file = p && mutationLanguage(p) && !isFactoryPaper(p) && !isTestPath(p) && !skip.includes(p) ? p : ""; continue; }
    const h = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (h && file) { const start = +h[1]; const n = h[2] === undefined ? 1 : +h[2]; for (let i = 0; i < n; i++) (out[file] ||= []).push(start + i); }
  }
  return out;
}
// ---------- which lines the fast tests run (#120) ----------
export type V8Function = { ranges: { startOffset: number; endOffset: number; count: number }[] };
export type V8Report = { result?: { url: string; functions: V8Function[] }[] };
/**
 * The lines of `source` (counted from 1) that ran, from the ranges V8 reports for one script. A range inside another
 * one decides for its own characters, so a branch that never ran inside a function that did is not counted. A line ran
 * when at least half of its characters that are not white space did: the first line of a function nobody called does
 * not count for its `export`, and a line with a branch that was not taken still does.
 */
export function executedLines(source: string, functions: V8Function[]): number[] {
  const ran = new Uint8Array(source.length);
  const ranges = functions.flatMap((f) => f.ranges).sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
  for (const r of ranges) ran.fill(r.count > 0 ? 1 : 0, r.startOffset, r.endOffset);
  const out: number[] = []; let line = 1, hit = 0, miss = 0;
  for (let i = 0; i <= source.length; i++) {
    if (i === source.length || source[i] === "\n") { if (hit && hit >= miss) out.push(line); line++; hit = miss = 0; }
    else if (source[i].trim()) { if (ran[i]) hit++; else miss++; }
  }
  return out;
}
/**
 * For each of `files` in `root`, the lines that ran in any of the coverage reports Node wrote (NODE_V8_COVERAGE). A
 * file no report names, or of which no line ran, is left out. `root` is the real path: V8 names scripts by it.
 */
export function reachedLines(root: string, files: string[], reports: V8Report[]): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const file of files) {
    const url = pathToFileURL(join(root, file)).href; const source = read(root, file); const lines = new Set<number>();
    for (const rep of reports) for (const s of rep.result || []) if (s.url.split(/[?#]/)[0] === url) for (const l of executedLines(source, s.functions)) lines.add(l);
    if (lines.size) out[file] = [...lines].sort((x, y) => x - y);
  }
  return out;
}
export type Unreached = { file: string; lines: number; missed: number };
/** The files with code lines outside `reached`: how many code lines each has, and how many of them no fast test runs. */
export function unreachedCode(root: string, files: string[], reached: Record<string, number[]>): Unreached[] {
  return files.map((file) => {
    const ran = new Set(reached[file] || []); let lines = 0, missed = 0;
    read(root, file).split("\n").forEach((text, i) => { if (!codeOf(text)) return; lines++; if (!ran.has(i + 1)) missed++; });
    return { file, lines, missed };
  }).filter((u) => u.missed > 0);
}
/** Folders that hold other people's code or built output: never the product's own source, so never mutated (#112). */
export const NOT_SOURCE = /^(\.|node_modules$|bower_components$|jspm_packages$|vendor$|vendors$|third[_-]?party$|dist$|build$|out$|coverage$|factory$|scratch$|tools$|tests?$|__tests__$|approach$|__pycache__$|site-packages$|venv$)/i;
/**
 * A test check that was still running when pi ended (#112): no process is behind it any more, so it is marked
 * interrupted instead of blocking the stage for good. Returns true when it changed something.
 */
export function clearStaleChecks(p: { testcheck?: any; quick?: any } | null | undefined): boolean {
  let changed = false;
  if (p?.testcheck && typeof p.testcheck.state === "string") {
    p.testcheck = { ok: false, interrupted: true, mutants: 0, killed: 0, survivors: [], failing: ["The test check was interrupted: pi ended while it ran. Run it again."] }; changed = true;
  }
  if (p?.quick?.state === "running") { delete p.quick; changed = true; }
  return changed;
}
/** The product's own script files, in any folder: not the tests, the harness files, tools, scratch work or dependencies. */
export const sourceFiles = (dir: string, sub = ""): string[] =>
  readdirSync(join(dir, sub), { withFileTypes: true }).flatMap((e) => {
    const p = sub ? `${sub}/${e.name}` : e.name;
    if (e.isDirectory()) return NOT_SOURCE.test(e.name) ? [] : sourceFiles(dir, p);
    return e.isFile() && !!mutationLanguage(e.name) && !/\.(test|spec|min)\./.test(e.name) && !isTestPath(p) ? [p] : [];
  }).sort();
/** The product's HTML files, found as sourceFiles finds its scripts: the check plants no bug in them (#126). */
export const htmlFiles = (dir: string, sub = ""): string[] =>
  readdirSync(join(dir, sub), { withFileTypes: true }).flatMap((e) => {
    const p = sub ? `${sub}/${e.name}` : e.name;
    if (e.isDirectory()) return NOT_SOURCE.test(e.name) ? [] : htmlFiles(dir, p);
    return e.isFile() && /\.html?$/.test(e.name) ? [p] : [];
  }).sort();

// ---------- flow: code derives the order from what each step writes and needs ----------
export type PlanStep = { id: string; goal: string; files: string[]; needs?: string[]; check?: string };
/** Why one step waits for another: the plan says so (`needs`), or code derived it because both write the same file. */
export type FlowEdge = { from: string; to: string; kind: "needs" | "file"; file?: string };
/** A plan fault tied to the step it concerns, so the window can draw it on that step. */
export type StepFault = { step: string; kind: "unknown-need" | "circle" | "duplicate"; text: string; need?: string };
export type Waves = { waves: PlanStep[][]; derived: string[]; faults: string[]; edges: FlowEdge[]; stepFaults: StepFault[]; stuck: PlanStep[] };
/**
 * Turn a milestone's steps into waves. Steps in one wave run in parallel; a wave starts when the one before it is done.
 * Edges come from `needs`, and from shared files: two steps that write the same file run in listed order.
 */
export function deriveWaves(m: { id: string; steps?: PlanStep[] }): Waves {
  const steps = m.steps || []; const faults: string[] = []; const derived: string[] = []; const edges: FlowEdge[] = []; const stepFaults: StepFault[] = [];
  const ids = new Set(steps.map((s) => s.id));
  if (ids.size !== steps.length) {
    faults.push(`${m.id}: two steps have the same id`);
    const seen = new Set<string>(); for (const s of steps) { if (seen.has(s.id)) stepFaults.push({ step: s.id, kind: "duplicate", text: "another step has the same id" }); seen.add(s.id); }
  }
  const needs = new Map<string, Set<string>>(steps.map((s) => [s.id, new Set<string>()]));
  for (const s of steps) for (const n of s.needs || []) {
    if (n === s.id || !ids.has(n)) { faults.push(`${m.id}/${s.id}: needs "${n}", which is not another step of ${m.id}`); stepFaults.push({ step: s.id, kind: "unknown-need", need: n, text: `needs "${n}", which is not another step` }); }
    else if (!needs.get(s.id)!.has(n)) { needs.get(s.id)!.add(n); edges.push({ from: n, to: s.id, kind: "needs" }); }
  }
  const lastWriter = new Map<string, string>();
  for (const s of steps) for (const f of s.files || []) {
    const prev = lastWriter.get(f);
    if (prev && prev !== s.id && !needs.get(s.id)!.has(prev)) { needs.get(s.id)!.add(prev); derived.push(`${s.id} runs after ${prev}: both write ${f}`); edges.push({ from: prev, to: s.id, kind: "file", file: f }); }
    lastWriter.set(f, s.id);
  }
  const waves: PlanStep[][] = []; const done = new Set<string>(); let left = steps.slice();
  while (left.length) {
    const ready = left.filter((s) => [...needs.get(s.id)!].every((n) => done.has(n)));
    if (!ready.length) {
      faults.push(`${m.id}: steps need each other in a circle: ${left.map((s) => s.id).join(", ")}`);
      for (const s of left) stepFaults.push({ step: s.id, kind: "circle", text: `in a circle: ${left.map((x) => x.id).join(" → ")}` });
      break;
    }
    waves.push(ready); ready.forEach((s) => done.add(s.id)); left = left.filter((s) => !done.has(s.id));
  }
  return { waves, derived, faults, edges, stepFaults, stuck: left };
}

/** A red gate after the workers: only the blamed steps run again, at most this many rounds; then the main session takes over (index.ts). */
export const REWORK_ROUNDS = 2;
/** What a run will do, in order, before anything runs: the equivalent of reading a generated workflow script. */
/** How many looks an agent stage of the pipeline gets at most: a blocking stage 3, an advisory one 1 (#92), unless it says `rounds`. */
export const reviewRounds = (s: { rounds?: number; blocking?: boolean }) => Math.max(1, s.rounds ?? (s.blocking === false ? 1 : 3));
/**
 * What a run will do, as text (`/factory flow`) and as data for the window. `flow`: the project's resolved flow, whose build
 * stages and beforeCommit hooks every milestone passes too (#98): the text then lists them between the gate and the commit.
 */
export function flowPreview(plan: any, flow?: Pick<Flow, "pipeline" | "hooks"> | null): { lines: string[]; faults: string[]; data: any } {
  const lines: string[] = []; const faults: string[] = []; const par = Math.max(1, plan.parallel ?? 3); const b = plan.budget || {};
  const limits = [b.minutes && `${b.minutes} min`, b.turns && `${b.turns} turns`, b.tokens && `${b.tokens} tokens`].filter(Boolean).join(" / ");
  lines.push(`RUN  cap: ${plan.cap?.runTokens ? plan.cap.runTokens + " output tokens" : "none"} · ${runMinutes(plan) ? `a run stops after ${runMinutes(plan)} min` : "no time cap"} · per milestone: ${limits || "no budget"} · ${plan.maxAttempts} attempts · up to ${par} workers at once`);
  lines.push(`     every gate is run first: a green milestone is skipped with no model call`);
  const mg = milestoneGraph(plan); const sg = stageGraph(pipelineOf(plan)); faults.push(...mg.faults, ...sg.faults);
  if (mg.graph) {
    lines.push(`     milestones run as a graph: those in one wave are built at the same time, each in its own worktree; they merge in listed order`);
    mg.waves.forEach((w, i) => lines.push(`     milestone wave ${i + 1}: ${w.join(", ")}`));
    for (const e of mg.edges.filter((x) => x.kind !== "needs")) lines.push(`     order derived by code: ${e.to} after ${e.from}: ${e.kind === "file" ? "both write" : "both gates run"} ${e.file}`);
  }
  if (sg.graph) lines.push(`     stages run as a graph: ${sg.waves.map((w) => w.join(" + ")).join(" → ")}`);
  // Between a green gate and the commit: the plan's pipeline, the build stages the flow adds, then the flow's hooks.
  const build = flowPipeline(pipelineOf(plan), flow || null); const hooks = (flow?.hooks?.beforeCommit || []).map(cmd);
  lines.push(build.length || hooks.length ? "     after a green gate every milestone passes these, then it is committed:" : "     after a green gate a milestone is committed: the plan has no build stage");
  build.forEach((st, i) => {
    const what = st.kind === "command" ? `command \`${st.run}\`` : `agent, ${reviewRounds(st)} look${reviewRounds(st) > 1 ? "s" : ""} at most`;
    const how = st.blocking === false ? "advisory: it only reports" : `blocking: up to ${st.fixCycles ?? 3} fix cycles, then it stops for you`;
    lines.push(`       ${i + 1}. ${st.title}: ${what}; ${how}${Array.isArray(st.only) ? `; only ${st.only.join(", ")}` : ""}${(flow?.pipeline?.add || []).includes(st) ? "  (added by the flow)" : ""}`);
  });
  for (const h of hooks) lines.push(`       before the commit: \`${h.run}\`${h.about ? ` (${h.about})` : ""}  (the flow's hook: it can only refuse)`);
  for (const m of plan.milestones || []) {
    lines.push(""); lines.push(`${m.id}  ${m.goal}${mg.graph && mg.needs[m.id]?.length ? `  (after ${mg.needs[m.id].join(", ")})` : ""}`);
    if (m.approach) lines.push(`  1. main session writes approach/${m.id}.md  →  ⏸ waits for your approval`);
    if (m.steps?.length) {
      const w = deriveWaves(m); faults.push(...w.faults);
      // An unvalidated plan (/factory flow) may have a step without files: a fault to show, not a crash (#12).
      for (const st of m.steps) if (!Array.isArray(st.files) || !st.files.length) faults.push(`${m.id}/${st.id}: no files`);
      w.waves.forEach((wave, i) => {
        lines.push(`  wave ${i + 1}: ${wave.length} worker${wave.length > 1 ? "s" : ""}${wave.length > 1 ? " in parallel" : ""}`);
        for (const st of wave) lines.push(`    • ${st.id}: ${st.goal}  [writes ${(st.files || []).join(", ") || "nothing"}]${st.needs?.length ? `  (needs ${st.needs.join(", ")})` : ""}${st.check ? `  check: ${st.check}` : ""}`);
      });
      for (const d of w.derived) lines.push(`    order derived by code: ${d}`);
      lines.push(`  gate: ${m.gate}`);
      lines.push(`    red → only the failed steps are reworked (up to ${REWORK_ROUNDS} rounds), then the main session takes over`);
    } else {
      lines.push(`  main session builds it  (no steps: nothing runs in parallel)`);
      lines.push(`  gate: ${m.gate}`);
      lines.push(`    red → gate output goes back to the main session, up to ${plan.maxAttempts} attempts`);
    }
  }
  lines.push(""); lines.push(plan.checker ? "END  read-only checker tries to refute the result against the contract" : "END  no checker");
  for (const g of plan.humanGates || []) lines.push(`     human gate: ${g}`);
  const stepOf = (st: PlanStep) => ({ id: st.id, goal: st.goal, files: st.files || [], needs: st.needs || [], check: st.check || "" });
  const pipeline = pipelineOf(plan).map((s) => ({ id: s.id, title: s.title, kind: s.kind, blocking: s.blocking !== false, only: Array.isArray(s.only) ? s.only : null,
    rounds: s.kind === "agent" ? reviewRounds(s) : 0, fixCycles: s.fixCycles ?? 3, ...(sg.graph ? { needs: sg.needs[s.id] || [] } : {}) }));
  const data = {
    run: { cap: plan.cap?.runTokens || 0, runMinutes: runMinutes(plan), budget: b, maxAttempts: plan.maxAttempts, parallel: par, checker: !!plan.checker, humanGates: plan.humanGates || [],
      tryout: plan.tryout ? String(plan.tryout.kind || "none") : "", reworkRounds: REWORK_ROUNDS },
    pipeline,
    // The milestone graph and the stage graph, when the plan uses `needs`. Without them: a chain in listed order, as before.
    ...(mg.graph || mg.nodeFaults.length ? { graph: { waves: mg.waves, edges: mg.edges, faults: mg.nodeFaults } } : {}),
    ...(sg.graph || sg.nodeFaults.length ? { stageGraph: { waves: sg.waves, edges: sg.edges, faults: sg.nodeFaults } } : {}),
    milestones: (plan.milestones || []).map((m: any) => { const w = m.steps?.length ? deriveWaves(m) : { waves: [], derived: [], edges: [], stepFaults: [], stuck: [] };
      return { id: m.id, goal: m.goal, gate: m.gate, approach: !!m.approach, ...(mg.graph ? { needs: mg.needs[m.id] || [] } : {}), derived: w.derived, edges: w.edges, stepFaults: w.stepFaults,
        // Steps caught in a circle are in no wave. They are still drawn, after the last wave, marked with the fault.
        stuck: w.stuck.map(stepOf), stages: pipeline.filter((s) => !s.only || s.only.includes(m.id)).map((s) => s.id),
        waves: w.waves.map((wave: PlanStep[]) => wave.map(stepOf)) }; }),
  };
  return { lines, faults, data };
}
