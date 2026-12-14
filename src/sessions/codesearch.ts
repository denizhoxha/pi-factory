/**
 * Code search for the factory's sessions (issue #168): Semble as an MCP server that pi starts and stops.
 *
 * At the start of a Run the harness looks for Semble, fetches its two models once into the project and pins them, and checks
 * that the server starts. Workers and fixers then get a stdio MCP server named "factory_semble". pi starts it with the session and
 * stops it when the session ends; nothing the user runs for other tools (a Claude session, their own pi config) is used.
 *
 * Sessions are offline: the server gets the models as local folders and HF_HUB_OFFLINE=1, so it never downloads. The index
 * the models and the unpacked grammars stay in factory/.semble, which the harness owns and git ignores. Code search is a help, never a condition:
 * whatever fails, the run goes on without it and the log says why.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

/** The Semble version the factory runs through uvx. An installed `semble` is used at the version the user installed. */
export const SEMBLE_VERSION = "0.9.0";
/**
 * The server's name: its tools are mcp__factory_semble__search and mcp__factory_semble__find_related. It is not "semble", because
 * pi lets a server of the same name in the user's ~/.pi/agent/mcp.json replace one an extension registers (#174): a user's own
 * Semble would then run in every worker, unpinned and online.
 */
export const SERVER = "factory_semble";
/** A server by this name in factory/mcp.json is the project's own Semble: it replaces the built-in one. */
export const OWN = "semble";
/** A file the session reads (a home-folder AGENTS.md) may name the user's own Semble; in a factory session that is this server (#176). */
export const INSTEAD: Record<string, string> = { [OWN]: SERVER };
/** Where the models, the index and the lock live: harness-owned (treeguard.ts) and git-ignored. */
export const DIR = "factory/.semble";
export const LOCK = `${DIR}/lock.json`;
/** Semble's two models: the dense code model and the sparse one. Their names are Semble's defaults. */
export const MODELS = { SEMBLE_MODEL_NAME: "minishlab/blink-code-16M-int8", SEMBLE_SPARSE_MODEL_NAME: "minishlab/shimmer" } as const;
/** The roles that get code search by default: the sessions that look for code to change. */
export const SEARCH_ROLES = ["worker", "fixer"];

export type RunResult = { code: number | null; out: string };
/** Runs a program (no shell) and gives back its exit code and its output, stdout and stderr together. */
export type Runner = (command: string, args: string[], opts: { env: Record<string, string>; timeoutMs: number }) => Promise<RunResult>;
/** How Semble is started: `args` for a session (offline), `fetchArgs` for the harness's first search (with the network). */
export type Launch = { command: string; args: string[]; fetchArgs: string[]; version: string; via: "semble" | "uvx" };
export type Lock = { version: string; via: string; models: Record<string, { name: string; commit: string; files: Record<string, string> }> };
export type Ready = { server: Record<string, any>; launch: Launch; lock: Lock; fetched: boolean; warning?: string };
export type Outcome = { ok: true; ready: Ready } | { ok: false; why: string; quiet?: boolean };

const tail = (s: string, n = 400) => s.trim().split("\n").slice(-6).join(" | ").slice(-n);

/**
 * Look for Semble: an installed `semble` at the pinned version, else `uvx` with the pinned version. Another version of Semble
 * keeps other models under other names (0.5 has one model, 0.9 has two), so an installed one that is not the pinned version is
 * left alone and named in `installed`. PI_FACTORY_SEMBLE names a program to use as `semble` whatever its version, or "off".
 */
export async function lookFor(run: Runner, env: Record<string, string | undefined>): Promise<{ launch: Launch | null; installed?: string }> {
  const pick = env.PI_FACTORY_SEMBLE || "";
  if (pick === "off") return { launch: null };
  const bare = { env: env as Record<string, string>, timeoutMs: 20_000 };
  const own = await run(pick || "semble", ["--version"], bare);
  const version = own.code === 0 ? own.out.trim().split(/\s+/).pop() || "?" : "";
  if (version && (pick || version === SEMBLE_VERSION)) return { launch: { command: pick || "semble", args: [], fetchArgs: [], version, via: "semble" } };
  if (pick) return { launch: null };
  const installed = version ? { installed: version } : {};
  const uv = await run("uvx", ["--version"], bare);
  if (uv.code !== 0) return { launch: null, ...installed };
  const from = ["--from", `semble[mcp]==${SEMBLE_VERSION}`, "semble"];
  return { launch: { command: "uvx", args: ["--offline", ...from], fetchArgs: from, version: SEMBLE_VERSION, via: "uvx" }, ...installed };
}
/** The way Semble is started, or null when there is none (see `lookFor`). */
export const findSemble = async (run: Runner, env: Record<string, string | undefined>): Promise<Launch | null> => (await lookFor(run, env)).launch;

