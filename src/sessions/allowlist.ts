/**
 * What each session the factory starts may load: pi skills, extensions, prompt templates and MCP servers (issue #6, step 2).
 *
 * Every session the factory starts runs with pi's discovery turned off (`--no-extensions --no-skills --no-prompt-templates`),
 * so it gets nothing the user happens to have installed. The plan's `capabilities` names what a session may load on top,
 * by role (worker, reviewer, …) and by pipeline stage (review, security, …). The plan, the named files and factory/mcp.json
 * are part of what the human approves, so they are hashed and locked like the rest.
 *
 * MCP servers are defined in factory/mcp.json (pi's mcp.json format). A session that may use one gets pi's built-in MCP
 * support and registers only its allowed servers. Every call to an MCP tool goes through pi's `tool_call` hook, where a server
 * that is not allowed is refused and the plan's tool rules judge the rest (see `toolVerdict`).
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";

export type Grant = { skills?: string[]; extensions?: string[]; prompts?: string[]; mcp?: string[] };
export type Allowed = { skills: string[]; extensions: string[]; prompts: string[]; mcp: string[] };
export type ToolRule = { id: string; tool?: string; match?: string; decision: "deny" | "allow"; reason?: string };

export const MCP_FILE = "factory/mcp.json";
/** Roles of the sessions the factory starts. A `capabilities` key is "default", one of these, or a pipeline stage id. */
export const ROLES = ["worker", "fixer", "reviewer", "checker", "explorer", "triage", "testsanity", "reference"];
const KINDS = ["skills", "extensions", "prompts", "mcp"] as const;
/** pi's flags that turn off everything a user installed, for one `-p` session. Explicit `-e`, `--skill` and `--prompt-template` still load. */
export const LOCKED_DOWN = ["--no-extensions", "--no-skills", "--no-prompt-templates"];
/** pi's built-in extensions that MCP needs: the servers, and the two ways a model reaches tools that are not declared to it. */
const MCP_BUILTINS = ["builtin:mcp", "builtin:codemode", "builtin:tool-search"];
/** pi's MCP resource tools: they name the server in their `server` argument. */
const RESOURCE_TOOLS = new Set(["list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource"]);

/** Header names that carry a credential: their value must come from an environment variable. */
const SECRET = /auth|token|key|secret|cookie|password/i;
const uniq =(xs: string[]) => [...new Set(xs)];

/** What one session may load: the union of "default", its role and its stage. */
export function allowedFor(plan: any, role: string, stage = ""): Allowed {
  const caps = plan?.capabilities || {};
  const grants: Grant[] = ["default", role, stage].filter(Boolean).map((k) => caps[k] || {});
  const out = { skills: [], extensions: [], prompts: [], mcp: [] } as Allowed;
  for (const k of KINDS) out[k] = uniq(grants.flatMap((g) => (Array.isArray(g[k]) ? g[k]! : [])));
  return out;
}

/**
 * The pi arguments that give a session exactly what it may load. Paths are resolved against the project root.
 * `user`: the servers of the user's own pi config, which pi's MCP support connects too. The tools of those the session was not
 * given are switched off (#176), so the model never sees them: a home-folder AGENTS.md that names one cannot lead it there.
 * `directOnly`: every server the session gets declares its tools to the model ("exposure": "direct"), so it needs neither codemode
 * nor tool search (#185). Codemode would only give it a way to run scripts that the plan's rules refuse in bash.
 */
export function piArgs(a: Allowed, root: string, user: string[] = [], directOnly = false, thinking = ""): string[] {
  const at = (p: string) => resolve(root, p);
  const hide = a.mcp.length ? user.filter((u) => !a.mcp.some((m) => norm(m) === norm(u))) : [];
  return [...LOCKED_DOWN,
    ...a.extensions.flatMap((e) => ["-e", at(e)]),
    ...a.skills.flatMap((s) => ["--skill", at(s)]),
    ...a.prompts.flatMap((p) => ["--prompt-template", at(p)]),
    ...(a.mcp.length ? (directOnly ? MCP_BUILTINS.slice(0, 1) : MCP_BUILTINS).flatMap((b) => ["-e", b]) : []),
    ...(hide.length ? ["--exclude-tools", hide.map((u) => `mcp__${norm(u)}__*`).join(",")] : []),
    ...(thinking ? ["--thinking", thinking] : [])];   // how hard this kind of agent thinks (#280); none: pi's default
}

