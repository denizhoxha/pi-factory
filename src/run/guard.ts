/**
 * What a session may do with a tool (issue #149, split out of index.ts): pi's `tool_call` hook asks `toolCallVerdict` before
 * every tool call, and a `block` answer refuses the call with its reason. Locked files, the human's prompts, flows and
 * settings, the reference of the test check, the shell rules of the plan, a worker's file list and the MCP servers it was
 * given are judged here. A bash command is checked heuristically; the hash check after every agent run is the real lock.
 * What it needs from the harness comes in as arguments.
 */
import { realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { homedir, tmpdir } from "node:os";
import { keepOutReason, keptOut } from "../core/keepout.ts";
import { DOWNLOADS, DOWNLOAD_LOCK } from "../plan/downloads.ts";
import { DISK_SCAN, type Judged, bareWait, explain, judged, notAllowed, outsideDelete, redirectTargets, segments } from "../core/regulator.ts";
import { discoveryBlock } from "../project/brownfield.ts";
import { fetchBlock } from "../adapt/adapt.ts";
import { INSTALLED_FLOWS, PROJECT_FLOW, RESOLVED, byNote, projectFlow } from "../flow/flow.ts";
import { userConfigFile, userHome } from "../flow/userconfig.ts";
import { SIGNOFFS, isSignoffFile } from "../flow/signoff.ts";
import { toolVerdict } from "../sessions/allowlist.ts";
import { INSTEAD as SEARCH_INSTEAD } from "../sessions/codesearch.ts";
import { mayWrite } from "../core/treeguard.ts";

export const WRITE_TOOLS = new Set(["write", "edit"]);
/** Longest a shell command of pi's own session may run on autopilot, in seconds: the limit of a test suite (#216). */
export const MAIN_LIMIT_S = 30 * 60;
export const BASH_WRITES = /(\btee\b|\bsed\s+-[a-z]*i|\bperl\s+-[a-z]*i|\brm\b|\bmv\b|\bcp\b|\btruncate\b|\bchmod\b|\bln\b|writeFile|\bopen\([^)]*['"]w)/;
const REDIRECT_TARGETS = /(?:^|[^0-9&>])>{1,2}\s*([^\s;|&>]+)/g;
/** Whether `p` is `base` or inside it. */
export const within = (base: string, p: string) => { const r = relative(base, p); return r === "" || (!r.startsWith("..") && !isAbsolute(r)); };

/** What this process is, as the harness told it in its environment when it started it. */
export type Session = {
  /** An agent the harness started, not the human's own pi (PI_FACTORY_LOG). */
  spawned: boolean;
  /** A read-only look: it writes nothing (PI_FACTORY_READONLY). */
  readOnly: boolean;
  /** A step's worker or a flow's agent stage: the files it may write (PI_FACTORY_WORKER_FILES). */
  workerFiles: string[] | null;
  /** The project folder, when the session works in a worktree of it (PI_FACTORY_PROJECT). */
  projectRoot: string;
  /** An adapt session (#50): the hosts it may read from with curl, and nothing else on the network (PI_FACTORY_FETCH_HOSTS). */
  fetchHosts: string[] | null;
  /** The MCP servers the harness gave this session (PI_FACTORY_ALLOWED). */
  allowedMcp: string[];
  /** Longest a spawned agent's shell command may run, in seconds (PI_FACTORY_CMD_LIMIT). */
  cmdLimitS: number;
  /** The test check's reference worker, the one session that works in the reference folder (PI_FACTORY_REFERENCE). */
  reference: boolean;
  /** Folders closed to every session (PI_FACTORY_KEEP_OUT, #272). */
  keepOut?: string[];
  /** An explorer may send requests to the running product and nowhere else, and may not save what comes back (PI_FACTORY_TRY_ORIGIN). */
  tryOrigin: string;
};
export type GuardDeps = {
  root: string;
  plan: { rules?: any[]; locked?: string[]; [k: string]: any } | null;
  planning: { active: boolean; stage: string; mode?: string; /** The fix path (#241): the light stage of a change, which writes a test and a note and never the project's code. */ fix?: boolean } | null;
  /** The factory is at work in this project: planning is open, or a run is on (#237). The person's own pi is then held to the rules below too. */
  factoryActive?: boolean;
  /** Autopilot is on: nobody is there to interrupt a command of pi's own session. */
  unattended?: boolean;
  /** The project's own commands pi's session may run on autopilot (#245): what Discovery found, and the tests' runner. */
  ownCommands?: () => Pick<Judged, "heads" | "parts">;
  /** Whether git tracks this file of the project (a path relative to the project). */
  tracked?: (rel: string) => boolean;
  log: (event: string, data?: Record<string, unknown>) => void;
  isLocked: (p: string) => boolean;
  isDownload: (p: string) => boolean;
  lockedDocs: () => string[];
  downloadPaths: () => string[];
  /** A tool that is neither pi's own nor pi-factory's: an MCP tool, or one an allowed extension registered. */
  outsideTool: (name: string) => boolean;
  session: Session;
};

/** A curl to the running product, which an explorer may send (TRY_ORIGIN). */
export const tryCurlFor = (origin: string) => (seg: string) => {
  if (!origin || !/^\s*curl\b/.test(seg)) return false;
  const urls = seg.match(/https?:\/\/[^\s'"|;&)]+/g) || [];
  return urls.length > 0 && urls.every((u) => u === origin || u.startsWith(origin + "/")) && !/\s(-o|-O|-T|-K|--output|--remote-name|--upload-file|--config)\b/.test(seg);
};

/** Refuse the call (`block`, with what the model is told), or let it through (undefined). May set a spawned agent's bash timeout. */
export function toolCallVerdict(event: { toolName: string; input?: any }, d: GuardDeps): { block: true; reason: string } | undefined {
  const { root, plan, planning, log, isLocked, isDownload, lockedDocs, downloadPaths, outsideTool } = d;
  const { spawned: SPAWNED, readOnly: READ_ONLY, workerFiles: WORKER_FILES, projectRoot: PROJECT_ROOT, fetchHosts: FETCH_HOSTS, allowedMcp: ALLOWED_MCP, cmdLimitS: CMD_LIMIT_S, reference: REFERENCE } = d.session;
  const rel = (p: string) => relative(root, resolve(root, p));
  const tryCurl = tryCurlFor(d.session.tryOrigin);
  const early = event.input || {};
  // The saved sessions of the factory's agents are not reading matter for a model (#117): a session holds everything its
  // agent wrote, and the test check's reference worker wrote a whole implementation. Refused for every session, in any phase.
  // A shell command is judged by the path it names; that the reference's session keeps no content is the real guarantee.
  const named = [early.path, early.file_path].filter((p) => typeof p === "string").map((p) => resolve(root, p.replace(/^~(?=\/|$)/, process.env.HOME || "~")));
  // The test check's reference is kept outside the project, for the harness alone (#117, #120). No session of any role reads,
  // lists or copies it: by a tool's path, or by a shell command that names the folder (its path, ~, $HOME, $PI_FACTORY_HOME).
  // Only the reference worker works there: the harness starts it in that folder and says so in its environment.
  const refs = join(userHome(), "refs"); const refsReal = (() => { try { return realpathSync(refs); } catch { return refs; } })();   // the folder under both of its names (/var and /private/var on macOS)
  if (!REFERENCE && (named.some((p) => within(refs, p) || within(refsReal, p) || `${p}/`.includes("/.pi-factory/refs/")) || (event.toolName === "bash" && typeof early.command === "string" && (early.command.includes(refs) || early.command.includes(refsReal) || /\.pi-factory\/refs\b|PI_FACTORY_HOME/.test(early.command))))) {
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
  // The lessons that travel with a model (#200) are a person's answers, for every project: only the harness writes them.
  const homeLessons = join(userHome(), "lessons");
  if ((WRITE_TOOLS.has(event.toolName) && early.path && within(homeLessons, resolve(root, String(early.path)))) || (event.toolName === "bash" && typeof early.command === "string" && (early.command.includes(".pi-factory/lessons") || early.command.includes(homeLessons)) && (BASH_WRITES.test(early.command) || />/.test(early.command.replace(/2>&1|2>\/dev\/null/g, "")))))
    return { block: true, reason: `${homeLessons} holds the lessons a human accepted, for every project that works with a model. You cannot change it; the harness writes it when the human accepts or drops a lesson.` };
  // A folder the person closed is closed to every session, for reading too (#272).
  const closed = keptOut({ toolName: event.toolName, input: early }, d.session.keepOut || [], [root, PROJECT_ROOT], homedir());
  if (closed) { log("regulated", { rule: "keep-out", path: closed, ...(typeof early.command === "string" ? { command: early.command.slice(0, 160) } : { tool: event.toolName }) }); return { block: true, reason: keepOutReason(closed) }; }
  if (READ_ONLY && WRITE_TOOLS.has(event.toolName)) return { block: true, reason: "You read and report; you write nothing." };
  // An adapt session reads only from the hosts the person named, and saves nothing it fetched (#50).
  if (FETCH_HOSTS && event.toolName === "bash" && typeof early.command === "string") {
    const no = fetchBlock(early.command, FETCH_HOSTS);
    if (no) { log("regulated", { rule: "fetch-hosts", command: early.command.slice(0, 160) }); return { block: true, reason: no }; }
  }
  // A spawned agent has nobody to interrupt it, so no command of its may run without an end, and none may crawl the whole disk.
  // The person's own pi is held to the same two rules while the factory is at work (#237: planning, a run, autopilot): on
  // autopilot nobody presses Escape, and a search of the whole disk finds nothing the factory's work needs.
  const MAIN_HELD = !SPAWNED && (!!d.factoryActive || !!d.unattended);
  if ((SPAWNED || MAIN_HELD) && event.toolName === "bash" && typeof early.command === "string") {
    const limit = SPAWNED ? CMD_LIMIT_S : MAIN_LIMIT_S;
    const wait = bareWait(early.command);
    if (wait > 30) { log("regulated", { rule: "bare-wait-loop", command: early.command.slice(0, 160) }); return { block: true, reason: `This loop only sleeps (${wait === Infinity ? "for ever" : wait + " s"}) and cannot end early. Run the thing you are waiting for directly, in the foreground${SPAWNED || d.unattended ? `; a command may take up to ${limit} s` : ""}.` }; }
    if (judged(early.command).some((x) => DISK_SCAN.test(x))) { log("regulated", { rule: "disk-scan", command: early.command.slice(0, 160) }); return { block: true, reason: `This searches the whole disk or the home folder, which takes minutes and finds nothing that is yours to use. Search inside the project folder only (for example: find . -name ...).${MAIN_HELD ? " The factory's own files are not reading matter: what a planning stage has to write is in the message that opened the stage, and /factory validate names what is missing." : ""}` }; }
    // On autopilot a command of pi's own session ends too: the longest thing it runs itself is a test suite.
    if ((SPAWNED || d.unattended) && (!(Number(early.timeout) > 0) || Number(early.timeout) > limit)) early.timeout = limit;
    const gone = SPAWNED ? outsideDelete(early.command, root, process.cwd(), tmpdir()) : "";
    if (gone) { log("regulated", { rule: "delete-outside", command: early.command.slice(0, 160) }); return { block: true, reason: `${gone} is outside the project. Delete only inside the project folder or a temp folder.` }; }
  }
  // Tools that are neither pi's nor the factory's (MCP servers, allowed extensions) are logged like shell commands and judged
  // by the plan's tool rules. A session the factory started may reach only the MCP servers the plan gave it.
  if (event.toolName !== "bash" && (SPAWNED || plan)) {
    const no = toolVerdict(event.toolName, early, SPAWNED ? ALLOWED_MCP : null, plan?.rules || [], SEARCH_INSTEAD);
    if ((SPAWNED && outsideTool(event.toolName)) || no) log(no ? "regulated" : "tool-call", { tool: event.toolName, ...(no ? { rule: no.rule } : {}), input: JSON.stringify(early).slice(0, 200) });
    if (no) return { block: true, reason: no.reason };
  }
  // Discovery reads the existing project and writes only under factory/.
  if (planning?.active && planning.stage === "discovery" && !SPAWNED) {
    const why = discoveryBlock(event.toolName, early, rel);
    if (why) { log("blocked", { tool: event.toolName, stage: "discovery", path: early.path ? rel(early.path) : undefined }); return { block: true, reason: why }; }
  }
  // Planning a change writes tests and the plan, never the project's code (#239): a write to a file git tracks is refused
  // when it is asked for. A shell command that changes one is found by the stage's check (planningStrays).
  if (planning?.active && planning.mode === "change" && planning.stage !== "discovery" && !SPAWNED && WRITE_TOOLS.has(event.toolName) && early.path) {
    const r = rel(early.path);
    if (!r.startsWith("..") && !isAbsolute(r) && !r.startsWith("factory/") && d.tracked?.(r)) {
      log("blocked", { tool: event.toolName, stage: planning.stage, path: r });
      return { block: true, reason: `${r} is a file of the project, and planning never changes the project's code. Tests go into new files (listed in factory/tests.json; a file they cannot run without goes under "support"). What has to change in ${r} is a step of the plan: name the file in that step's "files".` };
    }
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
  // On autopilot nobody watches pi's own session, so it is on the allow-list like an agent the harness started (#245):
  // reading inside the project, git to read, and the project's own commands. With a person at the keyboard nothing changes.
  const mainNo = (cmd: string) => {
    if (SPAWNED || !d.unattended) return null;
    const no = notAllowed(cmd, plan, root, undefined, { who: "main", ...(d.ownCommands?.() || {}) });
    if (no) log("regulated", { rule: "not-allowed", who: "main", head: no.head, command: cmd.slice(0, 160) });
    // #253: on a path that plans by a note (fix, light change) the session has to see its new tests fail. The refusal says which commands do that.
    if (no && planning?.active && byNote(projectFlow(root, "change"))) return { ...no, reason: `${no.reason}\nOn this path two commands of the project are yours to run: the \`run\` command of factory/tests.json (write that file first, with your new test listed), and the command under \`## Nearby tests\` of the note. The harness runs both itself when it checks the note.` };
    return no;
  };
  if (!plan) { const no = event.toolName === "bash" && typeof input.command === "string" ? mainNo(input.command) : null; return no ? { block: true, reason: no.reason } : undefined; }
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
    const mine = mainNo(cmd); if (mine) return { block: true, reason: mine.reason };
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
}

/**
 * `/factory why <command>` (#245): how a shell command is judged, for pi's own session or for an agent the harness starts.
 * The verdict is the guard's own (the same call a real tool call gets, with nothing logged); the parts and the rule each
 * one meets come from the allow-list. So a refusal can be understood without reading the code.
 */
export function whyCommand(command: string, d: GuardDeps, role: "main" | "worker"): string {
  const seen: Record<string, unknown>[] = [];
  const deps: GuardDeps = { ...d, session: { ...d.session, spawned: role === "worker" }, log: (_e, data) => { seen.push({ ...data }); } };
  const verdict = toolCallVerdict({ toolName: "bash", input: { command } }, deps);
  const listed = role === "worker" ? !!d.plan : !!d.unattended;
  const who = role === "worker" ? "an agent the harness starts" : d.unattended ? "pi's own session, with autopilot on" : "pi's own session, with a person at the keyboard";
  const ex = explain(command, d.plan, d.root, undefined, role === "main" ? { who: "main", ...(d.ownCommands?.() || {}) } : {});
  const parts = ex.parts ? ex.parts.map((p, i) => `${i + 1}. \`${p.part}\`: ${p.head}, ${p.rule}${p.reason ? " (refused)" : ""}`) : ["The command cannot be read as parts."];
  const rule = String(seen.find((x) => x.rule)?.rule || (verdict ? "a protected file or folder" : "none"));
  return [`factory: \`${command}\`, judged as ${who}`, "Parts:", ...(parts.length ? parts : ["(it runs nothing)"]),
    listed ? "" : role === "worker" ? "The command list does not apply yet: there is no plan here, and an agent is judged by the list of the plan that starts it." : "The command list does not apply to this session: with a person at the keyboard it is held to the plan's rules and the locks, and while the factory works to the rules against a search of the whole disk and a loop that only waits.",
    `Deciding rule: ${rule}`, verdict ? `Result: refused. ${verdict.reason}` : "Result: allowed."].filter(Boolean).join("\n");
}
