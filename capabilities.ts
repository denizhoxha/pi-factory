/**
 * What a session the factory started actually had loaded: tools, skills, prompt templates, extensions and context files.
 * Recorded here (issue #6, step 1); what a session may load is decided in allowlist.ts (step 2).
 *
 * A worker is started with pi's discovery turned off, so it should hold only pi's built-ins, pi-factory and what the plan
 * allows it. This shows per session what it really had, and lists anything else as "not in the plan".
 */
import { dirname } from "node:path";

/** One loaded item and where it came from: "builtin", "pi-factory", or the package or file pi says it came from. */
export type Item = { name: string; from: string };
export type Loaded = {
  tools: Item[]; skills: Item[]; prompts: Item[];
  /** Extensions seen through the tools or commands they register. An extension that only listens to events cannot be seen. */
  extensions: string[];
  contextFiles: string[];
  /** How many characters each context file put into the system prompt, in the order of `contextFiles` (#141). */
  contextChars?: number[];
  /** Everything that is neither built into pi, nor part of pi-factory, nor allowed by the approved plan. */
  extra: string[];
  /**
   * The MCP servers the harness registered in this session (#184). Their tools may not show among `tools`: a server reached
   * through codemode or tool search lists only those two.
   */
  mcpServers?: string[];
  /** The arguments the harness started this pi with, without the prompt (#184): pi's own arguments cannot be read from ps. */
  args?: string[];
};

const FACTORY = "pi-factory";
type Source = { path?: string; source?: string } | undefined;
/** What the plan gave a session on purpose: MCP servers by name, skills, extensions and prompt templates by absolute path. */
export type Given = { mcp?: string[]; paths?: string[]; args?: string[] };

/** Where an item came from, named for a person: builtin, pi-factory, or the package or file pi reports. */
export function origin(info: Source, self: string): string {
  if (!info) return "unknown";
  if (info.source === "builtin" || String(info.path || "").startsWith("<builtin:")) return "builtin";
  const p = String(info.path || "");
  if (p && (p === self || dirname(p) === dirname(self))) return FACTORY;
  // pi says "local" for what was named on the command line (-e, --skill); the path says more.
  return String((info.source === "local" && p) || info.source || p || "unknown");
}

/**
 * Take stock of what this pi process has loaded. `pi` is the extension API, `options` the `systemPromptOptions`
 * of a `before_agent_start` event (the skills and context files pi put into the system prompt), `self` this file's path.
 */
export function inventory(pi: any, options: any, self: string, given: Given = {}, mcpServers: string[] = []): Loaded {
  const rawTools: any[] = pi.getAllTools?.() || [];
  // An MCP tool is named mcp__<server>__<tool> and comes from pi's built-in MCP support; it is named by its server.
  const tools: Item[] = rawTools.map((t) => ({ name: String(t.name), from: String(t.name).startsWith("mcp__") ? `mcp:${String(t.name).slice(5).split("__")[0]}` : origin(t.sourceInfo, self) }));
  const commands: any[] = pi.getCommands?.() || [];
  const skillPaths = new Map<string, string>();
  for (const c of commands) if (c.source === "skill") skillPaths.set(String(c.name).replace(/^skill:/, ""), origin(c.sourceInfo, self));
  const skills: Item[] = (options?.skills || []).map((s: any) => ({ name: String(s.name), from: skillPaths.get(String(s.name)) || origin({ path: s.filePath, source: s.source }, self) }));
  for (const [name, from] of skillPaths) if (!skills.some((s) => s.name === name)) skills.push({ name, from });
  const prompts: Item[] = commands.filter((c) => c.source === "prompt").map((c) => ({ name: String(c.name), from: origin(c.sourceInfo, self) }));
  // An extension is named by the file pi loaded it from, or "pi-factory" for this one.
  const extensions = [...new Set([...rawTools, ...commands.filter((c) => c.source === "extension")]
    .map((x) => [origin(x.sourceInfo, self), String(x.sourceInfo?.path || "")])
    .filter(([from]) => from !== "builtin").map(([from, path]) => (from === FACTORY ? FACTORY : path || from)))].sort();
  const contextFiles = (options?.contextFiles || []).map((c: any) => String(c.path));
  const contextChars = (options?.contextFiles || []).map((c: any) => String(c.content ?? "").length);
  return { tools, skills, prompts, extensions, contextFiles, contextChars, extra: extra({ tools, skills, prompts, extensions }, given), mcpServers, args: given.args || [] };
}

/** What a session had beyond pi's built-ins, pi-factory and what the plan gave it, one line each, e.g. "tool fake_tool (npm:foo)". */
export function extra(l: Pick<Loaded, "tools" | "skills" | "prompts" | "extensions">, given: Given = {}): string[] {
  const norm = (s: string) => s.replace(/[^A-Za-z0-9_]/g, "_");
  const ok = (from: string) => from === "builtin" || from === FACTORY
    || (given.paths || []).some((p) => from === p || from.startsWith(p.replace(/\/$/, "") + "/"))
    || (from.startsWith("mcp:") && (given.mcp || []).some((s) => norm(s) === from.slice(4)));
  const out: string[] = [];
  for (const [kind, list] of [["tool", l.tools], ["skill", l.skills], ["prompt", l.prompts]] as const)
    for (const it of list) if (!ok(it.from)) out.push(`${kind} ${it.name} (${it.from})`);
  for (const e of l.extensions) if (!ok(e) && !out.some((o) => o.endsWith(`(${e})`))) out.push(`extension ${e}`);
  return out;
}