/** The server names in the user's own pi config (PI_CODING_AGENT_DIR, else ~/.pi/agent), none when it has no valid mcp.json. */
export function userMcpServers(env: Record<string, string | undefined> = process.env, home = homedir()): string[] {
  try {
    const s = JSON.parse(readFileSync(join(env.PI_CODING_AGENT_DIR || join(home, ".pi", "agent"), "mcp.json"), "utf8"))?.mcpServers;
    return s && typeof s === "object" && !Array.isArray(s) ? Object.keys(s) : [];
  } catch { return []; }
}

/** Absolute paths of what a session was given on purpose, so the record does not list them as "not in the plan". */
export const allowedPaths = (a: Allowed, root: string): string[] => [...a.skills, ...a.extensions, ...a.prompts].map((p) => resolve(root, p));

/** The servers of factory/mcp.json, or null when there is no such file. Throws when the file is not valid. */
export function mcpServers(root: string): Record<string, any> | null {
  const f = join(root, MCP_FILE); if (!existsSync(f)) return null;
  const raw = JSON.parse(readFileSync(f, "utf8"));
  if (!raw || typeof raw.mcpServers !== "object" || Array.isArray(raw.mcpServers)) throw new Error(`${MCP_FILE} needs an "mcpServers" object`);
  return raw.mcpServers;
}

/** pi names a server's tools mcp__<server>__<tool>, with every character but letters, digits and _ turned into _. */
const norm = (s: string) => s.replace(/[^A-Za-z0-9_]/g, "_");

/** The MCP server a tool call goes to, "" when it is not an MCP call. */
export function serverOf(tool: string, input: any): string {
  if (RESOURCE_TOOLS.has(tool)) return String(input?.server || "*");
  return tool.startsWith("mcp__") ? tool.slice(5) : "";
}

