/**
 * pi-factory: a deterministic harness around pi.
 *
 * The human approves the contract, the plan and the acceptance tests (`/factory approve`).
 * The harness then drives milestones: it runs each gate itself, calls the model only for red gates,
 * blocks writes to locked files, stops when an approved file changes, and records every step in
 * factory/progress.jsonl.
 *
 * Commands: /factory status | approve | run | stop
 */
import { createHash, randomUUID } from "node:crypto";
import { rmdirSync, appendFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { cpSync, mkdirSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ROOT } from "./core/paths.ts";
import { APPROVED_COPY, SNAPSHOTS, approvalView, buildHtml, buildState, docsFor, projectStageDocs, readDoc, runAlive, snapshot, snapshotNames } from "./view/ui.ts";
import { designDerive, leaveOf, fullRequest, fixSourceFaults, planningOwn, requirementSourceFaults, withNotDoing, shapeText, shapeOf, SHAPE_FILE, type Shape, CHECKS, PLANNING, STAGES, sinceRestart, type StageId, packPrompt, promptPath, checkStage, stageAfter, deriveWaves, nextRequirement, flowPreview, isSlow, listMutants, clearStaleChecks, acceptRefusal, acceptedLine, reachedLines, testcheckSettings, unreachedCode, type Mutant, type SlowPass, type TestcheckAccepted, type V8Report, promptList, PROMPTS, reviewRounds, TOOLS, sourceFiles, htmlFiles, noPlantWhy, stageHint, stagePrompt, testcheckNote, testFiles, testList, validatePlan, worktreeLinks } from "./planning/planning.ts";
import { mkdtempSync, renameSync } from "node:fs";
import { DOWNLOADS, DOWNLOAD_LOCK, DRAFT_DOWNLOADS, declaredDownloads, downloadFaults, downloadsOf, draftFaults, fetchDownloads, mergeDraft, readRecords, writeRecords } from "./plan/downloads.ts";
import { analyze, figuresOnly, signalsText } from "./sessions/metrics.ts";
import { modelLabel, families, fileHistory, forgetProject, snapshotDb, stats, syncDb, trend, whereSession, type StopKind } from "./store/db.ts";
import { readEvents } from "./view/ui.ts";
import { tmpdir } from "node:os";
import { NO_ANSWER, parseDecision, routed, unanswered, unmet } from "./sessions/decide.ts";
import { inventory, origin } from "./sessions/capabilities.ts";
import { MCP_FILE, allowedFor, allowedPaths, mcpServers, piArgs, serverOf, toolVerdict, userMcpServers, type Grant } from "./sessions/allowlist.ts";
import { FACTORY_HELP, fillCommand } from "./plan/commands.ts";
import { DISK_SCAN, bareWait, judged, notAllowed, outsideDelete, redirectTargets, segments } from "./core/regulator.ts";
import { agentBrief, tryExample, tryOrigin, tryStart, tryState, tryStop, tryoutOf } from "./plan/tryout.ts";
import { ownCommands, LEAVES, leavesIn, type Leave, fixHowTo, planningStrays, CHANGE, DISCOVERY, SELF_REFUSAL, holdsSelf, type Mode, type Repo, TESTS, changeStarter, changeSummary, changeSupportFiles, changeTestFiles, testsCommands, discoveryBlock, failureLines, inspectRepo, readTests, repoSummary, strangers } from "./project/brownfield.ts";
import { DERIVED_REF, runScaffold, scaffoldView } from "./project/scaffold.ts";
import { DESIGN, DESIGN_DOC } from "./project/design.ts";
import { BASE, BUILTIN, bundleView, catalogText, installedBundles, offlineOf, parseRef, starterKeys, withBundles } from "./project/bundles.ts";
import { NO_FINDINGS, type Rec, type StageDef, STAGE_TEMPLATES, buildResult, buildView, checkerVerdict, gatePassCount, healthSignals, pipelineOf, readRecs, reviewVerdict, saveRec } from "./view/build.ts";
import { flowView, layersFor, refusalView } from "./view/flowview.ts";
import { mayWrite, restoreOutside, snapshot as guardTree } from "./core/treeguard.ts";
import { adaptForm, adaptView, answerAdapt, continueAdapt, editMapping, fetchBlock, fetchPage, nextVersion, parseAdapt, pinAdapted, questionsText, readAdapt, refOf, runAdapt, skipQuestions, sourcesRead, type AdaptDeps, type AdaptState } from "./adapt/adapt.ts";
import { type Command, type Flow, type FlowStage, HOOK_EVENTS, INSTALLED_FLOWS, MODE_FLOWS, PROJECT_FLOW, RESOLVED, byNote, onProject, pathFlows, pathHere, pathOf, pathsAbove, profileOf, flowFor, type Profile, type Signoff, type SignoffField, askFlowText, cmd as asCommand, faultsWithFiles, flowBrief, flowFileOf, flowPick, flowPipeline, projectFlow, projectRaw, startFlow, validateFlow } from "./flow/flow.ts";
import { installIfEndsAt, installPacks, installedPack, newerPacks, newerText, newerThan, sourceVersion, testPacks } from "./flow/packs.ts";
import { adaptedPacks, publish, publishPlan, publishPreview, publishedText } from "./adapt/publish.ts";
import { addUserSource, flowOrigin, knownSources, readUserConfig, setUserDefault, sourcesText, userConfigFile, userHome, userOffers } from "./flow/userconfig.ts";
import { SIGNOFFS, type Shown, type SignoffRecord, answerFaults, answerLine, cleanFields, diffStat, isSignoffFile, lastAnswer, osUser, parseAnswer, readSignoffs, recordSignoff, sha256, signoffsAt, splitWords, stands, writeJson } from "./flow/signoff.ts";
import { addLesson, knowledgeItems, knowledgeVersion, knowledgeView } from "./context/knowledge.ts";
import { adopt, lessonsVersion, lessonsView, move, propose, readLessons, recordEffects, retire, share, sizingTable, unshare, writeLesson, lessonsFor, type Lesson } from "./context/experience.ts";
import { type Context, type RunRecord, type Where, contextFor, policyChanges, policyFaults, policyOf, renderContext, reviewerPast } from "./context/context.ts";
import { IGNORE, runGit } from "./run/git.ts";
import { makeStages } from "./run/stages.ts";
import { makeSignoffRun } from "./run/signoff-run.ts";
import { makeWorkers } from "./run/workers.ts";
import { makeGraphRun } from "./run/graph-run.ts";
import { factoryCommand, type CommandHost } from "./cli/command.ts";
import { makeTestcheckRun } from "./planning/testcheck-run.ts";
import { type WindowHost, handleWindowMessage } from "./window/window.ts";
import { autopilotNote, autopilotSettings, makeAutopilot } from "./run/autopilot.ts";
import { BASH_WRITES, type GuardDeps, type Session, WRITE_TOOLS, toolCallVerdict, tryCurlFor, whyCommand, within } from "./run/guard.ts";
import { LEVELS, LEVEL_ROLES, isLevel, levelFor, thinkLimits, thinkWatch, withLevel } from "./sessions/thinking.ts";
import { mainWatch, planningLimits } from "./sessions/mainwatch.ts";
import { lateNote, mainStallText, runMinutes, stallLimits, timeCapText, timeUp, wasLate, sessionBeat, whereTimeWent, withBeat } from "./plan/clock.ts";
import { tooBigLine } from "./plan/sizing.ts";
import { KEEP_OUT_ENV, keepOutList } from "./core/keepout.ts";
import { MAX_STAGES, MIN_STAGES, SPLITS, STAGE_BULLET, type Split, TOO_BIG, applySplits, fileMarks, noProgress, noteStageFaults, noteStages, progressLimits, readSplits, splitFile, splitHash, splitKey, stageFaults, watched, wroteAny } from "./plan/sizing.ts";
import { type Ready as SearchReady, type Runner, SERVER as SEARCH_SERVER, getsSearch, planningLine, prepare as prepareSearch } from "./sessions/codesearch.ts";
import { type StageState, blockedBy, limiter, milestoneGraph, nextInLine, readyToStart, stageGraph, stagesReady } from "./plan/graph.ts";

/** `needs`: steps of the same milestone that must finish first. `check`: a command that tells whether this step alone is done. */
export type Step = { id: string; goal: string; files: string[]; needs?: string[]; check?: string; /** The step this one is a stage of, after a split (sizing.ts, #199). */ of?: string };
/** Where a milestone is built: the project folder on the integration branch, or its own worktree (graph runs, issue #2). `base`: the commit it started from. */
export type Place = { dir: string; branch: string; base: string };
/** A milestone waits for the human: why, and the kind of stop that is (#127). Without a kind it is "other". */
export type Pause = (why: string, kind?: StopKind) => void;
/** A milestone with `steps` is a parallel group: one fresh worker process per step, then the gate. Steps must not share files. */
/** `approach: true`: the model first writes approach/<id>.md and the human approves it before any code. */
export type Milestone = { id: string; goal: string; gate: string; steps?: Step[]; approach?: boolean; /** Milestones that must be delivered first (graph plans). */ needs?: string[] };
export type Plan = {
  name: string; contract: string; approved: string[]; locked: string[];
  maxAttempts: number; milestones: Milestone[]; humanGates?: string[];
  /** The flow the project was planned with, as id@version (#46). */
  flow?: string;
  /** How a person starts and tries the finished product: see tryout.ts. */
  tryout?: any;
  /** Per-milestone budget. When it runs out, the harness runs the gate mid-work and steers; after maxOverruns it stops for the human. */
  budget?: { turns?: number; minutes?: number; tokens?: number; maxOverruns?: number };
  /** Hard limit on output tokens for one run (main session plus workers). The run stops for the human when it is reached. */
  cap?: { runTokens?: number; runMinutes?: number };
  /** Max worker processes at once (default 3). */
  parallel?: number;
  /** Run a read-only checker process at the end that tries to refute the result. */
  checker?: boolean;
  /** Lint hook: after every write/edit of a matching file, run the command ({file} = path). A failure is appended to the tool result. */
  lint?: { files: string; run: string }[];
  /** Regulator: ordered rules for bash commands; the first match on any segment decides. The reason tells the model what to do instead. */
  rules?: { id: string; match?: string; tool?: string; decision: "deny" | "allow"; reason?: string }[];
  /** What the sessions the factory starts may load beyond pi and pi-factory, by "default", role and pipeline stage (allowlist.ts). */
  capabilities?: Record<string, Grant>;
  /** Project commands the model calls by name through the `check` tool, instead of writing scripts. */
  commands?: Record<string, { run: string; description: string }>;
  /** Stages every milestone passes between its green gate and its commit (default: review). Locked with the plan. */
  pipeline?: StageDef[];
  /** A light plan: one milestone, at most four files. The build stops and offers the full plan when it turns out bigger. */
  light?: boolean;
  /** The plan of a fix (#241): written by code from the technical note and the reproducing test. Light in every other way. */
  fix?: boolean;
  /** false: never touch git (no integration branch, no worktrees, no commits). */
  git?: boolean;
  /** "change": a change to an existing project (brownfield.ts). */
  mode?: Mode;
  /** A change: the existing suite. `run` after every green gate (a red baseline makes the milestone red), `full` once before delivery. */
  baseline?: { run: string; full?: string };
  /** Bundles of ready-made checks, as "id@x.y.z", copied into tools/bundle/<id>/ (bundles.ts). */
  bundles?: string[];
  /** Filled in by withBundles: the bundles' architecture checks, run after every green gate. */
  architecture?: { bundle: string; run: string }[];
};
export type GateResult = { pass: boolean; code: number; output: string; ms: number; /** The command outlived its limit and was ended: not a red test. */ late?: boolean };
export type Planning = { active: boolean; idea: string; mode?: Mode; flow?: string; stage: StageId; /** What a smaller path tried before this planning, and why it was not enough (#254). */ tried?: string; /** Why this task is more than its path, read from its files by code: the full path is offered, or taken on autopilot. */ leaves?: string; /** The same as a fact code routes on (#278): what was too much, and how much. */ leave?: Leave; problems: string[]; testcheck?: any; quick?: any; rework?: { milestone: string }; autostart?: boolean; autoFix?: { stage: string; n: number }; /** Interview answers the person gave and did not take back (#118). */ answers?: number; accepted?: Record<string, string>; ran?: { stage: string; state: "running" | "done"; why?: string } };
/** The last model call that failed (#119). */
export type ModelError = { text: string; model: string; who: string; note: string; retry: "" | "run" | "main" | "testcheck"; at: string };
/** A question the model asked with ask_human, waiting for an answer in the window. */
export type Pending = { id: string; question: string; options: { label: string; description?: string }[]; recommended?: string; resolve: (a: string) => void };
/** A warning or an error the harness said, shown in the window until it is closed. */
export type Notice = { text: string; level: string; at: string; n: number };
/** How a session ended. Only "self" is an answer: the model ended its work by itself and pi exited with code 0. */
export type End = "self" | "stopped" | "timeout" | "guard" | "budget" | "exit" | "model-error";
export type Meta = { role: string; milestone?: string; stage?: string; step?: string; rework?: number; files?: string[]; worktree?: string; branch?: string; tokenCap?: number; skills?: string[]; /** The entry of the settings' models to use instead of the role's (#199: "escalation"). */ modelRole?: string; /** The step this worker's step is a stage of (a split, #199): a stage has its own early limit, off unless set. */ stageOf?: string; /** What the context layer had for this session (#141). */ context?: Context };

const PLAN = "factory/plan.json";
const APPROVALS = "factory/approvals.json";
const PROGRESS = "factory/progress.jsonl";
const PASS_LINE = /^\s*(PASS(ED)?\b|ok\b|✓|✔)/;

/**
 * A plan as the engine reads it (#86): a converter stage may write plan.json with only `contract` and `milestones`, so the
 * lists every hook reads are always lists. A key that is missing means "none"; the file itself is not changed here.
 */
const wholePlan = <T extends Record<string, any>>(p: T): T => { for (const k of ["approved", "locked", "milestones"]) if (!Array.isArray(p[k])) (p as any)[k] = []; return p; };
const globToRegex = (g: string) => new RegExp("^" + g.split("**").map((x) => x.split("*").map((y) => y.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")).join(".*") + "$");
const SELF = fileURLToPath(import.meta.url);
const FACTORY_VERSION: string = (() => { try { return String(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version || ""); } catch { return ""; } })();
/** Worker mode: this process is one step of a parallel group. It may write only its own files. */
const WORKER_FILES: string[] | null = process.env.PI_FACTORY_WORKER_FILES ? JSON.parse(process.env.PI_FACTORY_WORKER_FILES) : null;
/** The project's main folder, as the harness that started this worker sees it: a worker in a worktree never writes there (bug #57). */
const PROJECT_ROOT = process.env.PI_FACTORY_PROJECT || "";
const READ_ONLY = process.env.PI_FACTORY_READONLY === "1";
/** An adapt session (#50): the hosts it may read from with curl, and nothing else on the network. */
const FETCH_HOSTS: string[] | null = process.env.PI_FACTORY_FETCH_HOSTS ? JSON.parse(process.env.PI_FACTORY_FETCH_HOSTS) : null;
/** An explorer may send requests to the running product and nowhere else, and may not save what comes back. */
const TRY_ORIGIN = process.env.PI_FACTORY_TRY_ORIGIN || "";
const tryCurl = tryCurlFor(TRY_ORIGIN);
const SPAWNED = !!process.env.PI_FACTORY_LOG;                 // this process is an agent the harness started, not the human's own pi
/** A spawned agent's own events name its session and role (#200), so the log can tell in how many sessions a refusal showed. */
const STARTED = Date.now().toString(36);
const WHO: { session?: string; role?: string } = SPAWNED && process.env.PI_FACTORY_SESSION ? { session: process.env.PI_FACTORY_SESSION, role: process.env.PI_FACTORY_ROLE || "" } : {};
// What the harness gave this session on purpose (allowlist.ts): MCP servers by name, files by absolute path, and where the servers are defined.
// `servers`: MCP servers the harness itself defines for this session, such as code search (codesearch.ts).
const ALLOWED: { mcp: string[]; paths: string[]; mcpFile: string; servers?: Record<string, any>; args?: string[] } = { mcp: [], paths: [], mcpFile: "", ...JSON.parse(process.env.PI_FACTORY_ALLOWED || "{}") };
/** Runs a program for codesearch.ts: no shell, nothing on stdin, killed at its time limit. */
const runProgram: Runner = (command, args, { env, timeoutMs }) => new Promise((done) => {
  let out = ""; let p: ReturnType<typeof spawn>;
  try { p = spawn(command, args, { env, stdio: ["ignore", "pipe", "pipe"] }); } catch (e: any) { return done({ code: null, out: String(e?.message || e) }); }
  const t = setTimeout(() => { try { p.kill("SIGKILL"); } catch { /* gone */ } }, timeoutMs);
  p.stdout!.on("data", (d) => { out = (out + d).slice(-20_000); }); p.stderr!.on("data", (d) => { out = (out + d).slice(-20_000); });
  p.on("error", (e) => { clearTimeout(t); done({ code: null, out: String(e.message) }); });
  p.on("close", (code) => { clearTimeout(t); done({ code, out }); });
});
/** How much of a session's last answer the record keeps (#141): the summary is for a glance, the report for the next attempt. */
const REPORT_MAX = 4000;
/** How much of the evidence against one step a `blame` event keeps. */
const BLAME_MAX = 2000;
const SESSION_BEAT_MS = Number(process.env.PI_FACTORY_SESSION_BEAT_MS) || 60_000;   // how often a working session says so in the log (#264)
const STALL_MS = Number(process.env.PI_FACTORY_STALL_MS) || 240_000;        // silence from a worker before it counts as hung

/** How long the harness may take to fetch a project's dependencies at the start of a run (#134 B). */
const DEPS_MS = Number(process.env.PI_FACTORY_DEPS_MS) || 10 * 60_000;
const GATE_MS = Number(process.env.PI_FACTORY_GATE_MS) || 600_000;          // longest a milestone's gate may run
const BASELINE_MS = Number(process.env.PI_FACTORY_BASELINE_MS) || 1_800_000; // longest the existing suite of a change may run
const CMD_LIMIT_S = Number(process.env.PI_FACTORY_CMD_LIMIT) || 120;        // longest a spawned agent's shell command may run
/** What this process is, for the tool guard (guard.ts). */
const SESSION: Session = { keepOut: keepOutList(process.env[KEEP_OUT_ENV]), spawned: SPAWNED, readOnly: READ_ONLY, workerFiles: WORKER_FILES, projectRoot: PROJECT_ROOT, fetchHosts: FETCH_HOSTS, allowedMcp: ALLOWED.mcp, cmdLimitS: CMD_LIMIT_S, get reference() { return process.env.PI_FACTORY_REFERENCE === "1"; }, tryOrigin: TRY_ORIGIN };

export default async function (rawPi: any) {
  // Loaded once per process, even when it is both installed globally and passed with -e.
  if ((globalThis as any).__piFactoryLoaded) return;
  (globalThis as any).__piFactoryLoaded = true;
  /**
   * Every context pi hands the harness (a command's, an event's, a tool's) goes through here (#125): it is the same context,
   * except that what the harness says with `ui.notify` is also given to `noticed`, which shows a warning or an error in the
   * window. So no place that notifies has to think of the window.
   */
  const tapped = new WeakMap<object, any>();
  const like = (o: any, own: (k: string | symbol) => unknown): any => new Proxy({}, { get: (_t, k) => { const mine = own(k); if (mine !== undefined) return mine; const v = o[k]; return typeof v === "function" ? v.bind(o) : v; } });
  /** The newest context pi handed the harness (#178): one kept from before a session was replaced throws on every use. */
  let latestCtx: any = null;
  const tap = (ctx: any) => {
    if (!ctx || typeof ctx !== "object") return ctx;
    latestCtx = ctx;
    if (!tapped.has(ctx)) tapped.set(ctx, like(ctx, (k) => { const ui = k === "ui" && ctx.ui; if (!ui || typeof ui.notify !== "function") return undefined;
      if (!tapped.has(ui)) tapped.set(ui, like(ui, (n) => (n === "notify" ? (text: string, level?: string) => { ui.notify(text, level); noticed(String(text), level || "info"); } : undefined)));
      return tapped.get(ui); }));
    return tapped.get(ctx);
  };
  // Signs of life of the main session (#216): every event pi sends, and every command the harness runs for it.
  let mainLast = Date.now(); let execs = 0;
  const pi = like(rawPi, (k) => k === "on" ? (name: string, fn: (e: any, ctx: any) => any) => rawPi.on(name, (e: any, ctx: any) => { mainLast = Date.now(); return fn(e, tap(ctx)); })
    : k === "exec" ? (...a: any[]) => { execs++; mainLast = Date.now(); return Promise.resolve(rawPi.exec(...a)).finally(() => { execs--; mainLast = Date.now(); }); }
    : k === "registerCommand" ? (name: string, c: any) => rawPi.registerCommand(name, { ...c, handler: (args: string, ctx: any) => c.handler(args, tap(ctx)) })
    : k === "registerTool" ? (t: any) => rawPi.registerTool({ ...t, execute: (id: string, params: any, signal: any, onUpdate: any, ctx: any) => t.execute(id, params, signal, onUpdate, tap(ctx)) })
    : undefined);
  const Type = await import("typebox").then((m: any) => m.Type).catch(() => null);
  let root = "";
  let plan: Plan | null = null;
  let running = false;
  /** Code search for this run (codesearch.ts, #168): the Semble server workers and fixers get, null when there is none. */
  let codeSearch: SearchReady | null = null;
  let current = -1;
  let attempts = 0;
  let turns = 0;
  let tokensIn = 0;
  let tokensOut = 0;
  let approvalsAtStart = "";
  let signoffsSeen: string | null = null;   // factory/signoffs.json as the harness last wrote or read it in this run (#113)
  let scanning = false;
  let msTurns = 0;      // turns spent in the current budget window
  let msStart = 0;      // start of the current budget window
  let runStart = 0;     // when Run was pressed: the time cap counts from here (#216)
  let msTokens = 0;     // output tokens spent in the current budget window
  let awaiting = "";    // milestone whose approach note the model is writing
  let runNo = 0;        // which run of this project this is (1, 2, …): sessions are grouped by it
  let revNo = 0;        // which approval this run builds under (1, 2, …): from the second on, commits are named with it
  let lastCtx: any = null;
  const mainRecs = new Map<string, Rec>();   // the main session's share of each milestone, in this run
  const startMilestone = (i: number) => { current = i; attempts = 0; msTurns = 0; msTokens = 0; msStart = Date.now(); mainOn = plan?.milestones[i]?.id || ""; };
  /**
   * The budget of a milestone counts every session that works on it (#92): the main session's turns and the workers, reviewers
   * and fixers the harness starts. The final checker and the try-out agent work on the last milestone and count for it (#107). A budget window is used up when their output tokens together reach `budget.tokens` (or the
   * main session reaches its turns or minutes); each window used up is one overrun, logged as a `budget` event.
   */
  const overOf = new Map<string, number>();       // milestone → budget windows used up in this run
  const helperBase = new Map<string, number>();   // milestone → what its helper sessions had spent when its last window closed
  let mainOn = "";                                // the milestone the main session builds: `msTokens` belongs to it
  const helperTokens = (id: string) => agents.filter((a) => a.run === runNo && a.milestone === id && ["worker", "reviewer", "fixer", "checker", "explorer"].includes(a.role)).reduce((n, a) => n + (a.tokensOut || 0), 0);
  const windowTokens = (id: string) => (mainOn === id ? msTokens : 0) + Math.max(0, helperTokens(id) - (helperBase.get(id) || 0));
  const overrunsOf = (id: string) => overOf.get(id) || 0;
  /** For the window: what the milestone in work has used of its open budget window, every session of it counted (#107). */
  const spentNow = () => { const id = mainOn || (running ? plan?.milestones[current]?.id : "") || ""; return id ? windowTokens(id) : 0; };
  /** The current budget window of a milestone is used up: count it, and start the next one. Returns the overruns so far. */
  function closeWindow(id: string): number {
    overOf.set(id, overrunsOf(id) + 1); helperBase.set(id, helperTokens(id));
    if (mainOn === id) { msTurns = 0; msTokens = 0; msStart = Date.now(); }
    return overrunsOf(id);
  }
  /** After a session the harness started for a milestone has ended: did the milestone's sessions use up its token budget? `idle`: the try-out agent, which works when no run is active. */
  function sessionBudget(id: string, idle = false) {
    const b = plan?.budget; const used = windowTokens(id);
    if ((!running && !idle) || !b?.tokens || used < b.tokens) return;
    log("budget", { milestone: id, overrun: closeWindow(id), by: "sessions", tokens: used, budget: b.tokens, tokensOut });
  }
  /** false: the milestone used up its budget `maxOverruns` times in this run, so no further rework, review round or fix starts for it. */
  const budgetLeft = (m: Milestone) => overrunsOf(m.id) < (plan?.budget?.maxOverruns ?? 2);
  const budgetStop = (m: Milestone, still: string) => `${m.id} used its budget of ${plan!.budget!.tokens} output tokens ${overrunsOf(m.id)} time${overrunsOf(m.id) === 1 ? "" : "s"} (its workers, reviewers and fixers together) and ${still}, so it needs the human`;
  // Planning state (factory/planning.json): which stage the human and the model are in before the first approval.
  let planning: Planning | null = null;
  let triage: any = null;   // the suggestion for the idea the human typed: light plan, full plan, or keep talking
  const chat: { role: string; text: string; at: string }[] = [];
  let working = false;
  let settling = false;      // the harness is still checking what the last turn wrote
  let turnPending = false;   // a message went to the main session and its turn has not settled yet (#190)
  let ideaDraft = "";
  let session = { id: "", file: "" };   // the pi session driving this project, so the human can find and resume it
  // A question the model asked with the ask_human tool, waiting for a click or a typed answer in the window.
  /** The last model call that failed (#119): shown in the window where the answer would be, with what Try again does. */
  let modelError: ModelError | null = null;
  let mainErr: { text: string; model: string } | null = null;   // the main session's last assistant message was a provider error
  let autoFixOpen = false;                                      // the turn that runs now answers an automatic fix round
  const firstLine = (s: unknown) => (String(s || "").split("\n").find((l) => l.trim()) || "the provider gave no error text").trim().slice(0, 300);
  let uncounted = "";   // the id of a question whose answer is not one of the person's own (#118): stopped, taken back, or ended by "Enough questions"
  let pending: Pending | null = null;   // /factory ui <idea> prefills the idea box

  // ---------- helpers ----------
  const abs = (p: string) => (isAbsolute(p) ? p : join(root, p));
  const rel = (p: string) => relative(root, resolve(root, p));
  const matches = (p: string, pattern: string) =>
    pattern.endsWith("/**") ? p === pattern.slice(0, -3) || p.startsWith(pattern.slice(0, -2)) : p === pattern;
  // Nothing is locked while the human and the model are still planning: locks protect what was approved.
  // The model may never edit the prompts it is given, in any phase.
  /**
   * The documents the flow's stages write outside factory/ (#89, #107): a framework pack's own output folder, for example. They are the source
   * of the contract, so an approval hashes and locks them like the files the plan lists. A folder is written as `folder/**`.
   */
  const flowDocs = (): string[] => [...new Set(fullFlow().stages.map((s) => s.produces)
    .filter((p) => p && !isAbsolute(p) && !p.startsWith("..") && !p.startsWith("factory/")).map((p) => (p.endsWith("/") ? `${p.replace(/\/+$/, "")}/**` : p)))];
  /** The flow documents the last approval covers. An approval given before they were covered names none, and stays valid as it is. */
  const lockedDocs = (): string[] => readApprovals().docs || [];
  /** The files the harness fetched as the plan says (downloads.ts): other people's code, locked like what was approved. */
  const downloadPaths = (): string[] => (plan && !planning?.active ? downloadsOf(plan).map((d) => d.to) : []);
  const isDownload = (p: string) => downloadPaths().includes(rel(p));
  const isLocked = (p: string) => (!!plan && !planning?.active && lockedDocs().some((pat) => matches(rel(p), pat))) || isDownload(p) || rel(p) === DOWNLOADS || rel(p).startsWith("factory/stages/") || rel(p).startsWith(`${INSTALLED_FLOWS}/`) || rel(p) === "factory/settings.json" || rel(p) === RESOLVED || rel(p) === PROJECT_FLOW || isSignoffFile(rel(p)) || (!!plan && !planning?.active && (plan.locked || []).some((pat) => matches(rel(p), pat)));

  function listFiles(pattern: string): string[] {
    if (!pattern.endsWith("/**")) return existsSync(abs(pattern)) ? [pattern] : [];
    const out: string[] = [];
    const walk = (d: string) => {
      if (!existsSync(abs(d))) return;
      for (const name of readdirSync(abs(d)).sort()) {
        const p = `${d}/${name}`;
        statSync(abs(p)).isDirectory() ? walk(p) : out.push(p);
      }
    };
    walk(pattern.slice(0, -3));
    return out;
  }
  const hashFile = (p: string) => createHash("sha256").update(readFileSync(abs(p))).digest("hex");
  const approvedHashes = (docs: string[] = flowDocs()) => {
    const files: Record<string, string> = {};
    for (const pat of [...(plan!.approved || []), ...docs]) for (const f of listFiles(pat)) files[f] = hashFile(f);
    // The flow the project planned with is part of what the human approves, whatever plan.json lists (#46).
    if (existsSync(abs(RESOLVED))) files[RESOLVED] = hashFile(RESOLVED);
    if (existsSync(abs(PROJECT_FLOW))) files[PROJECT_FLOW] = hashFile(PROJECT_FLOW);
    return files;
  };

  /** Deterministic lock check: every approved file must match approvals.json, and approvals.json must not change. */
  function checkApprovals(): { ok: boolean; problems: string[] } {
    if (!existsSync(abs(APPROVALS))) return { ok: false, problems: ["not approved yet: run /factory approve"] };
    const raw = readFileSync(abs(APPROVALS), "utf8");
    if (running && approvalsAtStart && raw !== approvalsAtStart) return { ok: false, problems: [`${APPROVALS} changed during the run`] };
    // The record of sign-offs is written by the harness alone (#113): a change it did not make stops the run.
    if (running && signoffsSeen !== null && signoffsRaw() !== signoffsSeen) return { ok: false, problems: [`${SIGNOFFS} changed during the run`] };
    const want: Record<string, string> = JSON.parse(raw).files;
    const have = approvedHashes(JSON.parse(raw).docs || []);   // the flow documents this approval covered, not what the flow says today
    const problems: string[] = [];
    for (const f of new Set([...Object.keys(want), ...Object.keys(have)])) {
      if (!(f in have)) problems.push(`${f}: missing`);
      else if (!(f in want)) problems.push(`${f}: added after approval`);
      else if (want[f] !== have[f]) problems.push(`${f}: changed after approval`);
    }
    return { ok: problems.length === 0, problems };
  }

  /**
   * R1 while only workers run (#127): the approved files are compared before every gate and before every commit of a run, not
   * only when the main session settles. A change stops the whole run and names the file. true: the run was stopped here.
   * It hashes the approved files once more, which is small next to a gate or a commit.
   */
  function lockBroken(): boolean {
    if (!running) return false;
    const lock = checkApprovals(); if (lock.ok) return false;
    log("lock-violation", { problems: lock.problems });
    stop(lastCtx, `approved files changed, stopping for the human: ${lock.problems.join("; ")}`, "error", "locked file changed");
    return true;
  }
  const signoffsRaw = () => (existsSync(abs(SIGNOFFS)) ? readFileSync(abs(SIGNOFFS), "utf8") : "");
  async function gate(m: Milestone, dir = root): Promise<GateResult> {
    const t = Date.now();
    const r = await withBeat<any>({ what: `the gate of ${m.id}`, cmd: m.gate, limitMs: GATE_MS }, { log }, () => pi.exec("bash", ["-c", m.gate], { cwd: dir, timeout: GATE_MS }));
    // A gate that outlived its limit is not a red test (#216): the output says so, and the log does.
    const late = wasLate(r, t, Date.now(), GATE_MS); if (late) log("late", { what: "gate", milestone: m.id, limitMs: GATE_MS });
    const output = `${`${r.stdout || ""}${r.stderr || ""}`.trim()}${late ? `\n\n${lateNote(`The gate of ${m.id} (\`${m.gate}\`)`, GATE_MS)}.` : ""}`.trim();
    // A change is green only when the existing suite still is: the baseline runs after a green gate, and its failure is the gate's.
    if (r.code === 0 && plan?.baseline?.run) {
      const b = await baseline(plan.baseline.run, dir);
      if (!b.pass) return { pass: false, code: b.code, output: `${output}\n\nThe milestone's tests pass, but the existing suite (baseline \`${plan.baseline.run}\`) is red now. Whatever broke it is part of this milestone:\n${b.output}`.trim(), ms: Date.now() - t };
    }
    // A bundle's architecture check needs the whole import graph, so it runs here, at the gate, and its failure is the gate's.
    for (const a of r.code === 0 ? plan?.architecture || [] : []) {
      const x = await pi.exec("bash", ["-c", a.run], { cwd: dir, timeout: 300_000 }); const out = tail(`${x.stdout || ""}${x.stderr || ""}`.trim(), 40);
      log("architecture", { bundle: a.bundle, pass: x.code === 0, out: tail(out, 20) });
      if (x.code !== 0) return { pass: false, code: x.code, output: `${output}\n\nThe milestone's tests pass, but the architecture check of the ${a.bundle} bundle (\`${a.run}\`) found imports in a forbidden direction. They are part of this milestone:\n${out}`.trim(), ms: Date.now() - t };
    }
    return { pass: r.code === 0 && !late, code: r.code, output, ms: Date.now() - t };
  }
  async function baseline(cmd: string, dir = root): Promise<GateResult> {
    const t = Date.now();
    const r = await withBeat<any>({ what: "the existing suite (baseline)", cmd, limitMs: BASELINE_MS }, { log }, () => pi.exec("bash", ["-c", cmd], { cwd: dir, timeout: BASELINE_MS }));
    const late = wasLate(r, t, Date.now(), BASELINE_MS); if (late) log("late", { what: "baseline", limitMs: BASELINE_MS });
    const res: GateResult = { pass: r.code === 0 && !late, code: r.code, late, output: `${tail(`${r.stdout || ""}${r.stderr || ""}`.trim(), 40)}${late ? `\n\n${lateNote(`The existing suite (\`${cmd}\`)`, BASELINE_MS)}.` : ""}`.trim(), ms: Date.now() - t };
    // The last lines of a suite are often teardown (#236): the lines that name what failed are kept beside them.
    const failed = res.pass ? [] : failureLines(`${r.stdout || ""}${r.stderr || ""}`);
    if (failed.length) res.output = `${res.output}\n\nFailing:\n${failed.join("\n")}`;
    log("baseline", { cmd, pass: res.pass, ms: res.ms, out: tail(res.output, 20), ...(failed.length ? { failures: failed } : {}) });
    return res;
  }

  const mainSession = () => `main-${STARTED}-${planning?.active ? planning.stage : "run"}`;
  const log = (event: string, data: Record<string, unknown> = {}) => {
    mkdirSync(abs("factory"), { recursive: true });
    // A refusal in the main session names it too (#200): one planning stage, or the run, of one start of pi counts as one session.
    const who = !SPAWNED && (event === "regulated" || event === "off-list") ? { session: mainSession(), role: "main" } : WHO;
    appendFileSync(process.env.PI_FACTORY_LOG || abs(PROGRESS), JSON.stringify({ at: new Date().toISOString(), event, ...who, ...data }) + "\n");
    pushState(); metricsChanged();
    if ((HOOK_EVENTS as readonly string[]).includes(event) && !SPAWNED) void observe(event, data);
  };
  /** Hook 12 (#47): the flow's commands for this event are told about it. They observe: a failure is logged, never fatal. */
  async function observe(event: string, data: Record<string, unknown>) {
    try {
      if (!existsSync(abs(RESOLVED))) return;
      const hooks = (projectFlow(root, modeNow()).hooks?.on as any)?.[event] || [];
      if (!hooks.length) return;
      const no = await runHooks(hooks, root, { FACTORY_EVENT: event, FACTORY_DATA: JSON.stringify(data) }, abs(`factory/evidence/hooks/${event}.txt`));
      log(no ? "hook-failed" : "hook-ran", { on: event, why: no || `${hooks.length} command${hooks.length > 1 ? "s" : ""} passed` });
    } catch (e: any) { log("hook-failed", { on: event, why: String(e?.message || e).slice(0, 300) }); }
  }
  /**
   * Runs a flow's commands in order (#47). The first that exits non-zero or outlives its timeout refuses, and the rest do
   * not run. Returns why it refused ("" when all passed). What each printed is saved to `evidence`.
   */
  async function runHooks(hooks: (string | Command)[], cwd: string, env: Record<string, string>, evidence: string): Promise<string> {
    const vars = Object.entries(env).map(([k, v]) => `export ${k}='${v.replace(/'/g, "'\\''")}'; `).join("");
    let report = "", why = "";
    for (const h of hooks.map(asCommand)) {
      const limit = (h.timeoutSec ?? 120) * 1000; const t0 = Date.now();
      const r = await pi.exec("bash", ["-c", vars + h.run], { cwd, timeout: limit });
      const late = r.killed || Date.now() - t0 >= limit;
      const ok = r.code === 0 && !late;
      report += `$ ${h.run}\n${`${r.stdout || ""}${r.stderr || ""}`.trim()}\n${ok ? "passed" : late ? `timed out after ${limit / 1000}s` : `exit ${r.code}`}\n\n`;
      if (!ok) { why = `${h.about || h.run} ${late ? `timed out after ${limit / 1000}s` : `exited ${r.code}`}`; break; }
    }
    mkdirSync(dirname(evidence), { recursive: true }); writeFileSync(evidence, report);
    return why;
  }

  /** Named project commands: the same ones for the model (`check` tool) and for the human (window). */
  function commandList(): Record<string, { run: string; description: string }> {
    const cmds: Record<string, { run: string; description: string }> = { ...(plan?.commands || {}) };
    if (plan && running && current >= 0) cmds.gate = { run: plan.milestones[current].gate, description: "Run the current milestone's gate" };
    return cmds;
  }
  async function runCommand(name: string, rawArgs: string | undefined, by: string): Promise<{ code: number; text: string }> {
    const cmds = commandList();
    const list = Object.entries(cmds).map(([n, c]) => `${n}: ${c.description}`).join("\n") || "(no commands)";
    const c = cmds[name];
    if (!c) return { code: 1, text: name === "list" ? list : `Unknown command "${name}". Available:\n${list}` };
    const r = await pi.exec("bash", ["-c", fillCommand(c.run, String(rawArgs || ""))], { cwd: root, timeout: 600_000 });
    log("check", { name, code: r.code, by });
    return { code: r.code, text: `exit ${r.code}\n${tail(`${r.stdout || ""}${r.stderr || ""}`.trim(), 60)}` };
  }

  // ---------- window (/factory ui) ----------
  let win: any = null;
  let winTimer: any = null;
  /**
   * What the harness last refused or warned about while the window was open (#125): the window shows it on every tab until the
   * person closes it or a newer one takes its place. It is also a line in Chat and in the Log. An info is not a notice.
   */
  let notice: Notice | null = null; let noticeNo = 0;
  function noticed(text: string, level: string) {
    if (!win || (level !== "warning" && level !== "error")) return;
    notice = { text, level, at: new Date().toISOString(), n: ++noticeNo };
    // A model call that failed is already in Chat, as the failure that waits for the person: it is not said twice there.
    if (!(modelError && chat.at(-1)?.role === "error")) { chat.push({ role: "tool", text: text.slice(0, 6000), at: notice.at }); if (chat.length > 400) chat.shift(); }
    // The Log is the project's factory/progress.jsonl: a folder that is not a factory project yet does not get one for a notice.
    if (existsSync(abs("factory"))) log("notice", { level, summary: text.slice(0, 2000) }); else pushState();
  }
  // Until the plan gives the project a name, it is called after its folder.
  const folderName = () => (root.split("/").filter(Boolean).pop() || "project").replace(/\.nosync$/, "");
  const EMPTY_PLAN: any = { get name() { return folderName(); }, milestones: [], approved: [], locked: [], maxAttempts: 0 };
  /** The product's own files (what the build writes), for the Documents list: text files up to two folders deep. */
  function productFiles(): string[] {
    const out: string[] = []; const ok = /\.(m?js|ts|html|css|md|json)$/;
    const walk = (d: string, depth: number) => {
      let names: string[] = []; try { names = readdirSync(abs(d || ".")).sort(); } catch { return; }
      for (const n of names) {
        if (n.startsWith(".") || ["factory", "node_modules", "approach", "scratch"].includes(n) || out.length >= 40) continue;
        const p = d ? `${d}/${n}` : n; let st; try { st = statSync(abs(p)); } catch { continue; }
        if (st.isDirectory()) { if (depth < 2) walk(p, depth + 1); } else if (ok.test(n) && n !== "AGENTS.md") out.push(p);
      }
    };
    walk("", 0); return out;
  }
  const approachState = () => (plan?.milestones || []).filter((m) => m.approach).map((m) => {
    const f = `approach/${m.id}.md`; const exists = existsSync(abs(f));
    const text = exists ? readFileSync(abs(f), "utf8") : "";
    const conflict = (text.match(/^\s*CONTRACT-CONFLICT:\s*(.+)$/m) || [])[1] || "";
    return { id: m.id, exists, approved: exists && approachApproved(m), text, conflict, faults: exists && !conflict ? approachFaults(text, m) : [], stages: exists && !conflict ? (noteStages(text).stages || []).map((x) => x.id) : [],
      departs: text.split("\n").filter((l) => /DEPARTS:/.test(l)).map((l) => l.replace(/^\s*[-*]\s*/, "").replace(/\*\*/g, "").trim().slice(0, 300)) };
  });
  // ---------- try it: the harness starts the built product for the human, before anything is merged ----------
  let tryAgentState: { state: string; startedAt: number } | null = null;
  function tryView() {
    if (!plan || running || !plan.milestones.length || !plan.milestones.every(isDelivered)) return null;
    const ev = sinceApproved(); let last = -1;
    for (let i = ev.length - 1; i >= 0; i--) if (ev[i].event === "delivered") { last = i; break; }
    const after = ev.slice(last + 1).reverse();
    const checks = (plan.humanGates || []).map((text, i) => { const e = after.find((x) => x.event === "human-check" && x.index === i);
      return { text, ok: e && typeof e.ok === "boolean" ? e.ok : null, note: e?.note || "", at: e?.at || "" }; });
    const ag = after.find((x) => x.event === "tryout-agent");
    return { spec: tryoutOf(plan, root), ...tryState(), checks, branch: G.branch || lastEvent((e) => e.event === "git" && e.on)?.branch || "",
      agent: tryAgentState || (ag ? { state: "done", at: ag.at, report: ag.report || "", tokensOut: ag.tokensOut || 0, ms: ag.ms || 0 } : null) };
  }
  async function tryAgent() {
    const t = tryoutOf(plan!, root); const origin = tryOrigin(); const last = plan!.milestones[plan!.milestones.length - 1];
    tryAgentState = { state: "running", startedAt: Date.now() }; pushState();
    try {
      const r = await runPi(stagePrompt("tryout.md", { brief: agentBrief(t, plan!.humanGates || []) }, root), { PI_FACTORY_READONLY: "1", ...(origin ? { PI_FACTORY_TRY_ORIGIN: origin } : {}) }, "explorer", 10, root, { role: "explorer", milestone: last.id, stage: "tryout" });
      r.rec.verdict = `${(r.text.match(/^CHECK \d+: PASS/gm) || []).length} pass, ${(r.text.match(/^CHECK \d+: FAIL/gm) || []).length} fail`; saveRec(root, r.rec);
      sessionBudget(last.id, true);
      log("tryout-agent", { report: r.text.slice(0, 3000), tokensOut: r.tokensOut, ms: r.ms, turns: r.turns });
    } finally { tryAgentState = null; pushState(); }
  }
  /** The Documents tab's data (#89), from what the state already holds: the flow's stages, their documents and checks. */
  const withDocs = <T extends { flowView: any; mode: string; approvals: { ok: boolean; problems: string[] }; changed: string[]; product: string[] }>(s: T) =>
    ({ ...s, lessons: lessonsView(root, allRecs(), readEvents(root)), knowledge: knowledgeView(root, plan, lastEvent((e) => e.event === "approved")?.knowledge, Object.entries(policyOf(plan)).filter(([, p]) => p.knowledge).map(([r]) => r)), contextPolicy: policyChanges(plan), docs: docsFor(root, { view: docsFlow(), planning: planningView(), plan, mode: s.mode, approvals: s.approvals, changed: s.changed, product: s.product, working, docs: lockedDocs() }) });
  const liveState = () => withDocs({
    tryout: tryView(),
    ...buildState(root, plan || EMPTY_PLAN, { running, scanning, current, approvals: plan ? checkApprovals() : { ok: false, problems: ["no plan yet"] } }),
    hasPlan: !!plan, planning: planningView(), tcStamp: tcStamp(), tcRuns: planning?.active && (planning.stage === "testcheck" || planning.testcheck?.accepted) ? sinceRestart(readEvents(root)).filter((e) => e.event === "testcheck" && e.ok !== undefined).slice(-12).map((e) => ({ at: e.at, ok: !!e.ok, rate: e.rate || 0, mutants: e.mutants || 0, failing: e.failing || 0, round: e.round || 0, reference: e.reference || "", refRound: e.refRound || 0, required: e.required || 80, slow: e.slow || null })) : [],
    tcSettings: testcheckSettings(settings().testcheck), revision: readEvents(root).filter((e) => e.event === "approved").length, ideaDraft, gateWatch, triage, light: lightView(),
    build: plan ? buildView(root, plan, { running, current, working, agents, branch: G.branch, gateWatch, mainId: session.id, awaiting, cap: capNow(), inFlight: [...inFlight], flow: existsSync(abs(RESOLVED)) ? projectFlow(root, modeNow()) : null }) : null,
    modelError, notice, flowView: windowFlow(), flowRefused, adapt: adaptView(root), adapting, adaptSince, adaptSessions: adaptSessions(), signoffs: signoffView(),
    // The flows this project can plan with, for the picker next to "Start planning" (#111), by planning mode.
    // The flows the person's settings name a source for are listed too, and their default flow is shown first (#110).
    flowPick: planning?.active ? null : (() => { const u = readUserConfig(); const user = { offers: userOffers(u), defaultFlow: u.defaultFlow };
      return { new: flowPick(root, "new", standardChosen(), undefined, user), change: flowPick(root, "change", standardChosen(), undefined, user) }; })(),
    pipelineEditable: !running, stageTemplates: Object.values(STAGE_TEMPLATES).map((t) => { const sc = t.kind === "command" ? (String(t.run || "").match(/\btools\/[\w./-]+/) || [])[0] : ""; return sc && !existsSync(abs(sc)) ? { ...t, missing: sc } : t; }), pipeline: plan ? pipelineNow() : [],
    agents: agents.filter((a) => a.role !== "main").slice(-12).map((a) => ({ ...a, task: undefined, seconds: Math.round(((a.ended || Date.now()) - a.started) / 1000) })), changed: changedSinceAccepted(), tests: testFiles(root), product: productFiles(),
    exists: Object.fromEntries(["factory/draft/DECISIONS.md", "factory/CONTRACT.md", "factory/plan.json", "factory/IMPROVEMENTS.md", DISCOVERY, TESTS, CHANGE].map((f) => [f, existsSync(abs(f))])), session, sessions: sessionList(), question: pending ? { id: pending.id, question: pending.question, options: pending.options, recommended: pending.recommended } : null, flow: plan ? flowPreview(plan) : null, bundles: plan ? bundleView(root, plan) : [], scaffold: plan ? scaffoldView(root, plan) : null, stages: projectFlow(root, modeNow()).stages.map((st) => ({ id: st.id, title: st.title, prompt: st.prompt })), flowRef: planning?.flow || plan?.flow || MODE_FLOWS[modeNow()], mode: modeNow(), repo: repoInfo ? { ...repoInfo, tracked: repoInfo.tracked.length } : null, chat: chat.slice(-200), working, awaiting,
    autopilot: (() => { const a = autopilot.state(); return a ? { ...a, model: autopilot.deciderModel(lastCtx) } : null; })(),
    approaches: approachState(), splits: healthOpen() ? openSplits(healthOpen()).map((x) => ({ milestone: x.milestone, step: x.step.id, goal: x.step.goal, why: x.why, stages: x.stages })) : [], spent: { runTokens: tokensOut, cap: plan?.cap?.runTokens || 0, runMinutes: runMinutes(plan), runSince: running ? runStart : 0, msTokens: spentNow(), msCap: plan?.budget?.tokens || 0 },
    commands: Object.entries(plan?.commands || {}).map(([name, c]) => ({ name, description: c.description, takesArgs: c.run.includes("{args}") })) });
  // Metrics are pushed, not polled: whatever changes the numbers (a finished model turn of pi or of a worker, a logged
  // event) calls metricsChanged(), and the window gets fresh numbers if its Metrics tab is open. `var`: log() may run first.
  var metricsWatch = ""; var metricsPush: any = null;
  /** When the last test check was measured, and when the contract or a test last changed: a result older than those is out of date. */
  function tcStamp(): { at: number; changed: number; file: string } | null {
    const tc = planning?.testcheck; if (!tc || tc.state) return null;
    let at = Number(tc.at) || 0;
    if (!at) { try { const e = readEvents(root).filter((x) => x.event === "testcheck" && x.ok !== undefined).pop(); at = e ? Date.parse(e.at) : 0; } catch { /* no log */ } }
    let changed = 0, file = "";
    const look = (p: string) => { try { const t = statSync(abs(p)).mtimeMs; if (t > changed) { changed = t; file = p; } } catch { /* gone */ } };
    look("factory/CONTRACT.md"); try { for (const n of readdirSync(abs("factory/acceptance"))) look(`factory/acceptance/${n}`); } catch { /* none yet */ }
    return { at, changed, file };
  }
  function metricsChanged() {
    if (!metricsWatch || metricsPush || !win || !lastCtx) return;
    metricsPush = setTimeout(() => {
      metricsPush = null; if (!win || !metricsWatch) return;
      try { recordMetrics(lastCtx); pushState({ metrics: { ...sessionMetrics(lastCtx, metricsWatch), trend: trend(root), families: families(root), pushed: true } }); } catch { /* the next change tries again */ }
    }, 1500);
  }
  function pushState(extra: Record<string, unknown> = {}) {
    if (!win) return;
    try { win.send(`window.__factory(${JSON.stringify({ state: liveState(), ...extra }).replace(/</g, "\\u003c")});`); } catch { /* window closed */ }
  }
  async function loadGlimpse(): Promise<any> {
    // PI_FACTORY_GLIMPSE names the package.json of a package that has glimpseui: when it is set, that copy is the one used.
    if (!process.env.PI_FACTORY_GLIMPSE) try { return { mod: await import("glimpseui"), entry: createRequire(import.meta.url).resolve("glimpseui") }; } catch { /* not installed here: borrow pi-diff-review's copy */ }
    const home = process.env.PI_FACTORY_GLIMPSE || join(process.env.HOME || "", ".pi/agent/git/github.com/badlogic/pi-diff-review/package.json");
    const entry = createRequire(home).resolve("glimpseui");
    return { mod: await import(entry), entry };
  }
  /**
   * The Dock names a window after its program. Glimpse's program is called "glimpse", so the window host is copied
   * into a small app bundle named Factory, with its own icon. Built once, refreshed when Glimpse is updated.
   */
  function factoryApp(glimpseEntry: string): string | null {
    try {
      if (process.platform !== "darwin") return null;
      const src = join(dirname(glimpseEntry), "glimpse"); if (!existsSync(src)) return null;
      const app = join(process.env.HOME || "", ".pi/agent/pi-factory/Factory.app"); const bin = join(app, "Contents/MacOS/Factory");
      if (!existsSync(bin) || statSync(bin).mtimeMs < statSync(src).mtimeMs) {
        mkdirSync(join(app, "Contents/MacOS"), { recursive: true }); mkdirSync(join(app, "Contents/Resources"), { recursive: true });
        cpSync(src, bin); cpSync(join(ROOT, "assets/Factory.icns"), join(app, "Contents/Resources/Factory.icns"));
        writeFileSync(join(app, "Contents/Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Factory</string><key>CFBundleDisplayName</key><string>Factory</string>
  <key>CFBundleIdentifier</key><string>local.pi-factory.window</string><key>CFBundleExecutable</key><string>Factory</string>
  <key>CFBundleIconFile</key><string>Factory</string><key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.2</string><key>NSHighResolutionCapable</key><true/>
</dict></plist>
`);
      }
      return bin;
    } catch { return null; }
  }
  async function diffFor(id: string): Promise<{ id: string; title: string; text: string }> {
    const ids = plan!.milestones.map((m) => m.id); const have = new Set(snapshotNames(root));
    const before = ["base", ...ids.slice(0, ids.indexOf(id))].reverse().find((n) => have.has(n));
    if (!before) return { id, title: "Nothing recorded yet. The harness records the files when a run starts and each time a gate turns green.", text: "" };
    const finished = have.has(id); const after = finished ? join(SNAPSHOTS, id) : ".";
    const r = await pi.exec("diff", ["-ruN", "-x", "factory", "-x", "node_modules", "-x", ".git", "-x", "scratch", "-x", ".*", join(SNAPSHOTS, before), after], { cwd: root, timeout: 30_000 });
    const from = before === "base" ? "the start of the run" : `when ${before} turned green`;
    const title = finished ? `What changed from ${from} until ${id} turned green` : `What has changed since ${from} (${id} is not finished)`;
    return { id, title, text: (r.stdout || "").split("\n").slice(0, 4000).join("\n") };
  }
  async function approvalDiff() {
    const files = Object.keys(approvedHashes());
    // What the person is asked to judge, apart from what is only pinned (#97). Every file stays in `files`, hashed and locked as before.
    const view = approvalView(root, files, liveState().docs.stages);
    if (!existsSync(abs(APPROVED_COPY))) return { files, text: "", view };
    let text = "";
    for (const f of files) {
      const r = await pi.exec("diff", ["-uN", join(APPROVED_COPY, f), f], { cwd: root, timeout: 10_000 });
      if (r.code !== 0) text += r.stdout || "";
    }
    return { files, text, view };
  }
  /**
   * A change to the plan made by the human in the window (limits, pipeline). Only this change is written, and a change that
   * would make the plan invalid is refused. For the pipeline the click is the approval: the lock on plan.json is renewed for
   * exactly this change. For the limits (`renew` false, #123) it is not: the plan then differs from what was approved, and
   * the person approves it as a new revision, with the change shown as a diff. The model has no way to call this.
   */
  function humanPlanChange(what: string, change: (pj: any) => void, detail: any = {}, renew = true): string[] {
    const wasOk = checkApprovals().ok; const raw = readFileSync(abs(PLAN), "utf8"); const before = new Set(validatePlan(root));
    const pj = JSON.parse(raw); change(pj); writeFileSync(abs(PLAN), JSON.stringify(pj, null, 2) + "\n");
    const faults = validatePlan(root).filter((f) => !before.has(f));
    if (faults.length) { writeFileSync(abs(PLAN), raw); loadPlanOnly(); return faults; }
    loadPlanOnly();
    if (wasOk && renew) { const a = readApprovals(); a.files = { ...(a.files || {}), [PLAN]: hashFile(PLAN) }; writeFileSync(abs(APPROVALS), JSON.stringify(a, null, 1) + "\n");
      try { mkdirSync(dirname(abs(join(APPROVED_COPY, PLAN))), { recursive: true }); cpSync(abs(PLAN), abs(join(APPROVED_COPY, PLAN))); } catch { /* no copy yet */ } }
    if (planning?.accepted?.[PLAN]) { planning.accepted[PLAN] = hashFile(PLAN); try { cpSync(abs(PLAN), abs(join(ACCEPTED, PLAN))); } catch { /* no copy */ } savePlanning(); }
    log(what, { by: "human", ...detail });
    return [];
  }
  /** The token cap in force: the plan's cap plus what the human added in the window since the last approval. A new approval starts again from the plan's cap. */
  const capNow = (): number => (plan?.cap?.runTokens ? plan.cap.runTokens + (readApprovals().allowance || 0) : 0);
  const readApprovals = (): any => { try { return JSON.parse(readFileSync(abs(APPROVALS), "utf8")); } catch { return {}; } };
  const approachApproved = (m: Milestone) => {
    const f = `approach/${m.id}.md`;
    return existsSync(abs(f)) && readApprovals().approaches?.[m.id] === hashFile(f);
  };
  function approveApproach(id: string, by = "human") {
    const a = readApprovals(); a.approaches = { ...(a.approaches || {}), [id]: hashFile(`approach/${id}.md`) };
    // Stages the note names become the steps of the milestone with this approval (#199): the note's "## Stages", checked by
    // code when the note was written, are saved as a split of the milestone's single step and approved with the note.
    const m = plan?.milestones.find((x) => x.id === id); const note = existsSync(abs(`approach/${id}.md`)) ? readFileSync(abs(`approach/${id}.md`), "utf8") : ""; const st = m?.steps?.length === 1 && !m.steps[0].of ? m.steps[0] : null;
    const stages = st && !noteStageFaults(note, m!, plan!.rules || []).length ? noteStages(note).stages : null;
    if (st && stages) {
      const split: Split = { schema: 1, milestone: id, step: { id: st.id, goal: st.goal, files: st.files, ...(st.needs?.length ? { needs: st.needs } : {}) }, source: "approach", why: `the approved approach note names ${stages.length} stages`, stages, at: new Date().toISOString() };
      mkdirSync(abs(SPLITS), { recursive: true }); writeFileSync(abs(splitFile(id, st.id)), JSON.stringify(split, null, 1) + "\n");
      a.splits = { ...(a.splits || {}), [splitKey(id, st.id)]: splitHash(split) };
    }
    writeFileSync(abs(APPROVALS), JSON.stringify(a, null, 1) + "\n");
    log("approach-approved", { milestone: id, by, ...(stages ? { stages: stages.map((x) => x.id) } : {}) });
    if (stages) { log("split-approved", { milestone: id, steps: [st!.id], stages: stages.length, source: "approach", by }); loadPlanOnly(); }
  }
  /** The splits that wait for a person for milestone `id` (#199): proposed for a step that is still in the plan as it was, passing the checks, not approved yet. */
  const openSplits = (id: string): Split[] => readSplits(root).filter((s) => {
    const st = plan?.milestones.find((m) => m.id === id && s.milestone === id)?.steps?.find((x) => x.id === s.step.id && !x.of);
    return !!st && readApprovals().splits?.[splitKey(id, st.id)] !== splitHash({ ...s, step: { ...s.step, files: st.files } }) && !stageFaults(s.stages, st, plan!.rules || [], id).length;
  });
  /** Approve the splits proposed for a milestone: its too-big steps are replaced by their stages, and the build goes on. Returns why not, or "". */
  async function approveSplit(ctx: any, id: string, by = "human"): Promise<string> {
    if (running) return "stop the run first";
    const open = openSplits(id); if (!open.length) return `no split waits for approval for ${id || "that milestone"}`;
    const a = readApprovals(); a.splits = { ...(a.splits || {}) };
    for (const s of open) { const st = plan!.milestones.find((m) => m.id === id)!.steps!.find((x) => x.id === s.step.id)!; a.splits[splitKey(id, st.id)] = splitHash({ ...s, step: { ...s.step, files: st.files } }); }
    // The plan as it would run with these splits must hold (#270): a split that makes it faulty is not approved.
    const after = planOnDisk(a.splits)?.milestones.find((m) => m.id === id); const faults = after ? deriveWaves(after).faults : [];
    if (faults.length) { log("split-refused", { milestone: id, steps: open.map((s) => s.step.id), problems: faults }); return `the split of ${id} would make the plan faulty: ${faults.join("; ")}`; }
    writeFileSync(abs(APPROVALS), JSON.stringify(a, null, 1) + "\n");
    log("split-approved", { milestone: id, steps: open.map((s) => s.step.id), stages: open.reduce((n, s) => n + s.stages.length, 0), source: "too-big", by });
    loadPlanOnly(); await doRun(ctx); return "";
  }
  let approachTries = 0, approachOver = 0;
  const rejected: Record<string, { why: string; text: string }> = {};
  /** Shape of an approach note, checked by code: the six headings, short bullets under each, and no prose blocks. Its meaning is the human's to judge. */
  function approachFaults(whole: string, m?: Milestone): string[] {
    // "## Stages" (#199) is optional and has its own form: it is taken out here and checked by sizing.ts.
    const md = noteStages(whole).rest;
    const p: string[] = m ? noteStageFaults(whole, m, plan?.rules || []) : []; const lines = md.split("\n");
    const heads = ["Method", "Contract", "Data", "Cost", "Risks", "Fallback"];
    for (const h of heads) {
      const i = lines.findIndex((l) => new RegExp(`^##\\s+${h}\\s*$`, "i").test(l.trim()));
      if (i < 0) { p.push(`no "## ${h}" heading`); continue; }
      let j = i + 1; const body: string[] = []; while (j < lines.length && !/^##\s/.test(lines[j])) { if (lines[j].trim()) body.push(lines[j]); j++; }
      const bullets = body.filter((l) => /^\s*[-*]\s+\S/.test(l));
      if (!bullets.length) p.push(`"## ${h}" has no bullets`);
      if (body.some((l) => !/^\s*[-*]\s+\S/.test(l) && !/^\s{2,}\S/.test(l))) p.push(`"## ${h}" has prose outside bullets: use one short line per bullet`);
      if (bullets.some((l) => l.length > 260)) p.push(`a bullet under "## ${h}" is longer than 260 characters: split it`);
      if (h === "Cost" && bullets.some((l) => !/^\s*[-*]\s+\**(Measured|Estimated)\b/i.test(l))) p.push(`every bullet under "## Cost" must start with "Measured:" or "Estimated:"`);
    }
    if (lines.filter((l) => l.trim()).length > 45) p.push("longer than 40 lines");
    return p;
  }
  /** What the model gets when it enters a milestone: the approach request first, when one is needed; otherwise the brief. */
  function enter(m: Milestone, r: GateResult): string {
    if (m.approach && !approachApproved(m)) {
      awaiting = m.id;
      // The last note the human sent back under this approval, and why (#141): from the log, so a new pi session is told too.
      const said = lastEvent((e) => e.event === "approach-rejected" && e.milestone === m.id);
      const back = rejected[m.id] || (said ? { why: String(said.why || ""), text: String(said.note || "") } : undefined); delete rejected[m.id];
      log("approach-requested", { milestone: m.id });
      const one = m.steps?.length === 1 && !m.steps[0].of ? m.steps[0] : null;
      const stagesAsk = one ? `\n\nThis milestone is built by one worker in one step (${one.id}; its files: ${one.files.join(", ")}). If that is more than one worker session can do, add a seventh section \`## Stages\` with ${MIN_STAGES} to ${MAX_STAGES} bullets, one per stage in the order they are built, each exactly in this form:\n\`${STAGE_BULLET}\`\nUse only the step's files, name every one of them in some stage, and give each stage a check that fails now and passes when the stage is done. When the human approves the note, the stages become the steps, one worker each.` : "";
      return stagePrompt("approach.md", { id: m.id, goal: m.goal }, root) + stagesAsk + (back ? `\n\nThe human sent your previous note back. Their reason:\n${back.why}\n\nFirst check their reason against the contract. An approach note cannot change what the contract decides or what the acceptance tests check. If doing what they ask would break a contract decision, a requirement or an acceptance test, do NOT write a note that quietly keeps the contract's way: write approach/${m.id}.md with a single line \`CONTRACT-CONFLICT: <what they ask> conflicts with <the decision or requirement, quoted>; it needs a change to the contract and tests\` and stop.\n\nYour previous note, for reference (do not copy what they rejected):\n${back.text.slice(0, 3000)}` : "");
    }
    const approach = m.approach ? `\n\nThe human approved this approach (approach/${m.id}.md). Follow it. If it cannot work, stop and say why; do not switch methods on your own.\n${readFileSync(abs(`approach/${m.id}.md`), "utf8")}` : "";
    const context = told("main", { milestone: m.id }); mainContext.set(m.id, context);
    const earlier = renderContext(context);   // what the workers of this milestone did (#141)
    return brief(m, r) + approach + (earlier ? `\n\n${earlier}` : "");
  }
  /** The flow is checked again at approval: what the human approves must keep every rule (#46). */
  function approveRefusal(): string {
    // What a role is told about earlier work (#141): a plan may narrow it, never give a reviewer or the checker history.
    let raw: any = null; try { raw = JSON.parse(readFileSync(abs(PLAN), "utf8")); } catch { /* the plan's own faults say so */ }
    // One approval covers everything that was planned, so it is given only for what the checks passed (#241): a test that
    // does not fail yet, or a task that is more than its path, is not approved around.
    const open = planning?.active && planning.stage !== "approve" && planning.problems.length ? flowNow()?.stages.find((x) => x.id === planning!.stage) : undefined;
    if (open && stageAfter(flowNow()!, open.id).id === "approve") return `factory: cannot approve, the ${open.title.toLowerCase()} did not pass its check:\n- ${planning!.problems.join("\n- ")}`;
    const pf = policyFaults(raw?.context);
    if (pf.length) { log("context-refused", { faults: pf }); return `factory: cannot approve, the plan's context policy is refused:\n- ${pf.join("\n- ")}`; }
    if (!existsSync(abs(RESOLVED))) return "";
    const f = flowRefusal(projectFlow(root, modeNow()));
    if (f.length) log("flow-refused", { at: "approve", faults: f });
    if (f.length) return `factory: cannot approve, the flow would break the factory's rules:\n- ${f.join("\n- ")}`;
    // The flow's planning sign-offs come first (#113): each is given by a person, for the documents as they are now.
    const due = planningDue();
    return due.length ? `factory: cannot approve yet. The flow asks for ${due.length === 1 ? "a sign-off" : "sign-offs"} on these documents first: ${due.map((x) => `"${x.title}"${x.role ? ` (${x.role})` : ""}`).join(", ")}. Answer in the window (Approval), or with /factory signoff ${due[0].id} approve|reject [note]` : "";
  }
  /**
   * Evidence is kept per approval (#94, #107): what the build stages reported for a milestone under an earlier approval is moved
   * to factory/.archive/, so the M1 of a new revision never shows, or is mixed with, the reports of the M1 before it. Nothing is
   * deleted. What planning and the flow's hooks printed stays: it belongs to the approval that is being given.
   */
  function archiveEvidence() {
    const old = existsSync(abs("factory/evidence")) ? readdirSync(abs("factory/evidence")).filter((n) => n !== "planning" && n !== "hooks") : [];
    if (!old.length) return;
    const dest = `factory/.archive/${new Date().toISOString().replace(/[:.]/g, "-")}/evidence`; mkdirSync(abs(dest), { recursive: true });
    for (const n of old) renameSync(abs(`factory/evidence/${n}`), abs(`${dest}/${n}`));
    log("evidence-archived", { to: dest, of: old });
  }
  /** A test check rate a person accepted (#121) goes into the approval, with the bugs no test noticed. */
  const tcAccepted = (): { testcheck?: TestcheckAccepted & { text: string } } => { const a = planning?.testcheck?.accepted as TestcheckAccepted | undefined; return a ? { testcheck: { text: acceptedLine(a), ...a } } : {}; };
  function doApprove(by = "human"): number {
    // What is approved is what is on disk now, and it is what runs (#123): the plan is read again before it is hashed.
    loadPlanOnly();
    adoptLessons();   // the approval names the lessons in force, so the ones that travel with the model come in before it
    const docs = flowDocs(); const files = approvedHashes(docs); archiveEvidence();
    writeFileSync(abs(APPROVALS), JSON.stringify({ by, at: new Date().toISOString(), files, ...(docs.length ? { docs } : {}), ...tcAccepted(), approaches: readApprovals().approaches || {}, ...(readApprovals().splits ? { splits: readApprovals().splits } : {}) }, null, 1) + "\n");
    if (planning?.active) { planning.active = false; planning.stage = "approve"; savePlanning(); }
    rmSync(abs(APPROVED_COPY), { recursive: true, force: true });
    for (const f of Object.keys(files)) { mkdirSync(dirname(abs(join(APPROVED_COPY, f))), { recursive: true }); cpSync(abs(f), abs(join(APPROVED_COPY, f))); }
    log("approved", { by, files: Object.keys(files).length, ...approvalView(root, Object.keys(files)).counts, ...(downloadsOf(plan).length ? { downloads: downloadsOf(plan).length } : {}), bundles: plan?.bundles || [], knowledge: knowledgeVersion(knowledgeItems(root, plan)), ...(lessonsVersion(readLessons(root).lessons) ? { lessons: lessonsVersion(readLessons(root).lessons) } : {}), revision: readEvents(root).filter((e) => e.event === "approved").length + 1 });
    return Object.keys(files).length;
  }
  /**
   * The files the plan declares under `downloads`, put in place in `dir` by the harness (downloads.ts): the project at the start
   * of a run, or the reference folder of the test check, which takes what the project already has. Returns why it could not
   * ("" when every file is there). Only a fetch into the project is recorded in factory/downloads.json.
   */
  async function placeDownloads(dir: string): Promise<string> {
    // A run fetches what the approved plan names. The test check runs before the plan is approved, in the standard flow before it
    // is written: it fetches what is declared so far, the contract stage's list (factory/draft/downloads.json) included.
    const own = dir === root; const list = own ? downloadsOf(plan) : declaredDownloads(plan, root); if (!list.length) return "";
    const faults = [...downloadFaults(plan), ...(own ? [] : draftFaults(root))]; if (faults.length) return `The ${own ? "plan's " : ""}downloads are not valid: ${faults.join("; ")}`;
    const known = readRecords(root);
    if (!own) for (const d of list) if (existsSync(abs(d.to))) { mkdirSync(dirname(join(dir, d.to)), { recursive: true }); cpSync(abs(d.to), join(dir, d.to)); }
    const r = await fetchDownloads(dir, own ? list : list.filter((d) => !existsSync(join(dir, d.to))), known, { fetch: (url, init) => fetch(url, init) });
    if (!r.ok) { log("download-failed", { why: r.why.slice(0, 600) }); return r.why; }
    if (own && JSON.stringify(r.records) !== JSON.stringify(known)) writeRecords(root, r.records);
    for (const f of r.fetched) log("download", { to: f.to, url: f.url, bytes: f.bytes, sha256: f.sha256, ms: f.ms, summary: `${f.to} · ${f.bytes} bytes · sha256 ${f.sha256.slice(0, 12)} · ${f.ms} ms${own ? "" : " · for the test check's reference"}` });
    return "";
  }
  /**
   * What the factory itself wrote before the first commit (#182): what git.ts will ignore (node_modules from bundle-tools), and the
   * package files bundle-tools changed when the plan has bundles. The start-of-run commit takes them; they are not the person's work.
   */
  const factoryWrote = () => [...IGNORE.flatMap((p) => [p, `${p}/**`]), ...(Array.isArray(plan?.bundles) && plan!.bundles.length ? ["package.json", "package-lock.json"] : [])];
  async function doRun(ctx: any) {
    if (holdsSelf(root, SELF)) return ctx.ui.notify(SELF_REFUSAL, "error");
    // A run uses the plan that is on disk and approved (#123): it is read again here, and the hashes below refuse a file that
    // is not the approved one. So the plan in memory, the file and the approval are the same thing when the run starts.
    if (!running && !scanning) loadPlanOnly();
    const lock = checkApprovals();
    if (!lock.ok) return ctx.ui.notify(`factory: cannot run. approvals: ${lock.problems.join("; ")}`, "error");
    adoptLessons();
    if (running || scanning) return ctx.ui.notify("factory: a run is already active (use /factory stop first)", "warning");
    // "The plan may be wrong" is the person's to decide (#127). The window disables Run there; a typed run is told the two choices.
    const doubt = healthOpen();
    if (doubt) return ctx.ui.notify(`factory: cannot run. ${doubt} is paused because the plan may be wrong, and that is yours to decide first: /factory rework ${doubt} reopens planning and gives pi the evidence, /factory proceed ${doubt} goes on with the plan as it is (the main session takes ${doubt} over). In the window: Rework the plan, Proceed anyway`, "warning");
    // Never sweep the human's uncommitted work into the factory's first commit. On the factory's own branch, uncommitted work is the factory's.
    if (plan!.git !== false) {
      const repo = await inspectRepo(root, shell); const odd = repo.commits && repo.branch !== factoryBranch() ? strangers(repo.dirty, [...plan!.approved, ...lockedDocs(), ...downloadPaths(), ...factoryWrote()]) : [];
      if (odd.length) { log("dirty", { files: odd.slice(0, 50) }); return ctx.ui.notify(`factory: cannot run. ${odd.length} file${odd.length === 1 ? " has" : "s have"} uncommitted changes that are not part of the plan. Commit or stash them first, the factory never commits them: ${odd.slice(0, 12).join(", ")}${odd.length > 12 ? ` and ${odd.length - 12} more` : ""}`, "error"); }
    }
    // A change starts from a green baseline: the first run after an approval checks the existing suite before anything is built.
    if (plan!.baseline?.run && !lastEvent((e) => e.event === "run")) {
      const b = await baseline(plan!.baseline.run);
      if (!b.pass) return ctx.ui.notify(`factory: cannot run. The existing suite (baseline \`${plan!.baseline.run}\`) is red before any change. Leave the known failures out of the baseline in the plan, or fix them first:\n${tail(b.output, 12)}`, "error");
    }
    tryStop("a new run started"); modelError = null;
    scanning = true; pushState(); ctx.ui.notify("factory: scanning gates… (a browser gate can take ~15 s)", "info");
    // What the plan declares under `downloads` is fetched by the harness now: before the first commit of the run, so every worktree has it, and before any worker.
    const noFile = await placeDownloads(root);
    if (noFile) { scanning = false; pushState(); return ctx.ui.notify(`factory: cannot run. ${noFile}`, "error"); }
    // Dependencies without the network (#134 B): the harness fetches what the approved manifests name, then every later command of the run is offline.
    const noDeps = await fetchDependencies();
    if (noDeps) { scanning = false; pushState(); return ctx.ui.notify(`factory: cannot run. ${noDeps}`, "error"); }
    // Code search is a help, never a condition: whatever fails, the run goes on without it, and the log says why.
    let projectServers: Record<string, any> | null = null; try { projectServers = mcpServers(root); } catch { /* the plan check says it */ }
    const cs = await prepareSearch(root, runProgram, { plan, projectServers, env: process.env });
    codeSearch = cs.ok ? cs.ready : null;
    log("code-search", cs.ok ? { on: true, via: cs.ready.launch.via, version: cs.ready.launch.version, fetched: cs.ready.fetched, models: Object.values(cs.ready.lock.models).map((m) => `${m.name}@${m.commit.slice(0, 10)}`), ...(cs.ready.warning ? { warning: cs.ready.warning } : {}), summary: `Semble ${cs.ready.launch.version} for workers and fixers${cs.ready.warning ? `. ${cs.ready.warning}` : ""}` }
      : { on: false, why: cs.why, summary: `no code search: ${cs.why}` });
    approvalsAtStart = readFileSync(abs(APPROVALS), "utf8"); signoffsSeen = signoffsRaw(); waiting.clear();
    // The cap covers all work under the plan as it is approved now, not one click of Run: stopping and running again does not refill it.
    // Approving a new revision does, because that is the human deciding to spend more.
    turns = 0; tokensIn = 0; tokensOut = 0;
    try { const since = Date.parse(lastEvent((e) => e.event === "approved")?.at || "") || 0; saveMain();
      tokensOut = [...new Map(readRecs(root).map((r) => [r.id, r] as const)).values()].filter((r) => r.started >= since && r.stage !== "triage" && r.stage !== "planning").reduce((n, r) => n + (r.tokensOut || 0), 0); } catch { /* no records yet */ }
    if (!snapshotNames(root).length) snapshot(root, "base");
    modelArg = ctx.model?.provider && ctx.model?.id ? `${ctx.model.provider}/${ctx.model.id}` : "";
    lastCtx = ctx; runNo = readEvents(root).filter((e) => e.event === "run").length + 1; revNo = readEvents(root).filter((e) => e.event === "approved").length; mainRecs.clear();
    fanned.clear(); overOf.clear(); helperBase.clear(); mainOn = ""; inFlight.clear(); built.clear(); handedBack.clear(); paused.clear(); pausedKind.clear(); notWorker.clear(); graphLogged = false; slots = limiter(plan!.parallel ?? 3);
    running = true; runStart = Date.now(); log("run", plan!.bundles?.length ? { bundles: plan!.bundles } : {});
    try { writeFileSync(abs("factory/.run.lock"), JSON.stringify({ pid: process.pid, at: new Date().toISOString() })); } catch { /* no folder */ }
    await gitSetup();
    // An empty project gets its starting files from the bundle, written and proven by the harness, as the run's first commit (#135).
    const sc = await runScaffold(root, plan, shell, undefined, (written) => fetchDependencies(written));
    if (sc) {
      log("scaffold", { ok: !sc.why, bundles: sc.record.bundles, files: sc.record.files.length, kept: sc.record.kept.length, checks: sc.record.checks, summary: sc.why ? sc.why.split("\n")[0] : `${sc.record.files.length} starting files of ${sc.record.bundles.join(", ")}, ${sc.record.checks.length} checks green` });
      if (sc.why) { scanning = false; return stop(ctx, sc.why, "error", "other"); }
      // A starting file inside what the plan approves (the smoke spec in factory/acceptance/) comes unchanged from the pinned,
      // approved bundle, so the harness adds it to the approval itself; otherwise the lock would call it "added after approval".
      const ap = JSON.parse(readFileSync(abs(APPROVALS), "utf8")); const have = approvedHashes(ap.docs || []);
      const added = sc.record.files.filter((f2) => f2 in have && !(f2 in ap.files));
      if (added.length) { for (const f2 of added) ap.files[f2] = have[f2]; writeFileSync(abs(APPROVALS), JSON.stringify(ap, null, 1) + "\n"); approvalsAtStart = readFileSync(abs(APPROVALS), "utf8"); log("scaffold-approved", { files: added, summary: `${added.length} starting file${added.length === 1 ? "" : "s"} from the approved bundle joined the approval: ${added.join(", ")}` }); }
      await commitAll(`factory: scaffold of ${sc.record.bundles.join(", ")}`);
    }
    const next = await advance(0).finally(() => { scanning = false; });
    if (!running) return;
    if (next.index === -1) { const why = (await runSignoffs()) || (await finishChange()); if (why) return stop(ctx, why, "warning", "other"); if (plan!.checker) await runChecker(); if (!running) return; log("done", { milestones: plan!.milestones.length }); return stop(ctx, allGreen(), "info", "finished"); }
    startMilestone(next.index);
    pi.sendUserMessage(enter(plan!.milestones[current], next.result!));
  }
  async function openWindow(ctx: any) {
    if (process.env.PI_FACTORY_NO_WINDOW === "1") return;   // headless runs (#190): the benchmark script starts pi with no window
    if (win) { pushState(); return ctx.ui.notify("factory: the window is already open", "info"); }
    noteSession(ctx, "window"); refreshRepo().catch(() => {});
    const g = await loadGlimpse(); const { open } = g.mod;
    const host = factoryApp(g.entry); const before = process.env.GLIMPSE_BINARY_PATH;
    if (host) process.env.GLIMPSE_BINARY_PATH = host;   // only for this window: other extensions keep the stock host
    if (!chat.length) {
      try {
        for (const e of ctx.sessionManager.getEntries()) {
          const m = e.message; if (e.type !== "message" || !m || (m.role !== "user" && m.role !== "assistant")) continue;
          const text = typeof m.content === "string" ? m.content : (m.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");
          const stage = m.role === "user" && text.match(/^# (Planning stage [^\n]+)/);
          if (text.trim()) chat.push({ role: stage ? "tool" : m.role, text: (stage ? `harness → pi: ${stage[1]}` : text).slice(0, 6000), at: e.timestamp || "" });
        }
      } catch { /* no history */ }
    }
    win = open(buildHtml(liveState()), { width: 1240, height: 820, title: `pi-factory · ${plan?.name || folderName()}` });
    if (host) { if (before === undefined) delete process.env.GLIMPSE_BINARY_PATH; else process.env.GLIMPSE_BINARY_PATH = before; }
    winTimer = setInterval(() => pushState(), 4000);
    if (planning?.active && !working) refreshProblems().then(() => setTimeout(() => { if (ctx.isIdle?.() !== false) autoFix(ctx, true); }, 1500)).catch(() => {});   // also shows runs driven from another session
    win.on("closed", () => { clearInterval(winTimer); win = null; metricsWatch = ""; notice = null; });
    // The window's messages are handled in window.ts; it reads and changes the harness's state through this bridge.
    const bridge: WindowHost = { get root() { return root; }, get plan() { return plan; }, get planning() { return planning; }, get running() { return running; }, get scanning() { return scanning; }, get working() { return working; }, get tryAgentState() { return tryAgentState; },
      get pending() { return pending; }, set pending(v) { pending = v; }, get notice() { return notice; }, set notice(v) { notice = v; }, get triage() { return triage; }, set triage(v) { triage = v; }, get modelError() { return modelError; }, set modelError(v) { modelError = v; }, get metricsWatch() { return metricsWatch; }, set metricsWatch(v) { metricsWatch = v; },
      pi, agents, rejected, PLAN, APPROVALS, SETTINGS, ACCEPTED, FACTORY_ROOT: ROOT,
      pushState, abs, log, promptsPayload, doRun, say, savePlanning, tellPi, tail, startPath, leavePath, startPlanning, sessionMetrics, runTestcheck, reworkPlan, recordMetrics, loadPlanOnly, gate, approvalDiff, adaptWork, adaptRefusal, adaptCommand, stopByHuman, settings, setLimits, setThinking, runTriage, runCommand, reopenPlanning, refreshProblems, publishFromWindow, pinCheck, nextStage, liveState, lastEvent, humanPlanChange, healthProceed, approveSplit, lessonAnswer, hashFile, evidenceText, doApprove, diffFor, changesText, autoFix, approveRefusal, approveApproach, approveAdapt, answerSignoff, addTokens, addChat, adaptVersion, acceptTestcheck, acceptFindings, tryAgent, rejectApproach, autopilot };
    // A click is answered with the newest context, not the one the window was opened with (#178), and a failure is said in
    // the window instead of ending pi.
    win.on("message", (msg: any) => handleWindowMessage(msg, tap(latestCtx) || ctx, bridge).catch((e: any) => {
      const why = String(e?.message || e).slice(0, 300); log("window-error", { type: String(msg?.type || ""), why }); const text = `factory: the window's "${msg?.type}" could not be done: ${why}`;
      try { latestCtx.ui.notify(text, "error"); } catch { /* pi's context is gone too: the window still says it */ } noticed(text, "error");
    }));
    ctx.ui.notify("factory: window opened", "info");
  }
  pi.on("session_shutdown", async () => { (globalThis as any).__piFactoryLoaded = false; savePlanRec(); tryStop("pi was closed");
    // A run never ends silently: closing pi stops it and says so in the log.
    if (running && !WORKER_FILES && !READ_ONLY) { running = false; for (const p of procs) kill(p); saveMain(); rmSync(abs("factory/.run.lock"), { force: true }); try { log("stop", { reason: "pi was closed", kind: "pi was closed", turns, tokensIn, tokensOut }); } catch { /* no folder */ } } clearInterval(winTimer); try { win?.close(); } catch { /* already closed */ } win = null; });
  const tail = (s: string, n = 40) => s.split("\n").slice(-n).join("\n");

  /** How many test checks this process is running now: their "running" state on disk is real, not left over (#112). */
  let checking = 0;
  /** The plan as it runs: plan.json with its bundles, and each step that has an approved split replaced by its stages (#199). */
  function planOnDisk(approved = readApprovals().splits): Plan | null {
    try {
      if (!existsSync(join(root, PLAN))) return null;
      const p = wholePlan(withBundles(JSON.parse(readFileSync(join(root, PLAN), "utf8")), root));
      return applySplits(p, readSplits(root), approved);
    } catch { return null; }
  }
  function loadPlan(cwd: string) {
    root = cwd;
    plan = planOnDisk();
    try { planning = existsSync(join(root, PLANNING)) ? JSON.parse(readFileSync(join(root, PLANNING), "utf8")) : null; } catch { planning = null; }
    // A test check that was running when pi ended has no process behind it now: mark it interrupted (#112).
    if (!WORKER_FILES && !READ_ONLY && !checking && clearStaleChecks(planning)) { savePlanning(); log("testcheck", { phase: "interrupted" }); }
    // A run whose pi was killed (terminal closed, crash) never logged its stop. Say so now, so no window waits for a run that is gone.
    // Not while this process runs it: a command typed during a run (a sign-off answered in the terminal, #115) is not a crash.
    if (!running && !WORKER_FILES && !READ_ONLY && plan) { try {
      const ev = readEvents(root); const names = ev.map((e) => e.event);
      if (names.lastIndexOf("run") > names.lastIndexOf("stop") && !runAlive(root)) { rmSync(join(root, "factory/.run.lock"), { force: true }); log("stop", { reason: "pi ended without stopping the run (its terminal was closed, or it crashed)", kind: "pi was closed" }); }
    } catch { /* nothing to repair */ } }
  }

  function promptsPayload(ctx: any) {
    let models: string[] = [];
    try { const scoped = (ctx.scopedModels || []).map((x: any) => x.model); const all = scoped.length ? scoped : ctx.modelRegistry.getAvailable(); models = all.map((m: any) => `${m.provider}/${m.id}`); } catch { /* no registry */ }
    const main = ctx.model?.provider && ctx.model?.id ? `${ctx.model.provider}/${ctx.model.id}` : "";
    return { list: promptList(root), tools: TOOLS, models: [...new Set(models)].sort(), agentModels: settings().models || {}, main, thinking: thinkingView() };
  }

  // ---------- metrics ----------
  let compactions = 0;
  const readSession = (file: string): any[] => { try { return readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };
  /**
   * The reference worker's session is not kept (#117): it holds the whole throwaway implementation, write by write, and the
   * sessions that plan and build the real product must never be able to read it back. Its saved log is replaced by its
   * figures (turns, tokens, cost, time, model), so Metrics counts it as before.
   */
  function forgetSession(rec: Rec) {
    if (!rec.logFile) return;
    const kept = figuresOnly(readSession(abs(rec.logFile)));
    writeFileSync(abs(rec.logFile), [{ type: "factory-note", note: "The content of this session is not kept: it built the test check's throwaway reference. These are its figures only." }, ...kept].map((e) => JSON.stringify(e)).join("\n") + "\n");
    log("session-forgotten", { session: rec.id, role: rec.role, why: "the test check's reference is thrown away" });
  }
  /** Every session of this project: the main pi sessions (planning, building, also earlier pi starts) and every worker, reviewer, fixer and check. */
  function projectEntries(ctx: any): { entries: any[]; sessions: number } {
    const out: any[] = []; let n = 0;
    const mains = new Map<string, string>(); const mainModels = new Map<string, string>();   // a session's model: a fallback for a log that does not name one on each turn (#105)
    try { for (const l of readFileSync(abs("factory/sessions.jsonl"), "utf8").split("\n").filter(Boolean)) { const x = JSON.parse(l); if (x.file && x.id) { mains.set(x.id, x.file); if (x.model) mainModels.set(x.id, x.model); } } } catch { /* none */ }
    for (const [id, file] of mains) {
      let es: any[] = [];
      if (id === session.id) { try { es = ctx.sessionManager.getEntries(); } catch { es = readSession(file); } } else es = readSession(file);
      if (es.some((e) => e.type === "message")) { n++; for (const e of es) out.push({ ...e, __s: `main:${id}`, __model: mainModels.get(id) || (id === session.id ? mainModel(ctx) : "") }); }
    }
    const byId = new Map(readRecs(root).map((r) => [r.id, r] as const)); for (const r of agents) byId.set(r.id, r);
    const dir = abs("factory/.sessions");
    for (const f of existsSync(dir) ? readdirSync(dir).filter((x) => x.endsWith(".jsonl")).sort() : []) {
      const id = f.replace(/\.jsonl$/, "").split("_").pop() || f; const r = byId.get(id);
      const label = !r ? "Other sessions" : r.role === "worker" ? `Workers: ${r.milestone}` : r.role === "reviewer" || r.role === "fixer" ? `Review and fixes: ${r.milestone}` : r.role === "checker" ? "Checker" : r.stage === "triage" ? "Checks before the build (triage, test check)" : `${r.role}: ${r.milestone || ""}`;
      const es = readSession(join(dir, f)); if (!es.some((e) => e.type === "message")) continue;
      n++; let first = true; for (const e of es) { out.push({ ...e, __s: `w:${id}`, __model: r ? modelLabel(r) : "", ...(first && e.type === "message" ? { __label: label } : {}) }); if (e.type === "message") first = false; }
    }
    return { entries: out, sessions: n };
  }
  /** Copy this project's logs into the metrics database (code only). With a reason, also record one data point for the trend. */
  // Files a commit changed, for sessions recorded before the harness wrote that list itself. Filled from git, once per commit.
  const changedByCommit = new Map<string, string[]>();
  async function fillChanged() {
    if (!G.on && !existsSync(abs(".git"))) return;
    for (const r of readRecs(root)) { if (!r.commit || r.changed || changedByCommit.has(r.commit)) continue;
      const g = await git(["show", "--name-only", "--format=", r.commit]);
      changedByCommit.set(r.commit, g.ok ? g.out.split("\n").filter((n) => n && !n.startsWith("factory/")) : []); }
  }
  /** Session id → its saved pi session log, for every session of this project. */
  function sessionLogs(): Record<string, string> {
    const out: Record<string, string> = {};
    try { for (const f of readdirSync(abs("factory/.sessions"))) if (f.endsWith(".jsonl")) out[f.replace(/\.jsonl$/, "").split("_").pop() || f] = `factory/.sessions/${f}`; } catch { /* none yet */ }
    try { for (const l of readFileSync(abs("factory/sessions.jsonl"), "utf8").split("\n").filter(Boolean)) { const x = JSON.parse(l); if (x.id && x.file) out[x.id] = x.file; } } catch { /* none yet */ }
    return out;
  }
  /** Bring the store up to date with this project's logs (code only). With a reason, also record one data point for the trend. */
  function recordMetrics(ctx: any, reason = "") {
    if (WORKER_FILES || READ_ONLY) return;   // only the main process writes the store
    savePlanRec();
    try {
      const ev = readEvents(root); if (!ev.length) return;
      const recs = [...new Map([...readRecs(root), ...agents.filter((a) => a.ended)].map((r) => [r.id, r] as const)).values()]
        .map((r) => (!r.changed && r.commit && changedByCommit.has(r.commit) ? { ...r, changed: changedByCommit.get(r.commit) } : r));
      syncDb(root, plan?.name || folderName(), recs, ev, sessionLogs());
      if (reason && plan && ctx) { const p = projectEntries(ctx); const since = Math.max(0, ev.map((e) => e.event).lastIndexOf("approved"));
        snapshotDb(root, reason, analyze(p.entries, ev, 0), { revision: ev.filter((e) => e.event === "approved").length, sessions: p.sessions,
          delivered: new Set(ev.slice(since).filter((e) => e.event === "delivered").map((e) => e.milestone)).size, milestones: plan.milestones.length }); }
    } catch { /* the store never gets in the way of a run */ }
  }
  const storeTimer = setInterval(() => { if (running) recordMetrics(lastCtx); }, 30_000); (storeTimer as any).unref?.();
  function sessionMetrics(ctx: any, scope = "project") {
    if (scope === "project") {
      const p = projectEntries(ctx); let pctNow = 0;
      try { const u = ctx.getContextUsage?.(); pctNow = u?.percent ?? 0; } catch { /* unknown */ }
      return { ...analyze(p.entries, readEvents(root), pctNow), scope, sessions: p.sessions, session: session.id, at: new Date().toISOString() };
    }
    let entries: any[] = []; let pct = 0;
    try { entries = ctx.sessionManager.getEntries().map((e: any) => ({ ...e, __model: mainModel(ctx) })); } catch { /* none */ }
    try { const u = ctx.getContextUsage?.(); pct = u?.percent ?? (u?.tokens && u?.contextWindow ? (100 * u.tokens) / u.contextWindow : 0); } catch { /* unknown */ }
    return { ...analyze(entries, readEvents(root), pct), scope, sessions: 1, session: session.id, at: new Date().toISOString() };
  }

  // ---------- chat and planning ----------
  /**
   * Code search for the session that plans a change to an existing project: the server is made ready as for a run and
   * registered in this session, so pi connects it right away. The next message to pi says so, once. A help, never a condition.
   */
  let planSearch: SearchReady | null = null; let planSearchTold = true;
  async function readyPlanSearch() {
    let projectServers: Record<string, any> | null = null; try { projectServers = mcpServers(root); } catch { /* the plan check says it */ }
    const cs = await prepareSearch(root, runProgram, { plan, projectServers, env: process.env });
    try { if (planSearch) pi.unregisterMcpServer?.(SEARCH_SERVER); } catch { /* it was not connected */ }
    planSearch = null;
    if (cs.ok) { try { pi.registerMcpServer(SEARCH_SERVER, cs.ready.server); planSearch = cs.ready; planSearchTold = false; } catch (e: any) { log("code-search", { on: false, for: "planning", why: String(e?.message || e).slice(0, 200), summary: "no code search while planning: pi did not take the server" }); return; } }
    log("code-search", cs.ok ? { on: true, for: "planning", via: cs.ready.launch.via, version: cs.ready.launch.version, fetched: cs.ready.fetched, summary: `Semble ${cs.ready.launch.version} for the session that plans the change` }
      : { on: false, for: "planning", why: cs.why, summary: `no code search while planning: ${cs.why}` });
  }
  function say(text: string, ctx: any) {
    if (!text.trim()) return;
    if (planSearch && !planSearchTold && planning?.active && planning.mode === "change") { text += planningLine(planSearch); planSearchTold = true; }
    turnPending = true;   // autopilot waits for the turn this message starts (#190)
    if (ctx.isIdle?.() === false) pi.sendUserMessage(text, { deliverAs: "steer" }); else pi.sendUserMessage(text);
  }
  /** What the person writes in the window: the answer to the question that waits, else a message to pi. `quiet`: not an answer of their own. */
  function tellPi(text: string, ctx: any, quiet = false) {
    if (planning?.autoFix) { planning.autoFix = undefined; savePlanning(); }
    if (pending) { const p = pending; pending = null; if (quiet) uncounted = p.id; addChat("user", text); p.resolve(text); } else say(text, ctx);
  }
  const savePlanning = () => { mkdirSync(abs("factory"), { recursive: true }); writeFileSync(abs(PLANNING), JSON.stringify(planning, null, 1) + "\n"); pushState(); };
  const shell: Parameters<typeof checkStage>[2] = async (cmd, cwd, timeoutMs) => {
    // A check that runs the project's suite can take many minutes (#233): the log says what runs, and that it still does.
    const r = await withBeat<any>({ what: planning?.active ? `a check of the planning stage ${planning.stage}` : "a check", cmd, limitMs: timeoutMs }, { log }, () => pi.exec("bash", ["-c", cmd], { cwd, timeout: timeoutMs }));
    return { code: r.code, out: `${r.stdout || ""}${r.stderr || ""}` };
  };
  /**
   * Whether what is declared for download can be fetched (#125), found while the plan is still being written and not first at
   * the test check or at Run. Each file is fetched once into a folder outside the project, which is removed again: the project
   * gets nothing, and factory/downloads.json is not written. The answer is kept for the list as it is (and what was recorded
   * for it), so a check of the same list fetches nothing; `again` (the person's "Check again") tries a list that failed once more.
   */
  let fetchTried: { key: string; failed: boolean; why: Promise<string> } | null = null;
  async function downloadProblems(again: boolean): Promise<string[]> {
    const list = declaredDownloads(plan, root);
    if (!list.length || downloadFaults(plan).length || draftFaults(root).length) return [];   // a list that is not valid is a problem already
    const known = readRecords(root).filter((k) => list.some((d) => d.to === k.to));
    const key = JSON.stringify([root, list, known]);
    if (!fetchTried || fetchTried.key !== key || (again && fetchTried.failed)) {
      const t: NonNullable<typeof fetchTried> = { key, failed: false, why: Promise.resolve("") };
      t.why = (async () => {
        const tmp = mkdtempSync(join(tmpdir(), "pf-downloads-"));
        try {
          const r = await fetchDownloads(tmp, list, known, { fetch: (url, init) => fetch(url, init) });
          if (r.ok) { log("downloads-checked", { downloads: list.length, summary: `${list.map((d) => d.to).join(", ")}: fetched as a check, nothing was put into the project` }); return ""; }
          t.failed = true; log("download-failed", { why: r.why.slice(0, 600), during: "planning" }); return r.why;
        } finally { rmSync(tmp, { recursive: true, force: true }); }
      })();
      fetchTried = t;
    }
    const why = await fetchTried.why;
    return why ? [`A declared download cannot be fetched: ${why} Correct its "url" or "unpack" in ${existsSync(abs(DRAFT_DOWNLOADS)) ? DRAFT_DOWNLOADS : PLAN} (the list of downloads). If the address is right and the network was not, Check again tries once more`] : [];
  }
  async function refreshProblems(again = false) {
    if (!planning) return;
    const p = planning; const stage = p.stage;
    // A download that cannot be fetched is a problem of the stage that is open, in every stage that is checked by its files.
    const withDownloads = async () => { loadPlanOnly(); const dl = await downloadProblems(again); if (planning && planning.stage === stage) planning.problems = [...planning.problems.filter((x) => !dl.includes(x)), ...dl]; savePlanning(); };   // two checks at once say it once
    // A rework repairs an approved plan: it is checked as a whole and goes straight back to approval, no planning stage is repeated.
    if (planning.rework && planning.stage !== "approve") { planning.problems = [...await checkStage(root, "contract", shell), ...await checkStage(root, "plan", shell)]; return withDownloads(); }
    const found = planning.stage === "testcheck"
      ? (planning.testcheck?.ok || planning.testcheck?.accepted ? [] : [planning.testcheck ? "The test check did not pass (see its result)" : "The tests have not been checked yet"])
      : planning.stage === "approve" ? [] : [...ranProblems(), ...await checkStage(root, planning.stage as StageId, shell)];
    // On autopilot nobody confirms what was written from the request, so it quotes the request (#244): each requirement of a
    // contract or a light plan, and the bug of a fix.
    if (autopilot.on() && planning.idea && existsSync(abs("factory/CONTRACT.md"))) {
      const c = readFileSync(abs("factory/CONTRACT.md"), "utf8"); const request = fullRequest(planning.idea, root);
      // A light plan adds a `## Change:` section to a contract that exists: only its own requirements are new.
      const at = stage === "light" ? c.lastIndexOf("\n## Change:") : -1;
      if (stage === "fix") found.push(...fixSourceFaults(c, request));
      else if (stage === "contract" || stage === "light") found.push(...requirementSourceFaults(at < 0 ? c : c.slice(at), request));
    }
    // A task that is more than its path (#241): nothing is sent back to pi for it. The person is told once; autopilot takes the bigger path.
    const leave = leavesIn(found) ? leaveOf(root, flowNow()?.limits) : null; const leaves = leave?.text;
    if (planning.stage === stage && leaves !== planning.leaves) {
      planning.leaves = leaves; planning.leave = leave || undefined;
      if (leave) {
        const to = pathsAbove(pathFlows(), flowNow()!, await folderNow(), leave);
        log("path-exit", { from: profileNow(), kind: leave.kind, why: leave.text, to });
        if (!autopilot.on()) { try { (lastCtx || tap(latestCtx))?.ui.notify(`factory: ${LEAVES[profileNow() === "fix" ? "fix" : "light"].toLowerCase()}${leave.text}. ${to.length > 1 ? `Take the ${to[0]} path with /factory bigger, or the full path with /factory full` : "Take the full path with /factory full"}, or change the note.`, "warning"); } catch { /* no terminal */ } }
      }
    }
    // The checks take time. What they found belongs to the stage they looked at, and to no stage opened meanwhile.
    if (!planning || planning.stage !== stage) return;
    planning.problems = found;
    // The test check fetches for its reference itself, and at the approval nothing is checked any more.
    if (stage !== "testcheck" && stage !== "approve") return withDownloads();
    loadPlanOnly(); savePlanning();
  }
  /** A command or agent stage of the flow is not done before what it runs has finished, and passed. */
  function ranProblems(): string[] {
    const st = projectFlow(root, planning!.mode || "new").stages.find((x) => x.id === planning!.stage);
    if (!st || st.id === "testcheck" || !(st.kind === "agent" || (st.kind === "command" && st.run))) return [];
    const r = planning!.ran?.stage === st.id ? planning!.ran : undefined;
    return !r ? [`${st.title} has not run yet`] : r.state === "running" ? [`${st.title} is still running`] : r.why ? [`${st.title}: ${r.why} (see factory/evidence/planning/${st.id}.txt)`] : [];
  }
  const loadPlanOnly = () => { plan = planOnDisk(); };
  /**
   * Start planning. In an existing project (a git root with commits and files of its own) planning is a change and starts with Discovery,
   * unless the human chose a new product. A change never starts on a dirty tree: the human's uncommitted work is theirs.
   */
  /** The last flow the factory refused when planning was to start, for the window (#48). Cleared when planning starts. */
  let flowRefused: { flow: string; faults: ReturnType<typeof refusalView> } | null = null;
  /** The flow as the window shows it (#48): the one planning uses, or the one it would start with. */
  function windowFlow() {
    try {
      const f = existsSync(abs(RESOLVED)) ? projectFlow(root, modeNow()) : startFlow(root, modeNow()).flow;
      return flowView(layersFor(root, f), flowWhere(f));
    } catch { return null; }   // a flow file that cannot be read: the Start tab says so when planning is started
  }
  /** Where the window finds a flow's prompts and check texts: the project's own copy, or a pack's of the flow's chain (#51). */
  function flowWhere(f: Flow) {
    return { projectPrompt: (file: string) => existsSync(abs(`factory/stages/${file}`)), about: (c: string) => CHECKS[c]?.about || "",
      packPrompt: (file: string) => { const p = packPrompt(root, file, f.chain); return p ? rel(p) : ""; } };
  }
  /** Why the project's flow may not run (#46): each fault names the rule it would break. */
  const skillFile = (p: string) => abs(p.endsWith(".md") ? p : join(p, "SKILL.md"));
  const flowRefusal = (flow: Flow) => validateFlow(flow, Object.keys(CHECKS), (f) => existsSync(promptPath(f, root, flow.chain)), (p) => existsSync(skillFile(p)));
  /** An ask stage's skills, added to its prompt (#47). */
  const skillText = (st: FlowStage) => (st.skills || []).map((p) => `\n\n--- Skill: ${p}\n${readFileSync(skillFile(p), "utf8").trim()}`).join("");
  /**
   * Start a stage of the flow (#47). An ask stage sends its prompt to this session. A command stage runs its command, an
   * agent stage its own session; either way the stage's checks then decide, as for any stage. testcheck and human stages wait for the human.
   */
  async function enterStage(st: FlowStage, ctx: any, given: Record<string, string>) {
    if (!planning) return;
    // Every stage can name the bundles: the interview offers one before it asks about folders and tools (#187).
    const vars = { bundles: catalogText(root), ...given };
    if (st.kind === "command" && st.run) {
      planning.ran = { stage: st.id, state: "running" }; savePlanning(); log("flow-stage", { stage: st.id, kind: "command", phase: "start" });
      const no = await runHooks([{ run: st.run }], root, { FACTORY_STAGE: st.id, FACTORY_IDEA: planning.idea }, abs(`factory/evidence/planning/${st.id}.txt`));
      if (!planning?.active || planning.stage !== st.id) return;
      planning.ran = { stage: st.id, state: "done", why: no }; log("flow-stage", { stage: st.id, kind: "command", ok: !no, why: no || undefined });
      // A converter that wrote plan.json wrote only its own keys: the starter's are added now, not only on entering Plan (#86).
      if (existsSync(abs(PLAN))) installStarter();
      return refreshProblems();
    }
    if (st.kind === "agent" && st.id !== "testcheck") {
      planning.ran = { stage: st.id, state: "running" }; savePlanning(); log("flow-stage", { stage: st.id, kind: "agent", phase: "start" });
      modelArg = ctx.model?.provider && ctx.model?.id ? `${ctx.model.provider}/${ctx.model.id}` : modelArg;
      // R6 (bug #59): no worktree here, so the project is copied aside and whatever the session changed outside its
      // produces is put back afterwards, however it was written.
      const snap = guardTree(root);
      const r = await runPi(flowBrief(stagePrompt(st.prompt, vars, root), projectFlow(root, planning.mode || "new"), st.id), st.produces ? { PI_FACTORY_WORKER_FILES: JSON.stringify([st.produces]) } : {}, `flow ${st.id}`, 20, root, { role: "worker", stage: st.id, skills: st.skills });
      const back = restoreOutside(root, snap, st.produces ? [st.produces] : []);
      if (back.length) log("off-plan-reverted", { stage: st.id, paths: back });
      if (!planning?.active || planning.stage !== st.id) return;
      const why = r.why;   // a stage's agent that was stopped, killed or timed out did not do the stage (#122)
      planning.ran = { stage: st.id, state: "done", why }; log("flow-stage", { stage: st.id, kind: "agent", ok: !why, why: why || undefined });
      return refreshProblems();
    }
    const known = [st.id === "plan" ? plannerExperience() : "", st.kind === "ask" && st.prompt ? mainLessons() : ""].filter(Boolean).join("\n\n");   // #200: the planner sizes steps by what this model managed before; the main session gets its own lessons
    if (st.kind === "ask" && st.prompt) say(flowBrief(stagePrompt(st.prompt, vars, root), projectFlow(root, planning.mode || "new"), st.id) + skillText(st) + (known ? `\n\n${known}` : "") + (planning.tried ? `\n\n## An earlier attempt\n${planning.tried}` : "") + unattendedNote(st.id), ctx);
    const hint = stageHint(st, planning.mode || "new"); if (hint) ctx.ui.notify(hint, "info");
  }
  /**
   * AI adapt (#50): a model reads a framework and the person's way of working and writes a flow pack; code checks the
   * mapping and the pack, a person approves, and the pack is pinned in tools/flow/<id>/. See adapt.ts.
   */
  let adapting = false; let adaptSince = 0;
  /** The model sessions of this run of adapt (#109), oldest first: the window shows the one that runs with what it is doing. */
  const adaptSessions = () => {
    const s = readAdapt(root); if (!s) return [];
    const since = Date.parse(s.started || "") || 0; const live = agents.filter((a) => !a.ended);
    return [...readRecs(root).filter((r) => !live.some((a) => a.id === r.id)), ...live].filter((r) => /^adapt-/.test(r.stage) && r.started >= since).slice(-8)
      .map((r) => ({ id: r.id, label: r.label, model: r.model, started: r.started, ended: r.ended, turns: r.turns, tokensOut: r.tokensOut, now: r.now, verdict: r.verdict, saved: !!r.logFile, ...(r.ended ? {} : { lines: r.lines, stream: r.stream }) }));
  };
  const adaptDeps = (ctx: any): AdaptDeps => ({
    agent: async (prompt, o) => {
      modelArg = ctx.model?.provider && ctx.model?.id ? `${ctx.model.provider}/${ctx.model.id}` : modelArg;
      // Whatever a session writes outside what it may is put back, however it was written (R6, as for agent stages).
      const snap = guardTree(root);
      const r = await runPi(prompt, { PI_FACTORY_FETCH_HOSTS: JSON.stringify(o.hosts), ...(o.files ? { PI_FACTORY_WORKER_FILES: JSON.stringify(o.files) } : { PI_FACTORY_READONLY: "1" }) },
        o.label, 20, root, { role: o.files ? "worker" : "explorer", stage: o.label });
      const back = restoreOutside(root, snap, o.files || []);
      if (back.length) log("off-plan-reverted", { stage: o.label, paths: back });
      return { code: r.code, text: r.text, ...(r.end === "model-error" ? { why: r.why } : {}) };
    },
    prompt: (file, vars) => stagePrompt(file, vars, root),
    fetchText: (url) => fetchPage(url),
    exec: shell, log: (e, d) => log(e, d), saved: () => pushState(),
  });
  const adaptSummary = (s: AdaptState) => {
    const read = sourcesRead(s);
    if (s.step === "pinned") return `factory: ${refOf(s)} is pinned in ${INSTALLED_FLOWS}/${s.id}/. Plan with it: /factory new --flow ${refOf(s)} <idea>, or "extends": "${refOf(s)}" in ${PROJECT_FLOW}. For your other projects, publish it once: /factory adapt publish <git repository or folder>${read && `\n${read.trimEnd()}`}`;
    if (s.step === "approve") return `factory: the pack ${refOf(s)} passed the engine's checks and its self-test. ${read}It changes from standard:\n- ${(s.changes || []).join("\n- ") || "nothing"}\nSee factory/adapt/MAPPING.md, then approve it with /factory adapt approve${s.replaces && installedPack(root, s.id) ? `. Until then ${INSTALLED_FLOWS}/${s.id}/ stays at ${s.replaces}` : ""}`;
    if (s.step === "questions") return `factory: adapt has ${s.questions!.length === 1 ? "a question" : `${s.questions!.length} questions`} for you before the mapping is final:\n${questionsText(s.questions!)}${read}Answer each one: /factory adapt answer <question> <the number of an answer, or your own words>. Then /factory adapt next. Or /factory adapt skip, and the recommendations are used. In the window the questions are on the Start tab.`;
    if (!s.faults.length) return `factory: adapt was cut off at ${s.step}. ${read}Go on with /factory adapt next`;
    // A model call that failed (#119) is not a fault of the mapping or the draft: there is nothing to fix in them.
    if (/^the model did not answer/.test(s.faults[0])) return `factory: adapt stopped at ${s.step}: ${s.faults[0]}. Nothing is wrong with what was written so far. ${read}Go on with /factory adapt next when the model answers`;
    // A source that could not be read (#109): nothing was written yet, so there is no draft to fix. The faults name the source.
    if (s.step === "sources" || (s.step === "read" && !s.round)) return `factory: adapt could not read every source, so no model was called:\n- ${s.faults.join("\n- ")}\n${read}Name sources that can be read and start again: /factory adapt ${s.id} <link or file> [more…]. In the window: "Edit the sources".`;
    return `factory: adapt stopped at ${s.step}${s.round ? ` (round ${s.round})` : ""}:\n- ${s.faults.join("\n- ")}\n${read}Fix it (${s.step === "mapping" ? "factory/adapt/MAPPING.md" : `factory/adapt/pack/${s.id}/`}) and run /factory adapt next, or start again`;
  };
  /** Why adapt cannot work now, or "". */
  const adaptRefusal = () => holdsSelf(root, SELF) ? SELF_REFUSAL : adapting ? "factory: adapt is already running" : running || planning?.active ? "factory: finish or stop the current run or planning first" : "";
  /** One piece of adapt's work, from the terminal or the window: the window follows it, and its end is said in the terminal. */
  async function adaptWork(ctx: any, work: (d: AdaptDeps) => Promise<AdaptState | { error: string }>) {
    adapting = true; adaptSince = Date.now(); pushState();
    try {
      const s = await work(adaptDeps(ctx));
      if ("error" in s) return ctx.ui.notify(`factory: ${s.error}`, "warning");
      ctx.ui.notify(adaptSummary(s), s.step === "approve" ? "info" : "warning");
    } finally { adapting = false; pushState(); }
  }
  /**
   * The version a new run writes. An id that exists gets its next version (#110): the pinned copy is never written over
   * without a word. Returns why not, when the version the person asked for exists already.
   */
  function adaptVersion(ctx: any, id: string, asked?: string): { version: string; replaces?: string } | { error: string } {
    const known = knownPack(id); const v = nextVersion(known?.version || null, asked);
    if ("error" in v) return v;
    if (known) ctx.ui.notify(`factory: ${id} ${known.version} exists already (${known.where}), so this run writes version ${v.version}. ${known.pinned ? `${INSTALLED_FLOWS}/${id}/ stays as it is until you approve the new version` : `To use ${known.version} here, install it instead: /factory new --flow ${id}@${known.version} <idea>`}`, "info");
    return { version: v.version, replaces: known?.version };
  }
  async function adaptCommand(rest: string, ctx: any) {
    if (holdsSelf(root, SELF)) return ctx.ui.notify(SELF_REFUSAL, "error");
    const s0 = readAdapt(root);
    if (!rest || rest === "status") return ctx.ui.notify(s0 ? adaptSummary(s0) : "factory: no adapt yet. /factory adapt <pack id> <link or file> [more…]", "info");
    if (rest === "approve") {
      const no = pinCheck(); if (no) return ctx.ui.notify(`factory: ${no}`, "error");
      if (!ctx.hasUI) return ctx.ui.notify("factory: a pack is approved by a person at the keyboard (interactive pi, or the window)", "error");
      const v = adaptView(root)!;
      const ok = await ctx.ui.confirm(`Pin ${v.ref} in ${INSTALLED_FLOWS}/${v.id}/?`, [`Changes from standard:`, ...(v.changes || []).map((c) => `- ${c}`), `Refused:`, ...v.refused.map((r) => `- ${r.step} (${r.rule}) instead: ${r.instead}`)].join("\n"));
      if (!ok) return ctx.ui.notify("factory: not approved", "warning");
      return approveAdapt(ctx);
    }
    if (/^publish(\s|$)/.test(rest)) return publishCommand(rest.slice(7), ctx);
    const no = adaptRefusal(); if (no) return ctx.ui.notify(no, "warning");
    const [verb, n, ...words] = rest.split(/\s+/);
    if (verb === "answer") {
      // The person's answer to one question of the read session (#109). Only the harness writes it down.
      const s = answerAdapt(root, Number(n), words.join(" ")); pushState();
      if ("error" in s) return ctx.ui.notify(`factory: ${s.error}`, "warning");
      const open = s.questions!.filter((q) => q.answer === undefined).length;
      return ctx.ui.notify(`factory: question ${n} is answered: ${s.questions![Number(n) - 1].answer}. ${open ? `${open} more to answer` : "Every question has an answer: go on with /factory adapt next"}`, "info");
    }
    if (rest === "next" || rest === "skip") {
      const skipped = rest === "skip" ? skipQuestions(root) : null;
      if (skipped && "error" in skipped) return ctx.ui.notify(`factory: ${skipped.error}`, "warning");
      return adaptWork(ctx, (d) => continueAdapt(root, d));
    }
    const a = parseAdapt(rest); const v = "error" in a ? a : adaptVersion(ctx, a.id, a.version);
    if ("error" in a || "error" in v) return ctx.ui.notify(`factory: ${(v as { error: string }).error}`, "warning");
    return adaptWork(ctx, (d) => runAdapt(root, a.id, a.links, d, v.version, v.replaces));
  }
  const pinCheck = () => { const s = readAdapt(root); return !s || s.step !== "approve" ? "there is no adapted pack waiting for approval" : adapting ? "adapt is still running" : ""; };
  function approveAdapt(ctx: any) {
    const no = pinAdapted(root);
    if (no) return ctx.ui.notify(`factory: ${no}`, "error");
    const s = readAdapt(root)!; log("adapt-pinned", { pack: refOf(s), sha256: s.sha256 }); pushState();
    return ctx.ui.notify(adaptSummary(s), "info");
  }
  /** The sources this project and the person's settings name, by id; the project's own win (#110). */
  const sourcesHere = (planned: any = {}) => { let own: any = null; try { own = projectRaw(root); } catch { /* unreadable: no sources from it */ } return knownSources(readUserConfig().flowSources, planned.flowSources, own?.flowSources); };
  /** The highest version of a pack that is known without fetching: the one pinned here, or the one a source's tag names. */
  function knownPack(id: string): { version: string; where: string; pinned: boolean } | null {
    const here = installedPack(root, id)?.m.version; const src = sourcesHere()[id]; const there = src ? sourceVersion(src, id) : null;
    if (here && !(there && newerThan(there, here))) return { version: here, where: `pinned in ${INSTALLED_FLOWS}/${id}/`, pinned: true };
    return there ? { version: there, where: `published: ${src}`, pinned: !!here } : null;
  }
  /** The pack `/factory adapt publish` means: the one named with --pack, else the only pack in tools/flow/ that adapt wrote. */
  function publishArgs(args: string): { error: string } | { id: string; target: string; push: boolean } {
    const words = args.split(/\s+/).filter(Boolean); const at = words.indexOf("--pack"); const named = at < 0 ? "" : words.splice(at, 2)[1] || "";
    const push = words.includes("--push"); const target = words.find((w) => w !== "--push");
    if (!target || (at >= 0 && !named)) return { error: "use /factory adapt publish <git repository or folder> [--push] [--pack <id>], for example /factory adapt publish github.com/acme/factory-packs --push" };
    const ids = named ? [named] : adaptedPacks(root);
    if (ids.length !== 1) return { error: ids.length ? `this project holds ${ids.length} adapted packs (${ids.join(", ")}). Say which: /factory adapt publish ${target} --pack <id>` : `no adapted pack is pinned in ${INSTALLED_FLOWS}/ yet. Approve one first: /factory adapt approve` };
    return { id: ids[0], target, push };
  }
  /** Does the publishing a person agreed to, says what happened, and gives the lines the other projects need. */
  function doPublish(p: Exclude<ReturnType<typeof publishPlan>, { error: string }>, push: boolean): { ok: boolean; text: string; source?: string } {
    const r = publish(root, p, push);
    if (r.faults.length) return { ok: false, text: `factory: not published:\n- ${r.faults.join("\n- ")}` };
    log(p.kind === "remote" && !r.pushed ? "pack-publish-rehearsed" : "pack-published", { pack: `${p.id}@${p.version}`, tag: p.tag, target: p.target, commit: r.commit, pushed: !!r.pushed });
    return { ok: true, text: publishedText(p, r), ...(r.pushed || p.kind === "folder" ? { source: `git:${r.where}#${p.tag}` } : {}) };
  }
  /**
   * `/factory adapt publish <git repository or folder> [--push]` (#110): the pinned pack goes into a packs repository,
   * committed and tagged <id>-v<version>. What it will do is shown first. Anything that writes outside this project (a
   * commit in a folder, a push) needs a person at the keyboard who says yes; without --push a repository address is only rehearsed.
   */
  async function publishCommand(args: string, ctx: any) {
    const a = publishArgs(args); if ("error" in a) return ctx.ui.notify(`factory: ${a.error}`, "warning");
    const p = publishPlan(root, a.id, a.target); if ("error" in p) return ctx.ui.notify(`factory: ${p.error}`, "error");
    const preview = publishPreview(p, a.push);
    if (a.push || p.kind === "folder") {
      if (!ctx.hasUI) return ctx.ui.notify(`${preview}\nfactory: nothing was done. This writes outside the project, so a person starts it at the keyboard (interactive pi, or the window)`, "error");
      if (!(await ctx.ui.confirm(`Publish ${p.id} ${p.version}${a.push ? " and push it" : ""}?`, preview))) return ctx.ui.notify("factory: not published", "warning");
    } else ctx.ui.notify(preview, "info");
    const done = doPublish(p, a.push); ctx.ui.notify(done.text, done.ok ? "info" : "error");
    // The person who published can plan with it in every folder at once: offered, never done unasked.
    const u = readUserConfig();
    if (done.source && ctx.hasUI && u.flowSources[p.id] !== done.source && await ctx.ui.confirm(`Add ${p.id} to your settings?`, `${u.file} gets "${p.id}": "${done.source}", so /factory new --flow ${p.id}@${p.version} <idea> works in every folder on this machine.`)) {
      const added = addUserSource(p.id, done.source, root);
      ctx.ui.notify("error" in added ? `factory: ${added.error}` : `factory: ${u.file} now names ${p.id}: ${added.source}`, "error" in added ? "error" : "info");
    }
  }
  /**
   * The window's Publish (#110), in the terminal's own steps (#115). "Publish…" shows the list the terminal shows without
   * --push, and does nothing. For a repository address the person can then rehearse (clone, commit and tag in a scratch
   * folder; nothing is pushed), and the Push button, which names what it pushes, stays until it is pressed.
   */
  async function publishFromWindow(target: string, go: boolean, push: boolean, ctx: any): Promise<{ target: string; text: string; ok: boolean; kind?: string; tag?: string; pack?: string; rehearsed?: boolean; done?: boolean }> {
    const a = publishArgs(target); if ("error" in a) return { target, ok: false, text: a.error };
    const p = publishPlan(root, a.id, a.target); if ("error" in p) return { target, ok: false, text: p.error };
    const head = { target, kind: p.kind, tag: p.tag, pack: `${p.id} ${p.version}` };
    if (!go) return { ...head, ok: true, text: publishPreview(p, false) };
    const done = doPublish(p, push); ctx.ui.notify(done.text, done.ok ? "info" : "error"); pushState();
    const text = done.text.replace(/^factory: /, "");
    if (done.ok && p.kind === "remote" && !push) return { ...head, ok: true, rehearsed: true, text: text.replace(/ Publish it with: \/factory adapt publish .* --push$/m, " Publish it with the Push button below.") };
    return { target, ok: done.ok, done: true, text };
  }
  /**
   * `/factory flow sources | add <id> <git:…#tag> | default <id@version>|none` (#110): where flow packs come from for every
   * project of this person, and the flow a new project starts with. The file is written by the harness, and only when a
   * person asks at the keyboard.
   */
  function flowSettings(rest: string, ctx: any) {
    const [sub, a, b] = rest.split(/\s+/); const u = readUserConfig();
    if (sub === "sources") { let own: any = null; try { own = projectRaw(root); } catch { /* unreadable: shown as none */ } return ctx.ui.notify(sourcesText(own?.flowSources || {}, u), u.faults.length ? "warning" : "info"); }
    if (!ctx.hasUI) return ctx.ui.notify(`factory: ${u.file} is changed by a person at the keyboard (interactive pi)`, "error");
    if (sub === "add") {
      if (!a || !b) return ctx.ui.notify("factory: use /factory flow add <id> git:<repo>#<tag>, for example /factory flow add acme git:github.com/acme/factory-packs#acme-v1.0.0", "warning");
      const r = addUserSource(a, b, root);
      if ("error" in r) return ctx.ui.notify(`factory: not added: ${r.error}`, "error");
      const v = sourceVersion(r.source, a);
      return ctx.ui.notify(`factory: ${u.file} now names ${a}: ${r.source}${r.replaced ? ` (it replaces ${r.replaced})` : ""}. In any folder: /factory new --flow ${a}@${v || "<version>"} <idea>${v ? `. To start every new project with it: /factory flow default ${a}@${v}` : ""}`, "info");
    }
    if (!a) return ctx.ui.notify("factory: use /factory flow default <id@version>, or /factory flow default none", "warning");
    const no = setUserDefault(a);
    if (no) return ctx.ui.notify(`factory: not changed: ${no}`, "error");
    return ctx.ui.notify(a === "none" ? `factory: no default flow any more (${u.file}). A project starts on the flow pi-factory ships` : `factory: new projects now start with ${a} (${u.file}), unless the project or you name another flow`, "info");
  }
  let installedNow: string[] = [];
  /** The person chose the standard flow for this project although it holds flows of its own (#111): kept in factory/settings.json. */
  const standardChosen = () => settings().flow === "standard";
  /**
   * The flow the person named is kept for the project (#111), so the next idea does not ask again: a flow of its own as
   * "extends" in factory/flow.json, the standard flow as "flow": "standard" in factory/settings.json (which keeps a later
   * change on the change flow). Only a project without factory/flow.json: a flow file a person wrote is never replaced.
   */
  function rememberFlow(named: string, asked: boolean, ctx: any) {
    if (existsSync(abs(PROJECT_FLOW))) return;
    const st = settings(); const standard = Object.values(MODE_FLOWS).includes(named);
    if (standard && !asked) return;
    mkdirSync(abs("factory"), { recursive: true });
    if (standard) st.flow = "standard"; else { delete st.flow; writeFileSync(abs(PROJECT_FLOW), JSON.stringify({ extends: named }, null, 1) + "\n"); }
    if (standard || existsSync(abs(SETTINGS))) writeFileSync(abs(SETTINGS), JSON.stringify(st, null, 1) + "\n");
    log("flow-remembered", { flow: standard ? "standard" : named });
    ctx.ui.notify(standard ? `factory: this project now plans with the standard flow (${SETTINGS} says "flow": "standard"), so the next idea does not ask. Remove that line to choose again`
      : `factory: ${named} is now this project's flow (${PROJECT_FLOW} says "extends": "${named}"), so the next idea does not ask. Delete that file to choose again`, "info");
  }
  /**
   * The starter's linter that an earlier attempt installed here and git does not track (#241): it is the harness's own file,
   * byte for byte, so it is taken away before a change or a fix asks for a clean tree, and installed again with the starter.
   */
  function dropStarterLint() {
    const f = abs("tools/lint.mjs"); if (!existsSync(f)) return;
    if (spawnSync("git", ["ls-files", "--error-unmatch", "--", "tools/lint.mjs"], { cwd: root, stdio: "ignore" }).status === 0) return;
    if (readFileSync(f, "utf8") !== readFileSync(join(BUILTIN, BASE, "lint.mjs"), "utf8")) return;
    rmSync(f, { force: true }); try { rmdirSync(abs("tools")); } catch { /* the folder holds more */ }
  }
  /**
   * What every start of planning refuses first, whatever the path (#269): the factory's own repository, an empty request, a
   * run in progress, and for a change (the full change path, or a shorter path of that mode) a folder that is not an
   * existing project or has uncommitted work. Returns what the folder is and the planning mode, or null when it said why not.
   */
  async function mayStart(idea: string, ctx: any, path?: Flow, chosen?: Mode): Promise<{ repo: Repo; mode?: Mode } | null> {
    const no = (text: string, level = "warning") => { ctx.ui.notify(text, level); return null; };
    if (holdsSelf(root, SELF)) return no(SELF_REFUSAL, "error");
    if (!idea.trim()) return no(path ? `factory: say what to do, e.g. /factory ${path.id} <the request>` : "factory: describe what to build, e.g. /factory new a 3D Rubik's cube with shuffle and solve");
    if (running) return no("factory: a run is active");
    if (path ? path.mode === "change" : chosen !== "new") dropStarterLint();
    const repo = await refreshRepo(); const mode: Mode | undefined = path ? path.mode : chosen || (repo.existing ? "change" : "new");
    if (mode === "change" && !repo.existing) return no(path ? `factory: the ${path.id} path is for an existing project, and this folder is not one the factory can change (${repo.reason}). Use /factory new instead` : `factory: this folder is not an existing project the factory can change (${repo.reason}). Use New product instead`);
    if (mode === "change" && repo.dirty.length) { log("dirty", { files: repo.dirty.slice(0, 50) }); return no(`factory: cannot start a ${path?.id || "change"} on a dirty working tree. Commit or stash these first, the factory never commits them: ${repo.dirty.slice(0, 12).join(", ")}${repo.dirty.length > 12 ? ` and ${repo.dirty.length - 12} more` : ""}`, "error"); }
    return { repo, mode };
  }
  /** Moves files of an earlier planning to factory/.archive/<time>/ (nothing is deleted). Returns the folder, or "" when none of them was there. */
  function archive(files: string[]): string {
    const dest = `factory/.archive/${new Date().toISOString().replace(/[:.]/g, "-")}`; const there = [...new Set(files)].filter((f) => existsSync(abs(f)));
    for (const f of there) { mkdirSync(abs(dest), { recursive: true }); renameSync(abs(f), abs(join(dest, f.split("/").pop()!))); }
    return there.length ? dest : "";
  }
  /**
   * Planning begins on a flow that is resolved and allowed (#269): the flow is written down, the first stage opens, and its
   * prompt goes out. The same for every path; `more` is what the path adds to the log, `named` the flow the plan will name.
   */
  async function begin(ctx: any, o: { idea: string; mode?: Mode; flow: Flow; named?: string; auto: boolean; vars: Record<string, string>; more?: Record<string, unknown> }) {
    mkdirSync(abs("factory/draft"), { recursive: true }); writeFileSync(abs(RESOLVED), JSON.stringify(o.flow, null, 1) + "\n");
    const first = o.flow.stages[0]; const short = profileOf(o.flow) !== "full";
    planning = { active: true, idea: o.idea.trim(), ...(o.mode ? { mode: o.mode } : {}), ...(o.named ? { flow: o.named } : {}), stage: first.id, problems: [`the ${first.id} has not finished yet`], ...(carried ? { tried: carried } : {}) }; carried = "";
    // A shorter path has no plan stage to install the starter at: it is there from the start, with the path's own numbers (attempts, budget, cap).
    if (short) {
      installStarter(); const l = o.flow.limits || {}; const pj = JSON.parse(readFileSync(abs(PLAN), "utf8"));
      Object.assign(pj, { ...(l.attempts ? { maxAttempts: l.attempts } : {}), ...(l.checker === undefined ? {} : { checker: l.checker }), ...(l.budget ? { budget: l.budget } : {}), ...(l.runTokens ? { cap: { runTokens: l.runTokens } } : {}) });
      writeFileSync(abs(PLAN), JSON.stringify(pj, null, 2) + "\n"); loadPlanOnly(); triage = null;
    }
    savePlanning(); noteSession(ctx, short ? o.flow.id : "planning"); log("planning", { stage: first.id, ...(o.mode ? { mode: o.mode } : {}), ...(o.named ? { flow: o.named } : {}), session: session.id, ...o.more });
    if (autopilotWanted(o.auto) && !autopilot.on()) autopilot.start(ctx, o.auto ? "--autopilot" : "settings");   // a task that changes its path keeps its autopilot and its counts (#242)
    if (o.mode === "change") await readyPlanSearch();
    await enterStage(first, ctx, { idea: planning.idea, ...o.vars });
    if (autopilot.on()) autopilot.poke(ctx, 50);   // a first stage that sends pi nothing (a command or agent stage) is looked at now
  }
  async function startPlanning(idea: string, ctx: any, chosen?: Mode, flowRef?: string, auto = false) {
    const ok = await mayStart(idea, ctx, undefined, chosen); if (!ok) return;
    const { repo } = ok; const mode = ok.mode!;
    // Packs in the flow's chain are copied into tools/flow/ first, from pi-factory or their git source (#51).
    let own: any = null; try { own = projectRaw(root); } catch { /* unreadable: startFlow says so */ }
    const planned: any = (() => { try { return JSON.parse(readFileSync(abs(PLAN), "utf8")); } catch { return {}; } })();
    // The person's settings (#110): where packs come from for every project, and the flow a new project starts with.
    const user = readUserConfig();
    if (user.faults.length) ctx.ui.notify(`factory: your settings have ${user.faults.length === 1 ? "a fault" : "faults"}; what can be read is used:\n- ${user.faults.join("\n- ")}`, "warning");
    const sources = knownSources(user.flowSources, planned.flowSources, own?.flowSources);
    // A project that holds a flow of its own is not started on the standard flow without a word (#111): the person says which.
    const pick = flowPick(root, mode, standardChosen());
    // Which flow, highest first: named, the project's flow file, a pack its plan pins (#51; a shipped mode flow the plan
    // names is left to the mode), the project's remembered choice, the person's default flow, the mode's shipped flow.
    const named = flowRef;
    const origin = flowOrigin({ named, own: !!own || existsSync(abs(PROJECT_FLOW)), planned: parseRef(planned.flow) && !Object.values(MODE_FLOWS).includes(planned.flow) ? planned.flow : undefined,
      ask: pick.ask, standardChosen: standardChosen(), defaultFlow: user.defaultFlow, mode });
    if (origin.from === "ask") { log("flow-asked", { flows: pick.flows.filter((x) => x.head).map((x) => x.ref) }); return ctx.ui.notify(askFlowText(pick, idea.trim()), "warning"); }
    if (origin.from === "plan") flowRef = origin.ref;
    let byDefault = false;
    if (origin.from === "default") {
      // The default flow is used only where it fits: its chain must end at the flow this kind of work ships with.
      const base = parseRef(MODE_FLOWS[mode])!.id; const got = installIfEndsAt(root, origin.ref!, base, sources);
      if (got.faults.length) { log("pack-refused", { flow: origin.ref, faults: got.faults }); return ctx.ui.notify(`factory: cannot get your default flow ${origin.ref} (${user.file}):\n- ${got.faults.join("\n- ")}\nTo go on without it, name a flow: /factory new --flow ${MODE_FLOWS[mode]} ${idea.trim()}; or take the default away: /factory flow default none`, "error"); }
      if (got.end !== base) ctx.ui.notify(`factory: your default flow ${origin.ref} is not used here: it is built on ${got.end}, and ${mode === "change" ? "a change to an existing project" : "a new product"} needs a flow built on ${base}. Planning with ${MODE_FLOWS[mode]}. To choose another, name it with --flow`, "info");
      else { flowRef = origin.ref; byDefault = true; installedNow = got.installed; if (got.installed.length) log("pack-installed", { packs: got.installed }); }
    }
    const head = byDefault ? undefined : flowRef || own?.extends;
    if (head) {
      const got = installPacks(root, head, sources);
      if (got.faults.length) { log("pack-refused", { flow: head, faults: got.faults }); return ctx.ui.notify(`factory: cannot get the packs of ${head}:\n- ${got.faults.join("\n- ")}`, "error"); }
      if (got.installed.length) log("pack-installed", { packs: got.installed });
      installedNow = got.installed;
    }
    // The flow is resolved and checked against the rules before anything is written; a refused flow starts nothing (#46).
    let ref = flowRef || MODE_FLOWS[mode]; let flow: Flow;
    try { ({ ref, flow } = startFlow(root, mode, flowRef)); } catch (e: any) { return ctx.ui.notify(`factory: cannot use the flow ${existsSync(abs(PROJECT_FLOW)) && !flowRef ? PROJECT_FLOW : ref}: ${e.message}`, "error"); }
    // A fault names the file it is about (#111): the flow's own file, and where a missing prompt was expected.
    const refused = faultsWithFiles(root, flow, flowRefusal(flow)); const file = flowFileOf(root, flow);
    flowRefused = refused.length ? { flow: ref, faults: refusalView(refused) } : null;
    if (refused.length) { log("flow-refused", { flow: ref, faults: refused }); return ctx.ui.notify(`factory: the flow ${ref} is refused, it would break the factory's rules:\n- ${refused.join("\n- ")}${file && file !== ref ? `\nThe flow's file is ${file}` : ""}`, "error"); }
    // Each pack proves itself when it arrives and after every pi-factory minor update; a failure blocks planning (#51).
    const failed = await testPacks(root, flow.chain || [], installedNow, shell); installedNow = [];
    if (failed.length) { log("pack-refused", { flow: ref, faults: failed }); return ctx.ui.notify(`factory: the flow ${ref} is refused, a pack's self-test failed:\n- ${failed.join("\n- ")}`, "error"); }
    if (named) rememberFlow(named, pick.ask, ctx);
    else if (byDefault) { ctx.ui.notify(`factory: planning with your default flow ${flowRef} (${user.file})`, "info"); rememberFlow(flowRef!, false, ctx); }
    // A source that points at a higher version of a pack in use is said in one line; only the sources' text is compared (#110).
    for (const n of newerPacks(flow.chain || [], sources)) ctx.ui.notify(newerText(n), "info");
    if (flow.chain!.length > 1) ctx.ui.notify(`factory: planning with ${flow.chain!.join(" → ")} (${flowView(layersFor(root, flow), flowWhere(flow)).changes.length} changes from ${flow.chain!.at(-1)})`, "info");
    await begin(ctx, { idea, mode, flow, named: ref, auto, vars: { summary: repoSummary(repo.tracked) } });
  }
  /** What this folder is (an existing project, a new one, dirty or not): shown on the Start tab, refreshed when planning starts or the window opens. */
  let repoInfo: Repo | null = null;
  const refreshRepo = async () => { repoInfo = await inspectRepo(root, shell); pushState(); return repoInfo; };
  const modeNow = (): Mode => (planning?.active ? planning.mode : plan?.mode) || "new";
  // What the human accepted, file by file: a hash, and a copy to compare against later.
  const ACCEPTED = "factory/.accepted";
  const stageFiles = (stage: string): string[] => [...new Set([...knownFiles(stage), ...(projectStageDocs(root, projectFlow(root, modeNow()).stages)[stage] || [])])];
  const knownFiles = (stage: string): string[] =>
    stage === "discovery" ? [DISCOVERY] : stage === "interview" ? ["factory/draft/DECISIONS.md"] : stage === "contract" ? ["factory/CONTRACT.md"] : stage === "tests" ? [...testFiles(root), ...changeSupportFiles(root), ...(existsSync(abs(TESTS)) ? [TESTS] : [])]
    : stage === "plan" ? [PLAN, ...productFiles().filter((f) => f.startsWith("tools/"))]
    // The one stage of a short path (#241): its note or contract, its test, and the plan.
    : stage === "light" || stage === "fix" ? ["factory/CONTRACT.md", ...(existsSync(abs(TESTS)) ? [TESTS] : []), ...testFiles(root), PLAN]
    // A stage a flow adds (#89), and what a flow has a known stage write besides (the brief and PRD of a framework pack's first stage): what the
    // flow lists for the stage, a folder file by file, so these documents are accepted and compared like the others.
    : [];
  function recordAccepted(stage: string) {
    if (!planning) return;
    planning.accepted = planning.accepted || {};
    for (const f of stageFiles(stage)) { if (!existsSync(abs(f))) continue;
      planning.accepted[f] = hashFile(f); mkdirSync(dirname(abs(join(ACCEPTED, f))), { recursive: true }); cpSync(abs(f), abs(join(ACCEPTED, f))); }
  }
  /** Files that are not what the human accepted any more. Stages accepted before this record existed get today's state as their baseline. */
  function changedSinceAccepted(): string[] {
    if (!planning?.active) return [];
    const order = projectFlow(root, planning.mode || "new").stages; const now = order.findIndex((x) => x.id === planning!.stage); let added = false;
    for (const st of order.slice(0, now)) for (const f of stageFiles(st.id)) if (existsSync(abs(f)) && !(planning.accepted || {})[f]) { recordAccepted(st.id); added = true; break; }
    if (added) savePlanning();
    return Object.entries(planning.accepted || {}).filter(([f, h]) => !existsSync(abs(f)) || hashFile(f) !== h).map(([f]) => f);
  }
  /** Leave the current planning stage. Code checks the stage's output first; the human's click is the approval. */
  async function nextStage(ctx: any, skip = false) {
    // One at a time: a second click while the first is still checking must not accept the stage the first one opens.
    if (leaving) return ctx.ui.notify("factory: this stage is still being checked; wait for its result", "info");
    leaving = true; try { await leaveStage(ctx, skip); } finally { leaving = false; }
  }
  let leaving = false;
  async function leaveStage(ctx: any, skip: boolean) {
    if (!planning?.active) return ctx.ui.notify("factory: no planning in progress (use /factory new <idea>)", "warning");
    await refreshProblems();
    if (planning.rework && planning.stage !== "approve") {
      if (planning.problems.length) return ctx.ui.notify(`factory: the reworked plan is not valid yet:\n- ${planning.problems.join("\n- ")}`, "warning");
      if (planning.quick?.state === "running") return ctx.ui.notify("factory: the quick check of the tests is still running; the approval opens when it is done", "info");
      const q = await runQuick(ctx); if (!planning?.active || !planning.rework || (planning.stage as string) === "approve") return;
      if (!q || q.findings.length) return ctx.ui.notify(`factory: the quick check still finds tests that cannot pass:\n- ${(q?.findings || ["no answer"]).join("\n- ")}`, "warning");
      for (const st of STAGES) recordAccepted(st.id);
      planning.stage = "approve"; planning.problems = []; planning.autoFix = undefined; savePlanning(); log("planning", { stage: "approve", rework: planning.rework.milestone });
      return;
    }
    if (skip && planning.stage === "testcheck" && !planning.testcheck?.ok) {
      // A test the last round saw fail on a correct product cannot be skipped past (R3): it would reach the build and keep its gate red.
      const fails: string[] = (planning.testcheck?.failing || []).map((x: string) => x.split(":")[0]); const st = tcStamp();
      if (fails.length && !(st && st.at && st.changed > st.at + 2000)) return ctx.ui.notify(`factory: the skip is refused. The last test check showed tests that fail on a product built from the contract: ${[...new Set(fails)].join(", ")}. Have pi fix them (Test check tab, "Ask pi to fix"), or build a new reference if you think the reference was wrong. After a test or the contract changed, the skip is open again`, "warning");
      // Skipping the full check still costs one quick look: a test that cannot pass must not reach the build.
      if (planning.quick?.state === "running") return ctx.ui.notify("factory: the quick check of the tests is still running", "info");
      const q = await runQuick(ctx); if (!planning?.active || planning.stage !== "testcheck") return;
      if (!q || q.findings.length) return ctx.ui.notify(`factory: the skip is refused, the quick check found tests that cannot pass:\n- ${(q?.findings || ["no answer"]).join("\n- ")}`, "warning");
    }
    if (planning.problems.length && !(skip && planning.stage === "testcheck")) return ctx.ui.notify(`factory: this stage is not done:\n- ${planning.problems.join("\n- ")}`, "warning");
    // Hook 10 (#47): the flow's own commands run after the engine's checks, and can only refuse.
    const cur = projectFlow(root, planning.mode || "new").stages.find((st) => st.id === planning!.stage);
    if (cur?.beforeAccept?.length) {
      const no = await runHooks(cur.beforeAccept, root, { FACTORY_STAGE: cur.id }, abs(`factory/evidence/planning/${cur.id}.beforeAccept.txt`));
      if (no) { log("hook-refused", { hook: "beforeAccept", stage: cur.id, why: no }); return ctx.ui.notify(`factory: ${cur.title} is not accepted, its beforeAccept hook refused: ${no}`, "warning"); }
    }
    recordAccepted(planning.stage);
    if (planning.stage === "testcheck") dropReference();   // the reference was kept for the rounds of this stage only (#120)
    if (skip && planning.stage === "testcheck") { planning.testcheck = { ...(planning.testcheck || {}), skipped: true }; log("testcheck-skipped", { quick: planning.quick?.state === "done" ? "clean" : "none" }); }
    const order = projectFlow(root, planning.mode || "new").stages; const next = stageAfter({ stages: order }, planning.stage);
    planning.stage = next.id; planning.autoFix = undefined; planning.ran = undefined; planning.problems = next.prompt || (next.kind === "command" && next.run) ? ["pi has not finished this stage yet"] : []; savePlanning(); log("planning", { stage: next.id });
    if (next.id === "plan") installStarter();
    await enterStage(next, ctx, { idea: planning.idea });
  }
  /**
   * Every project starts with deterministic checks in place: a linter that runs after each edit, command rules,
   * and named commands. Code installs them, so the model does not have to retype them (and cannot get them wrong).
   */
  function installStarter() {
    // The starter is the base bundle (bundles/js-plain): its linter becomes tools/lint.mjs, its keys go into plan.json.
    mkdirSync(abs("tools"), { recursive: true }); mkdirSync(abs("factory"), { recursive: true });   // a light plan may start in a folder that was never planned in (#88)
    if (!existsSync(abs("tools/lint.mjs"))) cpSync(join(BUILTIN, BASE, "lint.mjs"), abs("tools/lint.mjs"));
    // A converter stage (#43 slot 9, e.g. a pack's import script) may have written plan.json already, with its milestones:
    // the starter then fills in only the keys that plan lacks, and never replaces what the converter wrote.
    let own: any = null;
    if (existsSync(abs(PLAN))) { try { own = JSON.parse(readFileSync(abs(PLAN), "utf8")); } catch { own = undefined; } }
    if (own !== undefined && !(own && own.lint)) {
      const starter = starterKeys();
      const skeleton = { name: folderName(), contract: "factory/CONTRACT.md",
        approved: ["factory/CONTRACT.md", "factory/plan.json", "factory/acceptance/**", "tools/**"], locked: ["factory/**", "tools/**"],
        maxAttempts: 4, parallel: 3, checker: true, budget: { minutes: 20, turns: 40, tokens: 40000, maxOverruns: 2 }, cap: { runTokens: 300000 },
        milestones: [], humanGates: [], ...(planning?.flow ? { flow: planning.flow } : {}), ...starter };
      if (planning?.mode === "change") {
        // A change starts from what Discovery found: its commands, the existing suite as the baseline, and installing from the lock file allowed.
        const ch = changeStarter(root);
        Object.assign(skeleton, { mode: "change", baseline: ch.baseline, approved: [...skeleton.approved, ...ch.approved], locked: [...skeleton.locked, ...ch.locked],
          commands: { ...skeleton.commands, ...ch.commands }, rules: [...ch.rules, ...skeleton.rules], ...(ch.worktreeLinks ? { worktreeLinks: ch.worktreeLinks } : {}) });
        // #34: no command may point at factory/acceptance/, which a change does not have (gates and failing come from tests.json when it names a runner).
        for (const [k, c] of Object.entries(skeleton.commands as Record<string, any>)) if (String(c?.run || "").includes("factory/acceptance/") && !ch.commands[k]) delete (skeleton.commands as any)[k];
      }
      else if (readTests(root)) {
        // A new product whose tests factory/tests.json lists (#134: Go, Java, TypeScript): the list is approved, a test outside factory/ is approved and locked like the others, and gates and failing run the list with its runner.
        const outside = [...changeTestFiles(root), ...changeSupportFiles(root)].filter((f) => !f.startsWith("factory/"));
        Object.assign(skeleton, { approved: [...skeleton.approved, TESTS, ...outside], locked: [...skeleton.locked, ...outside], commands: { ...skeleton.commands, ...testsCommands(root) } });
      }
      writeFileSync(abs(PLAN), JSON.stringify({ ...skeleton, ...(own || {}) }, null, 2) + "\n");
    }
    // The design is approved with the plan (#277), and where its modules can be the project's own layer table, they are:
    // code writes both, the model does not copy them. Also for a plan a converter wrote before the design existed.
    if (existsSync(abs(DESIGN))) {
      let pj: any = null; try { pj = JSON.parse(readFileSync(abs(PLAN), "utf8")); } catch { /* an unreadable plan is the plan stage's problem */ }
      const derive = designDerive(root);
      if (pj && !pj.approved?.includes(DESIGN)) {
        Object.assign(pj, { approved: [...(pj.approved || []), DESIGN, DESIGN_DOC], ...(derive ? { bundles: [DERIVED_REF], derive } : {}) });
        writeFileSync(abs(PLAN), JSON.stringify(pj, null, 2) + "\n");
      }
    }
    // What the contract stage declared in factory/draft/downloads.json goes into the plan, where it is approved (downloads.ts).
    try { const pj = JSON.parse(readFileSync(abs(PLAN), "utf8")); const all = draftFaults(root).length ? null : mergeDraft(pj, root);
      if (all) { writeFileSync(abs(PLAN), JSON.stringify({ ...pj, downloads: all }, null, 2) + "\n"); log("downloads-declared", { from: "factory/draft/downloads.json", downloads: all.length }); } } catch { /* no plan that can be read: the plan check says so */ }
    loadPlanOnly(); log("starter-installed", { files: ["tools/lint.mjs", PLAN] });
  }
  // In testcheck-run.ts (#149).
  const testcheckRun = makeTestcheckRun({
    get checking() { return checking; }, set checking(v) { checking = v; }, get modelArg() { return modelArg; }, set modelArg(v) { modelArg = v; }, get plan() { return plan; },
    get planning() { return planning; }, get root() { return root; }, get working() { return working; }, READ_ONLY, SPAWNED, WORKER_FILES, abs, forgetSession, hashFile, log,
    nextStage, placeDownloads, pushState, refreshProblems, runPi, savePlanning, settings: (...a: any[]) => (settings as any)(...a), shell, tail, tcStamp
  });
  const { runQuick, dropReference, runTestcheck, acceptTestcheck } = testcheckRun;
  // ---------- parallel workers ----------
  const procs = new Set<any>();
  // A session the harness ended itself (Stop, pi closing, an early green gate) did not end by itself (#122): pi exits with
  // code 0 when it is terminated, so the kill is remembered here.
  const killed = new WeakSet<any>();
  const kill = (p: any) => { killed.add(p); try { p.kill("SIGTERM"); } catch { /* gone */ } };
  /**
   * A model call failed (#119): the provider answered with an error, so nothing was answered and nothing can be judged.
   * It is said where the answer would be (the window's Chat, the terminal), and a run stops at once: no attempt, rework
   * round or fix cycle is spent on a model that does not answer.
   */
  function modelFailed(text: string, model: string, who: string, ctx?: any, note = "") {
    const fresh = !modelError || modelError.text !== text || Date.now() - Date.parse(modelError.at) > 10_000; const wasRunning = running;
    const by = [model, who].filter(Boolean).join(", ");
    modelError = { text, model, who, note, retry: wasRunning ? "run" : who === "main session" ? "main" : who === "reference" ? "testcheck" : "", at: new Date().toISOString() };
    if (fresh) addChat("error", `The model did not answer: ${text}\n${by}${note ? `\n${note}` : ""}`);
    if (wasRunning) return stop(ctx || lastCtx, `the model did not answer (${by}): ${text}. Nothing was judged and no attempt was counted. Check the model server or choose another model, then Run`, "warning", "other");
    if (fresh) try { (ctx || lastCtx)?.ui.notify(`factory: the model did not answer (${by}): ${text}${note ? `. ${note}` : ""}`, "warning"); } catch { /* no terminal */ }
    pushState();
  }
  const procOf = new Map<any, string>();   // which milestone each process works on, so an early green stops only that milestone's workers
  const procLabel = new Map<any, string>();   // and which session it is, so the log names what an early green stopped (#163)
  // One shared limit on worker processes (workers, fixers, reviewers) across every milestone in flight: plan.parallel.
  let slots = limiter(3);
  // Live view of the agents the harness started: who is running, on what, and their last few actions.
  const agents: Rec[] = [];
  let agentPush: any = null;
  const pushAgents = () => { if (!agentPush) agentPush = setTimeout(() => { agentPush = null; pushState(); }, 700); };
  let gateWatch: { id: string; pass: boolean; at: number } | null = null;
  const gateWatches = new Map<string, { id: string; pass: boolean; at: number }>();   // the last watched gate of each milestone in flight
  const fanned = new Set<string>();
  let modelArg = "";
  /** The model of the main session as the last /factory command saw it: known before a run or planning set modelArg. */
  let seenModel = "";
  /** The model the human's pi session runs on, as `provider/model` (#105): what pi says now, else what the last command saw. */
  const mainModel = (ctx: any): string => (ctx?.model?.provider && ctx?.model?.id ? `${ctx.model.provider}/${ctx.model.id}` : modelArg);
  // Per-project choice of model for each kind of agent (factory/settings.json). Only the human sets it, in the window.
  const SETTINGS = "factory/settings.json";
  const settings = (): { models?: Record<string, string>; flow?: string; testcheck?: unknown; thinking?: unknown; autopilot?: unknown; progress?: unknown; stall?: unknown; planning?: unknown } => { try { return JSON.parse(readFileSync(abs(SETTINGS), "utf8")); } catch { return {}; } };
  const roleOf = (label: string) => (label === "reference" || label === "checker" ? label : "worker");
  const modelRole = (role: string) => (role === "fixer" ? "worker" : role);
  /** The levels of thinking as the settings have them (#280), for the window and `/factory thinking`. `forced`: PI_FACTORY_THINKING, which wins. */
  const thinkingView = () => { const t = (settings().thinking || {}) as { level?: unknown; levels?: Record<string, unknown> };
    return { level: isLevel(t.level) ? t.level : "", levels: Object.fromEntries(Object.entries(t.levels || {}).filter(([r, l]) => LEVEL_ROLES.includes(r) && isLevel(l))), forced: isLevel(process.env.PI_FACTORY_THINKING) ? process.env.PI_FACTORY_THINKING : "", all: [...LEVELS], roles: LEVEL_ROLES }; };
  /** Set the level for one kind of agent, or for all with role "" ("" or "default" as the level takes it away). Returns what to tell the person. */
  function setThinking(role: string, level: string): { text: string; level: "info" | "warning" } {
    const lv = level === "default" ? "" : level;
    if (role && !LEVEL_ROLES.includes(role)) return { text: `factory: no kind of agent is called "${role}". A level can be set for: ${LEVEL_ROLES.join(", ")}, or for all of them without a name.`, level: "warning" };
    if (lv && !isLevel(lv)) return { text: `factory: "${level}" is not a level of thinking. The levels are ${LEVELS.join(", ")}; "default" takes a setting away.`, level: "warning" };
    const st = settings(); const next = withLevel(st.thinking, role, lv);
    if (Object.keys(next).length) st.thinking = next; else delete st.thinking;
    mkdirSync(abs("factory"), { recursive: true }); writeFileSync(abs(SETTINGS), JSON.stringify(st, null, 1) + "\n");
    log("agent-thinking", { role: role || "all", level: lv || "default" });
    const forced = thinkingView().forced;
    return { text: `factory: ${role ? `the ${role}` : "every agent without a level of its own"} now ${lv ? `thinks at level ${lv}` : role ? "takes the level set for all agents" : "thinks at pi's default level"}, from its next session on.${forced ? ` PI_FACTORY_THINKING=${forced} is set and wins while it is.` : ""}`, level: "info" };
  }
  /**
   * Run one fresh `pi -p` process. Deterministic orchestration: code decides who runs, when, and with which files.
   * Each one is a saved pi session with its own id, recorded with its task, tokens and cost in factory/agents.jsonl.
   */
  /** Whether every MCP server a session gets has direct exposure (#185): the factory's code search does; factory/mcp.json says for its own. */
  const directOnly = (names: string[], search: boolean) => {
    let defs: Record<string, any> = {}; try { defs = mcpServers(root) || {}; } catch { /* the plan check says it */ }
    return names.every((n) => (search && n === SEARCH_SERVER) || defs[n]?.exposure === "direct");
  };
  function runPi(prompt: string, env: Record<string, string>, label: string, timeoutMin: number, cwd = root, meta: Meta = { role: roleOf(label) }): Promise<{ code: number; text: string; tokensOut: number; turns: number; ms: number; rec: Rec; /** How it ended, and why that is not an answer ("" when it ended by itself). */ end: End; why: string }> {
    return new Promise((done) => {
      const t0 = Date.now(); const id = randomUUID();
      const ms = settings().models || {}; const model = (meta.role === "decider" ? ms.decider || ms.worker : (meta.modelRole && ms[meta.modelRole]) || ms[modelRole(meta.role)]) || modelArg;
      const thinking = levelFor(settings().thinking, meta.role);   // #280
      // Nothing the user installed in pi is loaded: only pi-factory and what the approved plan allows this role and stage (allowlist.ts).
      const allowed = allowedFor(plan, meta.role, meta.stage);
      if (meta.skills?.length) allowed.skills = [...new Set([...allowed.skills, ...meta.skills])];   // a flow's agent stage (#47)
      const search = getsSearch(codeSearch, meta.role) && !allowed.mcp.includes(SEARCH_SERVER);   // code search (#168): pi starts and stops the server with this session
      if (search) allowed.mcp = [...allowed.mcp, SEARCH_SERVER];
      const args = [...(process.argv[1] ? [process.argv[1]] : []), "--mode", "json", "-p", "--session-dir", abs("factory/.sessions"), "--session-id", id, ...piArgs(allowed, root, userMcpServers(), directOnly(allowed.mcp, search), thinking), "-e", SELF, ...(model ? ["--model", model] : []), prompt];
      // PI_FACTORY_LOADED: where the session writes what it had loaded (capabilities.ts). PI_FACTORY_ALLOWED: what it was given on purpose.
      const loadedFile = abs(`factory/.sessions/${id}.loaded.json`);
      const given = JSON.stringify({ mcp: allowed.mcp, paths: allowedPaths(allowed, root), mcpFile: abs(MCP_FILE), args: args.slice(process.argv[1] ? 1 : 0, -1), ...(search ? { servers: { [SEARCH_SERVER]: codeSearch!.server } } : {}) });
      const proc = spawn(process.argv[1] ? process.execPath : "pi", args, { cwd, env: { ...process.env, PI_FACTORY_LOG: abs(PROGRESS), PI_FACTORY_LOADED: loadedFile, PI_FACTORY_ALLOWED: given, PI_FACTORY_PROJECT: root, PI_FACTORY_SESSION: id, PI_FACTORY_ROLE: meta.role, ...env }, stdio: ["ignore", "pipe", "pipe"] });
      procs.add(proc); procOf.set(proc, meta.milestone || ""); procLabel.set(proc, label);
      let buf = "", text = "", err = "";
      // Guards against a worker that is alive but not working. Each one stops the worker and names the cause.
      // A turn that thinks long is stopped only when it repeats itself or passes the hard limit (thinking.ts, #181).
      const think = thinkWatch(thinkLimits(settings().thinking));
      // A step's worker that has written none of its files when it reaches the limit is stopped: the step is too big for it (#199).
      const limits = meta.role === "worker" && meta.step && meta.files?.length ? progressLimits(settings().progress, !!meta.stageOf) : null;
      const marks = limits ? fileMarks(cwd, meta.files!) : {}; let wrote = !limits || !watched(meta.rework || 0, marks);
      let lastEvent = Date.now(), guard = "", lastErr = "";   // lastErr: the provider's error, when the last model call failed
      const stopFor = (verdict: string, why: string) => { if (guard || rec.verdict) return; guard = verdict; rec.verdict = verdict; rec.guard = why; note(`stopped: ${why}`); proc.kill("SIGTERM"); setTimeout(() => { try { proc.kill("SIGKILL"); } catch { /* gone */ } }, 5000); };
      const rec: Rec = { id, run: runNo, label, role: meta.role, milestone: meta.milestone || "", stage: meta.stage || "", step: meta.step, rework: meta.rework, model: model || "", ...(thinking ? { thinking } : {}), started: t0, parent: session.id, allowed,
        turns: 0, tokensIn: 0, tokensOut: 0, cost: 0, worktree: meta.worktree ? relative(root, meta.worktree) : "", branch: meta.branch || G.branch, files: meta.files, task: prompt, lines: [], now: "starting…", ...(meta.context ? { context: meta.context } : {}) };
      agents.push(rec); if (agents.length > 120) agents.splice(0, agents.length - 120);
      const note = (line: string) => { rec.now = line; rec.lines.push(`${new Date().toTimeString().slice(0, 8)}  ${line}`); if (rec.lines.length > 14) rec.lines.shift(); pushAgents(); };
      const onLine = (line: string) => {
        let e: any; try { e = JSON.parse(line); } catch { return; }
        const msg = e.message; lastEvent = Date.now();
        if (e.type === "message_update") {
          // The model is producing something right now. JSON mode sends deltas only: thinking, text, or a tool call's arguments (a file being written).
          const d = e.assistantMessageEvent || {}; const t = String(d.type || "");
          const kind = /^thinking/.test(t) ? "thinking" : /^toolcall/.test(t) ? "tool" : /^text/.test(t) ? "text" : "";
          if (!kind) return;
          const prev = rec.stream; const fresh = !prev || prev.kind !== kind || /_start$/.test(t);
          const add = String(d.delta || "");
          if (kind === "thinking") { const why = think.add(add); if (why) stopFor("thinking loop", why); }
          let detail = fresh ? (kind === "tool" ? String(d.toolName || "tool") : "") : prev!.detail;
          const tailNow = ((fresh ? "" : prev!.tail) + add).slice(-900);
          if (kind === "tool" && !/ /.test(detail)) { const m = /"(?:path|file_path)"\s*:\s*"([^"]+)"/.exec(tailNow); if (m) detail = `${detail} ${m[1].slice(-90)}`; }
          rec.stream = { kind, detail, chars: (prev?.chars || 0) + add.length, tail: tailNow, since: prev?.since || Date.now(), at: Date.now() };
          pushAgents(); return;
        }
        if (e.type === "tool_execution_start") {
          const a = e.args || e.input || {};
          note(`${e.toolName} ${String(a.path || a.command || a.name || "").split("\n")[0].slice(0, 120)}`);
        }
        if (e.type === "message_end" && msg?.role === "assistant") {
          metricsChanged(); readLoaded();
          const u = msg.usage || {};
          rec.stream = undefined; think.reset();
          // Every failed call is logged, so Metrics can count them per model (#119). pi may try again: only the last call decides how the session ended.
          lastErr = msg.stopReason === "error" ? firstLine(msg.errorMessage) : "";
          if (lastErr) log("model-error", { model: rec.model || (msg.model ? `${msg.provider ? msg.provider + "/" : ""}${msg.model}` : ""), role: meta.role, milestone: meta.milestone || undefined, stage: meta.stage || undefined, session: id, error: lastErr });
          if (msg.stopReason === "length" && !(msg.content || []).some((c: any) => c.type === "toolCall")) stopFor("thinking loop", "its reply reached the model's output limit before it did anything");
          rec.turns++; rec.tokensOut += u.output || 0; rec.tokensIn += u.input || 0; rec.cost += u.cost?.total || 0; if (!rec.model && msg.model) rec.model = `${msg.provider ? msg.provider + "/" : ""}${msg.model}`;
          const t = (msg.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n").trim();
          if (t) { text = t; note(`says: ${t.split("\n")[0].slice(0, 140)}`); } else pushAgents();
          if (!wrote) { const why = noProgress(limits!, rec.turns, rec.tokensOut, meta.files!); if (why && !(wrote = wroteAny(cwd, marks))) stopFor(TOO_BIG, why); }
          if (meta.tokenCap && rec.tokensOut > meta.tokenCap && !rec.verdict) { rec.verdict = "over budget"; note(`stopped: over its budget of ${meta.tokenCap} output tokens`); proc.kill("SIGTERM"); }
        }
      };
      rec.cwd = relative(root, cwd) || ".";
      const readLoaded = () => { if (!rec.loaded) try { rec.loaded = JSON.parse(readFileSync(loadedFile, "utf8")); } catch { /* not written yet */ } };
      const finish = (code: number, last: string, end: End) => { rec.stream = undefined; rec.ended = Date.now(); readLoaded();
        if (end === "model-error") { rec.verdict = "model error"; rec.error = lastErr; }
        const why = end === "self" ? "" : end === "model-error" ? `the model did not answer: ${lastErr}${rec.model ? ` (${rec.model})` : ""}` : end === "timeout" ? `it reached its time limit of ${timeoutMin} min` : end === "guard" ? `it was stopped: ${rec.guard}` : end === "stopped" ? "it was stopped before it finished"
          : end === "budget" ? "it went over its token budget" : `its session ended with exit ${code}`;
        try { const f = readdirSync(abs("factory/.sessions")).find((n) => n.endsWith(`_${id}.jsonl`)); if (f) rec.logFile = `factory/.sessions/${f}`; } catch { /* not saved */ } rec.now = last; rec.summary = tail(text || tail(err, 5), 4).slice(0, 500); rec.report = (text || tail(err, 20)).slice(-REPORT_MAX); saveRec(root, rec); pushAgents();
        if (end === "model-error") modelFailed(lastErr, rec.model, label);
        done({ code, text: text || tail(err, 5), tokensOut: rec.tokensOut, turns: rec.turns, ms: Date.now() - t0, rec, end, why }); };
      proc.stdout.on("data", (d: Buffer) => { buf += d.toString(); const lines = buf.split("\n"); buf = lines.pop() || ""; lines.forEach(onLine); });
      proc.stderr.on("data", (d: Buffer) => { err += d.toString(); });
      // pi exits with code 0 when it is terminated, so the time limit must be remembered here or a killed worker looks finished.
      let timedOut = false;
      // #264: the log says once a minute that this session is at work, as long as something comes from it.
      const stopBeat = sessionBeat({ session: id, role: meta.role, label, stage: meta.stage, milestone: meta.milestone }, { log, beatMs: SESSION_BEAT_MS }, () => ({ lastEvent, turns: rec.turns, tokensIn: rec.tokensIn, tokensOut: rec.tokensOut }));
      const watch = setInterval(() => { const quiet = Date.now() - lastEvent; if (quiet > STALL_MS) stopFor("hung", `nothing came from it for ${Math.round(quiet / 60000)} min; the last thing it did: ${rec.now.slice(0, 120)}`); }, 10_000);
      const timer = setTimeout(() => { timedOut = true; if (!rec.verdict) rec.verdict = "timed out"; note(`stopped: reached its time limit of ${timeoutMin} min`); proc.kill("SIGTERM"); }, timeoutMin * 60_000);
      proc.on("close", (code: number) => { clearTimeout(timer); clearInterval(watch); stopBeat(); procs.delete(proc); procOf.delete(proc); procLabel.delete(proc); if (buf) onLine(buf); const c = timedOut ? 124 : guard ? 125 : code ?? 1;
        const end: End = lastErr ? "model-error" : timedOut ? "timeout" : guard ? "guard" : killed.has(proc) ? "stopped" : rec.verdict === "over budget" ? "budget" : c !== 0 ? "exit" : "self";
        finish(c, timedOut ? `stopped at its time limit of ${timeoutMin} min` : guard ? `stopped: ${rec.guard}` : end === "model-error" ? `the model did not answer: ${lastErr}` : end === "stopped" ? "stopped before it finished" : c === 0 ? "finished" : `ended with code ${c}`, end); });
      proc.on("error", (e: any) => { clearTimeout(timer); clearInterval(watch); stopBeat(); procs.delete(proc); procOf.delete(proc); procLabel.delete(proc); err += String(e?.message || e); finish(1, "could not start", "exit"); });
    });
  }

  // ---------- git: one integration branch, one worktree per parallel worker, one commit per delivered milestone ----------
  const G = runGit({ exec: (c, a, o) => pi.exec(c, a, o), root: () => root, plan: () => plan, log: (e, d) => log(e, d), folderName: () => folderName(), lockBroken: () => lockBroken(), off: !!WORKER_FILES || READ_ONLY });
  const { git, commitAll, factoryBranch, gitSetup, linkShared, makeWorktree, dropOffList, dropWorktree, mergeWorktree, serial } = G;
  /** A change ends with factory/CHANGE.md (fit for a pull request), after the whole existing suite, when the plan names one, is green. Returns why to stop, or "". */
  async function finishChange(): Promise<string> {
    if (plan!.mode !== "change") return "";
    if (plan!.baseline?.full) {
      const b = await baseline(plan!.baseline.full);
      // #256: a suite that was ended (its limit, or a signal such as the container going away) is not a red suite, and the reason says so.
      const ended = b.late ? `did not finish within ${Math.round(BASELINE_MS / 60_000)} minutes and was ended` : b.code > 128 ? `was ended from outside before it finished (exit ${b.code})` : "";
      if (!b.pass) return `every gate is green, but the whole existing suite (\`${plan!.baseline.full}\`) ${ended ? `${ended}: it is not known whether it is green` : "is red"}, so it needs the human`;
    }
    const g = sinceApproved().find((e) => e.event === "git" && e.on); const start = G.on ? g?.commit || "" : "";
    const lines = async (args: string[]) => (start ? (await git(args)).out.split("\n").filter(Boolean) : []);
    const files = await lines(["diff", "--name-only", start, "HEAD", "--", ".", ":(exclude)factory"]);
    const commits = await lines(["log", "--format=%h %s", `${start}..HEAD`]);
    writeFileSync(abs(CHANGE), changeSummary({ contract: readFileSync(abs(plan!.contract), "utf8"), tests: readTests(root), files, commits, base: g?.base || "", branch: G.branch }));
    log("change-summary", { files: files.length, commits: commits.length }); await commitAll("factory: CHANGE.md");
    return "";
  }

  // ---------- pipeline: what a milestone passes between its green gate and its commit ----------
  const evDir = (m: Milestone) => `factory/evidence/${m.id}`;
  /** Where the answers to the run's own sign-offs are copied once all are given (#115). No milestone is called "run": ids are M1, M2, … */
  const RUN_SIGNOFFS = "factory/evidence/run/signoffs.json";
  /** In front of a commit's name from the second approval on (#94): the M1 of a later task is told apart from the M1 before it in the history. */
  const rv = () => (revNo > 1 ? `r${revNo} ` : "");
  const home = (): Place => ({ dir: root, branch: G.branch, base: "" });
  /** Milestones being built in their own worktree right now (graph runs): the window reads their evidence there. */
  const placeOf = new Map<string, Place>();
  const sinceApproved = () => { const ev = readEvents(root); return ev.slice(Math.max(0, ev.map((e) => e.event).lastIndexOf("approved"))); };
  const lastEvent = (pred: (e: any) => boolean) => { const ev = sinceApproved(); for (let i = ev.length - 1; i >= 0; i--) if (pred(ev[i])) return ev[i]; return null; };
  const isDelivered = (m: Milestone) => !!lastEvent((e) => e.event === "delivered" && e.milestone === m.id);
  /** A stage that gave no verdict has no findings a person could accept (#122): it can only be run again. */
  const neverRan = (milestone: string, stage: string) => !!lastEvent((e) => e.event === "stage-blocked" && e.milestone === milestone && e.stage === stage)?.notRun;
  const healthWaived = (id: string) => lastEvent((e) => (e.event === "plan-health" || e.event === "plan-health-waived") && e.milestone === id)?.event === "plan-health-waived";
  /** How a reviewer sees what this milestone changed. */
  /** `whole`: from where the build of this revision started, not from where the last run did, so the range is the same in every run (#113). */
  function changeRange(m: Milestone, pl: Place = home(), whole = false): string {
    if (pl.base) return `git diff ${pl.base} -- . ':!factory'`;
    const ids = plan!.milestones.map((x) => x.id); const before = ids.slice(0, ids.indexOf(m.id)).reverse();
    if (G.on) {
      const base = before.map((id) => lastEvent((e) => e.event === "delivered" && e.milestone === id)?.commit).find(Boolean) || (whole ? sinceApproved().find((e) => e.event === "git" && e.on) : lastEvent((e) => e.event === "git" && e.on))?.commit;
      if (base) return `git diff ${base} -- . ':!factory'`;
    }
    const have = new Set(snapshotNames(root)); const snap = ["base", ...ids.slice(0, ids.indexOf(m.id))].reverse().find((n) => have.has(n));
    return snap ? `diff -ruN -x factory -x node_modules -x scratch -x '.*' ${join(SNAPSHOTS, snap)} .` : "(no earlier state was recorded: read the files the plan lists for this milestone)";
  }
  // In stages.ts (#149).
  const stagesPart = makeStages({
    get codeSearch() { return codeSearch; }, get plan() { return plan; }, get root() { return root; }, get running() { return running; }, get slots() { return slots; },
    get tokensOut() { return tokensOut; }, set tokensOut(v) { tokensOut = v; }, budgetLeft, changeRange, commandsLine: (...a: any[]) => (commandsLine as any)(...a), dropOffList,
    dropWorktree, evDir, hasPast: (...a: any[]) => (hasPast as any)(...a), home, log, makeWorktree, mergeWorktree, overCap: (...a: any[]) => (overCap as any)(...a), pi, runPi, rv,
    sessionBudget, tail, told: (...a: any[]) => (told as any)(...a)
  });
  const { look, runFix, runStage } = stagesPart;
  // In signoff-run.ts (#149).
  const signoffRun = makeSignoffRun({
    get paused() { return paused; }, get plan() { return plan; }, get planning() { return planning; }, set planning(v) { planning = v; }, get root() { return root; },
    get running() { return running; }, get signoffsSeen() { return signoffsSeen; }, set signoffsSeen(v) { signoffsSeen = v; }, G, READ_ONLY, RUN_SIGNOFFS, SPAWNED, WORKER_FILES,
    abs, approvedHashes, budgetLeft, budgetStop, changeRange, checkApprovals, commitAll, doRun, evDir, fanned, git, lastEvent, lockBroken, log, modeNow, pi, pushState, runFix, rv,
    savePlanning, say, signoffsRaw, sinceApproved
  });
  const { waiting, approvedSince, ask, milestoneSignoffs, runSignoffs, planningDue, signoffView, dueSignoff, answerSignoff } = signoffRun;
  /**
   * Take a milestone with a green gate through the pipeline and commit it. false: the run paused for the human.
   * Stages run as their graph allows (stageGraph): those whose needs have passed run at the same time; a pipeline without
   * `needs` is a chain, one stage after another, as before. A blocking stage still open after its fix cycles stops only the
   * stages that need it; the rest finish, then the milestone pauses with every finding on the table.
   * In its own worktree (graph runs) the milestone is only "built" here; runGraph() merges it in plan order.
   */
  async function deliver(m: Milestone, pl: Place = home(), pause: Pause = (why, kind = "other") => stop(lastCtx, why, "warning", kind)): Promise<boolean> {
    if (isDelivered(m)) return true;
    if (lockBroken()) return false;
    const stages = pipelineNow(); const sg = stageGraph(stages); const byId = new Map(stages.map((x) => [x.id, x]));
    // The stages run again after a rejected sign-off was reworked (#113): the code they passed is not the code that is there now.
    for (let again = true; again;) {
      const done: Record<string, StageState> = {}; const texts: Record<string, string> = {};
      const ev = sinceApproved(); const since = ev.slice(ev.findLastIndex((e) => e.event === "signoff-rework" && e.merged && e.milestone === m.id) + 1);   // a rework that was thrown away changed no code
      for (const st of stages) {
        if (st.only && !st.only.includes(m.id)) { done[st.id] = "skip"; continue; }
        const prev = since.findLast((e) => e.event === "stage" && e.milestone === m.id && e.stage === st.id);
        // A stage that was interrupted, or whose agent gave no verdict, starts again (#122).
        if (prev && prev.status !== "interrupted" && prev.status !== "not-run" && (prev.pass || prev.status === "waived" || st.blocking === false)) done[st.id] = prev.status === "waived" ? "waived" : prev.pass ? "pass" : "advisory";
      }
      const notRun: Record<string, string> = {};
      while (true) {
        let { ready } = stagesReady(sg, done, new Set());
        if (!ready.length) break;
        if (!G.on) ready = ready.slice(0, 1);   // without git there is one folder: fixers must not write it at the same time
        await commitAll(`${rv()}${m.id}: before ${ready.map((id) => byId.get(id)!.title).join(", ")}`, false, pl.dir);
        const results = await Promise.all(ready.map((id) => runStage(m, byId.get(id)!, pl)));
        if (!running) return false;
        if (overCap()) { log("cap", { tokensOut, cap: capNow() }); stop(lastCtx, `the run reached its cap of ${capNow()} output tokens, so it needs the human`, "warning", "token cap"); return false; }
        ready.forEach((id, i) => { texts[id] = results[i].text; if (results[i].notRun) notRun[id] = results[i].notRun!; done[id] = results[i].pass ? "pass" : byId.get(id)!.blocking === false ? "advisory" : "fail"; });
      }
      // The human is asked only when the build could not settle it: every fix cycle is used up and something is still open.
      const failed = sg.order.filter((id) => done[id] === "fail");
      if (failed.length) {
        for (const id of failed) { const st = byId.get(id)!; log("stage-blocked", { milestone: m.id, stage: st.id, title: st.title, text: tail(texts[id], 30), ...(notRun[id] ? { notRun: notRun[id] } : {}) }); }
        const first = byId.get(failed[0])!;
        const names = (ids: string[]) => ids.map((id) => byId.get(id)!.title).join(" and ");
        const found = failed.filter((id) => !notRun[id]), cut = failed.filter((id) => notRun[id]);
        const titles = `${names(found)} still ${found.length > 1 ? "have" : "has"} open findings`;
        // A stage without a verdict is not a finding the build could not fix: say what happened, and that Run starts it again.
        const noVerdict = cut.length ? `${names(cut)} did not run to a verdict (${notRun[cut[0]]}). Run starts ${cut.length > 1 ? "them" : "it"} again` : "";
        pause(!found.length ? `${m.id}: ${noVerdict}` : (budgetLeft(m) ? `${m.id}: ${titles} after ${first.fixCycles ?? 3} fix cycles, so it needs the human` : budgetStop(m, titles)) + (noVerdict ? `. ${noVerdict}` : ""),
          !found.length ? "review gave no verdict" : budgetLeft(m) ? "review findings left" : "budget used up");
        return false;
      }
      // The flow's sign-offs (#113): a person decides, after every engine check and before the hooks and the commit.
      const signed = await milestoneSignoffs(m, pl, pause);
      if (signed === "halt") return false;
      again = signed === "rework";
    }
    // The answers go into the milestone's evidence, where they are committed with it and where a hook can read them.
    const answers = readSignoffs(root).filter((r) => r.milestone === m.id && Date.parse(r.at) >= approvedSince());
    if (answers.length) writeJson(join(pl.dir, evDir(m), "signoffs.json"), answers);
    // Hook 11 (#47): the flow's commands run after every engine check, before the delivery commit, and can only refuse.
    const beforeCommit = existsSync(abs(RESOLVED)) ? projectFlow(root, modeNow()).hooks?.beforeCommit || [] : [];
    if (beforeCommit.length) {
      const no = await runHooks(beforeCommit, pl.dir, { FACTORY_MILESTONE: m.id, FACTORY_SIGNOFFS: abs(SIGNOFFS) }, join(pl.dir, `${evDir(m)}/beforeCommit.txt`));
      if (no) {
        log("hook-refused", { hook: "beforeCommit", milestone: m.id, why: no }); log("stage-blocked", { milestone: m.id, stage: "beforeCommit", title: "beforeCommit hook", text: no });
        pause(`${m.id}: the beforeCommit hook refused the delivery (${no}), so it needs the human`); return false;
      }
    }
    if (lockBroken()) return false;   // the delivery is what the approval covers: checked once more right before its commit (#127)
    const commit = await commitAll(`${rv()}${m.id}: ${m.goal}`.slice(0, 120), true, pl.dir);   // every delivered milestone has its own commit
    if (pl.base) { log("built", { milestone: m.id, commit, branch: pl.branch }); return true; }
    if (commit && !m.steps?.length) { const mr = [...mainRecs.values()].filter((r) => r.milestone === m.id).pop();   // built by the main session: its commit is the delivery commit
      if (mr) { mr.commit = commit; mr.changed = (await git(["show", "--name-only", "--format=", commit])).out.split("\n").filter((n) => n && !n.startsWith("factory/")); saveMain(); } }
    log("delivered", { milestone: m.id, commit, branch: G.branch }); recordMetrics(lastCtx);
    return true;
  }
  /** The build pipeline: the plan's stages and the ones its flow adds (#47), which the plan cannot drop. */
  function pipelineNow() { return flowPipeline(pipelineOf(plan), existsSync(abs(RESOLVED)) ? projectFlow(root, modeNow()) : null); }
  /** What a stage left behind, for the window. */
  async function evidenceText(id: string, stage: string): Promise<string> {
    const m = plan?.milestones.find((x) => x.id === id); if (!m) return "";
    if (stage === "gate") { const g = lastEvent((e) => e.event === "gate" && e.milestone === id); return g ? `$ ${m.gate}\n${g.out || ""}\n\n${g.pass ? "passed" : "failed"} · last checked ${String(g.at).slice(11, 19)} UTC` : "The gate has not run yet."; }
    if (stage === "commit") { const d = lastEvent((e) => e.event === "delivered" && e.milestone === id); if (!d) return "Not committed yet. The commit happens when every blocking stage has passed."; return d.commit ? (await git(["show", "--stat", "--format=%h  %s%n%ad", "--date=format:%Y-%m-%d %H:%M", d.commit])).out : "Delivered. Git is off for this project, so there is no commit."; }
    if (stage === "build") return buildResult([...readRecs(root), ...agents], id, Date.parse(lastEvent((e) => e.event === "approved")?.at || "") || 0);
    if (stage === "signoff") { const rs = readSignoffs(root).filter((r) => r.milestone === id && Date.parse(r.at) >= approvedSince());
      return rs.map((r) => `${r.title}\n${answerLine(r)}\nwhat was shown: ${r.shown.commit ? `commit ${r.shown.commit}, ` : ""}changes sha256 ${String(r.shown.diff).slice(0, 12)}, ${Object.keys(r.shown.files).length} evidence file${Object.keys(r.shown.files).length === 1 ? "" : "s"}`).join("\n\n") || "No sign-off has been answered for this milestone yet. The answers are recorded in factory/signoffs.json by the harness."; }
    const f = join(placeOf.get(id)?.dir || root, `${evDir(m)}/${stage}.txt`); return existsSync(f) ? readFileSync(f, "utf8") : "This stage has not run for this milestone yet.";
  }
  async function changesText(recId: string): Promise<string> {
    const r = agents.find((a) => a.id === recId) || readRecs(root).find((a) => a.id === recId); if (!r) return "";
    if (r.commit && G.on) return (await git(["show", "--format=", r.commit])).out.split("\n").slice(0, 2500).join("\n");
    if (r.commit) return (await git(["show", "--format=", r.commit])).out.split("\n").slice(0, 2500).join("\n");
    if (r.role === "main") return (await diffFor(r.milestone)).text;
    return "";
  }
  // ---------- the ways out of a pause (#127): one code path each, for the window's button and for the terminal's command ----------
  /**
   * The planning record of a project whose planning opens again. It stays the kind of project it is, under the flow it was
   * planned with (#127): without the mode a change project was treated as a new product from here on.
   */
  function reopened(stage: string): Planning {
    const mode = planning?.mode || plan?.mode; const flow = planning?.flow || plan?.flow;
    return { active: true, idea: planning?.idea || plan?.name || "", ...(mode ? { mode } : {}), ...(flow ? { flow } : {}), stage: stage as StageId, problems: [] };
  }
  /** Reopen planning (the window's button, /factory reopen). Returns why not, or "". */
  function reopenPlanning(stage: string): string {
    if (running || scanning) return "stop the run before you reopen planning";
    planning = reopened(stage); savePlanning(); log("replan", { stage }); return "";
  }
  /** The milestone whose plan-health pause waits for the person's decision, or "". The window's card follows the same rule (build.ts). */
  const healthOpen = (): string => { const h = lastEvent((e) => e.event === "plan-health" || e.event === "plan-health-waived" || e.event === "replan" || e.event === "split-approved"); return h?.event === "plan-health" ? String(h.milestone) : ""; };
  /** Proceed anyway after "the plan may be wrong": the main session takes the milestone over. Returns why not, or "". */
  async function healthProceed(ctx: any, id: string, by = "human"): Promise<string> {
    if (running) return "stop the run first";
    if (healthOpen() !== id) return `${id || "that milestone"} does not wait for a decision about its plan${healthOpen() ? ` (${healthOpen()} does)` : ""}`;
    log("plan-health-waived", { milestone: id, by }); await doRun(ctx); return "";
  }
  /** Accept the findings of a stage that is still open after its fix cycles, and go on. Returns why not, or "". */
  async function acceptFindings(ctx: any, id: string, stage: string, by = "human"): Promise<string> {
    if (running) return "stop the run first";
    // The stage waits when the last thing the log says about it is that it blocked: a later result, or the delivery, ended the wait.
    const last = lastEvent((e) => e.milestone === id && (e.event === "delivered" || ((e.event === "stage-blocked" || e.event === "stage") && e.stage === stage)));
    if (last?.event !== "stage-blocked") return `no stage "${stage}" of ${id || "that milestone"} waits with open findings`;
    if (stage === "beforeCommit") return "a hook can only be passed, not accepted away. Do what its message names, then Run";
    // A stage that gave no verdict has no findings a person could accept (#122).
    if (neverRan(id, stage)) return `${last.title || stage} of ${id} gave no verdict (${last.notRun}), so there is nothing to accept. Run starts it again`;
    log("stage", { milestone: id, stage, status: "waived", pass: false, by }); await doRun(ctx); return "";
  }
  /** More tokens for this revision, granted by the person and recorded with the approval; the plan is not changed. Then the run goes on. Returns why not, or "". */
  async function addTokens(ctx: any, tokens: unknown, by = "human"): Promise<string> {
    const add = Math.max(0, Math.min(2_000_000, Math.round(Number(tokens) || 0)));
    if (running) return "stop the run first";
    if (!plan || !add) return "say how many output tokens to add, as a number above 0: /factory limits add 100000";
    if (!plan.cap?.runTokens) return "the plan has no token cap, so there is nothing to add to";
    const a = readApprovals(); a.allowance = (a.allowance || 0) + add; writeFileSync(abs(APPROVALS), JSON.stringify(a, null, 1) + "\n");
    log("allowance", { tokens: add, total: a.allowance, cap: capNow(), by }); await doRun(ctx); return "";
  }
  /**
   * The limits, set by the person (#123): only these numbers change in the plan. The harness writes the file; the approval is
   * not renewed, so the change is approved as a new revision. Returns what to tell the person, or null when there is nothing to say.
   */
  function setLimits(msg: { cap?: unknown; tokens?: unknown; minutes?: unknown; turns?: unknown; runMinutes?: unknown }): { text: string; level: string } | null {
    if (running || !plan) return { text: "factory: stop the run before changing its limits", level: "warning" };
    const num = (v: any, lo: number, hi: number) => (v === null || v === "" || v === undefined || !Number.isFinite(Number(v)) ? undefined : Math.max(lo, Math.min(hi, Math.round(Number(v)))));
    const cap = num(msg.cap, 0, 20_000_000), tokens = num(msg.tokens, 1000, 5_000_000), minutes = num(msg.minutes, 1, 600), turns = num(msg.turns, 1, 1000), runMin = num(msg.runMinutes, 0, 1440);
    const was = { cap: plan.cap?.runTokens || 0, tokens: plan.budget?.tokens || 0, minutes: plan.budget?.minutes || 0, turns: plan.budget?.turns || 0, runMinutes: runMinutes(plan) };
    const after = { cap: cap ?? was.cap, tokens: tokens ?? was.tokens, minutes: minutes ?? was.minutes, turns: turns ?? was.turns, runMinutes: runMin ?? was.runMinutes };
    const approved = checkApprovals().ok;
    const faults = JSON.stringify(after) === JSON.stringify(was) ? [] : humanPlanChange("limits", (pj) => {
      if (cap !== undefined) { if (cap === 0) delete pj.cap?.runTokens; else pj.cap = { ...(pj.cap || {}), runTokens: cap }; }
      if (runMin !== undefined && runMin !== was.runMinutes) pj.cap = { ...(pj.cap || {}), runMinutes: runMin };
      pj.budget = { ...(pj.budget || {}), ...(tokens !== undefined ? { tokens } : {}), ...(minutes !== undefined ? { minutes } : {}), ...(turns !== undefined ? { turns } : {}) };
    }, { before: was, after, ...(approved ? { needsApproval: true } : {}) }, false);
    if (faults.length) return { text: `factory: these limits were not saved:\n- ${faults.join("\n- ")}`, level: "warning" };
    if (approved && !checkApprovals().ok) return { text: `factory: the limits are saved in ${PLAN}. The plan now differs from what you approved: approve it as a new revision (Approval tab, or /factory approve), then Run`, level: "info" };
    return null;
  }
  /** The human decided the plan is the problem: reopen planning and hand pi the evidence. */
  function reworkPlan(ctx: any, id: string) {
    const h = lastEvent((e) => e.event === "plan-health" && e.milestone === id); const g = lastEvent((e) => e.event === "gate" && e.milestone === id);
    const reports = [...new Map([...readRecs(root), ...agents].map((r) => [r.id, r])).values()].filter((r) => r.milestone === id && r.role === "worker" && r.verdict && r.verdict !== "done").slice(-4);
    planning = { ...reopened("contract"), rework: { milestone: id } }; savePlanning(); log("replan", { stage: "contract", milestone: id, why: "plan-health" });
    const asked = lastEvent((e) => e.event === "approach-rejected" && e.milestone === id); const conflict = lastEvent((e) => e.event === "approach-conflict" && e.milestone === id);
    // A sign-off a person rejected for this milestone (#115) is evidence too: pi gets the reason with the rest.
    const rejected = readSignoffs(root).filter((r) => r.milestone === id && r.decision === "reject" && Date.parse(r.at) >= approvedSince()).slice(-3);
    say([asked ? `The human wants ${id} built differently and said: "${asked.why}"${conflict ? `\nYou found this conflicts with the contract: ${conflict.conflict}` : ""}\nThat is a change to what is built, so it needs a change to the contract, its acceptance tests and maybe the plan. Planning is open again.`
        : `The build of ${id} stopped because the plan looks wrong, not the work. Planning is open again. Evidence from the harness:`,
      ...(h?.signals || []).map((x: any) => `- ${x.title}: ${x.detail}`),
      ...rejected.map((r) => `- The sign-off "${r.title}" was rejected${r.role ? ` by the ${r.role}` : ""} (${r.user}) with this reason: ${r.note}`),
      g ? `Latest gate output of ${id}:\n\`\`\`\n${tail(g.out || "", 25)}\n\`\`\`` : "",
      plannerExperience(),
      reports.length ? `What the workers reported:\n${reports.map((r) => `- ${r.step}: ${(r.summary || "").replace(/\n/g, " ").slice(0, 300)}`).join("\n")}` : "",
      "Do not change any file yet. Say in a few lines what in the contract, the acceptance tests or the plan caused this, and propose the smallest change that fixes it. Ask me with ask_human where the decision is mine."].filter(Boolean).join("\n"), ctx);
  }
  /** What a light build did that a light task does not do. Counted from the log of this run. */
  function lightTriggers(m: Milestone): { title: string; detail: string }[] {
    const ev = readEvents(root); const since = ev.slice(Math.max(0, ev.map((e) => e.event).lastIndexOf("run"))); const out: { title: string; detail: string }[] = [];
    const off = [...new Set(since.filter((e) => e.event === "off-list").map((e) => String(e.path)))];
    if (off.length) out.push({ title: "It needed a file outside the list", detail: off.slice(0, 6).join(", ") });
    const net = since.filter((e) => e.event === "regulated" && e.rule === "no-network");
    if (net.length) out.push({ title: "It tried to add a dependency or use the network", detail: String(net[0].command || "").slice(0, 140) });
    const over = agents.filter((a) => a.run === runNo && a.milestone === m.id && a.verdict === "over budget");
    if (over.length) out.push({ title: "It ran over its budget", detail: `${over.map((a) => a.step || a.label).join(", ")}: more than ${plan!.budget?.tokens} output tokens` });
    return out;
  }
  // ---------- entry: which path (#242). Every path is a flow (#269): the shorter ones are the flows that say who may enter them ----------
  /** The flow planning or the build runs under, and its kind of path; before any planning, none and a full path. */
  const flowNow = (): Flow | null => (existsSync(abs(RESOLVED)) ? projectFlow(root, modeNow()) : null);
  const profileNow = (): Profile => pathOf(root);
  /** The full flow of this project: the one it was planned with, also while a shorter path is taken in it; else its mode's shipped flow. */
  const fullFlow = (): Flow => { const f = flowNow(); return f?.under || (f && profileOf(f) === "full" ? f : flowFor(modeNow())); };
  /** The flow whose stages the window lists the planning documents under: the project's full flow (a shorter path adds to its documents). */
  const docsFlow = () => { try { const f = fullFlow(); return flowView(layersFor(root, f), flowWhere(f)); } catch { return null; } };
  /** Planning as the window reads it: with what kind of path it is on. */
  const planningView = () => (planning ? { ...planning, light: profileNow() !== "full", fix: profileNow() === "fix", note: byNote(flowNow()) } : planning);
  /** What a path tells triage and the person about itself, with its numbers filled in. */
  const about = (f: Flow) => Object.entries(f.limits || {}).reduce((t, [k, v]) => t.split(`{limits.${k}}`).join(String(v)), f.entry?.about || f.description || "");
  /** What a folder is, for the paths' own conditions: product code is here, and the project has tests of its own (a product the factory built has factory/acceptance/). */
  const folderNow = async () => ({ files: productFiles().filter((f) => !f.startsWith("tools/")).length, existing: (await refreshRepo()).existing && !existsSync(abs("factory/acceptance")) });
  /** Ask a fresh read-only agent how much planning the idea needs. It suggests; the human accepts or overrides. */
  async function runTriage(idea: string, ctx: any, auto = false) {
    if (!idea.trim()) return ctx.ui.notify("factory: describe what you want first", "warning");
    if (triage?.state === "running") return;
    modelArg = ctx.model?.provider && ctx.model?.id ? `${ctx.model.provider}/${ctx.model.id}` : "";
    triage = { state: "running", idea }; pushState();
    const files = productFiles().filter((f) => !f.startsWith("tools/")); const paths = pathFlows();
    const prompt = stagePrompt("triage.md", { idea: fullRequest(idea, root).slice(0, 8000), files: files.length ? files.slice(0, 40).join(", ") : "(none: there is no product code here yet)", plan: plan ? `yes ("${plan.name}", ${plan.milestones.length} milestone${plan.milestones.length === 1 ? "" : "s"})` : "no",
      paths: paths.map((f) => `- ${f.id}: ${about(f)}`).join("\n"), names: paths.map((f) => `"${f.id}"`).join(" | ") }, root);
    // A model server that did not answer is asked again, as autopilot does for every other session (#286).
    const { retries, retryMs } = autopilotSettings(settings().autopilot, process.env).limits;
    const ask = () => runPi(prompt, { PI_FACTORY_READONLY: "1" }, "triage", 5, root, { role: "triage", stage: "triage" });
    let r = await ask();
    for (let n = 1; r.end === "model-error" && n < retries; n++) { log("triage-retry", { try: n, why: r.why.slice(0, 200) }); await new Promise((go) => setTimeout(go, retryMs)); r = await ask(); }
    // The model names the kind and a path; code checks what the path needs here (#242). In doubt the smaller path stands: its own exit moves the task up.
    const here = { ...await folderNow(), unattended: autopilot.on() || autopilotWanted(auto) }; const entries = paths.map((f) => ({ id: f.id, ...f.entry }));
    const said = r.end === "self" ? parseDecision(r.text, [...paths.map((f) => f.id), "full", "talk"], "full", 0) : null;
    const d = said && said.forced !== NO_ANSWER ? routed(said, here, entries) : unanswered(said ? "its answer was not in the asked form" : r.why, here, entries);
    triage = { state: "done", idea, ...d, existing: here.existing, model: r.rec.model, tokensOut: r.tokensOut, cost: r.rec.cost, seconds: Math.round(r.ms / 1000) };
    log("triage", { kind: d.kind, path: d.path, confidence: d.confidence, forced: d.forced, reasons: d.reasons, idea: idea.slice(0, 160) }); pushState();
  }
  /**
   * /factory new without a path (#242): triage says what kind of request it is and which path fits, and that path starts.
   * A folder with no product in it has nothing to fix or to change lightly, so it is planned in full without asking.
   */
  async function startByTriage(idea: string, ctx: any, auto = false) {
    if (!idea.trim() || running || !productFiles().some((f) => !f.startsWith("tools/"))) return startPlanning(idea, ctx, undefined, undefined, auto);
    await runTriage(idea, ctx, auto);
    const t = triage?.state === "done" ? triage : { path: "full", kind: "", reasons: [], forced: "triage gave no answer" };
    const paths = pathFlows();
    ctx.ui.notify(`factory: ${t.kind ? `this reads as a ${t.kind}. ` : ""}Path: ${t.path}${t.forced ? ` (${t.forced})` : ""}.${(t.reasons || []).map((x: any) => `\n- ${x.label}: ${x.text}`).join("")}\nTo take another path: /factory new ${paths.map((f) => `--${f.id}`).join(" | ")} | --change <idea>`, "info");
    if (t.path === "talk") { log("path", { path: "talk", kind: t.kind || undefined, by: "triage" }); return ctx.ui.notify("factory: the request is not clear enough to plan yet. Say more about it, or name a path yourself.", "warning"); }
    // Triage suggests, the person chooses (#242): with somebody at the keyboard the suggestion is the first of the paths
    // this folder has, and nothing starts until one is picked. With nobody there (autopilot) the suggestion is taken, and the log says so.
    let path: string = t.path;
    if (ctx.hasUI && !autopilot.on() && !autopilotWanted(auto)) {
      const here = await folderNow();
      const what: Record<string, string> = { ...Object.fromEntries(paths.map((f) => [f.id, `${f.id}: ${f.description}`])), full: "full: the interview, the contract, the tests and the plan" };
      const offer = [...new Set([t.path, ...paths.filter((f) => !unmet(f.entry?.requires, here)).map((f) => f.id), "full"])].map((p) => what[p]);
      const picked = await ctx.ui.select(`Triage suggests the ${t.path} path. Which path do you take?`, offer);
      if (!picked) return ctx.ui.notify("factory: no path chosen, nothing started", "info");
      path = String(picked).split(":")[0];
    }
    log("path", { path, kind: t.kind || undefined, by: path === t.path ? "triage" : "person", ...(path === t.path ? {} : { suggested: t.path }) });
    return startPath(path, idea, ctx, auto, false);
  }
  /**
   * Start one path by its name: a shorter path (a flow that says who may enter it: fix, light), or the full one.
   *
   * A shorter path skips planning stages; it does not skip the gate, the file list, the budget or the approval. The fix path
   * (#241) is for a defect in an existing project: one failing test in the project's own style, a technical note in place of
   * the contract and the plan, then one step and one review. The light path is one prompt, one check, one approval, in a
   * product the factory built. An earlier plan and its approval are put away first (nothing is deleted); what the path
   * writes anew goes with them, and what it only adds to (the contract of a light change) stays. `named`: a person named
   * the path (a command, a flag, a button), which the log says once the path may start; triage and an exit log their own.
   */
  async function startPath(path: string, idea: string, ctx: any, auto = false, named = true) {
    // A path's name starts the flow of that kind of path that can run in this folder (#278): `light` in a project with tests of its own is light-change.
    const flow = pathHere(pathFlows(), path, await folderNow());
    if (!flow) return startPlanning(idea, ctx, undefined, undefined, auto);
    const ok = await mayStart(idea, ctx, flow); if (!ok) return;
    if (named) log("path", { path: flow.id, by: "person" });
    // The build stages, hooks and sign-offs of the flow the project was planned with still run (#95), and the plan keeps
    // naming that flow: the person approves a plan that says which flow it runs under.
    const ref: string | undefined = existsSync(abs(RESOLVED)) ? plan?.flow || planning?.flow : undefined; const on = onProject(flow, flowNow());
    const refused = flowRefusal(on);
    if (refused.length) { log("flow-refused", { flow: `${flow.id}@${flow.version}`, faults: refused }); return ctx.ui.notify(`factory: the flow ${flow.id}@${flow.version} is refused, it would break the factory's rules:\n- ${refused.join("\n- ")}`, "error"); }
    // A light change adds to the contract only (#95): what the project's flow wrote outside factory/ is not brought up to date. Say so.
    const behind = ok.mode ? [] : lightBehind();
    const archived = archive(attemptFiles(flow));
    const contract = existsSync(abs("factory/CONTRACT.md")) ? readFileSync(abs("factory/CONTRACT.md"), "utf8") : ""; const first = nextRequirement(contract); const oldTests = testFiles(root);
    if (behind.length) ctx.ui.notify(`factory: a light plan adds its requirements to the contract only. ${behind.join(", ")} (written by this project's flow while planning) will not be updated, so it will no longer describe the whole product. Use /factory new for a change that must keep it in step.`, "info");
    await begin(ctx, { idea, mode: ok.mode, flow: on, named: ref, auto, more: { path: flow.id, ...(archived ? { archived } : {}), ...(behind.length ? { behind } : {}) },
      vars: { ...Object.fromEntries(Object.entries(flow.limits || {}).map(([k, v]) => [`limits.${k}`, String(v)])), howto: fixHowTo(root),
        existing: contract ? "It exists: keep it, and append a section `## Change: <short title>` with the subsections `### Task`, `### Not doing` and `### Requirements`." : "Write it with the sections `## Task`, `## Not doing` and `## Requirements`, at most 25 lines.",
        // The numbering goes on where the contract stopped, so `[R1]` in a test never means two requirements (#95).
        numbering: first > 1 ? `R${first}, R${first + 1}, … (the contract already uses R1 to R${first - 1}: the first free number is R${first}, and no number is used twice)` : "R1, R2, …",
        regress: oldTests.length ? `, and after it the acceptance tests that already exist (${oldTests.join(", ")}), joined with &&, so the change cannot break what was delivered` : "" } });
  }
  /** What an attempt on a path leaves that the next planning must not find: the plan, its approval and evidence, and what the path's stages write anew (for a change, the test list too). */
  const attemptFiles = (flow: Flow) => [PLAN, APPROVALS, "factory/evidence", ...flow.stages.map((st) => st.produces).filter(Boolean), ...(flow.mode === "change" ? [TESTS] : [])];
  /**
   * A task that turned out to be more than its path goes up to the path its flow names (#241, #242, #269): the attempt's
   * plan, approval, note and test list are put away, a test the attempt wrote and git does not track is deleted (a change
   * starts on a clean tree), and the same request is planned on the bigger path. Returns why not, or "".
   */
  let carried = "";   // what an attempt on a smaller path leaves for the planning that follows it (#254)
  async function leavePath(ctx: any, why: string, full = false): Promise<string> {
    if (running || scanning) return "factory: stop the run before you change the path";
    const idea = planning?.idea || ""; const flow = flowNow(); const from = profileNow();
    if (!idea || !flow || !flow.exits?.bigger) return "factory: no fix or light plan is open here whose task could take a bigger path";
    // #278: code walks up. The smallest path that can run here and takes the reason the task left for; a person may name the
    // full path instead. A build that did not hold (no reason from a check) goes one path up.
    const reason: Leave = planning?.leave || { kind: "red", text: why };
    const to = full ? "full" : pathsAbove(pathFlows(), flow, await folderNow(), reason)[0];
    // #254: what the attempt built is taken out of the project before the same request is planned again. The run's work
    // stays on a branch of its own; the factory's branch goes back to the commit the run started from; files the build left
    // untracked go (the run started on a committed tree, so they are the attempt's).
    const gitc = (...a: string[]) => spawnSync("git", ["-c", "user.name=pi-factory", "-c", "user.email=pi-factory@localhost", ...a], { cwd: root, encoding: "utf8" });
    const evs = readEvents(root); const since = evs.map((e) => e.event === "planning" && !!e.path).lastIndexOf(true);
    const g = evs.slice(since + 1).reverse().find((e) => e.event === "git" && e.on && e.commit);
    let kept = "";
    if (g && gitc("branch", "--show-current").stdout.trim() === g.branch && gitc("cat-file", "-e", `${g.commit}^{commit}`).status === 0) {
      kept = `${g.branch}-attempt-${new Date().toISOString().replace(/\D/g, "").slice(0, 14)}`;
      gitc("branch", kept, "HEAD"); gitc("reset", "-q", "--hard", String(g.commit)); gitc("clean", "-fdq", "--", ".", ":!factory"); gitc("worktree", "prune");
    }
    if (flow.mode === "change") {
      // The attempt's new test and what it needs, in the project's own tree: not tracked yet, or committed only by the run's own start.
      const mine = [...changeTestFiles(root), ...changeSupportFiles(root)].filter((f) => gitc("ls-files", "--error-unmatch", "--", f).status !== 0 || (!!kept && gitc("cat-file", "-e", `${g!.commit}^:${f}`).status !== 0));
      for (const f of mine) rmSync(abs(f), { force: true });
      if (kept && mine.length) { gitc("add", "-A", "--", ...mine); gitc("commit", "-q", "--no-verify", "-m", "factory: the fix attempt is put away", "--", ...mine); }
    }
    // A light change only added to the contract, which stays.
    const dest = archive(attemptFiles(flow).filter((f) => flow.mode === "change" || f !== "factory/CONTRACT.md")) || `factory/.archive/${new Date().toISOString().replace(/[:.]/g, "-")}`;
    const before = planning; planning = null; loadPlanOnly();
    log("path-left", { from, to, kind: reason.kind, why, archived: dest, ...(kept ? { kept, back: String(g!.commit) } : {}) });
    // The next path is told what was tried and why it was not enough.
    carried = `A ${from} attempt at this request was stopped: ${why}.${kept ? ` What it changed is kept on the branch ${kept} for reference; the project is back as it was before it.` : ""} Plan from the project as it is now.`;
    let said = "";
    await startPath(to, idea, { ...ctx, ui: { ...ctx.ui, notify: (t: string, level?: string) => { said = String(t); try { ctx.ui.notify(t, level); } catch { /* no terminal */ } } } }, false, false);
    const now = ((): Planning | null => planning)();
    carried = "";
    if (!now?.active) { planning = before ? { ...before, active: false } : null; savePlanning(); return said || `factory: the ${to} path did not start`; }
    return "";
  }
  /** The documents the flow's stages wrote outside factory/ (a framework pack's stories and PRD), which a light plan leaves as they are (#95). */
  const lightBehind = (): string[] => flowDocs().map((p) => p.replace(/\*\*$/, "")).filter((p) => existsSync(abs(p)));
  /** The paths the task of the shorter path taken here can go up to (#278), for the reason its planning left for, or for a build that did not hold. A path that plans a change runs in an existing project. */
  const aboveNow = (): string[] => { const f = flowNow(); return f?.exits?.bigger ? pathsAbove(pathFlows(), f, { files: 1, existing: f.mode === "change" }, planning?.leave || { kind: "red" }) : []; };
  /** The one-screen plan of a shorter path, in the human's words: what, what not, which files, which test, which limits. */
  function lightView() {
    const profile = profileNow(); if (!plan || profile === "full") return null;
    const c = existsSync(abs("factory/CONTRACT.md")) ? readFileSync(abs("factory/CONTRACT.md"), "utf8").split("\n") : [];
    const sec = (h: string) => { let at = -1; c.forEach((l, i) => { if (new RegExp(`^#{2,3}\\s+${h}\\b`).test(l)) at = i; }); if (at < 0) return ""; const out: string[] = []; for (let i = at + 1; i < c.length && !/^#{1,3}\s/.test(c[i]); i++) out.push(c[i]); return out.join("\n").trim(); };
    const m = plan.milestones[0];
    // A note (#241, #278): its own sections and the command for the tests nearby.
    const flow = flowNow();
    const note = byNote(flow) ? { note: true, fix: profile === "fix", bug: sec("Bug"), cause: sec("Cause"), change: sec("Change"), keep: sec("Must not change"), nearby: plan.baseline?.run || "" } : {};
    // Why the task leaves the path when it does, and where it can go from here, the smallest path first.
    const leaves = { leaves: planning?.leaves || "", above: aboveNow(), limits: flow?.limits || {} };
    return { ...note, ...leaves, task: sec("Task"), notDoing: sec("Not doing"), requirements: sec("Requirements"), goal: m?.goal || "", gate: m?.gate || "",
      files: [...new Set((m?.steps || []).flatMap((x) => x.files || []))], steps: (m?.steps || []).map((x) => ({ id: x.id, goal: x.goal })), budget: plan.budget || {}, cap: plan.cap?.runTokens || 0,
      tests: testFiles(root), ready: !!planning?.active && !planning.problems.length,
      behind: lightBehind() };
  }
  /** The main session's own share of a milestone is a record too, so its tokens and cost show beside the workers'. */
  /** What the context layer had for the main session as it entered each milestone (#141), attached to its record. */
  const mainContext = new Map<string, Context | undefined>();
  function mainUse(u: any, ctx?: any) {
    const mid = plan?.milestones[current]?.id; if (!mid) return;
    const k = `main-${runNo}-${mid}`; let r = mainRecs.get(k);
    if (!r) { r = { id: k, run: runNo, label: "main session", role: "main", milestone: mid, stage: "build", model: mainModel(ctx), started: msStart || Date.now(), turns: 0, tokensIn: 0, tokensOut: 0, cost: 0, branch: G.branch, worktree: "", lines: [], now: "", cwd: ".", piSession: session.id, logFile: session.file, ...(mainContext.get(mid) ? { context: mainContext.get(mid) } : {}) }; mainRecs.set(k, r); agents.push(r); }
    r.turns++; r.tokensIn += u?.input || 0; r.tokensOut += u?.output || 0; r.cost += u?.cost?.total || 0; r.ended = Date.now(); r.now = awaiting ? "wrote the approach note" : "built in the main session";
  }
  /** While planning there is no milestone yet, but the conversation still costs: one record per pi session, stage "planning". */
  let planRec: Rec | null = null; let planDirty = false;
  function planUse(u: any, ctx: any) {
    if (!session.id) return; const k = `main-plan-${session.id}`;
    if (!planRec || planRec.id !== k) planRec = readRecs(root).filter((r) => r.id === k).pop() || { id: k, run: 0, label: "main session", role: "main", milestone: "", stage: "planning",
      model: ctx?.model?.provider && ctx?.model?.id ? `${ctx.model.provider}/${ctx.model.id}` : modelArg, started: Date.now(), turns: 0, tokensIn: 0, tokensOut: 0, cost: 0, worktree: "", lines: [], now: "", cwd: ".", piSession: session.id, logFile: session.file };
    const r = planRec; r.lines = r.lines || [];
    r.turns++; r.tokensIn += u?.input || u?.inputTokens || 0; r.tokensOut += u?.output || u?.outputTokens || 0; r.cost += u?.cost?.total || 0; r.ended = Date.now(); r.now = `planning: ${planning?.stage || ""}`; planDirty = true;
  }
  const savePlanRec = () => { if (planRec && planDirty) { try { saveRec(root, planRec); planDirty = false; } catch { /* no folder */ } } };
  const saveMain = () => { for (const r of mainRecs.values()) { try { saveRec(root, r); } catch { /* no folder */ } } };

  function groupFaults(m: Milestone): string[] {
    const faults = deriveWaves(m).faults;
    for (const st of m.steps || []) { if (!st.files?.length) faults.push(`${m.id}/${st.id}: no files`); for (const f of st.files || []) if (isLocked(f)) faults.push(`${m.id}/${st.id}: ${f} is locked`); }
    return faults;
  }
  const verdicts = new Map<string, string>();   // "M1/step" → last worker verdict
  /**
   * Why the last attempt at this step was stopped, told to the next attempt (#141). Read from the run record, not kept in
   * memory: a new Run, or pi started again, still knows. Only attempts under the approval in force count; one that a stop cut short says nothing about the step.
   */
  /** The run record the context layer reads (#141): every session record, the log, and when the approval in force was given. */
  const runRecord = (): RunRecord => { const knowledge = knowledgeItems(root, plan);
    return { recs: [...new Map([...readRecs(root), ...agents].map((r) => [r.id, r])).values()], events: readEvents(root), since: approvedSince(), knowledge, version: knowledgeVersion(knowledge), lessons: readLessons(root).lessons, bundles: Array.isArray(plan?.bundles) ? plan!.bundles : [] }; };
  /**
   * The project commands a worker or fixer can run through the `check` tool (#141 step 6), one line each with what it does.
   * Code search itself comes as the factory_semble MCP server (codesearch.ts, #168); a plan command for it still works.
   */
  const commandsLine = (): string => { const c = Object.entries(plan?.commands || {}) as [string, any][];
    return c.length ? `\nProject commands (run them with the \`check\` tool instead of writing scripts): ${c.map(([n, x]) => `${n}${x?.description ? ` (${String(x.description).slice(0, 120)})` : ""}`).join("; ")}.` : ""; };
  /** Whether the context holds earlier work, not only knowledge: then it replaces the single piece of evidence a retry used to get. */
  const hasPast = (c: Context) => c.sections.some((x) => x.id !== "knowledge" && x.id !== "notes" && x.id !== "lessons");
  // ---------- experience (#200): lessons from the run record ----------
  const allRecs = (): Rec[] => [...new Map([...readRecs(root), ...agents].map((r) => [r.id, r])).values()];
  /**
   * At each stop code looks at the log: a refusal or a "step too big" that shows in two or more sessions becomes a proposed
   * lesson (a file in factory/lessons/, never given to a session until a person accepts it), and the accepted ones are counted.
   * No model takes part. It never fails a stop.
   */
  function learn() {
    try {
      if (SPAWNED || !plan) return;
      const events = readEvents(root), recs = allRecs(); const now = new Date().toISOString();
      adoptLessons();
      const fresh = propose(root, events, { plan, root, piFactory: FACTORY_VERSION, revision: events.filter((e) => e.event === "approved").length, now: new Date().toISOString(), models: Object.fromEntries(recs.map((r) => [r.id, r.model || ""])) });
      for (const l of fresh) log("lesson-proposed", { id: l.id, kind: l.kind, title: l.title, sessions: l.evidence.sessions, count: l.evidence.count });
      recordEffects(root, recs, events);
      for (const r of retire(root, userHome(), recs, events, { plan, root, now })) log("lesson-retired", { id: r.id, why: r.why, version: lessonsVersion(readLessons(root).lessons) });
    } catch (e: any) { log("lesson-failed", { why: String(e?.message || e).slice(0, 300) }); }
  }
  /** The variables the last run set to keep its commands off the network, so that the next run starts from the person's own environment. */
  let offlineSet: Record<string, string | undefined> = {};
  /**
   * What a bundle says under `offline` (#134 B). The fetch commands run once, here, by the harness, with the person's own
   * environment and a time limit, and only when every manifest that exists (go.mod, pom.xml) is in the plan's approved
   * files: then what is downloaded is what a person approved. After that the bundle's variables are set for the whole run,
   * so a worker's build, a gate and the test check cannot download anything. Returns why the run cannot start, or "".
   */
  async function fetchDependencies(fromScaffold: string[] = []): Promise<string> {
    for (const [k, v] of Object.entries(offlineSet)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    offlineSet = {};
    const off = offlineOf(installedBundles(root, plan)); const here = off.manifests.filter((f) => existsSync(abs(f)));
    // A manifest the scaffold step has just written comes unchanged from the approved bundle, so it counts as approved (#135).
    const approved = new Set([...Object.keys(readApprovals().files || {}), ...fromScaffold]);
    if (off.fetch.length && here.length && here.every((f) => approved.has(f))) {
      for (const cmd of off.fetch) {
        const t0 = Date.now(); const r = await shell(cmd, root, DEPS_MS);
        log("deps-fetched", { command: cmd, ok: r.code === 0, ms: Date.now() - t0, manifests: here, ...(r.code === 0 ? {} : { out: tail(r.out, 12) }) });
        if (r.code !== 0) return `The dependencies the approved ${here.join(", ")} name${here.length === 1 ? "s" : ""} could not be fetched (\`${cmd}\`, ${Date.now() - t0 >= DEPS_MS ? `stopped after ${Math.round(DEPS_MS / 60000)} min` : `exit ${r.code}`}):\n${tail(r.out, 12).trim()}`;
      }
    } else if (off.fetch.length) log("deps-fetched", { skipped: here.length ? `not approved: ${here.filter((f) => !approved.has(f)).join(", ")}` : `no ${off.manifests.join(" or ") || "manifest"} yet` });
    for (const [k, v] of Object.entries(off.env)) { offlineSet[k] = process.env[k]; process.env[k] = v; }
    return "";
  }
  /** The models this project's sessions run on: the one pi was started with, and the ones the settings give a role. */
  const modelsInUse = (): string[] => [...new Set([modelArg, seenModel, ...Object.values((settings().models || {}) as Record<string, string>)].filter((m) => typeof m === "string" && m))];
  /** Lessons about the harness's own rules that a person accepted in another project, for a model in use here, come in once (#200). Never fails its caller. */
  function adoptLessons() {
    try { if (SPAWNED) return; for (const l of adopt(root, userHome(), modelsInUse())) log("lesson-adopted", { id: l.id, model: l.when.model, title: l.title, version: lessonsVersion(readLessons(root).lessons) }); }
    catch (e: any) { log("lesson-failed", { why: String(e?.message || e).slice(0, 300) }); }
  }
  /** The accepted lessons for the main session, as a paragraph for its next prompt; what was given is logged, so that their effect can be counted. "" when there is none. */
  function mainLessons(): string {
    const mine = lessonsFor(readLessons(root).lessons, { role: "main", bundles: Array.isArray(plan?.bundles) ? plan!.bundles : [], model: modelArg }).given;
    if (!mine.length) return "";
    log("lessons-given", { session: mainSession(), role: "main", lessons: mine.map((l) => l.id) });
    return `What this session ran into before in this project (lessons a person accepted). Follow them:\n${mine.map((l) => `- ${l.text}`).join("\n")}`;
  }
  /** A person's answer to a lesson: accept it (with other wording, if they give it), not now, or drop it. Returns why it is refused, or "". */
  function lessonAnswer(id: string, to: string, text?: string): string {
    const state = ({ accept: "accepted", "not-now": "not-now", drop: "dropped" } as Record<string, Lesson["state"]>)[to];
    const all = readLessons(root).lessons; const l = all.find((x) => x.id === id);
    if (!state) return "use accept, not-now or drop";
    if (!l) return `${id || "that"} is not a lesson of this project${all.length ? `. The lessons: ${all.map((x) => `${x.id} (${x.state})`).join(", ")}` : ": there is none yet"}`;
    const r = move(l, state, "person", new Date().toISOString(), text !== undefined && text.trim() ? { text } : {});
    if (!r.lesson) return r.fault!;
    writeLesson(root, r.lesson);
    // A lesson about the harness's own rules travels with the model (#200): accepted, it is copied to the home folder; dropped, it stops travelling.
    const travel = state === "accepted" ? share(userHome(), r.lesson) : state === "dropped" && l.state === "accepted" ? unshare(userHome(), l, "dropped", new Date().toISOString(), "dropped in a project") : false;
    log(`lesson-${state}`, { id, ...(r.lesson.text !== l.text ? { reworded: true } : {}), ...(travel ? { home: state === "accepted" ? "shared" : "dropped" } : {}), version: lessonsVersion(readLessons(root).lessons) });
    return "";
  }
  /** What the planner is told when it sizes steps: what one worker session managed in this project so far, by code from the session records, and the lessons a person accepted for planning. */
  const plannerExperience = (): string => {
    // The test check's reference that was stopped at a limit is the first line of the table (#199, point 7).
    const big = planning?.testcheck?.tooBig ? tooBigLine(planning.testcheck.tooBig, planning.mode || "new") : "";
    const table = [big, sizingTable(allRecs())].filter(Boolean).join("\n"); const mine = lessonsFor(readLessons(root).lessons, { role: "planner", bundles: Array.isArray(plan?.bundles) ? plan!.bundles : [] }).given;
    return [table ? `What one worker session managed in this project so far (counted by the harness from the session records). Size the steps by it: a step like one that was too big must be smaller.\n${table}` : "",
      mine.length ? `What earlier planning in this project ran into (lessons a person accepted). Follow them:\n${mine.map((l) => `- ${l.text}`).join("\n")}` : ""].filter(Boolean).join("\n\n");
  };
  /** What the layer tells this session (#141): worked out from the run record, given to the model, and kept on its record for the window. */
  const told = (role: string, w: Where): Context => contextFor(role, { ...w, model: (settings().models || {})[modelRole(role)] || modelArg }, runRecord(), policyOf(plan), true);
  const lastAttempt = (key: string): Rec | undefined => {
    const [ms, step] = [key.slice(0, key.indexOf("/")), key.slice(key.indexOf("/") + 1)];
    return [...new Map([...readRecs(root), ...agents].map((r) => [r.id, r])).values()]
      .filter((r) => r.role === "worker" && r.milestone === ms && r.step === step && r.ended && r.verdict !== "interrupted" && r.started >= approvedSince()).sort((a, b) => a.started - b.started).at(-1);
  };
  const lastGuard = (key: string): string => lastAttempt(key)?.retryNote || "";
  // In workers.ts (#149).
  const workersPart = makeWorkers({
    get codeSearch() { return codeSearch; }, get current() { return current; }, set current(v) { current = v; }, get gateWatch() { return gateWatch; }, set gateWatch(v) { gateWatch = v; },
    get lastCtx() { return lastCtx; }, get msStart() { return msStart; }, set msStart(v) { msStart = v; }, get plan() { return plan; }, get root() { return root; },
    get runNo() { return runNo; }, get running() { return running; }, get slots() { return slots; }, get tokensOut() { return tokensOut; }, set tokensOut(v) { tokensOut = v; },
    BLAME_MAX, PASS_LINE, WORKER_FILES, abs, agents, approachApproved, budgetLeft, budgetStop, capNow, commandsLine, commitAll, dropWorktree, evDir, fanned, gate, gateWatches,
    graphRun: (...a: any[]) => (graphRun as any)(...a), groupFaults, hasPast, healthWaived, home, kill, lastGuard, escalation: () => settings().models?.escalation || "", lastVerdict: (key) => lastAttempt(key)?.verdict || "", lightTriggers, lockBroken, log, makeWorktree, mergeWorktree,
    nextRed, pi, procLabel, procOf, procs, pushState, runGraph: (...a: any[]) => (runGraph as any)(...a), runPi, rv, sessionBudget, stop, tail, told, verdicts
  });
  const { overCap, runChecker, workerMilestone, buildWithWorkers, advance } = workersPart;
  // ---------- graph runs (issue #2): milestones whose needs are delivered are built at the same time, each in its own worktree ----------
  /** A plan with `needs` on a milestone, with git on: otherwise the milestones run one at a time, in listed order (always a valid order). */
  const graphRun = () => !!plan && G.on && !WORKER_FILES && !READ_ONLY && milestoneGraph(plan).graph;
  const inFlight = new Set<string>();             // milestones being built in their worktree now
  const built = new Map<string, Place>();         // built and committed in their worktree, waiting for their turn to merge
  const handedBack = new Map<string, Place>();    // still red after the workers: their work merges, then the main session takes over
  const paused = new Map<string, string>();       // milestone → why it waits for the human (this run)
  const pausedKind = new Map<string, StopKind>(); // milestone → the kind of that wait, where the pause said one
  let graphLogged = false;
  const notWorker = new Set<string>();           // ready milestones the main session builds (asked once per run)
  // In graph-run.ts (#149).
  const graphRunPart = makeGraphRun({
    get current() { return current; }, set current(v) { current = v; }, get graphLogged() { return graphLogged; }, set graphLogged(v) { graphLogged = v; },
    get lastCtx() { return lastCtx; }, get plan() { return plan; }, get root() { return root; }, get running() { return running; }, G, buildWithWorkers, built, commitAll, deliver,
    fanned, gate, git, handedBack, home, inFlight, isDelivered, linkShared, lockBroken, log, notWorker, paused, pausedKind, placeOf, pushState, recordMetrics, rv, serial, stop,
    tail, workerMilestone
  });
  const { runGraph } = graphRunPart;
  /** Find the first milestone at or after `from` whose gate is red. Green gates cost no model call. */
  /** `known`: the gate of milestone `from` on the tree as it is now, already run and logged (#35). */
  async function nextRed(from: number, known?: GateResult): Promise<{ index: number; result?: GateResult }> {
    for (let i = from; i < plan!.milestones.length; i++) {
      const m = plan!.milestones[i];
      if (lockBroken()) return { index: -2 };
      const r = i === from && known ? known : await gate(m);
      if (r !== known) log("gate", { milestone: m.id, pass: r.pass, ms: r.ms, by: "harness-scan", out: tail(r.output, 30) });
      if (!r.pass) return { index: i, result: r };
      if (running && !snapshotNames(root).includes(m.id)) snapshot(root, m.id);
      // A green gate is not delivery: the milestone still passes the pipeline (review and whatever the plan adds), then it is committed.
      if (running && !WORKER_FILES && !READ_ONLY) { current = i; if (!(await deliver(m))) return { index: -2 }; }
    }
    return { index: -1 };
  }

  const brief = (m: Milestone, r: GateResult) =>
    [
      `Milestone ${m.id} of ${plan!.milestones.length}: ${m.goal}`,
      `The spec is ${plan!.contract}. The gate is \`${m.gate}\` and it is red now:`,
      "```", tail(r.output), "```",
      "Make the gate pass. When you stop, the harness runs the gate and tells you what comes next.",
      ...(plan!.commands ? ["Commands (call them with the `check` tool instead of writing scripts): gate, " + Object.keys(plan!.commands).join(", ")] : []),
    ].join("\n");

  /** The run ends here. `kind` says why, set by the code that raises the stop (#127): nothing reads it back out of the text. */
  /** The end of a run: every gate green, and the plan's human gates, if it has any (#162: never an empty list). */
  function allGreen(): string {
    const human = (plan!.humanGates || []).map((g) => `- ${g}`).join("\n");
    return `all ${plan!.milestones.length} gates are green${human ? `. Human gates left:\n${human}` : ""}`;
  }
  function stop(ctx: any, why: string, level: string, kind: StopKind) {
    running = false;
    for (const p of procs) kill(p);
    saveMain(); rmSync(abs("factory/.run.lock"), { force: true });
    log("stop", { reason: why, kind, turns, tokensIn, tokensOut });
    learn();
    recordMetrics(ctx || lastCtx, why);
    try { (ctx || lastCtx)?.ui.notify(`factory: ${why}`, level); } catch { /* no terminal */ }
    autopilot.poke(ctx || lastCtx, 50);
  }
  /** Stop, from the window or the terminal: the workers end, and pi's own turn is interrupted too, as the cap and the budget do (#127). */
  function stopByHuman(ctx: any) {
    autopilot.off("a person pressed Stop");   // the person takes over: autopilot decides nothing after this (#190)
    stop(ctx, "stopped by the human", "info", "you stopped it");
    try { ctx.abort?.(); } catch { /* idle: there is no turn to interrupt */ }
  }

  // ---------- events ----------
  /** Remember which pi session works on this project: shown in the window, listed in factory/sessions.jsonl. */
  function noteSession(ctx: any, reason: string) {
    try {
      const id = ctx.sessionManager.getSessionId?.() || ""; const file = ctx.sessionManager.getSessionFile?.() || "";
      if (!id || (!plan && !planning) || WORKER_FILES || READ_ONLY) return;
      const fresh = id !== session.id; session = { id, file };
      if (!pi.getSessionName?.()) pi.setSessionName?.(`factory · ${(planning?.idea || plan?.name || "").slice(0, 50)}`);
      if (fresh) { mkdirSync(abs("factory"), { recursive: true }); appendFileSync(abs("factory/sessions.jsonl"), JSON.stringify({ at: new Date().toISOString(), id, file, reason, model: mainModel(ctx), stage: planning?.active ? planning.stage : plan ? "build" : "" }) + "\n"); }
    } catch { /* ephemeral session */ }
  }
  const sessionList = () => { try { return readFileSync(abs("factory/sessions.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).slice(-8).reverse(); } catch { return []; } };
  pi.on("session_start", async (e: any, ctx: any) => {
    loadPlan(ctx.cwd); noteSession(ctx, e?.reason || "start");
    if (!WORKER_FILES && !READ_ONLY) fillChanged().then(() => recordMetrics(ctx)).catch(() => {});
    // "Start over" replaced the session: reopen the window and begin the interview with an empty context.
    if (planning?.autostart && !WORKER_FILES && !READ_ONLY) {
      planning.autostart = false; savePlanning();
      if (ctx.hasUI) { try { await openWindow(ctx); } catch { /* no window */ } }
      const st = projectFlow(root, planning.mode || "new").stages.find((x) => x.id === planning!.stage);
      if (planning.stage === "interview" || !st) say(stagePrompt("1-interview.md", { idea: planning.idea, bundles: catalogText(root) }, root), ctx);
      else await enterStage(st, ctx, { idea: planning.idea, summary: "" });
    }
  });
  // Chat feed for the window: what the human and the model said, and one line per tool call.
  const addChat = (role: string, text: string) => { if (!text.trim()) return; chat.push({ role, text: text.slice(0, 6000), at: new Date().toISOString() }); if (chat.length > 400) chat.shift(); pushState(); };
  pi.on("message_end", async (event: any, ctx: any) => {
    metricsChanged();
    const m = event.message; if (!m || (m.role !== "assistant" && m.role !== "user")) return;
    // A provider error ends a turn without an answer (#119). pi may try the call again, so only the last message of the run counts.
    if (m.role === "assistant" && !SPAWNED && m.stopReason !== "aborted") {
      mainErr = m.stopReason === "error" ? { text: firstLine(m.errorMessage), model: m.model ? `${m.provider ? m.provider + "/" : ""}${m.model}` : mainModel(ctx) } : null;
      if (mainErr) log("model-error", { model: mainErr.model, role: "main", session: session.id, error: mainErr.text });
    }
    const text = typeof m.content === "string" ? m.content : (m.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");
    // A stage prompt is long and written by the harness: show one line for it, not the whole text.
    const stage = m.role === "user" && text.match(/^# (Planning stage [^\n]+)/);
    if (m.role === "assistant") { watch?.message(); clearLive(); if (text.trim()) lastAssistant = text; }
    addChat(stage ? "tool" : m.role, stage ? `harness → pi: ${stage[1]}` : text);
  });
  // Live text: what the model is writing and thinking right now, sent to the window a few times per second.
  let live = { text: "", thinking: "" }; let liveTimer: any = null;
  const pushLive = () => { liveTimer = null; if (win) { try { win.send(`window.__factory(${JSON.stringify({ live }).replace(/</g, "\\u003c")});`); } catch { /* closed */ } } };
  pi.on("message_update", async (event: any, ctx: any) => {
    const m = event.message; const d = event.assistantMessageEvent;
    if (d?.type === "thinking_delta" && d.delta) { const why = planWatch()?.thinking(String(d.delta)); if (why) holdMain(ctx, "thinking", why); }
    if (!win) return;
    if (m && Array.isArray(m.content) && m.content.length) {
      live = { text: m.content.filter((c: any) => c.type === "text").map((c: any) => c.text || "").join("\n").slice(-6000),
        thinking: m.content.filter((c: any) => c.type === "thinking").map((c: any) => c.thinking || c.text || "").join("\n").slice(-600) };
    } else if (d?.delta) {          // no partial message on this event: build the text from the deltas
      if (d.type === "text_delta") live.text = (live.text + d.delta).slice(-6000);
      else if (d.type === "thinking_delta") live.thinking = (live.thinking + d.delta).slice(-600);
    } else return;
    if (!liveTimer) liveTimer = setTimeout(pushLive, 200);
  });
  const clearLive = () => { live = { text: "", thinking: "" }; pushLive(); };
  pi.on("tool_execution_start", async (event: any) => {
    const a = event.args || event.input || {};
    if (event.toolName === "ask_human") return;
    addChat("tool", `${event.toolName} ${String(a.path || a.command || a.name || "").split("\n")[0].slice(0, 110)}`);
  });
  pi.on("agent_start", async () => { working = true; modelError = null; pushState(); });
  // A session the factory started connects only the MCP servers the plan gave it, as defined in factory/mcp.json.
  // Values such as \${TOKEN} are filled in by pi from the environment when it connects; the factory never reads or logs them.
  const mcpRegistered: string[] = [];   // what the loaded record names as connected (#184)
  if (SPAWNED && ALLOWED.mcp.length) {
    try { const defs = { ...ALLOWED.servers, ...(ALLOWED.mcpFile ? mcpServers(dirname(dirname(ALLOWED.mcpFile))) : null) }; for (const name of ALLOWED.mcp) if (defs[name]) { pi.registerMcpServer(name, defs[name]); mcpRegistered.push(name); } }
    catch (e: any) { log("mcp-failed", { why: String(e?.message || e).slice(0, 200) }); }
  }
  // A session the factory started takes stock of what pi loaded into it, once, before its first model call (issue #6, step 1).
  let stocked = false;
  pi.on("before_agent_start", async (event: any) => {
    const file = process.env.PI_FACTORY_LOADED; if (!SPAWNED || !file || stocked) return; stocked = true;
    try {
      const loaded = inventory(pi, event?.systemPromptOptions, SELF, ALLOWED, mcpRegistered);
      mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(loaded));
      log("loaded", { session: relative(dirname(file), file).replace(/\.loaded\.json$/, ""), ...loaded });
    } catch { /* recording must never stop a worker */ }
  });
  pi.on("agent_settled", async (event: any, ctx: any) => {
    working = false; turnPending = false; clearLive();
    // Autopilot looks once the harness has done its part: the stage checked, an automatic fix round sent (#190).
    settling = true; try { await settled(event, ctx); } finally { settling = false; if (!SPAWNED && !WORKER_FILES && !READ_ONLY) autopilot.poke(ctx, 50); }
  });
  async function settled(event: any, ctx: any) {
    const fixRound = autoFixOpen; autoFixOpen = false;
    if (mainErr && !event?.aborted) {
      // The model never ran, so this was no try of pi's (#119): the round is not counted, and no further round is sent.
      const e = mainErr; mainErr = null; let note = "";
      if (fixRound && planning?.autoFix?.n) { planning.autoFix.n--; savePlanning(); log("auto-fix", { stage: planning.stage, stopped: "model-error" }); note = "The automatic checks stopped here, and this one was not counted as a try"; }
      modelFailed(e.text, e.model, "main session", ctx, note);
      if (planning?.active) await refreshProblems();
      return pushState();
    }
    if (!planning?.active) return pushState();
    await refreshProblems();
    if (!event?.aborted) autoFix(ctx);
  }
  /**
   * A failed stage check is not the human's problem: send it straight back to pi, up to 3 times per stage.
   * The human is only asked when pi is waiting for a decision, or when pi could not fix it.
   */
  let lastAssistant = "";
  const AUTO_FIX_MAX = 3;
  /** The interview goes on until pi has written the decisions down. From then on its file is checked and sent back like any stage's. */
  const interviewOpen = (problems: string[]) => problems.some((x) => /does not exist yet|has not finished yet/.test(x));
  const piAsksHuman = () => /\?\s*$/.test(lastAssistant.trim().slice(-400)) || /\b(should I|shall I|do you want|let me know|your call|which (one|option))\b/i.test(lastAssistant.slice(-400));
  function autoFix(ctx: any, resume = false): boolean {
    if (!planning?.active || !planning.problems.length || pending || working) return false;
    const st = projectFlow(root, planning.mode || "new").stages.find((x) => x.id === planning!.stage); if (!st?.prompt || (planning.stage === "interview" && interviewOpen(planning.problems))) return false;
    if (planning.leaves) return false;            // the task is more than its path: that is not pi's to repair (#241)
    if (!resume && piAsksHuman()) return false;   // pi asked the human something: that is the human's turn
    const a = planning.autoFix?.stage === planning.stage ? planning.autoFix : { stage: planning.stage, n: 0 };
    if (a.n >= AUTO_FIX_MAX) return false;
    a.n++; planning.autoFix = a; autoFixOpen = true; savePlanning(); log("auto-fix", { stage: planning.stage, try: a.n, problems: planning.problems.slice(0, 6) });
    const unfinished = planning.problems.length === 1 && /has not finished this stage/.test(planning.problems[0]);
    // The second time a check fails, the refusal comes with what it was looking for (#246): the file's shape, as a filled example.
    const shape = a.n >= 2 ? shapeText(planning.problems, planning.mode || modeNow(), { light: profileNow() === "light", ...(byNote(flowNow()) ? { note: profileNow() === "fix" ? "fix" as const : "light" as const } : {}), request: autopilot.on() ? fullRequest(planning.idea, root) : "" }) : "";
    if (shape) log("shape-shown", { stage: planning.stage, try: a.n, files: [...new Set(planning.problems.map(shapeOf).filter(Boolean))].map((x) => SHAPE_FILE[x as Shape]) });
    say(resume || unfinished
      ? `This planning step is not finished (the harness check says: ${planning.problems.join("; ")}). Continue where you stopped and finish it.`
      : `The harness checked this planning step and it is not done (automatic check ${a.n} of ${AUTO_FIX_MAX}). Fix these, then stop:\n- ${planning.problems.join("\n- ")}${shape ? `\n\n${shape}` : ""}`, ctx);
    return true;
  }

  /** What a stage is told when autopilot decides (#244), after its own prompt. */
  const unattendedNote = (stage: string) => { const t = autopilot.on() ? autopilotNote(stage, autopilotSettings(settings().autopilot, process.env).limits) : ""; return t ? `\n\n${t}` : ""; };
  /** A tool that is neither pi's own nor pi-factory's: an MCP tool, or one an allowed extension registered. */
  const outsideTool = (name: string) => {
    if (serverOf(name, {})) return true;
    const info = pi.getAllTools?.().find((t: any) => t.name === name)?.sourceInfo;
    return !!info && !["builtin", "pi-factory"].includes(origin(info, SELF));
  };
  // Every tool call is judged first (guard.ts): a `block` answer refuses it with its reason.
  const guardDeps = (o: { log?: GuardDeps["log"]; session?: Session; unattended?: boolean } = {}): GuardDeps => ({ root, plan, planning, log: o.log || log, isLocked, isDownload, lockedDocs, downloadPaths, outsideTool, session: o.session || SESSION,
    factoryActive: !!planning?.active || running || scanning, unattended: o.unattended ?? (!SPAWNED && autopilot.on()), ownCommands: () => ownCommands(root),
    tracked: (p) => spawnSync("git", ["ls-files", "--error-unmatch", "--", p], { cwd: root, stdio: "ignore" }).status === 0 });
  // pi's own session in a planning stage (#273, sessions/mainwatch.ts): the same call with the same result is refused, its
  // thinking is held to a worker's limits, and a stage has a budget of turns and tokens.
  let watch: ReturnType<typeof mainWatch> | null | undefined;
  function planWatch() {
    if (SPAWNED || WORKER_FILES || READ_ONLY || running || !planning?.active) return null;
    if (watch === undefined) { const l = planningLimits(settings().planning); watch = l ? mainWatch(l, thinkLimits(settings().thinking)) : null; }
    watch?.stage(planning.stage); return watch;
  }
  /** Interrupt pi's turn in a planning stage and say why: a person reads it, autopilot tells the session to finish the stage (three times at most). */
  function holdMain(ctx: any, kind: "thinking" | "budget", why: string) {
    const stage = planning?.stage || "";
    const text = `pi's own session was interrupted in planning stage ${stage}: ${kind === "budget" ? `the stage used ${why}` : why}. Nothing was lost: say "go on" in Chat`;
    log("main-held", { kind, stage, why }); addChat("error", text); watch?.message();
    try { ctx?.ui.notify(`factory: ${text}`, "warning"); } catch { /* no terminal */ }
    try { ctx?.abort?.(); } catch { /* no turn to interrupt */ }
    autopilot.stalled(ctx, text, false, true);
  }
  pi.on("tool_call", async (event: any) => {
    const no = toolCallVerdict(event, guardDeps()); if (no) return no;
    const again = planWatch()?.call(event.toolName, event.input);
    if (again) { log("regulated", { rule: "same-call", stage: planning?.stage, ...(typeof event.input?.command === "string" ? { command: event.input.command.slice(0, 160) } : { tool: event.toolName }) }); return { block: true, reason: again }; }
  });
  /** What a tool call returned, for the watch: a call that wrote something makes every result new again. */
  function watchResult(event: any) {
    const result = event.content ?? event.result ?? event.details; if (result === undefined) return;
    const cmd = event.toolName === "bash" ? String(event.input?.command || "") : "";
    planWatch()?.result(event.toolName, event.input, [result, !!event.isError], WRITE_TOOLS.has(event.toolName) || BASH_WRITES.test(cmd) || redirectTargets(cmd).some((t) => !t.startsWith("/dev/")));
  }
  /** /factory why [--role worker] [--autopilot] <command> (#245). */
  function why(text: string): string {
    let rest = text.trim(); let role: "main" | "worker" = "main"; let auto: boolean | undefined;
    for (let m: RegExpExecArray | null; (m = /^--(?:role\s+(main|worker)|(autopilot))\s+/.exec(rest)); rest = rest.slice(m[0].length)) { if (m[1]) role = m[1] as "main" | "worker"; else auto = true; }
    if (!rest) return "factory: name the command, e.g. /factory why curl https://example.com. --role worker judges it as an agent the harness starts; --autopilot judges it as pi's own session with autopilot on.";
    return whyCommand(rest, guardDeps({ unattended: role === "main" ? auto ?? autopilot.on() : false }), role);
  }

  // Lint hook: project-specific deterministic checks run right after each edit, so bugs surface one turn later, not at the gate.
  pi.on("tool_result", async (event: any) => {
    watchResult(event);
    if (!Array.isArray(plan?.lint) || !WRITE_TOOLS.has(event.toolName) || event.isError || !event.input?.path) return;
    const file = rel(event.input.path); const found: string[] = [];
    for (const l of plan!.lint!) {
      if (!globToRegex(l.files).test(file)) continue;
      const r = await pi.exec("bash", ["-c", l.run.split("{file}").join(`'${file}'`)], { cwd: root, timeout: 60_000 });
      if (r.code !== 0) found.push(tail(`${r.stdout || ""}${r.stderr || ""}`.trim(), 30));
    }
    if (!found.length) return;
    log("lint", { file, problems: found.length });
    return { content: [...(event.content || []), { type: "text", text: `\nLint found problems in ${file}. Fix them before you continue:\n${found.join("\n")}` }] };
  });

  // Structured questions: the model asks with options, the human answers with one click in the window.
  // Only the person's own pi offers it: nobody answers an agent the harness started, so it would only hand its decision away (#156).
  if (!SPAWNED) pi.registerTool({
    name: "ask_human",
    label: "Ask the human",
    description: "Ask the human ONE question with 2 to 4 short answer options. Put your recommended option first and name it in `recommended`. The human can click an option or type another answer. Use this for every interview question and every decision that is the human's to make.",
    parameters: Type ? Type.Object({
        question: Type.String({ description: "One question, one or two sentences" }),
        options: Type.Array(Type.Object({ label: Type.String({ description: "Short answer, 1 to 6 words" }), description: Type.Optional(Type.String({ description: "What choosing it means, one line" })) })),
        recommended: Type.String({ description: "The label you recommend. Always name one: the person sees it marked (#166)" }) })
      : { type: "object", properties: { question: { type: "string" }, options: { type: "array", items: { type: "object", properties: { label: { type: "string" }, description: { type: "string" } }, required: ["label"] } }, recommended: { type: "string" } }, required: ["question", "options", "recommended"] },
    async execute(id: string, params: any, signal: any, _onUpdate: any, ctx: any) {
      const options = (params.options || []).slice(0, 6);
      let answer: string; let refused = false;
      if (autopilot.on()) { const a = await autopilot.answerQuestion({ question: String(params.question), options, recommended: params.recommended }, ctx); answer = a.text; refused = a.refused; addChat("question", params.question); uncounted = id; }
      else if (win) {
        answer = await new Promise<string>((resolve) => {
          pending = { id, question: params.question, options, recommended: params.recommended, resolve };
          addChat("question", params.question); pushState();
          signal?.addEventListener?.("abort", () => { if (pending?.id === id) { pending = null; uncounted = id; resolve("(the human stopped the question)"); pushState(); } }, { once: true });
        });
      } else if (ctx.hasUI) {
        answer = (await ctx.ui.select(params.question, [...options.map((o: any) => o.label), "Other (I will type it)"])) || "(no answer)";
      } else { uncounted = id; answer = `No human is available. Go with your recommendation${params.recommended ? `: ${params.recommended}` : ""}, and record it as an assumption.`; }
      log("answer", { question: String(params.question).slice(0, 200), answer: answer.slice(0, 200) });
      // "Redo my last answer" is offered once the person has answered an interview question themselves (#118).
      if (uncounted === id) uncounted = ""; else if (planning?.active && planning.stage === "interview") { planning.answers = (planning.answers || 0) + 1; savePlanning(); }
      pushState();
      // A question autopilot did not answer (#244) comes back as what it is: a refusal with what to do instead.
      return { content: [{ type: "text", text: refused ? `Not answered. ${answer}` : `The human answered: ${answer}` }], details: { answer, ...(refused ? { refused } : {}) } };
    },
  });

  // Project commands as one tool: calling `check gate` costs a few tokens; writing a script costs hundreds.
  pi.registerTool({
    name: "check",
    label: "Check",
    description: "Run one of this project's named commands (see the list in the milestone brief or call with name \"list\"). Prefer this over writing ad-hoc scripts.",
    parameters: Type ? Type.Object({ name: Type.String({ description: "Command name, or \"list\"" }), args: Type.Optional(Type.String({ description: "Arguments for the command" })) })
      : { type: "object", properties: { name: { type: "string" }, args: { type: "string" } }, required: ["name"] },
    async execute(_id: string, params: any, _signal: any, _onUpdate: any, ctx: any) {
      if (!plan) loadPlan(ctx.cwd);
      const r = await runCommand(params.name, params.args, "model");
      return { content: [{ type: "text", text: r.text }], details: { code: r.code } };
    },
  });

  pi.on("turn_end", async (event: any, ctx: any) => {
    metricsChanged();
    if (!running && planning?.active && !WORKER_FILES && !READ_ONLY && !SPAWNED) {
      planUse(event.message?.usage, ctx);
      const u = event.message?.usage; const over = planWatch()?.turn(u?.output || u?.outputTokens || 0);
      if (over) holdMain(ctx, "budget", over);
    }
    if (!running || !plan) return;
    turns++; msTurns++;
    const u = event.message?.usage;
    if (u) { tokensIn += u.input || u.inputTokens || 0; tokensOut += u.output || u.outputTokens || 0; msTokens += u.output || u.outputTokens || 0; }
    mainUse(u, ctx); pushAgents();
    if (overCap()) {
      log("cap", { tokensOut, cap: capNow() });
      stop(ctx, `the run reached its cap of ${capNow()} output tokens, so it needs the human`, "warning", "token cap");
      ctx.abort(); return;
    }

    // Budget: a model that never stops is never gated, so check it mid-work.
    const b = plan.budget; if (!b) return;
    const minutes = (Date.now() - msStart) / 60000;
    if (awaiting) {
      // An approach note is a page of text, not a build: it has its own small limit, and the gate is not the measure here.
      const lim = { tokens: 12000, minutes: 8 };
      if (msTokens < lim.tokens && minutes < lim.minutes) return;
      const id = awaiting; approachOver++;
      log("approach-budget", { milestone: id, overrun: approachOver, minutes: Math.round(minutes), tokens: msTokens });
      msTokens = 0; msStart = Date.now();
      if (approachOver >= 2) {
        awaiting = ""; approachOver = 0; approachTries = 0;
        stop(ctx, `${id}: the approach note took too long (twice over ${lim.tokens / 1000}k tokens or ${lim.minutes} min). ${existsSync(abs(`approach/${id}.md`)) ? "A note is written: read it, then approve it or send it back" : "No note was written: tell pi in Chat what to decide, then Run"}`, "warning", "approach too long");
        ctx.abort(); return;
      }
      pi.sendUserMessage(`Stop exploring. Write approach/${id}.md now with what you know, in the required headings and bullets, and stop. Mark what you did not run as "Estimated:". One more overrun stops the run for the human.`, { deliverAs: "steer" });
      return;
    }
    const m = plan.milestones[current]; if (!m) return;
    mainOn = m.id;   // a turn of the main session during a run is spent on the current milestone
    if (!((b.turns && msTurns >= b.turns) || (b.minutes && minutes >= b.minutes) || (b.tokens && windowTokens(m.id) >= b.tokens))) return;
    if (lockBroken()) { ctx.abort(); return; }
    const r = await gate(m);
    const was = { turns: msTurns, minutes: Math.round(minutes) }; const overruns = closeWindow(m.id);
    log("budget", { milestone: m.id, overrun: overruns, pass: r.pass, ...was, tokensOut });
    if (r.pass) return; // the settle handler will advance when the model stops
    if (overruns >= (b.maxOverruns ?? 2)) {
      stop(ctx, `${m.id} used its budget ${overruns} times and is still red, so it needs the human`, "warning", "budget used up");
      ctx.abort();
      return;
    }
    pi.sendMessage({ customType: "factory", display: true, content:
      `⏱ Budget check for ${m.id}: ${Math.round(minutes)} min and the gate is still red.\n\`\`\`\n${tail(r.output, 25)}\n\`\`\`\n` +
      `Step back: say in two lines what works and what does not, pick the simplest approach that can pass the gate, and get a first version running before optimizing. ` +
      `One more budget overrun stops the run for the human.` }, { deliverAs: "steer" });
  });

  // The deterministic loop: after the model stops, the harness decides.
  pi.on("agent_before_settle", async (event: any, ctx: any) => {
    if (!running || !plan || WORKER_FILES || READ_ONLY) return;
    lastCtx = ctx; saveMain();
    // The model did not answer (#119): there is no work to gate, and the gate would only count an attempt against the milestone.
    if (mainErr) { const e = mainErr; mainErr = null; modelFailed(e.text, e.model, "main session", ctx); return; }
    const lock = checkApprovals();
    if (!lock.ok) {
      log("lock-violation", { problems: lock.problems });
      stop(ctx, `approved files changed, stopping for the human: ${lock.problems.join("; ")}`, "error", "locked file changed");
      return;
    }
    const m = plan.milestones[current];
    if (awaiting) {
      // The model was asked for an approach note. Code pauses here; only the human can let it build.
      const id = awaiting;
      // The note must be readable before the human is asked: code checks its shape and sends it back, twice at most.
      const noteNow = existsSync(abs(`approach/${id}.md`)) ? readFileSync(abs(`approach/${id}.md`), "utf8") : "";
      const conflict = (noteNow.match(/^\s*CONTRACT-CONFLICT:\s*(.+)$/m) || [])[1];
      if (conflict) { awaiting = ""; approachTries = 0; log("approach-conflict", { milestone: id, conflict: conflict.slice(0, 400) });
        stop(ctx, `${id}: what you asked for conflicts with the contract, so the plan has to change first: ${conflict.slice(0, 300)}`, "warning", "contract conflict"); return; }
      const faults = noteNow ? approachFaults(noteNow, plan.milestones.find((x) => x.id === id)) : [];
      // The stages of a note become steps, each with its check: a check that passes before any work proves nothing (#199).
      if (noteNow && !faults.length) for (const s of noteStages(noteNow).stages || []) { const c = await pi.exec("bash", ["-c", s.check], { cwd: root, timeout: 120_000 }); if (c.code === 0) faults.push(`"## Stages": the check of ${s.id} passes already, before any work (\`${s.check}\`); it must fail until the stage is built`); }
      if (faults.length && approachTries < 2) {
        approachTries++; log("approach-format", { milestone: id, try: approachTries, faults });
        return { entries: [...event.entries, { type: "custom_message", customType: "factory", display: true,
          content: `approach/${id}.md is not in the required form yet. Fix only this, then stop:\n- ${faults.join("\n- ")}` }], continue: true };
      }
      awaiting = ""; approachTries = 0;
      if (existsSync(abs(`approach/${id}.md`))) { stop(ctx, `${id}: the approach note is ready. Approve it in the window (or /factory approve-approach ${id}) to continue`, "info", "approach approval"); return; }
      stop(ctx, `${id}: no approach note was written (approach/${id}.md), so it needs the human`, "warning", "other"); return;
    }
    if (m.approach && !approachApproved(m)) { stop(ctx, `${m.id}: the approved approach note changed, so it needs the human`, "error", "locked file changed"); return; }
    const r = await gate(m);
    attempts++;
    if (r.pass) snapshot(root, m.id);
    log("gate", { milestone: m.id, attempt: attempts, pass: r.pass, ms: r.ms, turns, tokensIn, tokensOut, by: "harness", out: tail(r.output, 30) });

    let message: string;
    if (r.pass) {
      const next = await advance(current);   // starts at this milestone: its green gate still has to pass the pipeline
      if (!running) return;
      if (next.index === -1) {
        const why = (await runSignoffs()) || (await finishChange()); if (why) { stop(ctx, why, "warning", "other"); return; }
        if (plan.checker) await runChecker();
        if (!running) return;   // stopped while the checker worked: the run is not done
        log("done", { milestones: plan.milestones.length });
        stop(ctx, allGreen(), "info", "finished");
        return { entries: [...event.entries, { type: "custom_message", customType: "factory", display: true,
          content: `All gates are green. The harness is done; summarize what you built in 5 lines.` }], continue: true };
      }
      startMilestone(next.index);
      message = `✅ ${m.id} is green.\n\n${enter(plan.milestones[current], next.result!)}`;
    } else if (attempts >= plan.maxAttempts) {
      stop(ctx, `${m.id} is still red after ${attempts} attempts, so it needs the human`, "warning", "gate still red");
      return;
    } else {
      message = `❌ The ${m.id} gate is still red (attempt ${attempts}/${plan.maxAttempts}). Output:\n\`\`\`\n${tail(r.output)}\n\`\`\`\nDecide first whether your code or your test assumption is wrong, then fix it.`;
    }
    return { entries: [...event.entries, { type: "custom_message", customType: "factory", content: message, display: true }], continue: true };
  });

  // ---------- autopilot (#190): a decision model answers where the factory waits for a person ----------
  /** Send an approach note back with a reason: the same request and format check as the window's button. */
  async function rejectApproach(ctx: any, id: string, why: string) {
    const f = `approach/${id}.md`;
    if (running || !plan || !existsSync(abs(f)) || !why.trim()) return;
    rejected[id] = { why: why.trim().slice(0, 2000), text: readFileSync(abs(f), "utf8") };
    rmSync(abs(f), { force: true }); log("approach-rejected", { milestone: id, why: rejected[id].why, note: rejected[id].text.slice(0, 3000) }); await doRun(ctx);
  }
  const autopilot = makeAutopilot({
    get root() { return root; }, get plan() { return plan; }, get planning() { return planning; }, request: () => fullRequest(planning?.idea || "", root),
    get busy() { return running || scanning || working || settling || checking > 0 || leaving || !!planning?.quick && planning.quick.state === "running"; },
    get turnPending() { return turnPending; }, get modelError() { return modelError; }, get lastAssistant() { return lastAssistant; },
    env: process.env, settings: () => settings() as Record<string, any>, log: (e, d) => log(e, d), chat: (t) => addChat("tool", t), say: (t, ctx) => say(t, ctx),
    decide: async (prompt, ctx) => {
      modelArg = mainModel(ctx) || modelArg;
      const r = await runPi(prompt, { PI_FACTORY_READONLY: "1" }, "autopilot", 10, root, { role: "decider", stage: "autopilot" });
      return { text: r.text, why: r.why, session: r.rec.id, model: r.rec.model };
    },
    prompt: (vars) => stagePrompt("decider.md", vars, root),
    stageTitle: (id) => projectFlow(root, modeNow()).stages.find((x) => x.id === id)?.title || id,
    stageFiles: (id) => stageFiles(id),
    leave: (ctx, why) => leavePath(ctx, why), above: () => aboveNow()[0] || "", profile: () => profileNow(), piAsks: () => piAsksHuman(), interviewOpen: () => interviewOpen(planning?.problems || []), events: () => readEvents(root),
    nextStage: (ctx, skip) => nextStage(ctx, skip), dropQuick: () => { if (planning?.quick && planning.quick.state !== "running") { planning.quick = undefined; savePlanning(); } }, runTestcheck: (ctx, o) => runTestcheck(ctx, o), acceptTestcheck: (ctx, note, by) => acceptTestcheck(ctx, note, false, by),
    testcheckFloor: () => testcheckSettings(settings().testcheck).acceptFloor, approveRefusal: () => approveRefusal(), approvalsOk: () => existsSync(abs(APPROVALS)) && checkApprovals().ok,
    approve: (by) => doApprove(by), run: (ctx) => doRun(ctx), reworkPlan: (ctx, id) => reworkPlan(ctx, id), reopenPlanning: (st) => reopenPlanning(st), healthOpen: () => healthOpen(),
    healthProceed: (ctx, id, by) => healthProceed(ctx, id, by), splitsOpen: (id) => openSplits(id).length, approveSplit: (ctx, id, by) => approveSplit(ctx, id, by), acceptFindings: (ctx, id, st, by) => acceptFindings(ctx, id, st, by), addTokens: (ctx, n, by) => addTokens(ctx, n, by),
    approveApproach: (id, by) => approveApproach(id, by), rejectApproach: (ctx, id, why) => rejectApproach(ctx, id, why),
    signoffsDue: () => [...waiting.values(), ...planningDue()].map((x) => ({ id: x.id, milestone: x.milestone || "", title: x.title })),
    notDoing: (items) => { const f = abs("factory/CONTRACT.md"); if (!existsSync(f)) return; const now = readFileSync(f, "utf8"); const next = withNotDoing(now, items); if (next !== now) { writeFileSync(f, next); log("not-doing", { items }); } },
    answerSignoff: (ctx, a, by) => answerSignoff(ctx, a, by), clearModelError: () => { modelError = null; pushState(); }, clearNotice: () => { notice = null; pushState(); },
    firstOpenMilestone: () => plan?.milestones.find((m) => !isDelivered(m))?.id || "",
  });
  /**
   * The clock (#216): every few seconds, whatever a model is doing, the limits on time are read. A run at its time cap
   * stops; autopilot at its hours gives up; a main session that went silent in the middle of its turn is interrupted.
   * Each one says why, and where the time went.
   */
  let stallSaid = 0;
  function beat() {
    if (SPAWNED || WORKER_FILES || READ_ONLY || !root) return;
    const now = Date.now(); const ctx = lastCtx || tap(latestCtx);
    const interrupt = () => { if (working) try { ctx?.abort?.(); } catch { /* no turn to interrupt */ } };
    const where = (since: number) => whereTimeWent(agents, since, now);
    const hours = autopilot.overtime();
    if (hours) {
      const since = Date.parse(autopilot.state()?.since || "") || now;
      log("time-limit", { what: "autopilot", why: hours });
      autopilot.end("gave-up", `${hours}. Where the time went: ${where(since)}`);
      if (running) stop(ctx, `autopilot ${hours}, so the run was stopped`, "warning", "time cap");
      interrupt(); pushState(); return;
    }
    const cap = runMinutes(plan);
    if (running && timeUp(runStart, now, cap)) {
      log("time-cap", { minutes: cap, since: new Date(runStart).toISOString() });
      stop(ctx, timeCapText(cap, where(runStart)), "warning", "time cap");
      interrupt(); return;
    }
    const limit = stallLimits(settings().stall).mainMinutes * 60_000; const quiet = now - mainLast;
    if (limit && working && !pending && !execs && !procs.size && !checking && quiet >= limit && stallSaid !== mainLast) {
      stallSaid = mainLast;
      const last = [...chat].reverse().find((c) => c.role === "tool" || c.role === "assistant")?.text.split("\n")[0].slice(0, 140) || "";
      const text = mainStallText(quiet, last, running ? `building ${plan?.milestones[current]?.id || "a milestone"}` : planning?.active ? `planning, stage ${planning.stage}` : "");
      log("main-stalled", { quietMs: quiet, last, stage: planning?.active ? planning.stage : undefined, running });
      addChat("error", text);
      if (running) stop(ctx, text, "warning", "other"); else { try { ctx?.ui.notify(`factory: ${text}`, "warning"); } catch { /* no terminal */ } }
      interrupt();
      autopilot.stalled(ctx, text, running);
    }
  }
  const beatTimer = setInterval(() => { try { beat(); } catch (e: any) { try { log("beat-error", { why: String(e?.message || e).slice(0, 300) }); } catch { /* no project */ } } }, Number(process.env.PI_FACTORY_BEAT_MS) || 5000);
  (beatTimer as any).unref?.();
  pi.on("session_shutdown", async () => clearInterval(beatTimer));
  /** Whether a new planning starts on autopilot: asked for with --autopilot, or on in factory/settings.json or the environment. */
  const autopilotWanted = (asked: boolean) => asked || autopilotSettings(settings().autopilot, process.env).on;

  // ---------- commands (human only: the model cannot call these) ----------
  /** What the /factory command (command.ts) reads, changes and calls: built when it runs, so every operation is defined. */
  const commandHost = (): CommandHost => ({
    get ideaDraft() { return ideaDraft; }, set ideaDraft(v) { ideaDraft = v; }, get plan() { return plan; }, get planning() { return planning; }, set planning(v) { planning = v; },
    get root() { return root; }, get running() { return running; }, get triage() { return triage; }, get win() { return win; }, set win(v) { win = v; },
    get winTimer() { return winTimer; }, why, pathIds: () => pathFlows().map((f) => f.id), startByTriage, startPath, leavePath, APPROVALS, PLAN, abs, acceptFindings, acceptTestcheck, adaptCommand, addTokens, answerSignoff, approveApproach, approveRefusal,
    approvedHashes, capNow, chat, checkApprovals, doApprove, doRun, dueSignoff, fillChanged, flowSettings, gate, healthOpen, healthProceed, approveSplit, lessonAnswer, lessonList: () => readLessons(root).lessons, isDelivered, loadPlan, loadPlanOnly, log,
    modeNow, nextStage, openWindow, recordMetrics, reopenPlanning, reworkPlan, runTestcheck, runTriage, savePlanning, setLimits, setThinking, thinkingView, signoffView, sinceApproved,
    startPlanning, stopByHuman, autopilot
  });
  pi.registerCommand("factory", {
    description: FACTORY_HELP,
      handler: (args: string, ctx: any) => { if (ctx?.model?.provider && ctx.model.id) seenModel = `${ctx.model.provider}/${ctx.model.id}`; return factoryCommand(args, ctx, commandHost()); },
  });
}
