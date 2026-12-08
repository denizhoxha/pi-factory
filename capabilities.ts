/**
 * What a session the factory started actually had loaded: tools, skills, prompt templates, extensions and context files.
 * Recorded only (issue #6, step 1). Nothing here turns anything on or off.
 *
 * A worker is started as `pi -p -e <pi-factory>` with no flag that turns off discovery, so it also loads every package,
 * extension, skill and prompt template the user installed in pi. This makes that visible per session.
 */
import { dirname } from "node:path";

/** One loaded item and where it came from: "builtin", "pi-factory", or the package or file pi says it came from. */
export type Item = { name: string; from: string };
export type Loaded = {
  tools: Item[]; skills: Item[]; prompts: Item[];
  /** Extensions seen through the tools or commands they register. An extension that only listens to events cannot be seen. */
  extensions: string[];
  contextFiles: string[];
  /** Everything that is neither built into pi nor part of pi-factory: what the approved plan does not mention. */
  extra: string[];
};

const FACTORY = "pi-factory";
type Source = { path?: string; source?: string } | undefined;

/** Where an item came from, named for a person: builtin, pi-factory, or the package or file pi reports. */
export function origin(info: Source, self: string): string {
  if (!info) return "unknown";
  if (info.source === "builtin" || String(info.path || "").startsWith("<builtin:")) return "builtin";
  const p = String(info.path || "");
  if (p && (p === self || dirname(p) === dirname(self))) return FACTORY;
  return String(info.source || p || "unknown");
}

/**
 * Take stock of what this pi process has loaded. `pi` is the extension API, `options` the `systemPromptOptions`
 * of a `before_agent_start` event (the skills and context files pi put into the system prompt), `self` this file's path.
 */
export function inventory(pi: any, options: any, self: string): Loaded {
  const rawTools: any[] = pi.getAllTools?.() || [];
  const tools: Item[] = rawTools.map((t) => ({ name: String(t.name), from: origin(t.sourceInfo, self) }));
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
  return { tools, skills, prompts, extensions, contextFiles, extra: extra({ tools, skills, prompts, extensions }) };
}

/** What a session had beyond pi's built-ins and pi-factory, one line each, e.g. "tool fake_tool (npm:foo)". */
export function extra(l: Pick<Loaded, "tools" | "skills" | "prompts" | "extensions">): string[] {
  const out: string[] = [];
  for (const [kind, list] of [["tool", l.tools], ["skill", l.skills], ["prompt", l.prompts]] as const)
    for (const it of list) if (it.from !== "builtin" && it.from !== FACTORY) out.push(`${kind} ${it.name} (${it.from})`);
  for (const e of l.extensions) if (e !== FACTORY && !out.some((o) => o.endsWith(`(${e})`))) out.push(`extension ${e}`);
  return out;
}