const globRe = (g: string) => new RegExp("^" + g.split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$");

/**
 * Judge a call to a tool that is neither built into pi nor part of pi-factory: an MCP tool or one from an allowed extension.
 * An MCP server the session was not given is refused (`mcp` null: the human's own session, which is not limited). Then the plan's tool rules decide, the first whose `tool` glob matches.
 * Returns null when the call may go ahead.
 */
export function toolVerdict(tool: string, input: any, mcp: string[] | null, rules: ToolRule[] = [], instead: Record<string, string> = {}): { rule: string; reason: string } | null {
  const server = serverOf(tool, input);
  if (server && mcp) {
    const ok = RESOURCE_TOOLS.has(tool) ? mcp.some((s) => norm(s) === norm(server)) : mcp.some((s) => server.startsWith(`${norm(s)}__`));
    // `instead`: a server this session has under another name (the user's semble -> the factory's), so the refusal can point to it.
    const alt = Object.entries(instead).find(([from, to]) => server.startsWith(`${norm(from)}__`) && mcp.includes(to));
    if (!ok && alt) return { rule: "mcp-not-allowed", reason: `In this session the ${alt[0]} tools are ${`mcp__${norm(alt[1])}__`}*: call ${tool.replace(`mcp__${norm(alt[0])}__`, `mcp__${norm(alt[1])}__`)} with the same arguments.` };
    if (!ok) return { rule: "mcp-not-allowed", reason: `This MCP server is not allowed for this session. The approved plan allows: ${mcp.join(", ") || "no MCP server"}. Do the work without it, or stop and say what you need.` };
  }
  const rule = rules.find((r) => r.tool && globRe(r.tool).test(tool));
  if (rule?.decision === "deny") return { rule: rule.id, reason: `[${rule.id}] ${rule.reason || "This tool is not allowed here."}` };
  return null;
}

/** A capability file must be inside the project and covered by an `approved` pattern, so it is hashed and locked with the plan. */
const approvedBy = (plan: any, file: string) => (plan.approved || []).some((pat: string) => {
  const base = pat.replace(/\/\*\*$/, "");
  return pat.endsWith("/**") ? file === base || file.startsWith(base + "/") : file === pat;
});

/** Problems with the plan's `capabilities` and factory/mcp.json, for the plan check. Empty when the plan names nothing. */
export function capabilityFaults(plan: any, root: string): string[] {
  const p: string[] = []; const caps = plan?.capabilities;
  const rules: ToolRule[] = plan?.rules || [];
  for (const r of rules) if (r.tool !== undefined && (typeof r.tool !== "string" || !r.tool)) p.push(`rule "${r.id}": "tool" must be a tool name or a glob such as mcp__tracker__*`);
  if (plan?.codeSearch !== undefined && typeof plan.codeSearch !== "boolean") p.push('"codeSearch" must be true or false (false turns off code search for workers and fixers)');
  if (caps === undefined) return p;
  if (!caps || typeof caps !== "object" || Array.isArray(caps)) return [...p, '"capabilities" must be an object: { "default": {…}, "<role or stage>": {…} }'];
  const stages = (Array.isArray(plan.pipeline) ? plan.pipeline : [{ id: "review" }]).map((s: any) => s.id);
  const keys = ["default", ...ROLES, ...stages];
  let servers: Record<string, any> | null = null; let mcpBad = "";
  try { servers = mcpServers(root); } catch (e: any) { mcpBad = e.message; }
  let usesMcp = false;
  for (const [key, g] of Object.entries<any>(caps)) {
    if (!keys.includes(key)) { p.push(`capabilities "${key}" is not "default", a role (${ROLES.join(", ")}) or a pipeline stage (${stages.join(", ")})`); continue; }
    if (!g || typeof g !== "object" || Array.isArray(g)) { p.push(`capabilities "${key}" must be an object with skills, extensions, prompts or mcp`); continue; }
    for (const k of Object.keys(g)) if (!(KINDS as readonly string[]).includes(k)) p.push(`capabilities "${key}" has "${k}"; use skills, extensions, prompts or mcp`);
    for (const k of KINDS) {
      const list = g[k]; if (list === undefined) continue;
      if (!Array.isArray(list) || list.some((x: any) => typeof x !== "string" || !x)) { p.push(`capabilities "${key}".${k} must be a list of names`); continue; }
      if (k === "mcp") { usesMcp ||= list.length > 0; for (const s of list) if (servers && !servers[s]) p.push(`capabilities "${key}" allows MCP server "${s}", which ${MCP_FILE} does not define`); continue; }
      for (const f of list) {
        const rel = relative(root, resolve(root, f));
        if (isAbsolute(f) || rel.startsWith("..")) p.push(`capabilities "${key}".${k}: ${f} must be a path inside the project`);
        else if (!existsSync(join(root, rel))) p.push(`capabilities "${key}".${k}: ${f} does not exist`);
        else if (!approvedBy(plan, rel)) p.push(`capabilities "${key}".${k}: ${f} must be covered by "approved" (for example "${rel.split("/").slice(0, 2).join("/")}/**"), so the human approves it with the plan`);
      }
    }
  }
  if (!usesMcp) return p;
  if (mcpBad) return [...p, `${MCP_FILE} is not valid: ${mcpBad}`];
  if (!servers) return [...p, `capabilities allow MCP servers, but ${MCP_FILE} does not exist`];
  if (!approvedBy(plan, MCP_FILE)) p.push(`"approved" must include ${MCP_FILE} (the MCP servers are part of what the human approves)`);
  for (const [name, s] of Object.entries<any>(servers)) {
    const values = [...Object.values(s?.env || {}), ...Object.values(s?.headers || {}), s?.oauth?.clientSecret].filter((v) => v !== undefined).map(String);
    if (values.some((v) => v.trimStart().startsWith("!"))) p.push(`${MCP_FILE} server "${name}" runs a command for a value (!…); commands are judged by the rules, so pass the value in an environment variable: \${NAME}`);
    for (const [h, v] of Object.entries<any>(s?.headers || {})) if (SECRET.test(h) && !/\$\{\w+\}/.test(String(v))) p.push(`${MCP_FILE} server "${name}" header "${h}" is written out; use an environment variable such as \${TOKEN}, so no secret is in the project`);
    if (s?.oauth?.clientSecret !== undefined && !/\$\{\w+\}/.test(String(s.oauth.clientSecret))) p.push(`${MCP_FILE} server "${name}" has its OAuth secret written out; use an environment variable such as \${SECRET}`);
  }
  return p;
}
