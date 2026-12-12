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
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { cpSync, mkdirSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { APPROVED_COPY, SNAPSHOTS, approvalView, buildHtml, buildState, docsFor, projectStageDocs, readDoc, runAlive, snapshot, snapshotNames } from "./ui.ts";
import { CHECKS, PLANNING, STAGES, type StageId, packPrompt, promptPath, checkLight, checkStage, deriveWaves, nextRequirement, flowPreview, isSlow, listMutants, clearStaleChecks, acceptRefusal, acceptedLine, reachedLines, testcheckSettings, unreachedCode, type Mutant, type SlowPass, type TestcheckAccepted, type V8Report, promptList, PROMPTS, reviewRounds, TOOLS, sourceFiles, htmlFiles, noPlantWhy, stageHint, stagePrompt, testcheckNote, testFiles, testList, validatePlan, worktreeLinks } from "./planning.ts";
import { mkdtempSync, renameSync } from "node:fs";
import { DOWNLOADS, DOWNLOAD_LOCK, DRAFT_DOWNLOADS, declaredDownloads, downloadFaults, downloadsOf, draftFaults, fetchDownloads, mergeDraft, readRecords, writeRecords } from "./downloads.ts";
import { analyze, figuresOnly, signalsText } from "./metrics.ts";
import { families, fileHistory, forgetProject, snapshotDb, stats, syncDb, trend, whereSession, type StopKind } from "./db.ts";
import { readEvents } from "./ui.ts";
import { tmpdir } from "node:os";
import { parseDecision } from "./decide.ts";
import { inventory, origin } from "./capabilities.ts";
import { MCP_FILE, allowedFor, allowedPaths, mcpServers, piArgs, serverOf, toolVerdict, type Grant } from "./allowlist.ts";
import { FACTORY_HELP, fillCommand } from "./commands.ts";
import { DISK_SCAN, bareWait, judged, notAllowed, outsideDelete, redirectTargets, segments } from "./regulator.ts";
import { agentBrief, tryExample, tryOrigin, tryStart, tryState, tryStop, tryoutOf } from "./tryout.ts";
import { CHANGE, DISCOVERY, SELF_REFUSAL, holdsSelf, type Mode, type Repo, TESTS, changeStarter, changeSummary, discoveryBlock, inspectRepo, readTests, repoSummary, strangers } from "./brownfield.ts";
import { BASE, BUILTIN, bundleView, catalogText, parseRef, starterKeys, withBundles } from "./bundles.ts";
import { NO_FINDINGS, type Rec, type StageDef, STAGE_TEMPLATES, buildResult, buildView, checkerVerdict, gatePassCount, healthSignals, pipelineOf, readRecs, reviewVerdict, saveRec } from "./build.ts";
import { flowView, layersFor, refusalView } from "./flowview.ts";
import { mayWrite, restoreOutside, snapshot as guardTree } from "./treeguard.ts";
import { adaptForm, adaptView, answerAdapt, continueAdapt, editMapping, fetchBlock, fetchPage, nextVersion, parseAdapt, pinAdapted, questionsText, readAdapt, refOf, runAdapt, skipQuestions, sourcesRead, type AdaptDeps, type AdaptState } from "./adapt.ts";
import { type Command, type Flow, type FlowStage, HOOK_EVENTS, INSTALLED_FLOWS, MODE_FLOWS, PROJECT_FLOW, RESOLVED, type Signoff, type SignoffField, askFlowText, cmd as asCommand, faultsWithFiles, flowBrief, flowFileOf, flowPick, flowPipeline, projectFlow, projectRaw, startFlow, validateFlow } from "./flow.ts";
import { installIfEndsAt, installPacks, installedPack, newerPacks, newerText, newerThan, sourceVersion, testPacks } from "./packs.ts";
import { adaptedPacks, publish, publishPlan, publishPreview, publishedText } from "./publish.ts";
import { addUserSource, flowOrigin, knownSources, readUserConfig, setUserDefault, sourcesText, userConfigFile, userHome, userOffers } from "./userconfig.ts";
import { SIGNOFFS, type Shown, type SignoffRecord, answerFaults, answerLine, cleanFields, diffStat, isSignoffFile, lastAnswer, osUser, parseAnswer, readSignoffs, recordSignoff, sha256, signoffsAt, splitWords, stands, writeJson } from "./signoff.ts";
import { addLesson, knowledgeItems, knowledgeVersion, knowledgeView } from "./knowledge.ts";
import { type Context, type RunRecord, type Where, contextFor, policyChanges, policyFaults, policyOf, renderContext, reviewerPast } from "./context.ts";
import { type Ready as SearchReady, type Runner, SERVER as SEARCH_SERVER, getsSearch, prepare as prepareSearch, searchLine } from "./codesearch.ts";
import { type StageState, blockedBy, limiter, milestoneGraph, nextInLine, readyToStart, stageGraph, stagesReady } from "./graph.ts";

/** `needs`: steps of the same milestone that must finish first. `check`: a command that tells whether this step alone is done. */
type Step = { id: string; goal: string; files: string[]; needs?: string[]; check?: string };
/** Where a milestone is built: the project folder on the integration branch, or its own worktree (graph runs, issue #2). `base`: the commit it started from. */
type Place = { dir: string; branch: string; base: string };
/** A milestone waits for the human: why, and the kind of stop that is (#127). Without a kind it is "other". */
type Pause = (why: string, kind?: StopKind) => void;
/** A milestone with `steps` is a parallel group: one fresh worker process per step, then the gate. Steps must not share files. */
/** `approach: true`: the model first writes approach/<id>.md and the human approves it before any code. */
type Milestone = { id: string; goal: string; gate: string; steps?: Step[]; approach?: boolean; /** Milestones that must be delivered first (graph plans). */ needs?: string[] };
type Plan = {
  name: string; contract: string; approved: string[]; locked: string[];
  maxAttempts: number; milestones: Milestone[]; humanGates?: string[];
  /** The flow the project was planned with, as id@version (#46). */
  flow?: string;
  /** How a person starts and tries the finished product: see tryout.ts. */
  tryout?: any;
  /** Per-milestone budget. When it runs out, the harness runs the gate mid-work and steers; after maxOverruns it stops for the human. */
  budget?: { turns?: number; minutes?: number; tokens?: number; maxOverruns?: number };
  /** Hard limit on output tokens for one run (main session plus workers). The run stops for the human when it is reached. */
  cap?: { runTokens?: number };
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
type GateResult = { pass: boolean; code: number; output: string; ms: number };

const PLAN = "factory/plan.json";
const APPROVALS = "factory/approvals.json";
const PROGRESS = "factory/progress.jsonl";
const WRITE_TOOLS = new Set(["write", "edit"]);
const BASH_WRITES = /(\btee\b|\bsed\s+-[a-z]*i|\bperl\s+-[a-z]*i|\brm\b|\bmv\b|\bcp\b|\btruncate\b|\bchmod\b|\bln\b|writeFile|\bopen\([^)]*['"]w)/;
const PASS_LINE = /^\s*(PASS(ED)?\b|ok\b|✓|✔)/;
const REDIRECT_TARGETS = /(?:^|[^0-9&>])>{1,2}\s*([^\s;|&>]+)/g;

/**
 * A plan as the engine reads it (#86): a converter stage may write plan.json with only `contract` and `milestones`, so the
 * lists every hook reads are always lists. A key that is missing means "none"; the file itself is not changed here.
 */
const wholePlan = <T extends Record<string, any>>(p: T): T => { for (const k of ["approved", "locked", "milestones"]) if (!Array.isArray(p[k])) (p as any)[k] = []; return p; };
const globToRegex = (g: string) => new RegExp("^" + g.split("**").map((x) => x.split("*").map((y) => y.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")).join(".*") + "$");
const SELF = fileURLToPath(import.meta.url);
/** Worker mode: this process is one step of a parallel group. It may write only its own files. */
const WORKER_FILES: string[] | null = process.env.PI_FACTORY_WORKER_FILES ? JSON.parse(process.env.PI_FACTORY_WORKER_FILES) : null;
/** The project's main folder, as the harness that started this worker sees it: a worker in a worktree never writes there (bug #57). */
const PROJECT_ROOT = process.env.PI_FACTORY_PROJECT || "";
const within = (base: string, p: string) => { const r = relative(base, p); return r === "" || (!r.startsWith("..") && !isAbsolute(r)); };
const READ_ONLY = process.env.PI_FACTORY_READONLY === "1";
/** An adapt session (#50): the hosts it may read from with curl, and nothing else on the network. */
const FETCH_HOSTS: string[] | null = process.env.PI_FACTORY_FETCH_HOSTS ? JSON.parse(process.env.PI_FACTORY_FETCH_HOSTS) : null;
/** An explorer may send requests to the running product and nowhere else, and may not save what comes back. */
const TRY_ORIGIN = process.env.PI_FACTORY_TRY_ORIGIN || "";
const tryCurl = (seg: string) => {
  if (!TRY_ORIGIN || !/^\s*curl\b/.test(seg)) return false;
  const urls = seg.match(/https?:\/\/[^\s'"|;&)]+/g) || [];
  return urls.length > 0 && urls.every((u) => u === TRY_ORIGIN || u.startsWith(TRY_ORIGIN + "/")) && !/\s(-o|-O|-T|-K|--output|--remote-name|--upload-file|--config)\b/.test(seg);
};
const SPAWNED = !!process.env.PI_FACTORY_LOG;                 // this process is an agent the harness started, not the human's own pi
// What the harness gave this session on purpose (allowlist.ts): MCP servers by name, files by absolute path, and where the servers are defined.
// `servers`: MCP servers the harness itself defines for this session, such as code search (codesearch.ts).
const ALLOWED: { mcp: string[]; paths: string[]; mcpFile: string; servers?: Record<string, any> } = { mcp: [], paths: [], mcpFile: "", ...JSON.parse(process.env.PI_FACTORY_ALLOWED || "{}") };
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
const THINK_LIMIT = Number(process.env.PI_FACTORY_THINK_LIMIT) || 60_000;   // characters of thinking in one turn before a worker is stopped
const STALL_MS = Number(process.env.PI_FACTORY_STALL_MS) || 240_000;        // silence from a worker before it counts as hung
const CMD_LIMIT_S = Number(process.env.PI_FACTORY_CMD_LIMIT) || 120;        // longest a spawned agent's shell command may run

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
  const tap = (ctx: any) => {
    if (!ctx || typeof ctx !== "object") return ctx;
    if (!tapped.has(ctx)) tapped.set(ctx, like(ctx, (k) => { const ui = k === "ui" && ctx.ui; if (!ui || typeof ui.notify !== "function") return undefined;
      if (!tapped.has(ui)) tapped.set(ui, like(ui, (n) => (n === "notify" ? (text: string, level?: string) => { ui.notify(text, level); noticed(String(text), level || "info"); } : undefined)));
      return tapped.get(ui); }));
    return tapped.get(ctx);
  };
  const pi = like(rawPi, (k) => k === "on" ? (name: string, fn: (e: any, ctx: any) => any) => rawPi.on(name, (e: any, ctx: any) => fn(e, tap(ctx)))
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
  let msTokens = 0;     // output tokens spent in the current budget window
  let awaiting = "";    // milestone whose approach note the model is writing
  let runNo = 0;        // which run of this project this is (1, 2, …): sessions are grouped by it
  let revNo = 0;        // which approval this run builds under (1, 2, …): from the second on, commits are named with it
  let lastCtx: any = null;
  let gitOn = false; let branch = ""; let ident: string[] = [];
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
  type Planning = { active: boolean; idea: string; mode?: Mode; flow?: string; stage: StageId | "light"; light?: boolean; problems: string[]; testcheck?: any; quick?: any; rework?: { milestone: string }; autostart?: boolean; autoFix?: { stage: string; n: number }; /** Interview answers the person gave and did not take back (#118). */ answers?: number; accepted?: Record<string, string>; ran?: { stage: string; state: "running" | "done"; why?: string } };
  let planning: Planning | null = null;
  let triage: any = null;   // the suggestion for the idea the human typed: light plan, full plan, or keep talking
  const chat: { role: string; text: string; at: string }[] = [];
  let working = false;
  let ideaDraft = "";
  let session = { id: "", file: "" };   // the pi session driving this project, so the human can find and resume it
  // A question the model asked with the ask_human tool, waiting for a click or a typed answer in the window.
  /** The last model call that failed (#119): shown in the window where the answer would be, with what Try again does. */
  let modelError: { text: string; model: string; who: string; note: string; retry: "" | "run" | "main" | "testcheck"; at: string } | null = null;
  let mainErr: { text: string; model: string } | null = null;   // the main session's last assistant message was a provider error
  let autoFixOpen = false;                                      // the turn that runs now answers an automatic fix round
  const firstLine = (s: unknown) => (String(s || "").split("\n").find((l) => l.trim()) || "the provider gave no error text").trim().slice(0, 300);
  let uncounted = "";   // the id of a question whose answer is not one of the person's own (#118): stopped, taken back, or ended by "Enough questions"
  let pending: { id: string; question: string; options: { label: string; description?: string }[]; recommended?: string; resolve: (a: string) => void } | null = null;   // /factory ui <idea> prefills the idea box

  // ---------- helpers ----------
  const abs = (p: string) => (isAbsolute(p) ? p : join(root, p));
  const rel = (p: string) => relative(root, resolve(root, p));
  const matches = (p: string, pattern: string) =>
    pattern.endsWith("/**") ? p === pattern.slice(0, -3) || p.startsWith(pattern.slice(0, -2)) : p === pattern;
  // Nothing is locked while the human and the model are still planning: locks protect what was approved.
  // The model may never edit the prompts it is given, in any phase.
  /**
   * The documents the flow's stages write outside factory/ (#89, #107): for the bmad pack, `_bmad-output/`. They are the source
   * of the contract, so an approval hashes and locks them like the files the plan lists. A folder is written as `folder/**`.
   */
  const flowDocs = (): string[] => [...new Set(projectFlow(root, modeNow()).stages.map((s) => s.produces)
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
    const r = await pi.exec("bash", ["-c", m.gate], { cwd: dir, timeout: 600_000 });
    const output = `${r.stdout || ""}${r.stderr || ""}`.trim();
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
    return { pass: r.code === 0, code: r.code, output, ms: Date.now() - t };
  }
  async function baseline(cmd: string, dir = root): Promise<GateResult> {
    const t = Date.now();
    const r = await pi.exec("bash", ["-c", cmd], { cwd: dir, timeout: 1_800_000 });
    const res = { pass: r.code === 0, code: r.code, output: tail(`${r.stdout || ""}${r.stderr || ""}`.trim(), 40), ms: Date.now() - t };
    log("baseline", { cmd, pass: res.pass, ms: res.ms, out: tail(res.output, 20) });
    return res;
  }

  const log = (event: string, data: Record<string, unknown> = {}) => {
    mkdirSync(abs("factory"), { recursive: true });
    appendFileSync(process.env.PI_FACTORY_LOG || abs(PROGRESS), JSON.stringify({ at: new Date().toISOString(), event, ...data }) + "\n");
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
  let notice: { text: string; level: string; at: string; n: number } | null = null; let noticeNo = 0;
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
    return { id: m.id, exists, approved: exists && approachApproved(m), text, conflict, faults: exists && !conflict ? approachFaults(text) : [],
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
    return { spec: tryoutOf(plan, root), ...tryState(), checks, branch: branch || lastEvent((e) => e.event === "git" && e.on)?.branch || "",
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
    ({ ...s, knowledge: knowledgeView(root, plan, lastEvent((e) => e.event === "approved")?.knowledge, Object.entries(policyOf(plan)).filter(([, p]) => p.knowledge).map(([r]) => r)), contextPolicy: policyChanges(plan), docs: docsFor(root, { view: s.flowView, planning, plan, mode: s.mode, approvals: s.approvals, changed: s.changed, product: s.product, working, docs: lockedDocs() }) });
  const liveState = () => withDocs({
    tryout: tryView(),
    ...buildState(root, plan || EMPTY_PLAN, { running, scanning, current, approvals: plan ? checkApprovals() : { ok: false, problems: ["no plan yet"] } }),
    hasPlan: !!plan, planning, tcStamp: tcStamp(), tcRuns: planning?.active && (planning.stage === "testcheck" || planning.testcheck?.accepted) ? readEvents(root).filter((e) => e.event === "testcheck" && e.ok !== undefined).slice(-12).map((e) => ({ at: e.at, ok: !!e.ok, rate: e.rate || 0, mutants: e.mutants || 0, failing: e.failing || 0, round: e.round || 0, reference: e.reference || "", refRound: e.refRound || 0, required: e.required || 80, slow: e.slow || null })) : [],
    tcSettings: testcheckSettings(settings().testcheck), revision: readEvents(root).filter((e) => e.event === "approved").length, ideaDraft, gateWatch, triage, light: lightView(),
    build: plan ? buildView(root, plan, { running, current, working, agents, branch, gateWatch, mainId: session.id, awaiting, cap: capNow(), inFlight: [...inFlight], flow: existsSync(abs(RESOLVED)) ? projectFlow(root, modeNow()) : null }) : null,
    modelError, notice, flowView: windowFlow(), flowRefused, adapt: adaptView(root), adapting, adaptSince, adaptSessions: adaptSessions(), signoffs: signoffView(),
    // The flows this project can plan with, for the picker next to "Start planning" (#111), by planning mode.
    // The flows the person's settings name a source for are listed too, and their default flow is shown first (#110).
    flowPick: planning?.active ? null : (() => { const u = readUserConfig(); const user = { offers: userOffers(u), defaultFlow: u.defaultFlow };
      return { new: flowPick(root, "new", standardChosen(), undefined, user), change: flowPick(root, "change", standardChosen(), undefined, user) }; })(),
    pipelineEditable: !running, stageTemplates: Object.values(STAGE_TEMPLATES).map((t) => { const sc = t.kind === "command" ? (String(t.run || "").match(/\btools\/[\w./-]+/) || [])[0] : ""; return sc && !existsSync(abs(sc)) ? { ...t, missing: sc } : t; }), pipeline: plan ? pipelineNow() : [],
    agents: agents.filter((a) => a.role !== "main").slice(-12).map((a) => ({ ...a, task: undefined, seconds: Math.round(((a.ended || Date.now()) - a.started) / 1000) })), changed: changedSinceAccepted(), tests: testFiles(root), product: productFiles(),
    exists: Object.fromEntries(["factory/draft/DECISIONS.md", "factory/CONTRACT.md", "factory/plan.json", "factory/IMPROVEMENTS.md", DISCOVERY, TESTS, CHANGE].map((f) => [f, existsSync(abs(f))])), session, sessions: sessionList(), question: pending ? { id: pending.id, question: pending.question, options: pending.options, recommended: pending.recommended } : null, flow: plan ? flowPreview(plan) : null, bundles: plan ? bundleView(root, plan) : [], stages: projectFlow(root, modeNow()).stages.map((st) => ({ id: st.id, title: st.title, prompt: st.prompt })), flowRef: planning?.flow || plan?.flow || MODE_FLOWS[modeNow()], mode: modeNow(), repo: repoInfo ? { ...repoInfo, tracked: repoInfo.tracked.length } : null, chat: chat.slice(-200), working, awaiting,
    approaches: approachState(), spent: { runTokens: tokensOut, cap: plan?.cap?.runTokens || 0, msTokens: spentNow(), msCap: plan?.budget?.tokens || 0 },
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
        cpSync(src, bin); cpSync(join(dirname(SELF), "assets/Factory.icns"), join(app, "Contents/Resources/Factory.icns"));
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
  function approveApproach(id: string) {
    const a = readApprovals(); a.approaches = { ...(a.approaches || {}), [id]: hashFile(`approach/${id}.md`) };
    writeFileSync(abs(APPROVALS), JSON.stringify(a, null, 1) + "\n");
    log("approach-approved", { milestone: id });
  }
  let approachTries = 0, approachOver = 0;
  const rejected: Record<string, { why: string; text: string }> = {};
  /** Shape of an approach note, checked by code: the six headings, short bullets under each, and no prose blocks. Its meaning is the human's to judge. */
  function approachFaults(md: string): string[] {
    const p: string[] = []; const lines = md.split("\n");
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
      return stagePrompt("approach.md", { id: m.id, goal: m.goal }, root) + (back ? `\n\nThe human sent your previous note back. Their reason:\n${back.why}\n\nFirst check their reason against the contract. An approach note cannot change what the contract decides or what the acceptance tests check. If doing what they ask would break a contract decision, a requirement or an acceptance test, do NOT write a note that quietly keeps the contract's way: write approach/${m.id}.md with a single line \`CONTRACT-CONFLICT: <what they ask> conflicts with <the decision or requirement, quoted>; it needs a change to the contract and tests\` and stop.\n\nYour previous note, for reference (do not copy what they rejected):\n${back.text.slice(0, 3000)}` : "");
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
    const pf = policyFaults(raw?.context);
    if (pf.length) { log("context-refused", { faults: pf }); return `factory: cannot approve, the plan's context policy is refused:\n- ${pf.join("\n- ")}`; }
    if (!existsSync(abs(RESOLVED))) return "";
    const f = flowRefusal(projectFlow(root, modeNow()));
    if (f.length) log("flow-refused", { at: "approve", faults: f });
    if (f.length) return `factory: cannot approve, the flow would break the factory's rules:\n- ${f.join("\n- ")}`;
    // The flow's planning sign-offs come first (#113): each is given by a person, for the documents as they are now.
    const open = planningDue();
    return open.length ? `factory: cannot approve yet. The flow asks for ${open.length === 1 ? "a sign-off" : "sign-offs"} on these documents first: ${open.map((x) => `"${x.title}"${x.role ? ` (${x.role})` : ""}`).join(", ")}. Answer in the window (Approval), or with /factory signoff ${open[0].id} approve|reject [note]` : "";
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
  function doApprove(): number {
    // What is approved is what is on disk now, and it is what runs (#123): the plan is read again before it is hashed.
    loadPlanOnly();
    const docs = flowDocs(); const files = approvedHashes(docs); archiveEvidence();
    writeFileSync(abs(APPROVALS), JSON.stringify({ by: "human", at: new Date().toISOString(), files, ...(docs.length ? { docs } : {}), ...tcAccepted(), approaches: readApprovals().approaches || {} }, null, 1) + "\n");
    if (planning?.active) { planning.active = false; planning.stage = "approve"; savePlanning(); }
    rmSync(abs(APPROVED_COPY), { recursive: true, force: true });
    for (const f of Object.keys(files)) { mkdirSync(dirname(abs(join(APPROVED_COPY, f))), { recursive: true }); cpSync(abs(f), abs(join(APPROVED_COPY, f))); }
    log("approved", { files: Object.keys(files).length, ...approvalView(root, Object.keys(files)).counts, ...(downloadsOf(plan).length ? { downloads: downloadsOf(plan).length } : {}), bundles: plan?.bundles || [], knowledge: knowledgeVersion(knowledgeItems(root, plan)), revision: readEvents(root).filter((e) => e.event === "approved").length + 1 });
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
  async function doRun(ctx: any) {
    if (holdsSelf(root, SELF)) return ctx.ui.notify(SELF_REFUSAL, "error");
    // A run uses the plan that is on disk and approved (#123): it is read again here, and the hashes below refuse a file that
    // is not the approved one. So the plan in memory, the file and the approval are the same thing when the run starts.
    if (!running && !scanning) loadPlanOnly();
    const lock = checkApprovals();
    if (!lock.ok) return ctx.ui.notify(`factory: cannot run. approvals: ${lock.problems.join("; ")}`, "error");
    if (running || scanning) return ctx.ui.notify("factory: a run is already active (use /factory stop first)", "warning");
    // "The plan may be wrong" is the person's to decide (#127). The window disables Run there; a typed run is told the two choices.
    const doubt = healthOpen();
    if (doubt) return ctx.ui.notify(`factory: cannot run. ${doubt} is paused because the plan may be wrong, and that is yours to decide first: /factory rework ${doubt} reopens planning and gives pi the evidence, /factory proceed ${doubt} goes on with the plan as it is (the main session takes ${doubt} over). In the window: Rework the plan, Proceed anyway`, "warning");
    // Never sweep the human's uncommitted work into the factory's first commit. On the factory's own branch, uncommitted work is the factory's.
    if (plan!.git !== false) {
      const repo = await inspectRepo(root, shell); const odd = repo.commits && repo.branch !== factoryBranch() ? strangers(repo.dirty, [...plan!.approved, ...lockedDocs(), ...downloadPaths()]) : [];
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
    running = true; log("run", plan!.bundles?.length ? { bundles: plan!.bundles } : {});
    try { writeFileSync(abs("factory/.run.lock"), JSON.stringify({ pid: process.pid, at: new Date().toISOString() })); } catch { /* no folder */ }
    await gitSetup();
    const next = await advance(0).finally(() => { scanning = false; });
    if (!running) return;
    if (next.index === -1) { const why = (await runSignoffs()) || (await finishChange()); if (why) return stop(ctx, why, "warning", "other"); if (plan!.checker) await runChecker(); if (!running) return; log("done", { milestones: plan!.milestones.length }); return stop(ctx, allGreen(), "info", "finished"); }
    startMilestone(next.index);
    pi.sendUserMessage(enter(plan!.milestones[current], next.result!));
  }
  async function openWindow(ctx: any) {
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
    win.on("message", async (msg: any) => {
      try {
        // The plan on disk is the plan (#123): a person may have edited the file since it was read. Every message from the window
        // reads it again first. Not during a run: that plan is the approved one, and its lock stops the run when the file changes.
        if (!running && !scanning) loadPlanOnly();
        if (!plan && ["approve", "run", "scan", "gate", "diff", "approval", "approve-approach", "command"].includes(msg.type)) { pushState({ done: true, approval: { files: [], text: "" } }); return; }
        if (msg.type === "approve") { const no = approveRefusal(); if (no) { ctx.ui.notify(no, "error"); return; } if (!running && !liveState().elsewhere) doApprove(); pushState({ approval: await approvalDiff() }); }
        else if (msg.type === "run") { await doRun(ctx); pushState(); }
        else if (msg.type === "stop") stopByHuman(ctx);
        else if (msg.type === "scan") { for (const m of plan!.milestones) { const r = await gate(m); log("gate", { milestone: m.id, pass: r.pass, ms: r.ms, by: "harness-scan", out: tail(r.output, 30) }); } pushState({ done: true }); }
        else if (msg.type === "gate") { const m = plan!.milestones.find((x) => x.id === msg.id)!; const r = await gate(m); log("gate", { milestone: m.id, pass: r.pass, ms: r.ms, by: "harness-scan", out: tail(r.output, 30) }); pushState({ gate: { id: m.id, out: r.output } }); }
        else if (msg.type === "answer") { if (pending && pending.id === msg.id) { const p = pending; pending = null; addChat("user", String(msg.text || "")); p.resolve(String(msg.text || "")); } }
        else if (msg.type === "accepted-diff") {
          const r = await pi.exec("diff", ["-uN", join(ACCEPTED, msg.path), msg.path], { cwd: root, timeout: 10_000 });
          pushState({ acceptedDiff: { path: msg.path, text: (r.stdout || "").split("\n").slice(0, 1500).join("\n") } });
        }
        else if (msg.type === "accept-again") { if (planning?.accepted && existsSync(abs(msg.path))) { planning.accepted[msg.path] = hashFile(msg.path); cpSync(abs(msg.path), abs(join(ACCEPTED, msg.path))); savePlanning(); } pushState({ done: true }); }
        else if (msg.type === "metrics-watch") { if (!msg.on) metricsWatch = ""; }
        else if (msg.type === "metrics") { metricsWatch = msg.scope === "session" ? "session" : "project"; recordMetrics(ctx); pushState({ metrics: { ...sessionMetrics(ctx, msg.scope === "session" ? "session" : "project"), trend: trend(root), families: families(root) } }); }
        else if (msg.type === "improve") { const a = sessionMetrics(ctx); log("improve", { signals: a.signals.length }); say(stagePrompt("improve.md", { signals: signalsText(a) }, root), ctx); }
        else if (msg.type === "prompts") pushState({ prompts: promptsPayload(ctx) });
        else if (msg.type === "prompt-save") {
          // A per-project copy of a prompt. Only the human can write it; the model is blocked from factory/stages/.
          if (PROMPTS.some((p) => p.file === msg.file) && String(msg.text || "").trim()) {
            if (msg.scope === "global") {
              // The default for every project: the file inside pi-factory itself. The previous text is kept beside it.
              const dir = join(dirname(SELF), "stages"); const bak = join(dir, ".backup"); mkdirSync(bak, { recursive: true });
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
          if (["reference", "worker", "checker", "reviewer"].includes(msg.role)) {
            const st = settings(); st.models = { ...(st.models || {}) }; if (msg.model) st.models[msg.role] = String(msg.model); else delete st.models[msg.role];
            mkdirSync(abs("factory"), { recursive: true }); writeFileSync(abs(SETTINGS), JSON.stringify(st, null, 1) + "\n"); log("agent-model", { role: msg.role, model: msg.model || "(same as main session)" });
          }
          pushState({ prompts: promptsPayload(ctx) });
        }
        else if (msg.type === "restart") {
          // Stop whatever is running, then run the command in the main session: only a command can replace the session.
          if (pending) { const p = pending; pending = null; p.resolve("(the human restarted planning)"); }
          try { ctx.abort?.(); } catch { /* idle */ }
          setTimeout(() => pi.sendUserMessage("/factory restart", { expandPromptTemplates: true }), 900);
        }
        else if (msg.type === "chat") tellPi(String(msg.text || ""), ctx);
        // The interview's two buttons (#118). They work while a question waits: the open question is answered with what the button means.
        else if (msg.type === "interview-wrap" || msg.type === "interview-redo") {
          const redo = msg.type === "interview-redo";
          if (planning?.active && planning.stage === "interview" && !(redo && !planning.answers)) {
            if (redo) { planning.answers = planning.answers! - 1; savePlanning(); }
            tellPi(INTERVIEW_SAYS[redo ? "redo" : "wrap"][pending ? "asked" : "idle"], ctx, true);
          }
        }
        else if (msg.type === "new") { triage = null; await startPlanning(String(msg.idea || ""), ctx, msg.mode === "change" || msg.mode === "new" ? msg.mode : undefined, msg.flow ? String(msg.flow) : undefined); }
        else if (msg.type === "triage") await runTriage(String(msg.idea || ""), ctx);
        else if (msg.type === "triage-clear") { triage = null; pushState(); }
        else if (msg.type === "start-light") startLight(String(msg.idea || ""), ctx);
        else if (msg.type === "escalate-full") {
          // The light plan is put away and the same idea goes through the full path, with what the light attempt showed.
          const e = lastEvent((x) => x.event === "escalate"); const idea = planning?.idea || plan?.name || "";
          if (!running && idea) { const dest = `factory/.archive/${new Date().toISOString().replace(/[:.]/g, "-")}`; for (const f of [PLAN, APPROVALS, "factory/evidence"]) if (existsSync(abs(f))) { mkdirSync(abs(dest), { recursive: true }); renameSync(abs(f), abs(join(dest, f.split("/").pop()!))); }
            loadPlanOnly(); startPlanning(`${idea}\n\n(A light attempt at this was stopped: ${(e?.reasons || []).map((x: any) => `${x.title} (${x.detail})`).join("; ")}. Plan it fully.)`, ctx); }
        }
        else if (msg.type === "model-retry") {
          // Try again after a failed model call (#119): the run starts again, or pi is asked to go on where the call failed.
          const e = modelError; modelError = null;
          if (e && !running && !working) {
            if (e.retry === "run") await doRun(ctx);
            else if (e.retry === "testcheck") await runTestcheck(ctx);
            else if (e.retry === "main" && !autoFix(ctx, true)) say("The model call before this message failed, so nothing was answered. Go on where you stopped.", ctx);
          }
          pushState();
        }
        else if (msg.type === "notice-close") { if (notice && (msg.n === undefined || msg.n === notice.n)) notice = null; pushState(); }
        else if (msg.type === "stage-check") { await refreshProblems(true); pushState({ done: true }); }
        else if (msg.type === "stage-next") await nextStage(ctx, !!msg.skip);
        else if (msg.type === "stage-fix") { if (planning) { planning.autoFix = undefined; savePlanning(); } if (planning?.problems.length) say(`The check for this planning stage found problems. Fix them:\n- ${planning.problems.join("\n- ")}`, ctx); }
        else if (msg.type === "testcheck") await runTestcheck(ctx, { fresh: !!msg.fresh, slow: msg.slow !== false });
        else if (msg.type === "testcheck-accept") { const no = await acceptTestcheck(ctx, String(msg.note || "")); pushState({ done: true, acceptFault: no }); }
        else if (msg.type === "replan") { const no = reopenPlanning(String(msg.stage || "contract")); if (no) ctx.ui.notify(`factory: ${no}`, "warning"); }
        else if (msg.type === "file-history") { recordMetrics(ctx); pushState({ fileHistory: { path: msg.path, rows: fileHistory(root, msg.path) } }); }
        else if (msg.type === "doc") pushState({ doc: { path: msg.path, text: String(msg.path).startsWith("knowledge:") ? (knowledgeItems(root, plan).find((k) => `knowledge:${k.id}` === msg.path)?.text ?? "(no such knowledge)") : readDoc(root, msg.path) } });
        else if (msg.type === "knowledge-add") { const why = addLesson(root, Number(msg.n)); if (why) ctx.ui.notify(`factory: ${why}`, "warning"); else { log("knowledge-added", { proposal: Number(msg.n), version: knowledgeVersion(knowledgeItems(root, plan)) }); ctx.ui.notify(`factory: proposal ${Number(msg.n)} is in factory/knowledge/lessons.md now. Sessions from now on get it.`, "info"); } pushState(); }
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
        else if (msg.type === "rework-plan") { if (!running && plan) reworkPlan(ctx, msg.milestone); }
        else if (msg.type === "approach-redo") {
          // The human rejects the note: it goes back through the same request and the same format check, with their reason.
          const f = `approach/${msg.id}.md`;
          if (!running && plan && existsSync(abs(f)) && String(msg.why || "").trim()) {
            rejected[msg.id] = { why: String(msg.why).trim().slice(0, 2000), text: readFileSync(abs(f), "utf8") };
            rmSync(abs(f), { force: true }); log("approach-rejected", { milestone: msg.id, why: rejected[msg.id].why, note: rejected[msg.id].text.slice(0, 3000) }); await doRun(ctx);
          }
        }
        else if (msg.type === "approve-approach") { if (!running) { approveApproach(msg.id); await doRun(ctx); } }
        else if (msg.type === "command") { const r = await runCommand(msg.name, msg.args, "human"); pushState({ command: { name: msg.name, args: msg.args || "", out: r.text } }); }
        else if (msg.type === "try-start") {
          if (plan && !running) { const t = tryoutOf(plan, root); log("tryout", { action: "start", kind: t.kind, how: t.start || "", source: t.source });
            await tryStart(root, t, () => pushState()); const s = tryState(); log("tryout", { action: s.run.state, url: s.run.url, loads: s.smoke ? s.smoke.ok : null, why: s.run.why }); }
        }
        else if (msg.type === "try-stop") { tryStop("stopped by you"); pushState(); }
        else if (msg.type === "try-open") { const u = tryState().run.url; if (u) await pi.exec(process.platform === "darwin" ? "open" : "xdg-open", [u], { cwd: root, timeout: 10_000 }); }
        else if (msg.type === "try-example") { if (plan) await tryExample(root, tryoutOf(plan, root), Number(msg.index), () => pushState()); }
        else if (msg.type === "try-check") {
          // The human's own verdict on one of the plan's human checks. Recorded; nothing else follows from it by itself.
          const i = Number(msg.index); const text = (plan?.humanGates || [])[i];
          if (text !== undefined) { log("human-check", { index: i, text: text.slice(0, 300), ok: typeof msg.ok === "boolean" ? msg.ok : null, note: String(msg.note || "").slice(0, 1000), by: "human" }); pushState(); }
        }
        else if (msg.type === "try-agent") { if (plan && !running && !tryAgentState) await tryAgent(); }
        else if (msg.type === "diff") pushState({ diff: await diffFor(msg.id) });
        else if (msg.type === "session") { const r = agents.find((a) => a.id === msg.id) || readRecs(root).find((a) => a.id === msg.id); pushState({ sessionDetail: r ? { id: r.id, task: r.task || "", lines: r.lines, summary: r.summary || "", context: r.context || null } : { id: msg.id, task: "", lines: [], summary: "", context: null } }); }
        else if (msg.type === "session-open") {
          // Read-only: export the saved session to a page and open it. Works while the session runs and after its worktree is gone.
          const dir = abs("factory/.sessions"); const f = /^[0-9a-f-]{36}$/.test(String(msg.id)) && existsSync(dir) ? readdirSync(dir).find((n) => n.endsWith(`_${msg.id}.jsonl`)) : undefined;
          if (!f) ctx.ui.notify("factory: this session has no saved file", "warning");
          else { const out = join(dir, `${msg.id}.html`); const r = await pi.exec("pi", ["--export", join(dir, f), out], { cwd: root, timeout: 60_000 });
            if (r.code === 0 && existsSync(out)) await pi.exec("open", [out], { cwd: root, timeout: 10_000 }); else ctx.ui.notify(`factory: could not export the session: ${(r.stderr || r.stdout || "").slice(0, 200)}`, "warning"); }
        }
        else if (msg.type === "evidence") pushState({ evidence: { key: `${msg.milestone}/${msg.stage}`, text: await evidenceText(msg.milestone, msg.stage) } });
        else if (msg.type === "changes") pushState({ changes: { id: msg.id, text: await changesText(msg.id) } });
        else if (msg.type === "stage-waive") await acceptFindings(ctx, String(msg.milestone), String(msg.stage));
        else if (msg.type === "health-proceed") await healthProceed(ctx, String(msg.milestone));
        else if (msg.type === "health-rework") { if (!running) reworkPlan(ctx, msg.milestone); }
        else if (msg.type === "pipeline-set") {
          let fault = "";
          if (running || !plan) fault = "Stop the run before changing the pipeline.";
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
          if (v && !("error" in v)) await adaptWork(ctx, (d) => runAdapt(root, a.id, a.links, d, v.version, v.replaces));
        }
        // A click on an answer sends its number, the text box the person's own words: both are what the terminal command takes.
        else if (msg.type === "adapt-answer") await adaptCommand(`answer ${Number(msg.n)} ${String(msg.text ?? "").replace(/\s+/g, " ")}`, ctx);
        // The mapping as the person edited it: the harness writes it and checks it again.
        else if (msg.type === "adapt-mapping") { const no = adaptRefusal(); if (no) ctx.ui.notify(no, "warning"); else await adaptWork(ctx, (d) => editMapping(root, msg, d)); }
        // Publish (#110): the first message asks what would happen, the second (`go`) is the person's yes.
        else if (msg.type === "adapt-publish") pushState({ adaptPublish: await publishFromWindow(String(msg.target || "").trim(), msg.go === true, msg.push === true, ctx) });
      } catch (e: any) { ctx.ui.notify(`factory window: ${e?.message || e}`, "error"); pushState({ done: true }); }
    });
    ctx.ui.notify("factory: window opened", "info");
  }
  pi.on("session_shutdown", async () => { (globalThis as any).__piFactoryLoaded = false; savePlanRec(); tryStop("pi was closed");
    // A run never ends silently: closing pi stops it and says so in the log.
    if (running && !WORKER_FILES && !READ_ONLY) { running = false; for (const p of procs) kill(p); saveMain(); rmSync(abs("factory/.run.lock"), { force: true }); try { log("stop", { reason: "pi was closed", kind: "pi was closed", turns, tokensIn, tokensOut }); } catch { /* no folder */ } } clearInterval(winTimer); try { win?.close(); } catch { /* already closed */ } win = null; });
  const tail = (s: string, n = 40) => s.split("\n").slice(-n).join("\n");

  /** How many test checks this process is running now: their "running" state on disk is real, not left over (#112). */
  let checking = 0;
  function loadPlan(cwd: string) {
    root = cwd;
    try { plan = existsSync(join(root, PLAN)) ? wholePlan(withBundles(JSON.parse(readFileSync(join(root, PLAN), "utf8")), root)) : null; } catch { plan = null; }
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
    return { list: promptList(root), tools: TOOLS, models: [...new Set(models)].sort(), agentModels: settings().models || {}, main };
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
      n++; let first = true; for (const e of es) { out.push({ ...e, __s: `w:${id}`, __model: r?.model || "", ...(first && e.type === "message" ? { __label: label } : {}) }); if (e.type === "message") first = false; }
    }
    return { entries: out, sessions: n };
  }
  /** Copy this project's logs into the metrics database (code only). With a reason, also record one data point for the trend. */
  // Files a commit changed, for sessions recorded before the harness wrote that list itself. Filled from git, once per commit.
  const changedByCommit = new Map<string, string[]>();
  async function fillChanged() {
    if (!gitOn && !existsSync(abs(".git"))) return;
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
  function say(text: string, ctx: any) {
    if (!text.trim()) return;
    if (ctx.isIdle?.() === false) pi.sendUserMessage(text, { deliverAs: "steer" }); else pi.sendUserMessage(text);
  }
  /** What the person writes in the window: the answer to the question that waits, else a message to pi. `quiet`: not an answer of their own. */
  function tellPi(text: string, ctx: any, quiet = false) {
    if (planning?.autoFix) { planning.autoFix = undefined; savePlanning(); }
    if (pending) { const p = pending; pending = null; if (quiet) uncounted = p.id; addChat("user", text); p.resolve(text); } else say(text, ctx);
  }
  /** What the interview's buttons tell pi (#118): while a question waits ("asked") the text is that question's answer. */
  const INTERVIEW_SAYS = {
    wrap: { asked: "Use your recommendation for this question. That is enough questions: use your recommendations for everything you have not asked yet, and write factory/draft/DECISIONS.md now.",
      idle: "That is enough questions. Use your recommendations for everything you have not asked yet, and write factory/draft/DECISIONS.md now." },
    redo: { asked: "I am not answering this question now. My answer to the question before it was a mistake. Discard that answer, ask me that earlier question again with ask_human, and wait for my answer. After that, ask this question again.",
      idle: "My last answer was a mistake. Discard it, ask me that same question again with ask_human, and wait for my answer before you go on." },
  };
  const savePlanning = () => { mkdirSync(abs("factory"), { recursive: true }); writeFileSync(abs(PLANNING), JSON.stringify(planning, null, 1) + "\n"); pushState(); };
  const shell: Parameters<typeof checkStage>[2] = async (cmd, cwd, timeoutMs) => {
    const r = await pi.exec("bash", ["-c", cmd], { cwd, timeout: timeoutMs });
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
    const found = planning.light && planning.stage === "light" ? await checkLight(root, shell) : planning.stage === "testcheck" && planning.mode === "change"
      // A change has no throwaway reference: its tests were run on the real code at the tests stage. What is left is the quick look for tests that cannot pass.
      ? (planning.quick?.state === "done" && !planning.quick.findings.length ? [] : [planning.quick?.findings?.length ? `The quick check found tests that cannot pass:\n- ${planning.quick.findings.join("\n- ")}` : "The tests have not been checked yet (Test check runs the quick check)"])
      : planning.stage === "testcheck"
      ? (planning.testcheck?.ok || planning.testcheck?.accepted ? [] : [planning.testcheck ? "The test check did not pass (see its result)" : "The tests have not been checked yet"])
      : planning.stage === "approve" ? [] : [...ranProblems(), ...await checkStage(root, planning.stage as StageId, shell)];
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
  const loadPlanOnly = () => { try { plan = existsSync(abs(PLAN)) ? wholePlan(withBundles(JSON.parse(readFileSync(abs(PLAN), "utf8")), root)) : null; } catch { plan = null; } };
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
  async function enterStage(st: FlowStage, ctx: any, vars: Record<string, string>) {
    if (!planning) return;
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
    if (st.kind === "ask" && st.prompt) say(flowBrief(stagePrompt(st.prompt, vars, root), projectFlow(root, planning.mode || "new"), st.id) + skillText(st), ctx);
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
  async function startPlanning(idea: string, ctx: any, chosen?: Mode, flowRef?: string) {
    if (holdsSelf(root, SELF)) return ctx.ui.notify(SELF_REFUSAL, "error");
    if (!idea.trim()) return ctx.ui.notify("factory: describe what to build, e.g. /factory new a 3D Rubik's cube with shuffle and solve", "warning");
    if (running) return ctx.ui.notify("factory: a run is active", "warning");
    const repo = await refreshRepo(); const mode: Mode = chosen || (repo.existing ? "change" : "new");
    if (mode === "change" && !repo.existing) return ctx.ui.notify(`factory: this folder is not an existing project the factory can change (${repo.reason}). Use New product instead`, "warning");
    if (mode === "change" && repo.dirty.length) { log("dirty", { files: repo.dirty.slice(0, 50) }); return ctx.ui.notify(`factory: cannot start a change on a dirty working tree. Commit or stash these first, the factory never commits them: ${repo.dirty.slice(0, 12).join(", ")}${repo.dirty.length > 12 ? ` and ${repo.dirty.length - 12} more` : ""}`, "error"); }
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
    mkdirSync(abs("factory/draft"), { recursive: true }); writeFileSync(abs(RESOLVED), JSON.stringify(flow, null, 1) + "\n");
    const first = flow.stages[0];
    planning = { active: true, idea: idea.trim(), mode, flow: ref, stage: first.id, problems: [`the ${first.id} has not finished yet`] };
    savePlanning(); noteSession(ctx, "planning"); log("planning", { stage: first.id, mode, flow: ref, session: session.id });
    await enterStage(first, ctx, { idea: planning.idea, summary: repoSummary(repo.tracked) });
  }
  /** What this folder is (an existing project, a new one, dirty or not): shown on the Start tab, refreshed when planning starts or the window opens. */
  let repoInfo: Repo | null = null;
  const refreshRepo = async () => { repoInfo = await inspectRepo(root, shell); pushState(); return repoInfo; };
  const modeNow = (): Mode => (planning?.active ? planning.mode : plan?.mode) || "new";
  // What the human accepted, file by file: a hash, and a copy to compare against later.
  const ACCEPTED = "factory/.accepted";
  const stageFiles = (stage: string): string[] => [...new Set([...knownFiles(stage), ...(projectStageDocs(root, projectFlow(root, modeNow()).stages)[stage] || [])])];
  const knownFiles = (stage: string): string[] =>
    stage === "discovery" ? [DISCOVERY] : stage === "interview" ? ["factory/draft/DECISIONS.md"] : stage === "contract" ? ["factory/CONTRACT.md"] : stage === "tests" ? [...testFiles(root), ...(existsSync(abs(TESTS)) ? [TESTS] : [])]
    : stage === "plan" ? [PLAN, ...productFiles().filter((f) => f.startsWith("tools/"))]
    // A stage a flow adds (#89), and what a flow has a known stage write besides (the brief and PRD of BMad's Clarify): what the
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
    if (!planning?.active || planning.light) return [];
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
    const order = projectFlow(root, planning.mode || "new").stages; const i = order.findIndex((st) => st.id === planning!.stage); const next = order[Math.min(i + 1, order.length - 1)];
    planning.stage = next.id; planning.autoFix = undefined; planning.ran = undefined; planning.problems = next.prompt || (next.kind === "command" && next.run) ? ["pi has not finished this stage yet"] : []; savePlanning(); log("planning", { stage: next.id });
    if (next.id === "plan") installStarter();
    await enterStage(next, ctx, { idea: planning.idea, bundles: catalogText(root) });
  }
  /**
   * Every project starts with deterministic checks in place: a linter that runs after each edit, command rules,
   * and named commands. Code installs them, so the model does not have to retype them (and cannot get them wrong).
   */
  function installStarter() {
    // The starter is the base bundle (bundles/js-plain): its linter becomes tools/lint.mjs, its keys go into plan.json.
    mkdirSync(abs("tools"), { recursive: true }); mkdirSync(abs("factory"), { recursive: true });   // a light plan may start in a folder that was never planned in (#88)
    if (!existsSync(abs("tools/lint.mjs"))) cpSync(join(BUILTIN, BASE, "lint.mjs"), abs("tools/lint.mjs"));
    // A converter stage (#43 slot 9, e.g. the bmad pack's import) may have written plan.json already, with its milestones:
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
      writeFileSync(abs(PLAN), JSON.stringify({ ...skeleton, ...(own || {}) }, null, 2) + "\n");
    }
    // What the contract stage declared in factory/draft/downloads.json goes into the plan, where it is approved (downloads.ts).
    try { const pj = JSON.parse(readFileSync(abs(PLAN), "utf8")); const all = draftFaults(root).length ? null : mergeDraft(pj, root);
      if (all) { writeFileSync(abs(PLAN), JSON.stringify({ ...pj, downloads: all }, null, 2) + "\n"); log("downloads-declared", { from: "factory/draft/downloads.json", downloads: all.length }); } } catch { /* no plan that can be read: the plan check says so */ }
    loadPlanOnly(); log("starter-installed", { files: ["tools/lint.mjs", PLAN] });
  }
  /** The price of skipping the full test check: one read-only look for tests that no correct product could pass. Cached until the tests or the contract change. */
  async function runQuick(ctx: any) {
    if (!planning?.active) return null;
    if (planning.quick?.state === "running") return null;
    const files = [...testFiles(root), "factory/CONTRACT.md"].filter((f) => existsSync(abs(f)));
    const hash = createHash("sha256").update(files.map((f) => hashFile(f)).join()).digest("hex");
    if (planning.quick?.state === "done" && planning.quick.hash === hash) return planning.quick;
    planning.quick = { state: "running" }; checking++; savePlanning(); log("quickcheck", { phase: "start" });
    modelArg = ctx.model?.provider && ctx.model?.id ? `${ctx.model.provider}/${ctx.model.id}` : "";
    const r = await runPi(stagePrompt("testsanity.md", { tests: testList(root) }, root), { PI_FACTORY_READONLY: "1" }, "quick test check", 8, root, { role: "testsanity", stage: "triage" }).finally(() => { checking--; });
    const lines = String(r.text || "").split("\n").map((l) => l.replace(/^[\s>*`-]+/, "").replace(/[*`]+/g, "").trim());
    const findings = lines.filter((l) => /^CANNOT-PASS:/i.test(l)).map((l) => l.replace(/^CANNOT-PASS:\s*/i, "").slice(0, 400));
    const clear = findings.length > 0 || lines.some((l) => /^NONE\.?$/i.test(l));
    if (!planning) return null;
    planning.quick = clear ? { state: "done", hash, findings, tokensOut: r.tokensOut, seconds: Math.round(r.ms / 1000) }
      : { state: "failed", findings: [r.end === "model-error" ? `The quick check did not run: ${r.why}. Repeat it when the model answers.` : "The quick check gave no clear answer. Skip again to repeat it, or run the full check."], tokensOut: r.tokensOut, seconds: Math.round(r.ms / 1000) };
    log("quickcheck", { ok: clear && !findings.length, findings: findings.length, tokensOut: r.tokensOut, seconds: planning.quick.seconds }); savePlanning();
    return planning.quick;
  }
  // ---------- the reference of the test check, kept between rounds (#120) ----------
  type RefMeta = { contract: string; round: number; at: number; verdict: string; reach: "coverage" | "all"; mutants: Mutant[]; slowMutants: Mutant[]; skipped: string[] };
  /** Where this project's reference is kept: in the person's settings folder, under a hash of the project's path. Never in the project. */
  const refHome = () => join(userHome(), "refs", createHash("sha256").update(root).digest("hex").slice(0, 16));
  const refMeta = (): RefMeta | null => { try { return JSON.parse(readFileSync(join(refHome(), "meta.json"), "utf8")); } catch { return null; } };
  const dropReference = () => rmSync(refHome(), { recursive: true, force: true });
  const SLOW_TEST_MS = 180_000, SLOW_PASS_MS = 600_000;
  /**
   * Which lines of the reference the fast tests run (#120): each fast test file runs once more with Node's own coverage
   * (NODE_V8_COVERAGE, which child processes inherit). A small preload writes the coverage every 250 ms, so a server a
   * test starts and then kills is counted too. Code that runs in a browser, or in a child started without the
   * environment, is not seen: it counts as not reached.
   */
  async function fastReach(tmp: string, files: string[], src: string[]): Promise<Record<string, number[]>> {
    const dir = mkdtempSync(join(tmpdir(), "pi-factory-cov-")); const out = join(dir, "out"); const pre = join(dir, "flush.cjs");
    writeFileSync(pre, 'const v8 = require("node:v8");\nsetInterval(() => { try { v8.takeCoverage(); } catch { /* coverage is off */ } }, 250).unref();\n');
    try {
      for (const f of files) await shell(`NODE_V8_COVERAGE='${out}' NODE_OPTIONS="$NODE_OPTIONS --require \\"${pre}\\"" node '${f}'`, tmp, 120_000);
      const real = realpathSync(tmp); const prefix = pathToFileURL(real).href + "/"; const reports: V8Report[] = [];
      for (const n of existsSync(out) ? readdirSync(out) : []) {
        // Only the reference's own scripts are kept: a report also names Node's modules and the test files.
        try { const rep: V8Report = JSON.parse(readFileSync(join(out, n), "utf8")); reports.push({ result: (rep.result || []).filter((x) => String(x.url).startsWith(prefix)) }); } catch { /* a report cut off by a kill */ }
      }
      return reachedLines(real, src, reports);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  /**
   * Test the tests without trusting anyone: a fresh worker builds a reference outside the project, then mechanical mutants
   * must make the tests fail. The bugs that count are planted in lines the fast tests run; the slow tests get a few of
   * their own, in the other lines, and those do not change the result (#120). The reference of a round is kept for the
   * next rounds while the contract is the same: then only the tests run again, on the same bugs, so the rates compare.
   */
  async function runTestcheck(ctx: any, opts: { fresh?: boolean; slow?: boolean } = {}) {
    if (!planning?.active) return ctx.ui.notify("factory: no planning in progress: the test check is a stage of planning (start with /factory new <idea>)", "warning");
    if (working) return ctx.ui.notify("factory: the test check needs an idle planning session: wait until pi has finished its turn", "warning");
    if (planning.mode === "change") { if (planning.quick?.state === "running") return ctx.ui.notify("factory: the quick test check is already running", "info");
      const q = await runQuick(ctx); await refreshProblems(); const n = testcheckNote("change", q); return ctx.ui.notify(n.text, n.level); }
    const files = testFiles(root).filter((f) => !isSlow(root, f)); const slowFiles = testFiles(root).filter((f) => isSlow(root, f));
    const cfg = testcheckSettings(settings().testcheck);
    if (cfg.faults.length) ctx.ui.notify(`factory: factory/settings.json:\n- ${cfg.faults.join("\n- ")}`, "warning");
    const contract = existsSync(abs("factory/CONTRACT.md")) ? hashFile("factory/CONTRACT.md") : "";
    const round = readEvents(root).filter((e) => e.event === "testcheck" && e.ok !== undefined).length + 1;
    // A kept reference is used again while the contract is the same. One that pi left in the middle of a planted bug is not.
    const tmp = join(refHome(), "ref"); const planting = join(refHome(), "planting");
    let kept = opts.fresh ? null : refMeta();
    if (kept && (kept.contract !== contract || !existsSync(tmp) || existsSync(planting))) kept = null;
    if (kept) { rmSync(join(tmp, "factory/acceptance"), { recursive: true, force: true }); if (existsSync(abs("factory/acceptance"))) cpSync(abs("factory/acceptance"), join(tmp, "factory/acceptance"), { recursive: true }); }
    else {
      dropReference(); mkdirSync(tmp, { recursive: true });
      cpSync(abs("factory"), join(tmp, "factory"), { recursive: true });
      for (const f of ["plan.json", "approvals.json", "planning.json", "progress.jsonl"]) rmSync(join(tmp, "factory", f), { force: true });
    }
    // The reference needs the files the plan's downloads name, as the build will have them. A kept reference has them already; one declared since is added.
    const noFile = await placeDownloads(tmp);
    if (noFile) { if (!kept) dropReference(); return ctx.ui.notify(`factory: the test check cannot start. ${noFile}`, "error"); }
    const given = declaredDownloads(plan, root).map((d) => d.to);
    const before = files.map((f) => createHash("sha256").update(readFileSync(join(tmp, f))).digest("hex")).join();
    const tcStart = Date.now(); const tcLimit = plan?.budget?.minutes ?? 20; checking++;
    const res: any = { tokensOut: 0, minutes: 0, verdict: kept?.verdict || "", failing: [], survivors: [], mutants: 0, killed: 0, round, required: cfg.required, acceptFloor: cfg.acceptFloor, reference: { kept: !!kept, round: kept ? kept.round : round } };
    if (!kept) {
      planning.testcheck = { state: "building a reference", startedAt: tcStart, limitMin: tcLimit }; savePlanning(); log("testcheck", { phase: "reference" });
      modelArg = ctx.model?.provider && ctx.model?.id ? `${ctx.model.provider}/${ctx.model.id}` : "";
      const r = await runPi(stagePrompt("reference.md", { downloads: given.length ? `- These third-party files are already in the folder: ${given.join(", ")}. Use them as they are: do not fetch, rewrite or replace them.` : "" }, root), { PI_FACTORY_REFERENCE: "1" }, "reference", tcLimit, tmp);
      forgetSession(r.rec);
      // No reference, no check (#119): the tests are not run on an empty folder and blamed for failing there.
      if (r.end === "model-error") {
        dropReference(); checking--; if (planning) { planning.testcheck = undefined; savePlanning(); } log("testcheck", { phase: "model-error", why: r.why });
        return ctx.ui.notify(`factory: the test check did not run: ${r.why}. No test was judged. Run it again when the model answers`, "warning");
      }
      Object.assign(res, { tokensOut: r.tokensOut, minutes: Math.round(r.ms / 6000) / 10, verdict: tail(r.text.trim(), 14).slice(0, 2000) });
      if (before !== files.map((f) => createHash("sha256").update(readFileSync(join(tmp, f))).digest("hex")).join()) res.failing.push("The reference worker changed the tests");
    } else log("testcheck", { phase: "same-reference", round: kept.round });
    planning.testcheck = { state: "running the tests on the reference", startedAt: tcStart, done: 0, total: files.length, kept: !!kept }; savePlanning();
    for (const f of files) { const t = await shell(`node '${f}'`, tmp, 120_000); planning.testcheck.done++; pushState(); if (t.code !== 0) res.failing.push(`${f}: ${(t.out.split("\n").filter((l) => /^\s*(FAIL|not ok|✗)/.test(l)).slice(0, 3).join(" | ") || tail(t.out.trim(), 2)).slice(0, 400)}`); }
    let meta: RefMeta | null = kept;
    if (!res.failing.length) {
      // Listing is the harness's own code: say so first, and let the window draw it before the work starts (#112).
      planning.testcheck = { state: "listing the bugs to plant", startedAt: tcStart, kept: !!kept }; savePlanning(); pushState(); await new Promise((r) => setImmediate(r));
      const src = sourceFiles(tmp).filter((f) => !given.includes(f));   // a download is other people's code: no bug is planted in it
      const reached = await fastReach(tmp, files, src);
      if (!meta) {
        // No file seen running (the tests start the product without the environment, or only read it): every line is a candidate, as before #120.
        const reach = Object.keys(reached).length ? "coverage" as const : "all" as const; const skipped: string[] = [];
        meta = { contract, round, at: Date.now(), verdict: res.verdict, reach, skipped,
          mutants: listMutants(tmp, src, 24, 1, skipped, reach === "coverage" ? { lines: reached } : undefined),
          slowMutants: reach === "coverage" ? listMutants(tmp, src, 24, 1, [], { lines: reached, outside: true }) : [] };
      }
      res.reach = meta.reach; if (meta.reach === "coverage") res.unreached = unreachedCode(tmp, src, reached);
      if (meta.skipped.length) { res.skipped = meta.skipped; log("testcheck", { phase: "mutants", skipped: meta.skipped }); }
      const mus = meta.mutants;
      /** One planted bug: true when a test fails with it, false when none does, null when the changed file no longer parses. */
      const plant = async (mu: Mutant, tests: string[], limit: number): Promise<boolean | null> => {
        const path = join(tmp, mu.file); const original = readFileSync(path, "utf8"); const lines = original.split("\n"); lines[mu.line - 1] = mu.after;
        writeFileSync(planting, mu.file); writeFileSync(path, lines.join("\n")); let caught: boolean | null = null;
        if ((await shell(`node --check '${mu.file}'`, tmp, 20_000)).code === 0) {
          caught = false;
          for (const f of tests) { if ((await shell(`node '${f}'`, tmp, limit)).code !== 0) { caught = true; break; } }
        }
        writeFileSync(path, original); rmSync(planting, { force: true });
        return caught;
      };
      const where = (mu: Mutant) => `${mu.file}:${mu.line} ${mu.name} — ${mu.before.slice(0, 90)}`;
      planning.testcheck = { state: "running mutants", startedAt: tcStart, done: 0, total: mus.length, killed: 0, kept: !!kept }; savePlanning();
      for (const mu of mus) {
        const caught = await plant(mu, files, 60_000);
        if (caught !== null) { res.mutants++; if (caught) res.killed++; else res.survivors.push(where(mu)); }
        planning.testcheck.done++; planning.testcheck.killed = res.killed; pushState();
      }
      // The slow pass (#120): a few bugs in the lines no fast test runs, and the slow tests to catch them. It has its own
      // time limits and is told apart in the result; the required rate is measured on the fast round alone.
      const slowMus = meta.slowMutants.slice(0, cfg.slowBugs);
      if (slowFiles.length && slowMus.length && opts.slow !== false) {
        const slow: SlowPass = { tests: slowFiles.length, mutants: 0, killed: 0, survivors: [] }; const t0 = Date.now();
        planning.testcheck = { state: "running the slow tests", startedAt: tcStart, done: 0, total: slowMus.length, killed: 0, kept: !!kept }; savePlanning();
        const bad: string[] = []; for (const f of slowFiles) if ((await shell(`node '${f}'`, tmp, SLOW_TEST_MS)).code !== 0) bad.push(f);
        if (bad.length) slow.note = `not run, because ${bad.join(", ")} did not pass on the reference`;
        else for (const mu of slowMus) {
          if (Date.now() - t0 > SLOW_PASS_MS) { slow.note = `stopped after ${slow.mutants} of ${slowMus.length} bugs, at the limit of ${SLOW_PASS_MS / 60_000} minutes`; break; }
          const caught = await plant(mu, [...files, ...slowFiles], SLOW_TEST_MS);
          if (caught !== null) { slow.mutants++; if (caught) slow.killed++; else slow.survivors.push(where(mu)); }
          planning.testcheck.done++; planning.testcheck.killed = slow.killed; pushState();
        }
        res.slow = slow;
      }
    }
    // The reference stays for the next round when it passed every test in the round that built it; the builder never sees it.
    if (!kept && (res.failing.length || !meta)) dropReference(); else if (!kept) writeFileSync(join(refHome(), "meta.json"), JSON.stringify(meta));
    res.rate = res.mutants ? Math.round((100 * res.killed) / res.mutants) : 0;
    // Nothing could be planted (#126): say why, from what the reference is made of. The same check again would say the same.
    if (!res.failing.length && !res.mutants) res.noPlant = noPlantWhy({ own: sourceFiles(tmp).filter((f) => !given.includes(f)).length, html: htmlFiles(tmp), fetched: given });
    res.ok = !res.failing.length && res.mutants > 0 && res.rate >= cfg.required; res.at = Date.now();
    checking--; planning.testcheck = res;
    log("testcheck", { ok: res.ok, rate: res.rate, mutants: res.mutants, failing: res.failing.length, tokensOut: res.tokensOut, round, required: cfg.required, reference: kept ? "same" : "new", refRound: res.reference.round,
      ...(res.slow ? { slow: { mutants: res.slow.mutants, killed: res.slow.killed, note: res.slow.note } } : {}), ...(res.unreached ? { unreached: res.unreached.length } : {}), ...(res.noPlant ? { noPlant: res.noPlant } : {}) });
    await refreshProblems();
    const note = testcheckNote(planning?.mode || "new", null, res); ctx.ui.notify(note.text, note.level);
  }
  /**
   * A person accepts the rate the last round reached and goes on (#121). Like an approval or a sign-off it needs a person
   * at the keyboard: no tool reaches this, and `pi -p` and the sessions the factory starts are refused. It is recorded
   * in the log and in planning.json, and the approval carries it. Returns why not, or "".
   */
  async function acceptTestcheck(ctx: any, note: string, terminal = false): Promise<string> {
    const say = (no: string) => { ctx.ui.notify(`factory: the test check result is not accepted: ${no}`, "warning"); return no; };
    if (!ctx.hasUI || SPAWNED || WORKER_FILES || READ_ONLY) return say("a person accepts it at the keyboard (interactive pi, or the window). It cannot be done with pi -p, or by a session the factory started");
    if (!planning?.active || planning.stage !== "testcheck" || planning.mode === "change") return say("there is no test check with planted bugs to accept at this stage");
    if (working) return say("wait until pi has finished its turn");
    const tc = planning.testcheck; const cfg = testcheckSettings(settings().testcheck);
    const st = tcStamp(); const no = acceptRefusal(tc, cfg.acceptFloor) || (st && st.at && st.changed > st.at + 2000 ? `${st.file} changed after the last round, so its rate is out of date. Run /factory testcheck again` : "");
    if (no) return say(no);
    const slow: SlowPass | undefined = tc.slow;
    if (terminal && !(await ctx.ui.confirm(`Accept ${tc.rate}% and go on?`, [`The tests caught ${tc.killed} of ${tc.mutants} planted bugs (${tc.rate}%; ${cfg.required}% needed).`, "No test noticed these:", ...tc.survivors.map((x: string) => `- ${x}`),
      ...(slow?.survivors.length ? ["In code only the slow tests reach:", ...slow.survivors.map((x) => `- ${x}`)] : []), note ? `note: ${note}` : ""].filter(Boolean).join("\n")))) return say("you did not confirm");
    const acc: TestcheckAccepted = { rate: tc.rate, mutants: tc.mutants, killed: tc.killed, survivors: tc.survivors, ...(slow ? { slow } : {}), round: tc.round || 0, note: note.trim().slice(0, 4000), user: osUser(), at: new Date().toISOString() };
    planning.testcheck = { ...tc, accepted: acc }; savePlanning();
    log("testcheck-accepted", { rate: acc.rate, mutants: acc.mutants, survivors: acc.survivors, ...(slow ? { slowSurvivors: slow.survivors } : {}), round: acc.round, note: acc.note || undefined, user: acc.user, by: "human" });
    ctx.ui.notify(`factory: ${acceptedLine(acc)}. The approval will show it.`, "info");
    await nextStage(ctx);
    return "";
  }

  // ---------- parallel workers ----------
  const procs = new Set<any>();
  // A session the harness ended itself (Stop, pi closing, an early green gate) did not end by itself (#122): pi exits with
  // code 0 when it is terminated, so the kill is remembered here.
  const killed = new WeakSet<any>();
  const kill = (p: any) => { killed.add(p); try { p.kill("SIGTERM"); } catch { /* gone */ } };
  /** How a session ended. Only "self" is an answer: the model ended its work by itself and pi exited with code 0. */
  type End = "self" | "stopped" | "timeout" | "guard" | "budget" | "exit" | "model-error";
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
  /** The model the human's pi session runs on, as `provider/model` (#105): what pi says now, else what the last command saw. */
  const mainModel = (ctx: any): string => (ctx?.model?.provider && ctx?.model?.id ? `${ctx.model.provider}/${ctx.model.id}` : modelArg);
  // Per-project choice of model for each kind of agent (factory/settings.json). Only the human sets it, in the window.
  const SETTINGS = "factory/settings.json";
  const settings = (): { models?: Record<string, string>; flow?: string; testcheck?: unknown } => { try { return JSON.parse(readFileSync(abs(SETTINGS), "utf8")); } catch { return {}; } };
  const roleOf = (label: string) => (label === "reference" || label === "checker" ? label : "worker");
  const modelRole = (role: string) => (role === "fixer" ? "worker" : role);
  type Meta = { role: string; milestone?: string; stage?: string; step?: string; rework?: number; files?: string[]; worktree?: string; branch?: string; tokenCap?: number; skills?: string[]; /** What the context layer had for this session (#141). */ context?: Context };
  /**
   * Run one fresh `pi -p` process. Deterministic orchestration: code decides who runs, when, and with which files.
   * Each one is a saved pi session with its own id, recorded with its task, tokens and cost in factory/agents.jsonl.
   */
  function runPi(prompt: string, env: Record<string, string>, label: string, timeoutMin: number, cwd = root, meta: Meta = { role: roleOf(label) }): Promise<{ code: number; text: string; tokensOut: number; turns: number; ms: number; rec: Rec; /** How it ended, and why that is not an answer ("" when it ended by itself). */ end: End; why: string }> {
    return new Promise((done) => {
      const t0 = Date.now(); const id = randomUUID();
      const model = settings().models?.[modelRole(meta.role)] || modelArg;
      // Nothing the user installed in pi is loaded: only pi-factory and what the approved plan allows this role and stage (allowlist.ts).
      const allowed = allowedFor(plan, meta.role, meta.stage);
      if (meta.skills?.length) allowed.skills = [...new Set([...allowed.skills, ...meta.skills])];   // a flow's agent stage (#47)
      const search = getsSearch(codeSearch, meta.role) && !allowed.mcp.includes(SEARCH_SERVER);   // code search (#168): pi starts and stops the server with this session
      if (search) allowed.mcp = [...allowed.mcp, SEARCH_SERVER];
      const args = [...(process.argv[1] ? [process.argv[1]] : []), "--mode", "json", "-p", "--session-dir", abs("factory/.sessions"), "--session-id", id, ...piArgs(allowed, root), "-e", SELF, ...(model ? ["--model", model] : []), prompt];
      // PI_FACTORY_LOADED: where the session writes what it had loaded (capabilities.ts). PI_FACTORY_ALLOWED: what it was given on purpose.
      const loadedFile = abs(`factory/.sessions/${id}.loaded.json`);
      const given = JSON.stringify({ mcp: allowed.mcp, paths: allowedPaths(allowed, root), mcpFile: abs(MCP_FILE), ...(search ? { servers: { [SEARCH_SERVER]: codeSearch!.server } } : {}) });
      const proc = spawn(process.argv[1] ? process.execPath : "pi", args, { cwd, env: { ...process.env, PI_FACTORY_LOG: abs(PROGRESS), PI_FACTORY_LOADED: loadedFile, PI_FACTORY_ALLOWED: given, PI_FACTORY_PROJECT: root, ...env }, stdio: ["ignore", "pipe", "pipe"] });
      procs.add(proc); procOf.set(proc, meta.milestone || ""); procLabel.set(proc, label);
      let buf = "", text = "", err = "";
      // Guards against a worker that is alive but not working. Each one stops the worker and names the cause.
      let thinkChars = 0, lastEvent = Date.now(), guard = "", lastErr = "";   // lastErr: the provider's error, when the last model call failed
      const stopFor = (verdict: string, why: string) => { if (guard || rec.verdict) return; guard = verdict; rec.verdict = verdict; rec.guard = why; note(`stopped: ${why}`); proc.kill("SIGTERM"); setTimeout(() => { try { proc.kill("SIGKILL"); } catch { /* gone */ } }, 5000); };
      const rec: Rec = { id, run: runNo, label, role: meta.role, milestone: meta.milestone || "", stage: meta.stage || "", step: meta.step, rework: meta.rework, model: model || "", started: t0, parent: session.id, allowed,
        turns: 0, tokensIn: 0, tokensOut: 0, cost: 0, worktree: meta.worktree ? relative(root, meta.worktree) : "", branch: meta.branch || branch, files: meta.files, task: prompt, lines: [], now: "starting…", ...(meta.context ? { context: meta.context } : {}) };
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
          if (kind === "thinking") { thinkChars += add.length; if (thinkChars > THINK_LIMIT) stopFor("thinking loop", `it thought for ${thinkChars > 2000 ? Math.round(thinkChars / 1000) + "k" : thinkChars} characters in one turn without doing anything`); }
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
          rec.stream = undefined; thinkChars = 0;
          // Every failed call is logged, so Metrics can count them per model (#119). pi may try again: only the last call decides how the session ended.
          lastErr = msg.stopReason === "error" ? firstLine(msg.errorMessage) : "";
          if (lastErr) log("model-error", { model: rec.model || (msg.model ? `${msg.provider ? msg.provider + "/" : ""}${msg.model}` : ""), role: meta.role, milestone: meta.milestone || undefined, stage: meta.stage || undefined, session: id, error: lastErr });
          if (msg.stopReason === "length" && !(msg.content || []).some((c: any) => c.type === "toolCall")) stopFor("thinking loop", "its reply reached the model's output limit before it did anything");
          rec.turns++; rec.tokensOut += u.output || 0; rec.tokensIn += u.input || 0; rec.cost += u.cost?.total || 0; if (!rec.model && msg.model) rec.model = `${msg.provider ? msg.provider + "/" : ""}${msg.model}`;
          const t = (msg.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n").trim();
          if (t) { text = t; note(`says: ${t.split("\n")[0].slice(0, 140)}`); } else pushAgents();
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
      const watch = setInterval(() => { const quiet = Date.now() - lastEvent; if (quiet > STALL_MS) stopFor("hung", `nothing came from it for ${Math.round(quiet / 60000)} min; the last thing it did: ${rec.now.slice(0, 120)}`); }, 10_000);
      const timer = setTimeout(() => { timedOut = true; if (!rec.verdict) rec.verdict = "timed out"; note(`stopped: reached its time limit of ${timeoutMin} min`); proc.kill("SIGTERM"); }, timeoutMin * 60_000);
      proc.on("close", (code: number) => { clearTimeout(timer); clearInterval(watch); procs.delete(proc); procOf.delete(proc); procLabel.delete(proc); if (buf) onLine(buf); const c = timedOut ? 124 : guard ? 125 : code ?? 1;
        const end: End = lastErr ? "model-error" : timedOut ? "timeout" : guard ? "guard" : killed.has(proc) ? "stopped" : rec.verdict === "over budget" ? "budget" : c !== 0 ? "exit" : "self";
        finish(c, timedOut ? `stopped at its time limit of ${timeoutMin} min` : guard ? `stopped: ${rec.guard}` : end === "model-error" ? `the model did not answer: ${lastErr}` : end === "stopped" ? "stopped before it finished" : c === 0 ? "finished" : `ended with code ${c}`, end); });
      proc.on("error", (e: any) => { clearTimeout(timer); clearInterval(watch); procs.delete(proc); procOf.delete(proc); procLabel.delete(proc); err += String(e?.message || e); finish(1, "could not start", "exit"); });
    });
  }

  // ---------- git: one integration branch, one worktree per parallel worker, one commit per delivered milestone ----------
  const git = async (args: string[], cwd = root) => { const r = await pi.exec("git", args, { cwd, timeout: 60_000 }); return { ok: r.code === 0, out: `${r.stdout || ""}${r.stderr || ""}`.trim() }; };
  const IGNORE = [".worktrees", "node_modules", "scratch", "factory/.snapshots", "factory/.sessions", "factory/.semble", "factory/.accepted", "factory/.approved", "factory/.archive", "factory/.run.lock", "factory/progress.jsonl", "factory/agents.jsonl", "factory/sessions.jsonl", "factory/planning.json"];
  async function commitAll(msg: string, always = false, dir = root): Promise<string> {
    if (!gitOn) return "";
    if (lockBroken()) return (await git(["rev-parse", "--short", "HEAD"], dir)).out;   // nothing is committed over a changed approved file (#127)
    await git(["add", "-A"], dir);
    if (always || !(await git(["diff", "--cached", "--quiet"], dir)).ok) await git([...ident, "commit", "-q", "--allow-empty", "-m", msg], dir);
    return (await git(["rev-parse", "--short", "HEAD"], dir)).out;
  }
  const factoryBranch = () => `factory/${(plan!.name || folderName()).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "build"}`;
  /** A change ends with factory/CHANGE.md (fit for a pull request), after the whole existing suite, when the plan names one, is green. Returns why to stop, or "". */
  async function finishChange(): Promise<string> {
    if (plan!.mode !== "change") return "";
    if (plan!.baseline?.full && !(await baseline(plan!.baseline.full)).pass) return `every gate is green, but the whole existing suite (\`${plan!.baseline.full}\`) is red, so it needs the human`;
    const g = sinceApproved().find((e) => e.event === "git" && e.on); const start = gitOn ? g?.commit || "" : "";
    const lines = async (args: string[]) => (start ? (await git(args)).out.split("\n").filter(Boolean) : []);
    const files = await lines(["diff", "--name-only", start, "HEAD", "--", ".", ":(exclude)factory"]);
    const commits = await lines(["log", "--format=%h %s", `${start}..HEAD`]);
    writeFileSync(abs(CHANGE), changeSummary({ contract: readFileSync(abs(plan!.contract), "utf8"), tests: readTests(root), files, commits, base: g?.base || "", branch }));
    log("change-summary", { files: files.length, commits: commits.length }); await commitAll("factory: CHANGE.md");
    return "";
  }
  /** The run works on its own branch (factory/<project>), so the human's branch stays as it was until they merge. */
  async function gitSetup(): Promise<void> {
    gitOn = false; branch = "";
    if (plan!.git === false || WORKER_FILES || READ_ONLY) return;
    try {
      const top = await git(["rev-parse", "--show-toplevel"]);
      if (top.ok && realpathSync(top.out) !== realpathSync(root)) { log("git", { on: false, why: "the project is a subfolder of another git repository" }); return; }
      if (!top.ok) { const r = await git(["init", "-q"]); if (!r.ok) { log("git", { on: false, why: r.out.slice(0, 200) }); return; } }
      ident = (await git(["config", "user.email"])).out ? [] : ["-c", "user.name=pi-factory", "-c", "user.email=pi-factory@localhost"];
      const have = existsSync(abs(".gitignore")) ? readFileSync(abs(".gitignore"), "utf8").split("\n") : []; const missing = IGNORE.filter((l) => !have.includes(l));
      if (missing.length) appendFileSync(abs(".gitignore"), `${have.length && have[have.length - 1] !== "" ? "\n" : ""}${missing.join("\n")}\n`);
      const want = factoryBranch(); const base = (await git(["branch", "--show-current"])).out;
      if (!(await git(["rev-parse", "--verify", "-q", "HEAD"])).ok) await git(["symbolic-ref", "HEAD", `refs/heads/${want}`]);
      else if ((await git(["branch", "--show-current"])).out !== want) {
        const exists = (await git(["rev-parse", "--verify", "-q", `refs/heads/${want}`])).ok;
        const r = await git(exists ? ["checkout", "-q", want] : ["checkout", "-q", "-b", want]);
        if (!r.ok) { log("git", { on: false, why: r.out.slice(0, 200) }); return; }
      }
      await git(["worktree", "prune"]);
      gitOn = true; branch = want; const start = await commitAll("factory: start of run"); log("git", { on: true, branch, base: base === want ? readEvents(root).reverse().find((e) => e.event === "git" && e.base)?.base || "" : base, commit: start });
    } catch (e: any) { gitOn = false; log("git", { on: false, why: String(e?.message || e).slice(0, 200) }); }
  }
  /**
   * What git ignores but the suite needs (#40): node_modules, and whatever plan.worktreeLinks names (".cache", ".venv"), is linked
   * from the project folder into a worktree. Git's exclude file names each link without a trailing slash: a pattern like
   * ".cache/" matches only a folder, so `git add -A` in the worktree would otherwise commit the link itself.
   */
  function linkShared(dir: string) {
    const links = worktreeLinks(plan).filter((l) => existsSync(abs(l)));
    for (const l of links) {
      try { mkdirSync(dirname(join(dir, l)), { recursive: true }); if (!existsSync(join(dir, l))) symlinkSync(abs(l), join(dir, l)); } catch { /* left out: the gate says what is missing */ }
    }
    if (!links.length) return;
    try {
      const ex = join(realpathSync(abs(".git")), "info", "exclude"); mkdirSync(dirname(ex), { recursive: true });
      const have = existsSync(ex) ? readFileSync(ex, "utf8") : ""; const add = links.map((l) => `/${l}`).filter((l) => !have.split("\n").includes(l));
      if (add.length) writeFileSync(ex, `${have}${have && !have.endsWith("\n") ? "\n" : ""}# pi-factory: links into worktrees\n${add.join("\n")}\n`);
    } catch { /* not a plain .git folder */ }
  }
  type Worktree = { dir: string; branch: string };
  /** A worker's worktree, branched from the HEAD of `from`: the project folder, or the worktree of the milestone it works for. */
  async function makeWorktree(name: string, from = root): Promise<Worktree | null> {
    if (!gitOn) return null;
    const dir = join(root, ".worktrees", name); const br = `factory/wt-${name}`;
    await git(["worktree", "remove", "--force", dir]); await git(["branch", "-D", br]);   // left over from a stopped run
    const r = await git(["worktree", "add", "-q", "-b", br, dir, "HEAD"], from);
    if (!r.ok) { log("git-fault", { what: "worktree", name, out: r.out.slice(0, 300) }); return null; }
    linkShared(dir);
    return { dir, branch: br };
  }
  /**
   * R6 (bug #52): a file a worker wrote outside its step's list never reaches the run's branch, however it was written
   * (a shell command too). It is put back as HEAD has it; scratch/ stays the worker's. Returns the paths dropped.
   */
  async function dropOffList(wt: Worktree, allowed: string[], staged?: string[]): Promise<string[]> {
    if (!allowed.length) return [];
    if (!staged) { await git(["add", "-A"], wt.dir); staged = (await git(["diff", "--cached", "--name-only"], wt.dir)).out.split("\n").filter(Boolean); }
    const off = staged.filter((n) => !allowed.includes(n) && !n.startsWith("scratch/"));
    if (!off.length) return off;
    await git(["reset", "-q", "--", ...off], wt.dir);
    for (const n of off) { if ((await git(["cat-file", "-e", `HEAD:${n}`], wt.dir)).ok) await git(["checkout", "-q", "HEAD", "--", n], wt.dir); else rmSync(join(wt.dir, n), { force: true }); }
    log("off-plan-reverted", { branch: wt.branch, paths: off });
    return off;
  }
  /** Throw a worker's worktree away with what is in it: nothing of it reaches the run's branch. */
  const dropWorktree = (wt: Worktree) => serial(async () => { await git(["worktree", "remove", "--force", wt.dir]); await git(["branch", "-D", wt.branch]); });
  let mergeChain: Promise<unknown> = Promise.resolve();
  /** Commit what the worker wrote in its worktree and merge it into the run's branch. Merges run one at a time. */
  function mergeWorktree(wt: Worktree, msg: string, allowed: string[], into = root): Promise<{ ok: boolean; commit: string; offPlan: string[]; changed: string[] }> {
    const job = async () => {
      await git(["add", "-A"], wt.dir);
      const all = (await git(["diff", "--cached", "--name-only"], wt.dir)).out.split("\n").filter(Boolean);
      const off = await dropOffList(wt, allowed, all);
      const names = all.filter((n) => !off.includes(n));
      let commit = "", ok = true;
      if (names.length) {
        await git([...ident, "commit", "-q", "-m", msg], wt.dir); commit = (await git(["rev-parse", "--short", "HEAD"], wt.dir)).out;
        const mr = await git([...ident, "merge", "--no-ff", "--no-edit", "-q", wt.branch], into);
        if (!mr.ok) { ok = false; await git(["merge", "--abort"], into); log("git-fault", { what: "merge", branch: wt.branch, out: mr.out.slice(0, 300) }); }
      }
      await git(["worktree", "remove", "--force", wt.dir]); if (ok) await git(["branch", "-D", wt.branch]);
      return { ok, commit, offPlan: all.filter((n) => !allowed.includes(n)), changed: all };
    };
    return serial(job);
  }
  /** Git work that changes branches runs one job at a time, whichever worktree it is in. */
  function serial<T>(job: () => Promise<T>): Promise<T> { const p = mergeChain.then(job, job); mergeChain = p.catch(() => {}); return p; }

  // ---------- pipeline: what a milestone passes between its green gate and its commit ----------
  const evDir = (m: Milestone) => `factory/evidence/${m.id}`;
  /** Where the answers to the run's own sign-offs are copied once all are given (#115). No milestone is called "run": ids are M1, M2, … */
  const RUN_SIGNOFFS = "factory/evidence/run/signoffs.json";
  /** In front of a commit's name from the second approval on (#94): the M1 of a later task is told apart from the M1 before it in the history. */
  const rv = () => (revNo > 1 ? `r${revNo} ` : "");
  const home = (): Place => ({ dir: root, branch, base: "" });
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
    if (gitOn) {
      const base = before.map((id) => lastEvent((e) => e.event === "delivered" && e.milestone === id)?.commit).find(Boolean) || (whole ? sinceApproved().find((e) => e.event === "git" && e.on) : lastEvent((e) => e.event === "git" && e.on))?.commit;
      if (base) return `git diff ${base} -- . ':!factory'`;
    }
    const have = new Set(snapshotNames(root)); const snap = ["base", ...ids.slice(0, ids.indexOf(m.id))].reverse().find((n) => have.has(n));
    return snap ? `diff -ruN -x factory -x node_modules -x scratch -x '.*' ${join(SNAPSHOTS, snap)} .` : "(no earlier state was recorded: read the files the plan lists for this milestone)";
  }
  /** One read-only look by the stage's agent. `extra` tells it what kind of look this is. */
  /**
   * A look counts only when the reviewer ended by itself with a verdict the harness can read (#122): its findings, or the
   * line that says there are none. `why` says why it does not count (a stop, a kill, a time limit, no verdict); "" when it does.
   */
  async function look(m: Milestone, st: StageDef, label: string, pl: Place, past?: { title: string; source: string; text: string; ask: string }): Promise<{ why: string; text: string; must: string[]; notes: string[] }> {
    // Knowledge, and what this stage found before (past): a reviewer gets no history of how the code was built (#141, #152).
    const fresh = told("reviewer", { milestone: m.id, stage: st.id }), context = past ? reviewerPast(fresh, past.title, past.source, past.text) : fresh; const decided = renderContext(context);
    const prompt = stagePrompt(st.prompt || "review.md", { id: m.id, goal: m.goal, contract: plan!.contract, gate: m.gate, range: changeRange(m, pl) }, root) + (decided ? `\n\n${decided}` : "") + (past ? `\n\n${past.ask}` : "")
      // One rule, said once both ways: a model that had a NOTE wondered whether it still owed the verdict line (#165).
      + `\n\nIf your answer has a MUST-FIX or NOTE line, those lines are your verdict: write no VERDICT line. Only when it has neither, end with the line \`${NO_FINDINGS}\`. An answer with neither and without that line counts as no review.`;
    const r = await slots.run(() => runPi(prompt, { PI_FACTORY_READONLY: "1" }, `${m.id}/${st.id}`, 15, pl.dir, { role: "reviewer", milestone: m.id, stage: st.id, step: label, skills: st.skills, context }));
    tokensOut += r.tokensOut; sessionBudget(m.id);
    const v = reviewVerdict(r.text); const must = v.must.length, notes = v.notes.length;
    const why = r.why || (v.verdict ? "" : "the reviewer ended without a verdict: no findings, and no line that says there are none");
    r.rec.verdict = why ? (r.end === "stopped" ? "interrupted" : r.end === "self" ? "no verdict" : r.rec.verdict || "failed") : must ? `${must} must-fix` : notes ? `${notes} note${notes > 1 ? "s" : ""}` : "ok"; saveRec(root, r.rec);
    return { why, text: r.text, must: v.must, notes: v.notes };
  }
  /**
   * A fix is build work, not the human's: a fixer changes the code in its own worktree, the harness runs the gate there,
   * and only a green result is merged. A red one is thrown away and reported to the next attempt.
   */
  async function runFix(m: Milestone, st: StageDef, findings: string, cycle: number, rejected: string, pl: Place = home()): Promise<{ merged: boolean; text: string; why: string }> {
    const files = [...new Set((m.steps || []).flatMap((x) => x.files))];
    const context = told("fixer", { milestone: m.id, stage: st.id }); const earlier = renderContext(context);   // the fixes thrown away before (#141)
    const prompt = stagePrompt("fix.md", { id: m.id, goal: m.goal, contract: plan!.contract, gate: m.gate, stage: st.title, findings,
      files: (files.length ? `You may write only: ${files.join(", ")} (scratch files go in scratch/).` : "") + commandsLine() + searchLine(codeSearch, "fixer") }, root)
      + (earlier ? `\n\n${earlier}` : "") + (!hasPast(context) && rejected ? `\n\nAn earlier fix attempt was thrown away because it turned the gate red:\n\`\`\`\n${rejected}\n\`\`\`\nDo not repeat that.` : "");
    const wt = await makeWorktree(`${m.id}-fix-${st.id}-${cycle}`.toLowerCase().replace(/[^a-z0-9-]/g, "-"), pl.dir);
    const r = await slots.run(() => runPi(prompt, files.length ? { PI_FACTORY_WORKER_FILES: JSON.stringify(files) } : {}, `${m.id}/fix-${st.id}`, plan!.budget?.minutes ?? 20, wt?.dir || pl.dir,
      { role: "fixer", milestone: m.id, stage: st.id, step: `fix ${cycle}`, context, files, worktree: wt?.dir, branch: wt?.branch }));
    tokensOut += r.tokensOut; sessionBudget(m.id);
    // A fixer the run's stop ended is treated as a stopped worker (#127): its half-made fix is dropped, not gated and merged.
    if (wt && r.end === "stopped" && !running) { await dropWorktree(wt); r.rec.verdict = "interrupted"; saveRec(root, r.rec); log("fix", { milestone: m.id, stage: st.id, cycle, merged: false, session: r.rec.id, why: "the run was stopped" }); return { merged: false, text: r.text, why: "the run was stopped" }; }
    if (wt) await dropOffList(wt, files);   // the gate judges only what can be merged
    const g = await pi.exec("bash", ["-c", m.gate], { cwd: wt?.dir || pl.dir, timeout: 600_000 });
    const gateOut = tail(`${g.stdout || ""}${g.stderr || ""}`.trim(), 20);
    let merged = g.code === 0, why = "";
    if (wt) {
      if (merged) { const mr = await mergeWorktree(wt, `${rv()}${m.id}: fix ${st.title} findings (${cycle})`, files.length ? files : [], pl.dir); merged = mr.ok; r.rec.commit = mr.commit; r.rec.changed = mr.ok ? mr.changed : []; r.rec.offPlan = files.length ? mr.offPlan : []; if (!mr.ok) why = "the fix could not be merged"; }
      else { why = gateOut; await dropWorktree(wt); }
    } else if (!merged) why = gateOut;
    r.rec.verdict = r.end === "model-error" ? "model error" : !merged ? "rejected: gate red" : /BLOCKED:/.test(r.text) ? "blocked" : /DEVIATION:/.test(r.text) ? "deviation" : "done"; saveRec(root, r.rec);
    log("fix", { milestone: m.id, stage: st.id, cycle, merged, session: r.rec.id, ...(merged ? {} : { why: why.slice(0, 3000) }) });
    return { merged, text: r.text, why };
  }
  /**
   * Run one pipeline stage to the end. For an agent stage: look until a round finds nothing new (so every finding is on the table
   * before anything is fixed), fix them all, then check the fix; repeat while something is open. Returns what is still open.
   */
  async function runStage(m: Milestone, st: StageDef, pl: Place = home()): Promise<{ pass: boolean; text: string; notRun?: string }> {
    const cycles = st.fixCycles ?? 3; let report = "", open: string[] = [], notes: string[] = [], found = 0;
    // An agent stage that was cut off, or whose agent gave no verdict, did not run (#122): it is logged as that, never as
    // passed, its evidence says so, and the next Run starts it again. `notRun` is why.
    let notRun = "", looks = 0;
    const cutOff = (attempt: number) => {
      const status = !running || overCap() ? "interrupted" : "not-run";
      report += `--- ${status === "interrupted" ? "Interrupted" : "Not run"}: ${notRun}. This stage did not pass. It runs again at the next Run.\n`;
      log("stage", { milestone: m.id, stage: st.id, title: st.title, pass: false, status, why: notRun, mustFix: open.length, found, notes: notes.length, attempt, blocking: st.blocking !== false });
      save(); return { pass: false, text: report, notRun };
    };
    // The evidence is written where the milestone is built, so it is committed with it.
    const save = () => { mkdirSync(join(pl.dir, evDir(m)), { recursive: true }); writeFileSync(join(pl.dir, `${evDir(m)}/${st.id}.txt`), report.trim() + "\n"); };
    const cmd = async () => { const r = await pi.exec("bash", ["-c", String(st.run || "false").split("{milestone}").join(m.id)], { cwd: pl.dir, timeout: 600_000 }); return { pass: r.code === 0, text: tail(`${r.stdout || ""}${r.stderr || ""}`.trim(), 80) || `exit ${r.code}` }; };
    if (st.kind === "command") {
      const r = await cmd(); report = `$ ${st.run}\n${r.text}`; open = r.pass ? [] : [r.text];
      log("stage", { milestone: m.id, stage: st.id, title: st.title, pass: r.pass, attempt: 1, blocking: st.blocking !== false });
    } else {
      // An advisory stage only reports: one look by default (#92). A blocking stage looks until a round finds nothing new.
      const rounds = reviewRounds(st);
      for (let round = 1; round <= rounds && running && !overCap() && (round === 1 || budgetLeft(m)); round++) {
        const r = await look(m, st, `round ${round}`, pl, round === 1 ? undefined : { title: "Findings of earlier rounds of this review", source: `this stage · rounds 1-${round - 1}`, text: [...open, ...notes].join("\n") || "(nothing)",
          ask: `This is review round ${round}. Look for what the earlier rounds missed: other files, other requirements, edge cases. Report ONLY findings that are not in the list above. If you find nothing new, answer with the single line: ${NO_FINDINGS}` });
        report += `--- Review round ${round}\n${r.text.trim() || "(no answer)"}\n\n`;
        if (r.why) { notRun = r.why; break; }
        const must = r.must.filter((l) => !open.includes(l)), nts = r.notes.filter((l) => !notes.includes(l));
        open.push(...must); notes.push(...nts); looks++;
        if (round >= 2 && !must.length) break;   // always a second look; after that, a round with nothing new ends the search
      }
      found = open.length;
      // A stop or the cap between two rounds, or before the first, cut the search short: what was seen so far is not a review.
      if (!notRun && (!running || !looks)) notRun = running ? "the run reached its token cap before the review" : "the run was stopped";
      if (notRun) return cutOff(1);
      log("stage", { milestone: m.id, stage: st.id, title: st.title, pass: !open.length, mustFix: open.length, found, notes: notes.length, attempt: 1, blocking: st.blocking !== false });
    }
    save();
    if (st.blocking === false) return { pass: !open.length, text: report };
    let rejected = "";
    for (let cycle = 1; open.length && cycle <= cycles && running && !overCap() && budgetLeft(m); cycle++) {
      const fx = await runFix(m, st, open.join("\n"), cycle, rejected, pl);
      if (!running) break;
      report += `--- Fix ${cycle}: ${fx.merged ? "merged, the gate is green" : "thrown away, the gate turned red"}\n${tail(fx.text.trim(), 12)}\n${fx.merged ? "" : fx.why + "\n"}\n`;
      if (!fx.merged) { rejected = fx.why; save(); continue; }
      rejected = "";
      if (st.kind === "command") { const r = await cmd(); open = r.pass ? [] : [r.text]; report += `--- Check after fix ${cycle}\n${r.text}\n\n`; }
      else {
        const r = await look(m, st, `check ${cycle}`, pl, { title: "The findings this fix was for, and the fixer's answer", source: `this stage · fix ${cycle}`, text: `${open.join("\n")}\nThe fixer answered:\n${tail(fx.text.trim(), 12)}`,
          ask: `This is a check after a fix. For each finding, decide: is it fixed now, or did the fixer show it was not a defect? Then look at what the fix changed for anything it broke. Repeat a MUST-FIX line only if it is still true, add one only for a defect the fix introduced. Do not add NOTE lines. If nothing is open, answer: ${NO_FINDINGS}` });
        report += `--- Check after fix ${cycle}\n${r.text.trim() || "(no answer)"}\n\n`;
        if (r.why) { notRun = r.why; return cutOff(cycle + 1); }   // the findings stay open: nobody said they are fixed
        open = r.must;
      }
      log("stage", { milestone: m.id, stage: st.id, title: st.title, pass: !open.length, mustFix: open.length, found, notes: notes.length, attempt: cycle + 1, blocking: true });
      save();
    }
    if (!running && open.length) { report += "--- Interrupted: the run was stopped while the findings were being fixed. This stage did not pass. It runs again at the next Run.\n"; save(); }
    return { pass: !open.length, text: open.length ? `Still open after ${cycles} fix cycle${cycles > 1 ? "s" : ""}:\n${open.join("\n")}` : report };
  }
  // ---------- sign-offs (#113): a decision the flow asks a person for, recorded by the harness ----------
  /** A sign-off that is asked for now: what the person is shown, and the hashes of it that go into the record. */
  type Due = { key: string; id: string; title: string; role: string; when: Signoff["when"]; fields: SignoffField[]; milestone: string; evidence: Record<string, unknown>; shown: Shown; last: SignoffRecord | null };
  /** The sign-offs a paused run waits for, by `<id>@<milestone>`. A new run asks again for what is still open. */
  const waiting = new Map<string, Due>();
  const flowSignoffs = (): Signoff[] => (existsSync(abs(RESOLVED)) ? projectFlow(root, modeNow()).signoffs || [] : []);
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
    const commit = gitOn ? (await git(["rev-parse", "--short", "HEAD"], pl.dir)).out : "";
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
      const last = lastAnswer(readSignoffs(root), d.id, m.id, since);
      if (stands(last, { diff: ev.shown.diff, files: {} })) continue;
      // A rejection is answered by a rework that was merged. One that failed the gate changed nothing (#127): the person is
      // not asked again about the code they rejected; the next Run starts with the rework.
      const reworked = last && lastEvent((e) => e.event === "signoff-rework" && e.merged && e.milestone === m.id && e.signoff === d.id && Date.parse(e.at) >= Date.parse(last.at));
      if (last?.decision === "reject" && !reworked) {
        if (!budgetLeft(m)) { pause(budgetStop(m, `the sign-off "${d.title}" was rejected`), "budget used up"); return "halt"; }
        const n = sinceApproved().filter((e) => e.event === "signoff-rework" && e.milestone === m.id).length + 1;
        const fx = await runFix(m, { id: `signoff-${d.id}`, title: `Sign-off: ${d.title}`, kind: "agent" }, `${d.role || "The person who was asked"} rejected the sign-off "${d.title}" and gave this reason:\n${last.note}`, n, "", pl);
        if (!running) return "halt";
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
      const last = lastAnswer(readSignoffs(root), d.id, "", since);
      if (stands(last, { files: {} })) continue;
      const commit = gitOn ? (await git(["rev-parse", "--short", "HEAD"])).out : "";
      const start = gitOn ? sinceApproved().find((e) => e.event === "git" && e.on)?.commit || "" : "";
      const stat = start ? (await git(["diff", "--numstat", start, "HEAD", "--", ".", ":(exclude)factory"])).out.split("\n").filter(Boolean).map((l) => { const [add, del, file] = l.split("\t"); return { file, add: Number(add) || 0, del: Number(del) || 0 }; }) : [];
      return ask(dueOf(d, "", { files: stat.slice(0, 300), milestones: plan!.milestones.map((m) => ({ id: m.id, goal: m.goal, commit: delivered.findLast((e) => e.milestone === m.id)?.commit || "" })) },
        { ...(commit ? { commit } : {}), files: {} }, lastAnswer(readSignoffs(root), d.id, "", approvedSince())));
    }
    // Every sign-off of the run is given. A copy of the answers is kept with the evidence and committed, as a milestone's are (#115).
    writeJson(abs(RUN_SIGNOFFS), readSignoffs(root).filter((r) => r.when === "run" && Date.parse(r.at) >= approvedSince()));
    await commitAll(`${rv()}factory: sign-offs of the run`);
    return "";
  }
  /** The flow's planning sign-offs that are not given for the documents as they are now. They are asked on the approval screen. */
  function planningDue(): Due[] {
    if (!plan || running) return [];
    const defs = signoffsAt(flowSignoffs(), "planning");
    if (!defs.length || checkApprovals().ok) return [];
    const files = approvedHashes(); const recs = readSignoffs(root); const since = approvedSince();
    return defs.map((d) => dueOf(d, "", { documents: Object.keys(files) }, { files }, lastAnswer(recs, d.id, "", since))).filter((x) => !stands(x.last, x.shown));
  }
  const signoffView = () => ({
    due: [...waiting.values(), ...planningDue()].map((x) => ({ ...x, shown: undefined, last: x.last ? { decision: x.last.decision, note: x.last.note, user: x.last.user, at: x.last.at } : null })),
    given: readSignoffs(root).filter((r) => Date.parse(r.at) >= approvedSince()).slice(-40).map((r) => ({ id: r.id, title: r.title, when: r.when, milestone: r.milestone || "", decision: r.decision, line: answerLine(r) })),
  });
  /** The sign-off that is asked for under this id (and milestone, when one is named). */
  const dueSignoff = (id: string, milestone = "") => [...waiting.values(), ...planningDue()].find((w) => w.id === id && (!milestone || w.milestone === milestone));
  /**
   * A person's answer to a sign-off, from the window or from `/factory signoff`. No tool reaches this, and a session
   * without a person at the keyboard is refused, so a model cannot sign. The harness writes the record itself; then the run
   * continues (approve), the milestone goes back with the reason (reject), or planning stays open. Returns why not, or "".
   */
  async function answerSignoff(ctx: any, a: { id?: unknown; milestone?: unknown; decision?: unknown; fields?: unknown; note?: unknown; stage?: unknown }): Promise<string> {
    if (!ctx.hasUI || SPAWNED || WORKER_FILES || READ_ONLY) return "a sign-off is given by a person at the keyboard (interactive pi, or the window). It cannot be given with pi -p, or by a session the factory started";
    const x = dueSignoff(String(a.id || ""), String(a.milestone || ""));
    const open = [...waiting.values(), ...planningDue()].map((w) => `${w.id}${w.milestone ? `@${w.milestone}` : ""}`);
    if (!x) return open.length ? `no sign-off "${a.id}" is waiting. Waiting now: ${open.join(", ")}` : `no sign-off is waiting. ${flowSignoffs().length ? "A sign-off is asked for when its moment comes: before the approval, before a milestone's commit, or before the run is done" : "This project's flow declares none"}`;
    const def: Signoff = { id: x.id, title: x.title, when: x.when, fields: x.fields };
    const fields = cleanFields(def, a.fields); const note = String(a.note ?? "").trim().slice(0, 4000);
    const faults = answerFaults(def, a.decision, fields, note);
    if (faults.length) return `the sign-off "${x.title}" is not recorded: ${faults.join("; ")}`;
    const rec: SignoffRecord = { id: x.id, title: x.title, when: x.when, ...(x.role ? { role: x.role } : {}), ...(x.milestone ? { milestone: x.milestone } : {}),
      decision: a.decision as SignoffRecord["decision"], fields, note, at: new Date().toISOString(), user: osUser(), shown: x.shown };
    recordSignoff(root, rec); signoffsSeen = signoffsRaw(); waiting.delete(x.key);
    log("signoff", { signoff: x.id, title: x.title, milestone: x.milestone || undefined, when: x.when, decision: rec.decision, user: rec.user, note: note.slice(0, 300) || undefined, by: "human" });
    const said = `factory: the sign-off "${x.title}"${x.milestone ? ` for ${x.milestone}` : ""} is recorded: ${answerLine(rec)}`;
    if (x.when === "planning") {
      const left = planningDue().length;
      // A rejection may name the stage to reopen; pi is told the reason. Without one, planning stays where it is.
      const stage = rec.decision === "reject" ? projectFlow(root, modeNow()).stages.find((st) => st.id === a.stage && st.id !== "approve") : undefined;
      if (stage) {
        planning = { idea: plan?.name || "", ...(planning || {}), active: true, stage: stage.id as StageId, problems: [], autoFix: undefined }; savePlanning();
        log("replan", { stage: stage.id, why: "signoff-rejected", signoff: x.id });
        say(`${x.role || "The person who was asked"} rejected the sign-off "${x.title}" on the plan and gave this reason:\n${note}\n\nPlanning is open again at ${stage.title}. Do not change any file yet. Say in a few lines what you would change, and ask me with ask_human where the decision is mine.`, ctx);
      }
      ctx.ui.notify(`${said}${rec.decision === "reject" ? (stage ? `. Planning is open again at ${stage.title}` : ". The plan is not approved; change what the reason names, then the sign-off is asked again") : left ? `. ${left} more to answer before the approval` : ". You can approve now"}`, "info");
      return "";
    }
    // Other milestones are still building (a graph run). The milestone only waited for this answer: it is no longer paused,
    // so the scheduler takes it up again by itself (approve: it is delivered; reject: it goes back with the reason) (#115).
    if (running) {
      const resumes = !!x.milestone && paused.delete(x.milestone);
      if (resumes) fanned.delete(x.milestone);   // as at the start of a run: its workers' work is on its branch, and it is picked up there
      ctx.ui.notify(`${said}. Other milestones are still building; ${resumes ? `the run takes ${x.milestone} up again by itself, no new Run is needed` : "it takes effect when the run is started again"}`, "info");
      pushState(); return "";
    }
    if (x.when === "run" && rec.decision === "reject") { ctx.ui.notify(`${said}. The run is not done. Tell pi in Chat what to change or reopen planning; Run asks for the sign-off again`, "warning"); return ""; }
    ctx.ui.notify(`${said}. ${rec.decision === "approve" ? "The run continues" : `${x.milestone} goes back for rework with this reason`}`, "info");
    await doRun(ctx);
    return "";
  }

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
        if (!gitOn) ready = ready.slice(0, 1);   // without git there is one folder: fixers must not write it at the same time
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
          !found.length ? "other" : budgetLeft(m) ? "review findings left" : "budget used up");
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
    log("delivered", { milestone: m.id, commit, branch }); recordMetrics(lastCtx);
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
    if (r.commit && gitOn) return (await git(["show", "--format=", r.commit])).out.split("\n").slice(0, 2500).join("\n");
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
  const healthOpen = (): string => { const h = lastEvent((e) => e.event === "plan-health" || e.event === "plan-health-waived" || e.event === "replan"); return h?.event === "plan-health" ? String(h.milestone) : ""; };
  /** Proceed anyway after "the plan may be wrong": the main session takes the milestone over. Returns why not, or "". */
  async function healthProceed(ctx: any, id: string): Promise<string> {
    if (running) return "stop the run first";
    if (healthOpen() !== id) return `${id || "that milestone"} does not wait for a decision about its plan${healthOpen() ? ` (${healthOpen()} does)` : ""}`;
    log("plan-health-waived", { milestone: id }); await doRun(ctx); return "";
  }
  /** Accept the findings of a stage that is still open after its fix cycles, and go on. Returns why not, or "". */
  async function acceptFindings(ctx: any, id: string, stage: string): Promise<string> {
    if (running) return "stop the run first";
    // The stage waits when the last thing the log says about it is that it blocked: a later result, or the delivery, ended the wait.
    const last = lastEvent((e) => e.milestone === id && (e.event === "delivered" || ((e.event === "stage-blocked" || e.event === "stage") && e.stage === stage)));
    if (last?.event !== "stage-blocked") return `no stage "${stage}" of ${id || "that milestone"} waits with open findings`;
    if (stage === "beforeCommit") return "a hook can only be passed, not accepted away. Do what its message names, then Run";
    // A stage that gave no verdict has no findings a person could accept (#122).
    if (neverRan(id, stage)) return `${last.title || stage} of ${id} gave no verdict (${last.notRun}), so there is nothing to accept. Run starts it again`;
    log("stage", { milestone: id, stage, status: "waived", pass: false, by: "human" }); await doRun(ctx); return "";
  }
  /** More tokens for this revision, granted by the person and recorded with the approval; the plan is not changed. Then the run goes on. Returns why not, or "". */
  async function addTokens(ctx: any, tokens: unknown): Promise<string> {
    const add = Math.max(0, Math.min(2_000_000, Math.round(Number(tokens) || 0)));
    if (running) return "stop the run first";
    if (!plan || !add) return "say how many output tokens to add, as a number above 0: /factory limits add 100000";
    if (!plan.cap?.runTokens) return "the plan has no token cap, so there is nothing to add to";
    const a = readApprovals(); a.allowance = (a.allowance || 0) + add; writeFileSync(abs(APPROVALS), JSON.stringify(a, null, 1) + "\n");
    log("allowance", { tokens: add, total: a.allowance, cap: capNow(), by: "human" }); await doRun(ctx); return "";
  }
  /**
   * The limits, set by the person (#123): only these numbers change in the plan. The harness writes the file; the approval is
   * not renewed, so the change is approved as a new revision. Returns what to tell the person, or null when there is nothing to say.
   */
  function setLimits(msg: { cap?: unknown; tokens?: unknown; minutes?: unknown; turns?: unknown }): { text: string; level: string } | null {
    if (running || !plan) return { text: "factory: stop the run before changing its limits", level: "warning" };
    const num = (v: any, lo: number, hi: number) => (v === null || v === "" || v === undefined || !Number.isFinite(Number(v)) ? undefined : Math.max(lo, Math.min(hi, Math.round(Number(v)))));
    const cap = num(msg.cap, 0, 20_000_000), tokens = num(msg.tokens, 1000, 5_000_000), minutes = num(msg.minutes, 1, 600), turns = num(msg.turns, 1, 1000);
    const was = { cap: plan.cap?.runTokens || 0, tokens: plan.budget?.tokens || 0, minutes: plan.budget?.minutes || 0, turns: plan.budget?.turns || 0 };
    const after = { cap: cap ?? was.cap, tokens: tokens ?? was.tokens, minutes: minutes ?? was.minutes, turns: turns ?? was.turns };
    const approved = checkApprovals().ok;
    const faults = JSON.stringify(after) === JSON.stringify(was) ? [] : humanPlanChange("limits", (pj) => {
      if (cap !== undefined) { if (cap === 0) delete pj.cap; else pj.cap = { ...(pj.cap || {}), runTokens: cap }; }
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
  // ---------- entry: which path, and the light path ----------
  /** Ask a fresh read-only agent how much planning the idea needs. It suggests; the human accepts or overrides. */
  async function runTriage(idea: string, ctx: any) {
    if (!idea.trim()) return ctx.ui.notify("factory: describe what you want first", "warning");
    if (triage?.state === "running") return;
    modelArg = ctx.model?.provider && ctx.model?.id ? `${ctx.model.provider}/${ctx.model.id}` : "";
    triage = { state: "running", idea }; pushState();
    const files = productFiles().filter((f) => !f.startsWith("tools/"));
    const prompt = stagePrompt("triage.md", { idea, files: files.length ? files.slice(0, 40).join(", ") : "(none: there is no product code here yet)", plan: plan ? `yes ("${plan.name}", ${plan.milestones.length} milestone${plan.milestones.length === 1 ? "" : "s"})` : "no" }, root);
    const r = await runPi(prompt, { PI_FACTORY_READONLY: "1" }, "triage", 5, root, { role: "triage", stage: "triage" });
    const d = parseDecision(r.text, ["light", "full", "talk"], "full");
    if (d.path === "light" && !files.length) { d.forced = "it suggested light, but there is no product here yet"; d.path = "full"; }
    triage = { state: "done", idea, ...d, model: r.rec.model, tokensOut: r.tokensOut, cost: r.rec.cost, seconds: Math.round(r.ms / 1000) };
    log("triage", { path: d.path, confidence: d.confidence, forced: d.forced, idea: idea.slice(0, 160) }); pushState();
  }
  /** The light path: one prompt, one check, one approval. It skips the interview, the long contract and the test of the tests; it does not skip the gate, the file list, the budget or the approval. */
  function startLight(idea: string, ctx: any) {
    if (holdsSelf(root, SELF)) return ctx.ui.notify(SELF_REFUSAL, "error");
    if (!idea.trim()) return ctx.ui.notify("factory: describe the change, e.g. /factory light add an undo button", "warning");
    if (running) return ctx.ui.notify("factory: a run is active", "warning");
    // An earlier plan and its approval are put away (nothing is deleted). The product, its contract and its tests stay.
    const hadPlan = existsSync(abs(PLAN)); const dest = `factory/.archive/${new Date().toISOString().replace(/[:.]/g, "-")}`;
    // The flow the project was planned with still runs its build stages and hooks (factory/flow.resolved.json stays), so the
    // light plan keeps naming it (#95): the person approves a plan that says which flow it runs under.
    const flow: string | undefined = existsSync(abs(RESOLVED)) ? plan?.flow || planning?.flow : undefined;
    for (const f of [PLAN, APPROVALS, "factory/evidence"]) if (existsSync(abs(f))) { mkdirSync(abs(dest), { recursive: true }); renameSync(abs(f), abs(join(dest, f.split("/").pop()!))); }
    const oldTests = testFiles(root);
    const contract = existsSync(abs("factory/CONTRACT.md")) ? readFileSync(abs("factory/CONTRACT.md"), "utf8") : ""; const first = nextRequirement(contract);
    planning = { active: true, idea: idea.trim(), ...(flow ? { flow } : {}), stage: "light", light: true, problems: ["pi has not written the light plan yet"] };
    installStarter();
    const pj = JSON.parse(readFileSync(abs(PLAN), "utf8"));
    Object.assign(pj, { light: true, maxAttempts: 2, checker: false, budget: { minutes: 10, turns: 15, tokens: 12000, maxOverruns: 1 }, cap: { runTokens: 40000 } });
    writeFileSync(abs(PLAN), JSON.stringify(pj, null, 2) + "\n"); loadPlanOnly();
    // A light change adds to the contract only (#95): what the flow's stages wrote outside factory/ is not brought up to date. Say so.
    const behind = lightBehind();
    triage = null; savePlanning(); noteSession(ctx, "light"); log("planning", { stage: "light", session: session.id, archived: hadPlan ? dest : undefined, behind: behind.length ? behind : undefined });
    if (behind.length) ctx.ui.notify(`factory: a light plan adds its requirements to the contract only. ${behind.join(", ")} (written by this project's flow while planning) will not be updated, so it will no longer describe the whole product. Use /factory new for a change that must keep it in step.`, "info");
    say(stagePrompt("light.md", { idea: planning.idea,
      existing: contract ? "It exists: keep it, and append a section `## Change: <short title>` with the subsections `### Task`, `### Not doing` and `### Requirements`." : "Write it with the sections `## Task`, `## Not doing` and `## Requirements`, at most 25 lines.",
      // The numbering goes on where the contract stopped, so `[R1]` in a test never means two requirements (#95).
      numbering: first > 1 ? `R${first}, R${first + 1}, … (the contract already uses R1 to R${first - 1}: the first free number is R${first}, and no number is used twice)` : "R1, R2, …",
      regress: oldTests.length ? `, and after it the acceptance tests that already exist (${oldTests.join(", ")}), joined with &&, so the change cannot break what was delivered` : "" }, root), ctx);
  }
  /** The documents the flow's stages wrote outside factory/ (BMad's stories and PRD), which a light plan leaves as they are (#95). */
  const lightBehind = (): string[] => flowDocs().map((p) => p.replace(/\*\*$/, "")).filter((p) => existsSync(abs(p)));
  /** The one-screen light plan, in the human's words: what, what not, which files, which test, which limits. */
  function lightView() {
    if (!plan?.light) return null;
    const c = existsSync(abs("factory/CONTRACT.md")) ? readFileSync(abs("factory/CONTRACT.md"), "utf8").split("\n") : [];
    const sec = (h: string) => { let at = -1; c.forEach((l, i) => { if (new RegExp(`^#{2,3}\\s+${h}\\b`).test(l)) at = i; }); if (at < 0) return ""; const out: string[] = []; for (let i = at + 1; i < c.length && !/^#{1,3}\s/.test(c[i]); i++) out.push(c[i]); return out.join("\n").trim(); };
    const m = plan.milestones[0];
    return { task: sec("Task"), notDoing: sec("Not doing"), requirements: sec("Requirements"), goal: m?.goal || "", gate: m?.gate || "",
      files: [...new Set((m?.steps || []).flatMap((x) => x.files || []))], steps: (m?.steps || []).map((x) => ({ id: x.id, goal: x.goal })), budget: plan.budget || {}, cap: plan.cap?.runTokens || 0,
      tests: testFiles(root), ready: !!planning?.active && planning.stage === "light" && !planning.problems.length,
      behind: lightBehind() };
  }
  /** The main session's own share of a milestone is a record too, so its tokens and cost show beside the workers'. */
  /** What the context layer had for the main session as it entered each milestone (#141), attached to its record. */
  const mainContext = new Map<string, Context | undefined>();
  function mainUse(u: any, ctx?: any) {
    const mid = plan?.milestones[current]?.id; if (!mid) return;
    const k = `main-${runNo}-${mid}`; let r = mainRecs.get(k);
    if (!r) { r = { id: k, run: runNo, label: "main session", role: "main", milestone: mid, stage: "build", model: mainModel(ctx), started: msStart || Date.now(), turns: 0, tokensIn: 0, tokensOut: 0, cost: 0, branch, worktree: "", lines: [], now: "", cwd: ".", piSession: session.id, logFile: session.file, ...(mainContext.get(mid) ? { context: mainContext.get(mid) } : {}) }; mainRecs.set(k, r); agents.push(r); }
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
    return { recs: [...new Map([...readRecs(root), ...agents].map((r) => [r.id, r])).values()], events: readEvents(root), since: approvedSince(), knowledge, version: knowledgeVersion(knowledge) }; };
  /**
   * The project commands a worker or fixer can run through the `check` tool (#141 step 6), one line each with what it does.
   * Code search itself comes as the semble MCP server (codesearch.ts, #168); a plan command for it still works.
   */
  const commandsLine = (): string => { const c = Object.entries(plan?.commands || {}) as [string, any][];
    return c.length ? `\nProject commands (run them with the \`check\` tool instead of writing scripts): ${c.map(([n, x]) => `${n}${x?.description ? ` (${String(x.description).slice(0, 120)})` : ""}`).join("; ")}.` : ""; };
  /** Whether the context holds earlier work, not only knowledge: then it replaces the single piece of evidence a retry used to get. */
  const hasPast = (c: Context) => c.sections.some((x) => x.id !== "knowledge");
  /** What the layer tells this session (#141): worked out from the run record, given to the model, and kept on its record for the window. */
  const told = (role: string, w: Where): Context => contextFor(role, w, runRecord(), policyOf(plan), true);
  const lastGuard = (key: string): string => {
    const [ms, step] = [key.slice(0, key.indexOf("/")), key.slice(key.indexOf("/") + 1)];
    const mine = [...new Map([...readRecs(root), ...agents].map((r) => [r.id, r])).values()]
      .filter((r) => r.role === "worker" && r.milestone === ms && r.step === step && r.ended && r.verdict !== "interrupted" && r.started >= approvedSince()).sort((a, b) => a.started - b.started);
    return mine.at(-1)?.retryNote || "";
  };
  async function runStep(m: Milestone, st: Step, rework?: string, round = 0, pl: Place = home()): Promise<void> {
    const approach = m.approach && existsSync(abs(`approach/${m.id}.md`)) ? `\nThe human approved this approach for the milestone (approach/${m.id}.md). Follow it; if it cannot work, say so and stop.\n${readFileSync(abs(`approach/${m.id}.md`), "utf8")}` : "";
    // What came before (#141): the context layer's account of the earlier attempts at this step, with the evidence against
    // each. The rework evidence of this round is the newest of them; it is given on its own only when the layer has nothing.
    const context = told("worker", { milestone: m.id, step: st.id }); const earlier = renderContext(context);
    const guard = lastGuard(`${m.id}/${st.id}`);
    const prompt = stagePrompt("worker.md", { id: `${m.id}/${st.id}`, goal: st.goal, contract: plan!.contract, files: st.files.join(", "),
      check: (st.check ? `Your step is done when this passes: ${st.check}` : "Check your own files (run them, test them).") + commandsLine() + searchLine(codeSearch, "worker"),
      rework: (guard ? `The previous attempt at this step was stopped: ${guard}. Do not plan the whole thing in your head. Work in small steps: write a small piece of code to a file, run it, read the result, then the next piece. Your first action must be a tool call within a minute.\n` : "")
        + (rework ? `This is a rework. Your step did not pass.${hasPast(context) ? "" : ` Evidence:\n\`\`\`\n${rework}\n\`\`\`\nDecide first whether your code is wrong, then fix only your files.`}\n` : "") + earlier }, root).replace(/\n\n+/g, "\n") + approach;
    const wt = await makeWorktree(`${m.id}-${st.id}${round ? `-r${round}` : ""}`.toLowerCase().replace(/[^a-z0-9-]/g, "-"), pl.dir);
    const r = await runPi(prompt, { PI_FACTORY_WORKER_FILES: JSON.stringify(st.files) }, `${m.id}/${st.id}`, plan!.budget?.minutes ?? 20, wt?.dir || pl.dir,
      { role: "worker", milestone: m.id, stage: "build", step: st.id, rework: round, context, files: st.files, worktree: wt?.dir, branch: wt?.branch, tokenCap: plan!.light ? plan!.budget?.tokens : undefined });
    // A worker that Stop (or pi closing) ended did not finish its step (#127): what it wrote so far is dropped with its worktree
    // and never merged. The steps that finished before the stop are merged already and stay; the next Run builds this step
    // again on them. A worker ended by an early green gate is another case: the run goes on, and its work is merged as before.
    const cut = r.end === "stopped" && !running;
    if (cut && wt) await dropWorktree(wt);
    const merged = wt && !cut ? await mergeWorktree(wt, `${rv()}${m.id}/${st.id}: ${st.goal}`.slice(0, 120), st.files, pl.dir) : { ok: true, commit: "", offPlan: [] as string[], changed: [] as string[] };
    const stoppedGreen = r.code !== 0 && !!gateWatches.get(m.id)?.pass;
    // "done" is something the worker has to say or the gate has to show. A worker that ended without a report did not finish.
    const verdict = r.end === "model-error" ? "model error" : cut ? "interrupted" : r.rec.verdict === "over budget" ? "over budget" : (r.rec.verdict === "thinking loop" || r.rec.verdict === "hung") && !stoppedGreen ? r.rec.verdict : r.rec.verdict === "timed out" && !stoppedGreen ? "timed out" : !merged.ok ? "merge-conflict" : /BLOCKED:/.test(r.text) ? "blocked" : /DEVIATION:/.test(r.text) ? "deviation"
      : stoppedGreen || (r.code === 0 && /\bDONE\b/.test(r.text)) ? "done" : r.code === 0 ? "no report" : "failed";
    tokensOut += r.tokensOut; sessionBudget(m.id); verdicts.set(`${m.id}/${st.id}`, verdict);
    r.rec.retryNote = r.rec.guard && verdict === r.rec.verdict ? r.rec.guard : verdict === "timed out" || verdict === "no report" ? `it ${verdict === "timed out" ? "ran out of time" : "ended"} without changing its files` : undefined;
    r.rec.verdict = verdict; r.rec.commit = merged.commit; r.rec.offPlan = merged.offPlan; r.rec.changed = merged.ok ? merged.changed : []; saveRec(root, r.rec);
    // A worker stopped because the gate turned green counts as done; the event says so (#163).
    log("worker", { milestone: m.id, step: st.id, verdict, ...(stoppedGreen ? { stoppedByGreenGate: true } : {}), rework: !!rework, code: r.code, turns: r.turns, tokensOut: r.tokensOut, ms: r.ms, session: r.rec.id, summary: tail(r.text, 3).slice(0, 300) });
  }
  const overCap = () => !!capNow() && tokensOut >= capNow();
  async function runWave(m: Milestone, steps: Step[], evidence?: Map<string, string>, round = 0, pl: Place = home()): Promise<void> {
    const limit = Math.max(1, plan!.parallel ?? 3); let next = 0;
    const lane = async () => { while (next < steps.length && running && !overCap()) { const st = steps[next++]; await slots.run(() => runStep(m, st, evidence?.get(st.id), round, pl)); } };
    await Promise.all(Array.from({ length: Math.min(limit, steps.length) }, lane));
  }
  /** Run the waves in the order code derived. */
  async function fanOut(m: Milestone, pl: Place = home()): Promise<void> {
    const w = deriveWaves(m);
    log("fanout", { milestone: m.id, steps: m.steps!.length, waves: w.waves.map((x) => x.map((st) => st.id)), derived: w.derived });
    gateWatches.delete(m.id); if (gateWatch?.id === m.id) gateWatch = null; let checking = false, greens = 0, early = false;
    // The gate is the definition of done. If it is green on two checks in a row while agents are still working,
    // their remaining work is not needed: stop them and move on, instead of paying for extra polishing.
    const watch = setInterval(async () => { if (checking || early) return; checking = true;
      try {
        if (lockBroken()) return;
        const g = await gate(m, pl.dir); gateWatch = { id: m.id, pass: g.pass, at: Date.now() }; gateWatches.set(m.id, gateWatch); greens = g.pass ? greens + 1 : 0; pushState();
        const mine = [...procs].filter((p) => procOf.get(p) === m.id);
        if (greens >= 2 && mine.length) { early = true; log("early-green", { milestone: m.id, agentsStopped: mine.length, sessions: mine.map((p) => procLabel.get(p)) }); for (const p of mine) kill(p); }
      } finally { checking = false; } }, 45_000);
    try { for (const wave of w.waves) { if (!running || overCap() || early) return; await runWave(m, wave, undefined, 0, pl); } }
    finally { clearInterval(watch); }
  }
  /**
   * After a red gate: find the steps that failed, by evidence only. A step is suspect when its own check fails,
   * its worker did not report DONE, or the gate output names one of its files. No model decides this.
   */
  async function failedSteps(m: Milestone, gateOutput: string, dir = root): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (const st of m.steps || []) {
      const why: string[] = [];
      if (st.check) { const r = await pi.exec("bash", ["-c", st.check], { cwd: dir, timeout: 300_000 }); if (r.code !== 0) why.push(`$ ${st.check}\n${tail(`${r.stdout || ""}${r.stderr || ""}`.trim(), 15)}`); }
      const v = verdicts.get(`${m.id}/${st.id}`); if (v && v !== "done" && v !== "deviation") why.push(`the last worker ended as: ${v}`);
      // Only lines that are not a pass name a culprit: `ok 1 - a.js parses` or `PASS a.js` says the step's part works (#14).
      const named = gateOutput.split("\n").filter((l) => !PASS_LINE.test(l) && st.files.some((f) => l.includes(f)));
      if (named.length) why.push(`the gate output names your files:\n${named.slice(0, 8).join("\n")}`);
      if (why.length) out.set(st.id, why.join("\n"));
    }
    return out;
  }
  async function runChecker(): Promise<void> {
    const prompt = stagePrompt("checker.md", { contract: plan!.contract }, root);
    const last = plan!.milestones[plan!.milestones.length - 1];
    const r = await runPi(prompt, { PI_FACTORY_READONLY: "1" }, "checker", 15, root, { role: "checker", milestone: last.id, stage: "checker", context: told("checker", { milestone: last.id }) });
    // The checker's report counts only when it ended by itself with a verdict (#122): a stop or an empty answer is "not run", not "0 problems".
    const v = checkerVerdict(r.text); const why = r.why || (v.verdict ? "" : "the checker ended without a verdict: no OK and no PROBLEM: line");
    tokensOut += r.tokensOut; r.rec.verdict = why ? (r.end === "stopped" ? "interrupted" : "no verdict") : `${v.problems} problems`; saveRec(root, r.rec); sessionBudget(last.id);
    mkdirSync(abs(evDir(last)), { recursive: true }); writeFileSync(abs(`${evDir(last)}/checker.txt`), (why ? `--- ${r.end === "stopped" ? "Interrupted" : "Not run"}: ${why}. The checker gave no verdict. It runs again at the end of the next Run.\n` : "") + r.text + "\n");
    if (running) await commitAll("factory: checker report");
    log("checker", { problems: v.problems, ...(why ? { ran: false, why } : {}), turns: r.turns, tokensOut: r.tokensOut, ms: r.ms, summary: r.text.slice(0, 1500) });
  }
  /** Whether workers may build this milestone. Otherwise it is the main session's: no steps, an approach not approved yet, or the human went on despite a plan warning. */
  function workerMilestone(m: Milestone): boolean {
    // No worker starts before the human approved the approach, and none restarts after the human chose to go on despite a plan warning.
    if (!m.steps?.length || fanned.has(m.id) || WORKER_FILES || (m.approach && !approachApproved(m)) || healthWaived(m.id)) return false;
    const faults = groupFaults(m);
    if (faults.length) { log("plan-fault", { milestone: m.id, problems: faults }); return false; }
    return true;
  }
  /**
   * Workers build a red milestone in `pl`, then the bounded rework rounds. "done": the caller gates it again (green moves on,
   * red goes to the main session). "halt": the run stopped, or the milestone paused for the human through `pause`.
   */
  /** "done" carries the gate of the tree as the workers left it (#35): the caller reuses it instead of running gate and baseline again. */
  async function buildWithWorkers(m: Milestone, pl: Place, pause: Pause): Promise<{ state: "done" | "halt"; last?: GateResult }> {
    if (lockBroken()) return { state: "halt" };
    fanned.add(m.id);
    await commitAll(`${rv()}${m.id}: before workers`, false, pl.dir);
    await fanOut(m, pl);
    // Rework rounds: only the steps that evidence points at run again.
    const counts: number[] = []; let rounds = 0, green = false; let last: GateResult | undefined;
    for (let round = 1; round <= 3 && running && !overCap(); round++) {
      if (lockBroken()) break;
      const g = await gate(m, pl.dir); counts.push(gatePassCount(g.output)); last = g;
      log("gate", { milestone: m.id, pass: g.pass, ms: g.ms, by: "harness-scan", out: tail(g.output, 30) });
      if (g.pass) { green = true; break; }
      // Which steps the evidence points at is kept in the run record every red round (#141), also when no rework follows:
      // the next attempt at a step, in this Run or a later one, is told why its step failed.
      const bad = await failedSteps(m, g.output, pl.dir);
      log("blame", { milestone: m.id, round, steps: Object.fromEntries([...bad].map(([k, v]) => [k, v.slice(0, BLAME_MAX)])) });
      if (round > 2 || (plan!.light && (round > 1 || lightTriggers(m).length))) break;   // a light task gets one rework, and none once it has left its limits
      if (!budgetLeft(m)) break;   // the budget is used up: no more rework is paid for (#92)
      // Before paying for another round: if the workers already say they are blocked and the gate did not move, it is the plan.
      if (round === 2 && healthSignals(agents.filter((a) => a.run === runNo && a.milestone === m.id && a.role === "worker"), counts, rounds).length >= 2) break;
      if (!bad.size) { log("rework", { milestone: m.id, round, steps: [], note: "no step can be blamed from the evidence" }); break; }
      log("rework", { milestone: m.id, round, steps: [...bad.keys()] }); rounds = round;
      const order = deriveWaves(m).waves.map((wave) => wave.filter((st) => bad.has(st.id))).filter((wave) => wave.length);
      last = undefined;   // the tree changes: the next round gates it again
      for (const wave of order) { if (!running || overCap()) break; await runWave(m, wave, bad, round, pl); }
    }
    if (!running) return { state: "halt" };
    if (overCap()) { log("cap", { tokensOut, cap: capNow() }); stop(lastCtx, `the run reached its cap of ${capNow()} output tokens, so it needs the human`, "warning", "token cap"); return { state: "halt" }; }
    if (!green && plan!.light) {
      // A light plan promised a small change. It did not hold: stop here and offer the full plan, instead of growing the task.
      const reasons = [...lightTriggers(m), { title: "The gate is still red", detail: `after the build${rounds ? " and one rework" : ""}: ${counts[counts.length - 1] ?? 0} test${counts[counts.length - 1] === 1 ? "" : "s"} passing` }];
      log("escalate", { milestone: m.id, reasons }); stop(lastCtx, `${m.id}: this is bigger than a light task (${reasons.map((x) => x.title).join("; ")}), so it needs the human`, "warning", "light task escalated"); return { state: "halt" };
    }
    if (!green && !budgetLeft(m)) { pause(budgetStop(m, "its gate is still red"), "budget used up"); return { state: "halt" }; }
    if (!green) {
      // Still red: is it the work or the plan? Code counts the signs. Two or more: the human decides, before more tokens are spent.
      const signals = healthSignals(agents.filter((a) => a.run === runNo && a.milestone === m.id && a.role === "worker"), counts, rounds);
      if (signals.length >= 2) { log("plan-health", { milestone: m.id, signals }); pause(`${m.id}: the plan may be wrong (${signals.map((x) => x.title).join("; ")}), so it needs the human`, "plan health"); return { state: "halt" }; }
    }
    return { state: "done", last };
  }
  /** Like nextRed, but a red milestone with steps is first handed to parallel workers; the main session only gets what is still red. */
  async function advance(from: number): Promise<{ index: number; result?: GateResult }> {
    if (graphRun()) return runGraph();
    let i = from; let known: GateResult | undefined;
    while (true) {
      const next = await nextRed(i, known); known = undefined;
      if (next.index < 0) return next;
      const m = plan!.milestones[next.index];
      if (!workerMilestone(m)) return next;
      current = next.index; msStart = Date.now();
      const w = await buildWithWorkers(m, home(), (why, kind = "other") => stop(lastCtx, why, "warning", kind));
      if (w.state === "halt") return next;
      i = next.index; known = w.last;   // the workers' last gate decides: green moves on, red goes to the main session
    }
  }

  // ---------- graph runs (issue #2): milestones whose needs are delivered are built at the same time, each in its own worktree ----------
  /** A plan with `needs` on a milestone, with git on: otherwise the milestones run one at a time, in listed order (always a valid order). */
  const graphRun = () => !!plan && gitOn && !WORKER_FILES && !READ_ONLY && milestoneGraph(plan).graph;
  const inFlight = new Set<string>();             // milestones being built in their worktree now
  const built = new Map<string, Place>();         // built and committed in their worktree, waiting for their turn to merge
  const handedBack = new Map<string, Place>();    // still red after the workers: their work merges, then the main session takes over
  const paused = new Map<string, string>();       // milestone → why it waits for the human (this run)
  const pausedKind = new Map<string, StopKind>(); // milestone → the kind of that wait, where the pause said one
  let graphLogged = false;
  const notWorker = new Set<string>();           // ready milestones the main session builds (asked once per run)
  /** The milestone's own worktree. A branch kept from an earlier run (a paused milestone) is picked up where it stopped. */
  async function milestonePlace(m: Milestone): Promise<Place | null> {
    const name = `ms-${m.id}`.toLowerCase().replace(/[^a-z0-9-]/g, "-"); const dir = join(root, ".worktrees", name); const br = `factory/${name}`;
    await git(["worktree", "remove", "--force", dir]);
    const kept = (await git(["rev-parse", "--verify", "-q", `refs/heads/${br}`])).ok;
    const r = await serial(() => git(kept ? ["worktree", "add", "-q", dir, br] : ["worktree", "add", "-q", "-b", br, dir, "HEAD"]));
    if (!r.ok) { log("git-fault", { what: "worktree", name, out: r.out.slice(0, 300) }); return null; }
    linkShared(dir);
    const base = (await git(["merge-base", "HEAD", br])).out.slice(0, 12);
    const pl = { dir, branch: br, base }; placeOf.set(m.id, pl); return pl;
  }
  /** Merge a milestone's branch into the integration branch, in the order runGraph() decides. false: it conflicted and waits for the human. */
  async function mergeMilestone(m: Milestone, pl: Place, msg: string): Promise<{ ok: boolean; commit: string }> {
    return serial(async () => {
      const mr = await git([...ident, "merge", "--no-ff", "-q", "-m", msg.slice(0, 120), pl.branch]);
      if (!mr.ok) { await git(["merge", "--abort"]); log("git-fault", { what: "merge", milestone: m.id, branch: pl.branch, out: mr.out.slice(0, 300) }); await git(["worktree", "remove", "--force", pl.dir]); placeOf.delete(m.id); return { ok: false, commit: "" }; }
      await git(["worktree", "remove", "--force", pl.dir]); await git(["branch", "-D", pl.branch]); placeOf.delete(m.id);
      return { ok: true, commit: (await git(["rev-parse", "--short", "HEAD"])).out };
    });
  }
  /** After every merge: the gates of every delivered milestone, on the integration branch. A red one stops the run. */
  async function regressionFree(after: string, merged: Set<string>): Promise<boolean> {
    const red: string[] = [];
    for (const m of plan!.milestones.filter((x) => merged.has(x.id))) {
      if (lockBroken()) return false;
      const r = await gate(m); log("gate", { milestone: m.id, pass: r.pass, ms: r.ms, by: "harness-regression", out: tail(r.output, 30) });
      if (!r.pass) red.push(m.id);
    }
    if (!red.length) return true;
    log("regression", { milestone: after, red });
    stop(lastCtx, `${after}: after it was merged, the gate of ${red.join(", ")} is red on ${branch}, so it needs the human`, "warning", "other");
    return false;
  }
  /** One milestone, built by workers in its own worktree: gate, workers and rework if red, then its pipeline and its commit. */
  async function buildMilestone(m: Milestone): Promise<void> {
    const pause: Pause = (why, kind = "other") => { paused.set(m.id, why); pausedKind.set(m.id, kind); };
    try {
      const pl = await milestonePlace(m);
      if (!pl) return pause(`${m.id}: git could not make its worktree, so it needs the human`);
      if (lockBroken()) return;
      let r = await gate(m, pl.dir); log("gate", { milestone: m.id, pass: r.pass, ms: r.ms, by: "harness-scan", out: tail(r.output, 30) });
      if (!r.pass) {
        const w = await buildWithWorkers(m, pl, pause);
        if (w.state === "halt") return;
        r = w.last ?? await gate(m, pl.dir);
        if (!r.pass) { await commitAll(`${rv()}${m.id}: workers' work, gate still red`, false, pl.dir); handedBack.set(m.id, pl); return; }
      }
      if (await deliver(m, pl, pause)) built.set(m.id, pl);
    } catch (e: any) { pause(`${m.id}: ${String(e?.message || e).slice(0, 200)}`); }
  }
  /**
   * The graph scheduler. Every milestone whose needs are merged starts at once (within the shared worker limit); merges into the
   * integration branch happen strictly in line: always the earliest-listed milestone whose needs are merged (nextInLine), so the
   * branch does not depend on who finished first. A milestone for the main session waits until nothing is building, then the run
   * hands it over (index ≥ 0). A pause stops one milestone and what needs it; the run stops when nothing else can move.
   */
  async function runGraph(): Promise<{ index: number; result?: GateResult }> {
    const g = milestoneGraph(plan!); const ms = plan!.milestones; const byId = new Map(ms.map((m) => [m.id, m]));
    if (!graphLogged) { graphLogged = true; log("graph", { waves: g.waves, edges: g.edges }); }
    const merged = new Set(ms.filter(isDelivered).map((m) => m.id));
    const jobs = new Map<string, Promise<void>>(); current = -1;
    const started = () => new Set([...merged, ...built.keys(), ...handedBack.keys(), ...paused.keys(), ...jobs.keys(), ...fanned]);
    while (running) {
      for (const id of readyToStart(g, merged, started())) {
        const m = byId.get(id)!; if (notWorker.has(id)) continue;
        if (!workerMilestone(m)) { notWorker.add(id); continue; }
        inFlight.add(id); pushState();
        jobs.set(id, buildMilestone(m).finally(() => { inFlight.delete(id); jobs.delete(id); pushState(); }));
      }
      const id = nextInLine(g, merged, new Set([...merged, ...paused.keys()]));
      if (!id) break;
      const m = byId.get(id)!;
      if (built.has(id)) {
        if (lockBroken()) break;   // the merge is the delivery
        const pl = built.get(id)!; built.delete(id);
        const mr = await mergeMilestone(m, pl, `${rv()}${m.id}: ${m.goal}`);
        if (!running) break;
        if (!mr.ok) { paused.set(id, `${m.id}: its branch ${pl.branch} conflicts with ${branch} although the plan keeps their files apart, so it needs the human`); continue; }
        merged.add(id); snapshot(root, id);
        log("delivered", { milestone: id, commit: mr.commit, branch }); recordMetrics(lastCtx);
        if (!(await regressionFree(id, merged))) break;
        continue;
      }
      if (jobs.has(id)) { await Promise.race(jobs.values()); continue; }
      // The main session's turn. It can do one thing at a time, in the project folder: nothing may be building meanwhile.
      if (jobs.size) { await Promise.race(jobs.values()); continue; }
      if (lockBroken()) break;
      const back = handedBack.get(id);
      if (back) {
        handedBack.delete(id);
        const mr = await mergeMilestone(m, back, `${rv()}${m.id}: workers' work (gate still red)`);
        if (!mr.ok) { paused.set(id, `${m.id}: its branch ${back.branch} conflicts with ${branch}, so it needs the human`); continue; }
      }
      const r = await gate(m); log("gate", { milestone: id, pass: r.pass, ms: r.ms, by: "harness-scan", out: tail(r.output, 30) });
      if (!r.pass) { current = ms.indexOf(m); return { index: current, result: r }; }
      if (!snapshotNames(root).includes(id)) snapshot(root, id);
      if (!(await deliver(m, home(), (why, kind = "other") => { paused.set(id, why); pausedKind.set(id, kind); }))) { if (!running) break; continue; }
      merged.add(id);
      if (!(await regressionFree(id, merged))) break;
    }
    await Promise.allSettled(jobs.values());
    if (!running) return { index: -2 };
    if (paused.size) {
      const waits = blockedBy(g, new Set(paused.keys()));
      const why = [...paused.values()].join("; ") + (waits.size ? `. Waiting on them: ${[...waits.keys()].join(", ")}` : "");
      // One kind for the stop: the one every paused milestone has, else the first one's (the card names the first milestone that waits).
      stop(lastCtx, paused.size > 1 ? `${paused.size} milestones need the human: ${why}` : why, "warning", pausedKind.get([...paused.keys()][0]) || "other");
      return { index: -2 };
    }
    return { index: -1 };
  }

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
    recordMetrics(ctx || lastCtx, why);
    try { (ctx || lastCtx)?.ui.notify(`factory: ${why}`, level); } catch { /* no terminal */ }
  }
  /** Stop, from the window or the terminal: the workers end, and pi's own turn is interrupted too, as the cap and the budget do (#127). */
  function stopByHuman(ctx: any) {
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
      if (planning.stage === "interview" || !st) say(stagePrompt("1-interview.md", { idea: planning.idea }, root), ctx);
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
    if (m.role === "assistant") { clearLive(); if (text.trim()) lastAssistant = text; }
    addChat(stage ? "tool" : m.role, stage ? `harness → pi: ${stage[1]}` : text);
  });
  // Live text: what the model is writing and thinking right now, sent to the window a few times per second.
  let live = { text: "", thinking: "" }; let liveTimer: any = null;
  const pushLive = () => { liveTimer = null; if (win) { try { win.send(`window.__factory(${JSON.stringify({ live }).replace(/</g, "\\u003c")});`); } catch { /* closed */ } } };
  pi.on("message_update", async (event: any) => {
    if (!win) return;
    const m = event.message; const d = event.assistantMessageEvent;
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
  if (SPAWNED && ALLOWED.mcp.length) {
    try { const defs = { ...ALLOWED.servers, ...(ALLOWED.mcpFile ? mcpServers(dirname(dirname(ALLOWED.mcpFile))) : null) }; for (const name of ALLOWED.mcp) if (defs[name]) pi.registerMcpServer(name, defs[name]); }
    catch (e: any) { log("mcp-failed", { why: String(e?.message || e).slice(0, 200) }); }
  }
  // A session the factory started takes stock of what pi loaded into it, once, before its first model call (issue #6, step 1).
  let stocked = false;
  pi.on("before_agent_start", async (event: any) => {
    const file = process.env.PI_FACTORY_LOADED; if (!SPAWNED || !file || stocked) return; stocked = true;
    try {
      const loaded = inventory(pi, event?.systemPromptOptions, SELF, ALLOWED);
      mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(loaded));
      log("loaded", { session: relative(dirname(file), file).replace(/\.loaded\.json$/, ""), ...loaded });
    } catch { /* recording must never stop a worker */ }
  });
  pi.on("agent_settled", async (event: any, ctx: any) => {
    working = false; clearLive();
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
  });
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
    const st = projectFlow(root, planning.mode || "new").stages.find((x) => x.id === planning!.stage); if (planning.stage !== "light" && (!st?.prompt || (planning.stage === "interview" && interviewOpen(planning.problems)))) return false;
    if (!resume && piAsksHuman()) return false;   // pi asked the human something: that is the human's turn
    const a = planning.autoFix?.stage === planning.stage ? planning.autoFix : { stage: planning.stage, n: 0 };
    if (a.n >= AUTO_FIX_MAX) return false;
    a.n++; planning.autoFix = a; autoFixOpen = true; savePlanning(); log("auto-fix", { stage: planning.stage, try: a.n, problems: planning.problems.slice(0, 6) });
    const unfinished = planning.problems.length === 1 && /has not finished this stage/.test(planning.problems[0]);
    say(resume || unfinished
      ? `This planning step is not finished (the harness check says: ${planning.problems.join("; ")}). Continue where you stopped and finish it.`
      : `The harness checked this planning step and it is not done (automatic check ${a.n} of ${AUTO_FIX_MAX}). Fix these, then stop:\n- ${planning.problems.join("\n- ")}`, ctx);
    return true;
  }

  /** A tool that is neither pi's own nor pi-factory's: an MCP tool, or one an allowed extension registered. */
  const outsideTool = (name: string) => {
    if (serverOf(name, {})) return true;
    const info = pi.getAllTools?.().find((t: any) => t.name === name)?.sourceInfo;
    return !!info && !["builtin", "pi-factory"].includes(origin(info, SELF));
  };
  // Block writes to locked files. A bash command is checked heuristically; the hash check after
  // every agent run is the real lock.
  pi.on("tool_call", async (event: any) => {
    const early = event.input || {};
    // The saved sessions of the factory's agents are not reading matter for a model (#117): a session holds everything its
    // agent wrote, and the test check's reference worker wrote a whole implementation. Refused for every session, in any phase.
    // A shell command is judged by the path it names; that the reference's session keeps no content is the real guarantee.
    const named = [early.path, early.file_path].filter((p) => typeof p === "string").map((p) => resolve(root, p.replace(/^~(?=\/|$)/, process.env.HOME || "~")));
    // The test check's reference is kept outside the project, for the harness alone (#117, #120). No session of any role reads,
    // lists or copies it: by a tool's path, or by a shell command that names the folder (its path, ~, $HOME, $PI_FACTORY_HOME).
    // Only the reference worker works there: the harness starts it in that folder and says so in its environment.
    const refs = join(userHome(), "refs"); const refsReal = (() => { try { return realpathSync(refs); } catch { return refs; } })();   // the folder under both of its names (/var and /private/var on macOS)
    if (process.env.PI_FACTORY_REFERENCE !== "1" && (named.some((p) => within(refs, p) || within(refsReal, p) || `${p}/`.includes("/.pi-factory/refs/")) || (event.toolName === "bash" && typeof early.command === "string" && (early.command.includes(refs) || early.command.includes(refsReal) || /\.pi-factory\/refs\b|PI_FACTORY_HOME/.test(early.command))))) {
      log("blocked", { tool: event.toolName, path: "the test check's reference" });
      return { block: true, reason: "The reference of the test check is not for you: write a sharper test of the behaviour. It is kept outside the project for the harness alone, and no session reads, lists or copies it." };
    }
    if (named.some((p) => `${p}/`.includes("/factory/.sessions/")) || (event.toolName === "bash" && typeof early.command === "string" && /\.sessions\b|factory\/\.[\w-]*[*?[{]/.test(early.command))) {
      log("blocked", { tool: event.toolName, path: "factory/.sessions" });
      return { block: true, reason: "factory/.sessions/ holds the saved sessions of the factory's agents. No session reads them: what another agent wrote there is not yours to build on. Work from the contract, the tests and the code of the project." };
    }
    // The prompts are the human's: the model cannot change them, with or without a plan.
    if (WRITE_TOOLS.has(event.toolName) && early.path && rel(early.path) === "factory/settings.json") return { block: true, reason: "factory/settings.json is the human's. You cannot change it." };
    if (WRITE_TOOLS.has(event.toolName) && early.path && rel(early.path).startsWith("factory/stages/")) return { block: true, reason: "factory/stages/ holds the prompts the human controls. You cannot change them." };
    if (event.toolName === "bash" && typeof early.command === "string" && early.command.includes("factory/stages") && (BASH_WRITES.test(early.command) || />/.test(early.command.replace(/2>&1|2>\/dev\/null/g, "")))) return { block: true, reason: "factory/stages/ holds the prompts the human controls. You cannot change them." };
    // The flow the project plans with is the human's, from the moment planning starts (#46).
    if ((WRITE_TOOLS.has(event.toolName) && early.path && rel(early.path) === RESOLVED) || (event.toolName === "bash" && typeof early.command === "string" && early.command.includes("flow.resolved.json") && (BASH_WRITES.test(early.command) || />/.test(early.command.replace(/2>&1|2>\/dev\/null/g, "")))))
      return { block: true, reason: `${RESOLVED} is the flow the human chose. You cannot change it.` };
    // The packs the project's flow is made of are the human's too, from the moment they are copied in (#51).
    if ((WRITE_TOOLS.has(event.toolName) && early.path && rel(early.path).startsWith(`${INSTALLED_FLOWS}/`)) || (event.toolName === "bash" && typeof early.command === "string" && early.command.includes(INSTALLED_FLOWS) && (BASH_WRITES.test(early.command) || />/.test(early.command.replace(/2>&1|2>\/dev\/null/g, "")))))
      return { block: true, reason: `${INSTALLED_FLOWS}/ holds the flow packs the human chose. You cannot change them.` };
    // The project's own flow is the human's too (#47).
    if ((WRITE_TOOLS.has(event.toolName) && early.path && rel(early.path) === PROJECT_FLOW) || (event.toolName === "bash" && typeof early.command === "string" && /factory\/flow\.json/.test(early.command) && (BASH_WRITES.test(early.command) || />/.test(early.command.replace(/2>&1|2>\/dev\/null/g, "")))))
      return { block: true, reason: `${PROJECT_FLOW} is the flow the human wrote for this project. You cannot change it.` };
    // The record of sign-offs is the harness's own (#113): a person answers, the harness writes. No session may write it, in any phase.
    if ((WRITE_TOOLS.has(event.toolName) && early.path && isSignoffFile(rel(early.path))) || (event.toolName === "bash" && typeof early.command === "string" && early.command.includes("signoffs.json") && (BASH_WRITES.test(early.command) || />/.test(early.command.replace(/2>&1|2>\/dev\/null/g, ""))))) {
      log("blocked", { tool: event.toolName, path: early.path ? rel(early.path) : SIGNOFFS });
      return { block: true, reason: `${SIGNOFFS} records what a person signed. Only the harness writes it: you cannot give, change or remove a sign-off.` };
    }
    // The record of what the harness fetched is the harness's own: a session that could write it could change what a download is checked against.
    if ((WRITE_TOOLS.has(event.toolName) && early.path && rel(early.path) === DOWNLOADS) || (event.toolName === "bash" && typeof early.command === "string" && early.command.includes("downloads.json") && (BASH_WRITES.test(early.command) || />/.test(early.command.replace(/2>&1|2>\/dev\/null/g, ""))))) {
      log("blocked", { tool: event.toolName, path: DOWNLOADS });
      return { block: true, reason: `${DOWNLOADS} records what the harness fetched. Only the harness writes it.` };
    }
    // The person's settings say where every project's packs come from (#110): only a person changes them, with /factory flow.
    if ((WRITE_TOOLS.has(event.toolName) && early.path && resolve(root, String(early.path)) === userConfigFile()) || (event.toolName === "bash" && typeof early.command === "string" && (early.command.includes(".pi-factory/config.json") || early.command.includes(userConfigFile())) && (BASH_WRITES.test(early.command) || />/.test(early.command.replace(/2>&1|2>\/dev\/null/g, "")))))
      return { block: true, reason: `${userConfigFile()} holds the human's settings for every project. You cannot change it; the human does, with /factory flow add or /factory flow default.` };
    if (READ_ONLY && WRITE_TOOLS.has(event.toolName)) return { block: true, reason: "You read and report; you write nothing." };
    // An adapt session reads only from the hosts the person named, and saves nothing it fetched (#50).
    if (FETCH_HOSTS && event.toolName === "bash" && typeof early.command === "string") {
      const no = fetchBlock(early.command, FETCH_HOSTS);
      if (no) { log("regulated", { rule: "fetch-hosts", command: early.command.slice(0, 160) }); return { block: true, reason: no }; }
    }
    // A spawned agent has nobody to interrupt it, so no command of its may run without an end, and none may crawl the whole disk.
    if (SPAWNED && event.toolName === "bash" && typeof early.command === "string") {
      const wait = bareWait(early.command);
      if (wait > 30) { log("regulated", { rule: "bare-wait-loop", command: early.command.slice(0, 160) }); return { block: true, reason: `This loop only sleeps (${wait === Infinity ? "for ever" : wait + " s"}) and cannot end early. Run the thing you are waiting for directly, in the foreground; a command may take up to ${CMD_LIMIT_S} s.` }; }
      if (judged(early.command).some((x) => DISK_SCAN.test(x))) { log("regulated", { rule: "disk-scan", command: early.command.slice(0, 160) }); return { block: true, reason: "This searches the whole disk or the home folder, which takes minutes and finds nothing that is yours to use. Search inside the project folder only (for example: find . -name ...)." }; }
      if (!(Number(early.timeout) > 0) || Number(early.timeout) > CMD_LIMIT_S) early.timeout = CMD_LIMIT_S;
      const gone = outsideDelete(early.command, root, process.cwd(), tmpdir());
      if (gone) { log("regulated", { rule: "delete-outside", command: early.command.slice(0, 160) }); return { block: true, reason: `${gone} is outside the project. Delete only inside the project folder or a temp folder.` }; }
    }
    // Tools that are neither pi's nor the factory's (MCP servers, allowed extensions) are logged like shell commands and judged
    // by the plan's tool rules. A session the factory started may reach only the MCP servers the plan gave it.
    if (event.toolName !== "bash" && (SPAWNED || plan)) {
      const no = toolVerdict(event.toolName, early, SPAWNED ? ALLOWED.mcp : null, plan?.rules || []);
      if ((SPAWNED && outsideTool(event.toolName)) || no) log(no ? "regulated" : "tool-call", { tool: event.toolName, ...(no ? { rule: no.rule } : {}), input: JSON.stringify(early).slice(0, 200) });
      if (no) return { block: true, reason: no.reason };
    }
    // Discovery reads the existing project and writes only under factory/.
    if (planning?.active && planning.stage === "discovery" && !SPAWNED) {
      const why = discoveryBlock(event.toolName, early, rel);
      if (why) { log("blocked", { tool: event.toolName, stage: "discovery", path: early.path ? rel(early.path) : undefined }); return { block: true, reason: why }; }
    }
    const input = event.input || {};
    // A session with a file list (a step's worker, a flow's agent stage while planning) writes only those files.
    if (WORKER_FILES && WRITE_TOOLS.has(event.toolName) && input.path && !mayWrite(rel(input.path), WORKER_FILES) && !rel(input.path).startsWith("scratch/")) {
      log("off-list", { path: rel(input.path) });
      return { block: true, reason: `Your step may write only: ${WORKER_FILES.join(", ")} (and scratch/). ${rel(input.path)} is not on that list.` };
    }
    // R6 (bug #57): a worker in a worktree writes nothing in the project's main folder or in another worktree, by any path.
    if (WORKER_FILES && PROJECT_ROOT && event.toolName === "bash" && typeof input.command === "string") {
      const cmd: string = input.command;
      const named = [...[...cmd.matchAll(REDIRECT_TARGETS)].map((m) => m[1]), ...segments(cmd).filter((seg) => BASH_WRITES.test(seg)).flatMap((seg) => seg.split(/\s+/))];
      const away = named.map((t) => t.replace(/^["']|["']$/g, "")).filter((t) => t && !/[$`*?]/.test(t) && (t.includes("/") || t.startsWith("..")))
        .find((t) => { const at = resolve(root, t); return within(PROJECT_ROOT, at) && !within(root, at); });
      if (away) { log("off-list", { path: away, tool: "bash", outside: true }); return { block: true, reason: `Your step works only in its own folder. ${away} is elsewhere in the project (its main folder or another milestone's worktree). Write only your step's files: ${WORKER_FILES.join(", ")} (and scratch/).` }; }
    }
    if (!plan) return;
    if (WRITE_TOOLS.has(event.toolName) && input.path && isLocked(input.path)) {
      log("blocked", { tool: event.toolName, path: rel(input.path) });
      return { block: true, reason: isDownload(input.path) ? `${rel(input.path)}: ${DOWNLOAD_LOCK}. Read or import it where it is.` : `${rel(input.path)} is locked (approved by the human). If you believe it is wrong, stop and explain why.` };
    }
    if (event.toolName === "bash" && typeof input.command === "string") {
      const cmd: string = input.command;
      // Rules see the whole command first (a quoted script may contain ; or |), then each segment.
      for (const seg of judged(cmd)) {
        const rule = (plan.rules || []).find((r) => r.match !== undefined && new RegExp(r.match, "s").test(seg));
        if (!rule || tryCurl(seg)) continue;
        if (rule.decision === "allow") continue;
        log("regulated", { rule: rule.id, command: seg.slice(0, 160) });
        return { block: true, reason: `[${rule.id}] ${rule.reason || "This command is not allowed here."}` };
      }
      // Deny rules come first, so their reasons win. Then an agent the harness started may run only what is on the list.
      const no = SPAWNED ? notAllowed(cmd, plan, root, tryCurl) : null;
      if (no) { log("regulated", { rule: "not-allowed", head: no.head, command: cmd.slice(0, 160) }); return { block: true, reason: no.reason }; }
      const lockedRoots = [...(plan.locked || []), ...lockedDocs(), ...downloadPaths()].map((p) => p.replace("/**", ""));
      const redirected = [...cmd.matchAll(REDIRECT_TARGETS)].map((m) => m[1]).find((t) => isLocked(t));
      // Drop the project's own absolute path first, so a folder name such as "my-factory" is not mistaken for "factory/".
      const local = cmd.split(root).join(".");
      const names = (p: string) => new RegExp(`(^|[\\s'"=(./])${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(/|[\\s'");]|$)`);
      // A write command counts only when that same segment names a locked path: `node tools/lint.mjs x && rm /tmp/x` reads tools/, it does not change it.
      const written = segments(local).filter((seg) => BASH_WRITES.test(seg)).map((seg) => lockedRoots.find((p) => names(p).test(seg))).find(Boolean);
      const hit = planning?.active ? undefined : redirected || written;   // nothing is locked while planning (prompts and settings are checked above)
      if (hit) {
        log("blocked", { tool: "bash", command: input.command.slice(0, 200) });
        return { block: true, reason: isDownload(hit) ? `This command may modify ${hit}: ${DOWNLOAD_LOCK}. Read or import it where it is.` : `This command may modify locked files (${hit}). Locked files are approved by the human.` };
      }
      // A worker's shell redirect to a project file outside its step is refused like a write tool would be (R6, bug #52).
      // Only real redirects count: a `>` inside quotes, such as the arrow of `node -e "x => x"`, is text (#151).
      const offList = WORKER_FILES ? redirectTargets(cmd).filter((t) => !/[$`]/.test(t)).map(rel).find((t) => !t.startsWith("..") && !isAbsolute(t) && !t.startsWith("scratch/") && !mayWrite(t, WORKER_FILES)) : undefined;
      if (offList) { log("off-list", { path: offList, tool: "bash" }); return { block: true, reason: `Your step may write only: ${WORKER_FILES!.join(", ")} (and scratch/). ${offList} is not on that list.` }; }
    }
  });

  // Lint hook: project-specific deterministic checks run right after each edit, so bugs surface one turn later, not at the gate.
  pi.on("tool_result", async (event: any) => {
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
      let answer: string;
      if (win) {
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
      return { content: [{ type: "text", text: `The human answered: ${answer}` }], details: { answer } };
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
    if (!running && planning?.active && !WORKER_FILES && !READ_ONLY && !SPAWNED) planUse(event.message?.usage, ctx);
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
      const faults = noteNow ? approachFaults(noteNow) : [];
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

  // ---------- commands (human only: the model cannot call these) ----------
  pi.registerCommand("factory", {
    description: FACTORY_HELP,
    handler: async (args: string, ctx: any) => {
      loadPlan(ctx.cwd);
      const [cmd, ...restArgs] = (args || "status").trim().split(/\s+/); const rest = restArgs.join(" ");
      if (cmd === "ui") { if (!ctx.hasUI) return ctx.ui.notify("factory: the window needs interactive pi", "error"); ideaDraft = rest; return openWindow(ctx); }
      if (cmd === "new") {
        if (ctx.hasUI && !win) { try { await openWindow(ctx); } catch { /* no window: questions fall back to the terminal */ } }
        // --change / --product override what the folder looks like: a change to this project, or a new product.
        // --flow <id@version> plans with another flow than the mode's own (#46).
        // The flags may come in any order (#69); the idea is what follows them.
        let after = rest; let flowArg: string | undefined; let modeArg: Mode | undefined;
        for (let m: RegExpExecArray | null; (m = /^--(flow\s+(\S+)|change\b|product\b)\s*/.exec(after)); after = after.slice(m[0].length))
          if (m[2]) flowArg = m[2]; else modeArg = m[1] === "change" ? "change" : "new";
        return startPlanning(after, ctx, modeArg, flowArg);
      }
      if (cmd === "restart") {
        if (!planning?.idea) return ctx.ui.notify("factory: nothing to restart (use /factory new <idea>)", "warning");
        if (existsSync(abs(APPROVALS))) return ctx.ui.notify("factory: this project is approved. Use Reopen planning to change it; restart is for planning that was never approved.", "warning");
        // Nothing is deleted: the drafts move to factory/.archive/<time>/.
        const dest = `factory/.archive/${new Date().toISOString().replace(/[:.]/g, "-")}`;
        for (const f of ["factory/draft", "factory/CONTRACT.md", "factory/acceptance", "factory/plan.json"]) if (existsSync(abs(f))) { mkdirSync(abs(dest), { recursive: true }); renameSync(abs(f), abs(join(dest, f.split("/").pop()!))); }
        // A flow that left the interview out starts again at its own first stage (#111).
        const again = projectFlow(root, planning.mode || "new"); const first = again.stages.some((x) => x.id === "interview") ? "interview" : again.stages[0].id;
        planning = { active: true, idea: planning.idea, stage: first, problems: [`the ${first} has not finished yet`], autostart: true, ...(first === "interview" ? {} : { mode: planning.mode, flow: planning.flow }) };
        mkdirSync(abs("factory/draft"), { recursive: true }); savePlanning(); log("planning-restart", { archived: dest });
        chat.length = 0; clearInterval(winTimer); try { win?.close(); } catch { /* closed */ } win = null;
        await ctx.newSession({});
        return;
      }
      if (cmd === "triage") { await runTriage(rest, ctx); return ctx.ui.notify(triage?.state === "done" ? `factory: suggested path: ${triage.path} (${triage.confidence}% sure${triage.forced ? `; ${triage.forced}` : ""})\n${(triage.reasons || []).map((x: any) => `- ${x.label}: ${x.text}`).join("\n")}\nStart it with /factory ${triage.path === "light" ? "light" : "new"} <idea>` : "factory: no suggestion", "info"); }
      if (cmd === "light") { if (ctx.hasUI && !win) { try { await openWindow(ctx); } catch { /* no window */ } } return startLight(rest, ctx); }
      if (cmd === "next" && /^accept(\s|$)/.test(rest)) return acceptTestcheck(ctx, rest.slice(6).trim(), true);
      if (cmd === "next") return nextStage(ctx, rest === "skip");
      if (cmd === "adapt") return adaptCommand(rest, ctx);
      if (cmd === "testcheck" && /^accept(\s|$)/.test(rest)) return acceptTestcheck(ctx, rest.slice(6).trim(), true);
      if (cmd === "testcheck") return runTestcheck(ctx, { fresh: rest === "new", slow: rest !== "fast" });
      if (cmd === "flow" && /^(sources|add|default)(\s|$)/.test(rest)) return flowSettings(rest, ctx);
      if (cmd === "flow") { loadPlanOnly(); if (!plan) return ctx.ui.notify("factory: no plan yet", "warning"); const f = flowPreview(plan, existsSync(abs(RESOLVED)) ? projectFlow(root, modeNow()) : null); return ctx.ui.notify([...f.lines, ...f.faults.map((x) => `FAULT: ${x}`)].join("\n"), f.faults.length ? "warning" : "info"); }
      if (cmd === "db") {
        if (rest === "rebuild") { forgetProject(root); await fillChanged(); recordMetrics(ctx); }
        else recordMetrics(ctx);
        const st = stats(root);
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
      if (cmd === "validate") { const f = validatePlan(root); return ctx.ui.notify(f.length ? `factory: plan faults:\n- ${f.join("\n- ")}` : "factory: plan.json: no fault", f.length ? "warning" : "info"); }
      // A subcommand that does not exist is answered with the list of those that do, with or without a plan (#98).
      if (!["approve-approach", "approve", "signoff", "stop", "run", "status", "accept", "proceed", "rework", "limits", "reopen"].includes(cmd)) return ctx.ui.notify(`factory: unknown command "${cmd}". Use ${FACTORY_HELP.replace(/^factory /, "")}`, "warning");
      // A sign-off asked for while planning has no plan yet is not a missing project: say when it will be asked (#113).
      if (!plan && cmd === "signoff" && planning?.active) return ctx.ui.notify("factory: no sign-off is waiting yet. The flow's planning sign-offs are asked once the plan is written, at the Approve stage", "info");
      if (!plan) return ctx.ui.notify(`factory: no ${PLAN} here yet. Start with /factory new <idea>, or /factory ui`, "warning");
      if (cmd === "approve-approach") { if (running) return ctx.ui.notify("factory: stop the run first", "warning"); approveApproach(rest); return doRun(ctx); }

      if (cmd === "approve") {
        const no = approveRefusal(); if (no) return ctx.ui.notify(no, "error");
        const files = approvedHashes();
        if (!ctx.hasUI) return ctx.ui.notify("factory: approval needs a human at the keyboard (interactive pi)", "error");
        // The downloads are part of what is approved: the harness fetches exactly these at the start of a run.
        const dls = downloadsOf(plan); const dlNote = dls.length ? `${dls.length} download${dls.length === 1 ? "" : "s"} the harness will fetch at the start of a run` : "";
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
      if (cmd === "rework") {
        const id = restArgs[0] || healthOpen(); const m = plan.milestones.find((x) => x.id === id);
        if (running) return refused("stop the run first");
        if (!m) return refused(`${id ? `${id} is not a milestone of the plan` : "say which milestone's plan to rework"}: /factory rework <${plan.milestones.map((x) => x.id).join("|")}>`);
        if (isDelivered(m)) return refused(`${id} is delivered. To change what is built, use /factory reopen`);
        reworkPlan(ctx, id); return ctx.ui.notify(`factory: planning is open again for ${id}. pi has the evidence and proposes the smallest change; you approve the result as a new revision`, "info");
      }
      if (cmd === "reopen") {
        const ids = projectFlow(root, modeNow()).stages.map((x) => x.id); const stage = restArgs[0] || "contract";
        if (restArgs[0] && !ids.includes(stage)) return refused(`"${stage}" is not a stage of this project's flow. Use /factory reopen [${ids.join("|")}]`);
        const no = reopenPlanning(stage); if (no) return refused(no);
        return ctx.ui.notify(`factory: planning is open again at the stage ${stage}${planning!.mode === "change" ? ", as a change to this project" : ""}${planning!.flow ? `, with the flow ${planning!.flow}` : ""}. Tell pi what to change; /factory next moves on, and you approve the result as a new revision`, "info");
      }
      if (cmd === "limits") {
        const usage = "/factory limits [cap=<n>] [tokens=<n>] [minutes=<n>] [turns=<n>], or /factory limits add <tokens>";
        if (restArgs[0] === "add") return refused(await addTokens(ctx, restArgs[1]));
        const now = () => `cap ${plan!.cap?.runTokens ? `${plan!.cap.runTokens} output tokens for this revision${capNow() > plan!.cap.runTokens ? ` plus ${capNow() - plan!.cap.runTokens} you added` : ""}` : "none"}; per milestone ${plan!.budget?.tokens ?? "no limit on"} output tokens, ${plan!.budget?.minutes ?? "no limit on"} minutes, ${plan!.budget?.turns ?? "no limit on"} turns`;
        if (!rest) return ctx.ui.notify(`factory: limits: ${now()}. Change them with ${usage}`, "info");
        const vals: Record<string, number> = {};
        for (const w of restArgs) { const x = /^(cap|tokens|minutes|turns)=(\d+)$/.exec(w); if (!x) return refused(`"${w}" is not a limit. Use ${usage}`); vals[x[1]] = Number(x[2]); }
        const said = setLimits(vals);
        return ctx.ui.notify(said ? said.text : `factory: limits: ${now()}`, said ? said.level : "info");
      }
      if (cmd === "run") return doRun(ctx);

      if (cmd === "status") {
        const lock = checkApprovals();
        const lines = [`approvals: ${lock.ok ? "ok" : lock.problems.join("; ")}`];
        for (const m of plan.milestones) lines.push(`${(await gate(m)).pass ? "✅" : "❌"} ${m.id} ${m.goal}`);
        return ctx.ui.notify(lines.join("\n"), "info");
      }
    },
  });
}