/** The snapshot folder pip's Hugging Face cache keeps for a model under `hf`, and its commit, or null when it has none. */
export function snapshotOf(hf: string, name: string): { commit: string; dir: string } | null {
  const base = join(hf, "hub", `models--${name.replace("/", "--")}`);
  const ref = join(base, "refs", "main"); if (!existsSync(ref)) return null;
  const commit = readFileSync(ref, "utf8").trim(); const dir = join(base, "snapshots", commit);
  return commit && existsSync(dir) ? { commit, dir } : null;
}

/** sha256 of every file in a folder, by path inside it. The cache's links are followed, so the hash is of the content. */
export function hashDir(dir: string, at = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const n of readdirSync(join(dir, at)).sort()) {
    const rel = at ? `${at}/${n}` : n; const full = join(dir, rel);
    if (statSync(full).isDirectory()) Object.assign(out, hashDir(dir, rel));
    else out[rel] = createHash("sha256").update(readFileSync(full)).digest("hex");
  }
  return out;
}

/** The models as they are on disk now, by environment variable: commit and file hashes, or null when one is missing. */
function onDisk(hf: string): Lock["models"] | null {
  const out: Lock["models"] = {};
  for (const [key, name] of Object.entries(MODELS)) { const s = snapshotOf(hf, name); if (!s) return null; out[key] = { name, commit: s.commit, files: hashDir(s.dir) }; }
  return out;
}

export function readLock(root: string): Lock | null { try { return JSON.parse(readFileSync(join(root, LOCK), "utf8")); } catch { return null; } }

/** The user's own pi MCP config: in PI_CODING_AGENT_DIR when pi is told another folder, else in ~/.pi/agent (as allowlist.ts reads it). */
export const userMcpFile = (home = homedir(), env: Record<string, string | undefined> = process.env) => join(env.PI_CODING_AGENT_DIR || join(home, ".pi", "agent"), "mcp.json");
/** Which of the two names the user-level pi config defines: SERVER would replace the factory's server, OWN only starts beside it. */
export function userServers(home = homedir(), env: Record<string, string | undefined> = process.env): { clash: boolean; own: boolean } {
  let s: any = null; try { s = JSON.parse(readFileSync(userMcpFile(home, env), "utf8"))?.mcpServers; } catch { /* none */ }
  return { clash: !!s?.[SERVER], own: !!s?.[OWN] };
}

/** The stdio server a session gets: the models as local folders, the index in the project, nothing fetched. */
export function serverFor(root: string, launch: Launch, lock: Lock): Record<string, any> {
  const hf = join(root, DIR, "hf");
  const models = Object.fromEntries(Object.entries(lock.models).map(([key, m]) => [key, join(hf, "hub", `models--${m.name.replace("/", "--")}`, "snapshots", m.commit)]));
  return {
    // cwd "." is the session's folder (pi resolves it), so repo "." is the worker's own worktree.
    command: launch.command, args: launch.args, cwd: ".", exposure: "direct",
    description: "Semble: find code in this project by meaning or by name, offline",
    env: { HF_HOME: hf, HF_HUB_OFFLINE: "1", SEMBLE_CACHE_LOCATION: join(root, DIR, "index"), SEMBLE_GRAMMARS_CACHE_DIR: join(root, DIR, "grammars"), ...models },
  };
}

/**
 * Make code search ready for a run: find Semble, fetch and pin its models (only when they are missing), and check that the
 * server starts. Never throws; an outcome that is not ok says why, `quiet` when nothing is wrong (the plan turned it off).
 */
export async function prepare(root: string, run: Runner, opts: { plan: any; projectServers: Record<string, any> | null; env: Record<string, string | undefined>; home?: string; /** The environment pi itself runs in (PI_CODING_AGENT_DIR); default: this process's. */ userEnv?: Record<string, string | undefined> }): Promise<Outcome> {
  if (opts.plan?.codeSearch === false) return { ok: false, why: 'the plan turns code search off ("codeSearch": false)', quiet: true };
  const mine = [OWN, SERVER].find((n) => opts.projectServers?.[n]);
  if (mine) return { ok: false, why: `factory/mcp.json defines its own "${mine}" server: the plan's capabilities decide who gets it`, quiet: true };
  const found = await lookFor(run, opts.env); const launch = found.launch;
  if (!launch && found.installed) return { ok: false, why: `the installed Semble is ${found.installed} and the factory needs ${SEMBLE_VERSION} (another version keeps other models), and uvx is not on the PATH to run ${SEMBLE_VERSION} beside it (uv tool install 'semble[mcp]==${SEMBLE_VERSION}')` };
  if (!launch) return { ok: false, why: `Semble is not installed: neither semble nor uvx is on the PATH (uv tool install 'semble[mcp]==${SEMBLE_VERSION}')` };
  const hf = join(root, DIR, "hf"); mkdirSync(join(root, DIR, "index"), { recursive: true });
  // Semble unpacks its tree-sitter grammars into ~/.cache unless told otherwise: they go into the project too.
  const base = { ...opts.env, HF_HOME: hf, SEMBLE_GRAMMARS_CACHE_DIR: join(root, DIR, "grammars") } as Record<string, string>;
  const lock = readLock(root); let models = onDisk(hf); let fetched = false;
  const same = (a: Lock["models"] | null, b: Lock["models"] | undefined) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b);
  if (!lock || !same(models, lock.models)) {
    // One search in a throwaway folder brings both models into the project's cache. Only the harness has the network for it.
    const tmp = mkdtempSync(join(tmpdir(), "pf-semble-"));
    try {
      writeFileSync(join(tmp, "start.py"), "def start():\n    return 1\n");
      const r = await run(launch.command, [...launch.fetchArgs, "search", "start", tmp, "-k", "1"], { env: { ...base, SEMBLE_CACHE_LOCATION: join(tmp, ".index") }, timeoutMs: 300_000 });
      if (r.code !== 0) return { ok: false, why: `could not fetch Semble's models (the first run needs the network): ${tail(r.out)}` };
    } finally { rmSync(tmp, { recursive: true, force: true }); }
    models = onDisk(hf); fetched = true;
    if (!models) return { ok: false, why: `Semble ran, but its models are not in ${DIR}/hf${launch.version !== SEMBLE_VERSION ? ` (it is Semble ${launch.version}; the factory looks for the models of ${SEMBLE_VERSION}: ${Object.values(MODELS).join(", ")})` : ""}` };
    if (lock && !same(models, lock.models)) {
      const changed = Object.keys(models).filter((k) => JSON.stringify(models![k]) !== JSON.stringify(lock.models[k])).map((k) => `${models![k].name} (${lock.models[k]?.commit.slice(0, 10) || "none"} -> ${models![k].commit.slice(0, 10)})`);
      return { ok: false, why: `Semble's model changed against ${LOCK}: ${changed.join(", ")}. Delete ${LOCK} to accept it` };
    }
  }
  const pinned: Lock = { version: launch.version, via: launch.via, models: models! };
  if (!lock || JSON.stringify(lock) !== JSON.stringify(pinned)) writeFileSync(join(root, LOCK), JSON.stringify(pinned, null, 1) + "\n");
  // The server must really start, offline, from these models: an installed semble without its mcp extra does not.
  const server = serverFor(root, launch, pinned);
  const probe = await run(server.command, server.args, { env: { ...opts.env, ...server.env } as Record<string, string>, timeoutMs: 60_000 });
  if (probe.code !== 0) return { ok: false, why: `the Semble MCP server did not start: ${tail(probe.out) || `exit ${probe.code}`}` };
  // The file pi itself reads (#205): with PI_CODING_AGENT_DIR set, ~/.pi/agent/mcp.json is not it.
  const user = userServers(opts.home, opts.userEnv); const file = userMcpFile(opts.home, opts.userEnv).replace(opts.home || homedir(), "~");
  const warning = user.clash ? `${file} defines a "${SERVER}" server; pi lets it replace the factory's in every session`
    : user.own ? `${file} defines a "${OWN}" server; it also starts in the factory's sessions, with its tools switched off (they get "${SERVER}")` : undefined;
  return { ok: true, ready: { server, launch, lock: pinned, fetched, ...(warning ? { warning } : {}) } };
}

/** Whether a session of this role gets the built-in server on top of what the plan's capabilities give it. */
export const getsSearch = (ready: Ready | null, role: string) => !!ready && SEARCH_ROLES.includes(role);

/** The line a worker's or fixer's task gets, so it knows the tools and what to pass as `repo` (its own folder). */
export const searchLine = (ready: Ready | null, role: string) => !getsSearch(ready, role) ? "" :
  `\nCode search: the ${SERVER} MCP tools mcp__${SERVER}__search (find code by what it does or by name) and mcp__${SERVER}__find_related (code like a place you found). Pass repo: ".". Search before you read files one by one. Where AGENTS.md or another file names the ${OWN} MCP server (mcp__${OWN}__search, mcp__${OWN}__find_related), it means these tools here.`;

/**
 * The line the main session gets when it plans a change to an existing project (the session that reads the request and decides
 * what to change): the same server, and what to use it for before it writes anything down.
 */
export const planningLine = (ready: Ready | null) => !ready ? "" :
  `\n\nCode search: you have the ${SERVER} MCP tools mcp__${SERVER}__search (find code by what it does or by name) and mcp__${SERVER}__find_related (code like a place you found, by file_path and line). Pass repo: ".". Before you decide what to change: search for where the behaviour lives, then call find_related on the place you want to change. Code like it elsewhere (a sibling class, a second copy, an override) may need the same change: say for each such place whether it does. Where AGENTS.md or another file names the ${OWN} MCP server (mcp__${OWN}__search), these are the tools it means here.`;
