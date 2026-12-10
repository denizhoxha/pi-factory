/**
 * Flows: the planning stages of a kind of work, as data (issue #45, part of #43). Pure code, no model calls.
 *
 * A flow is a folder in flows/ with a `flow.json`: its stages in order, and for each one its kind, the prompt it sends,
 * the file it produces and the named checks that must pass before it can be left (`CHECKS` in planning.ts). The engine
 * runs whatever flow a project uses; the rules that every flow must keep are in code, not here.
 *
 * `extends` names a parent flow. A child may change a stage's title, prompt or produces, add stages (before a named stage,
 * or at the end) and add checks to a stage. It cannot remove a stage or a check: what the parent checks, the child checks too.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseRef } from "./bundles.ts";
import type { Mode } from "./brownfield.ts";

const here = dirname(fileURLToPath(import.meta.url));
/** The flows shipped with pi-factory. */
export const FLOWS = join(here, "flows");
/** The four kinds of stage. A flow arranges these; it cannot add a fifth. */
export const KINDS = ["ask", "agent", "command", "human"] as const;
export type StageKind = (typeof KINDS)[number];
/** A command the engine runs (a check, a hook, a command stage): exit 0 passes; a non-zero exit or a timeout refuses. */
export type Command = { run: string; about?: string; timeoutSec?: number };
/** A stage check: a named check of the engine (`CHECKS` in planning.ts), or a project's own command (#47). */
export type StageCheck = string | Command;
export type FlowStage = {
  id: string; title: string; kind: StageKind; prompt: string; produces: string; checks: StageCheck[];
  /** command stages: what runs when the stage starts. */
  run?: string;
  /** Skills (a folder with SKILL.md, or the .md itself): added to an ask stage's prompt, granted to an agent stage's session. */
  skills?: string[];
  /** Hook 10: commands that must pass, after the engine's checks, before the human may leave the stage. */
  beforeAccept?: (string | Command)[];
};
/** A stage as a child flow writes it: only `id` is required; `before` places a new stage in front of a parent's stage. */
export type StagePatch = Partial<FlowStage> & { id: string; before?: string };
/** The events hook 12 may observe. */
export const HOOK_EVENTS = ["approved", "delivered", "stage-blocked", "done"] as const;
export type Hooks = {
  /** Hook 11: commands that must pass before a milestone's delivery commit. */
  beforeCommit?: (string | Command)[];
  /** Hook 12: commands told about an event. They observe: a failure is logged, never fatal. */
  on?: Partial<Record<(typeof HOOK_EVENTS)[number], (string | Command)[]>>;
};
/** When a sign-off is asked (#113), and how each moment reads in a message. */
export const SIGNOFF_WHEN = ["planning", "milestone", "run"] as const;
export const SIGNOFF_AT: Record<(typeof SIGNOFF_WHEN)[number], string> = {
  planning: "before the plan is approved", milestone: "before each milestone's delivery commit", run: "once, before the run is done",
};
/** A free-text input of a sign-off: the reviewer's name, a ticket number. */
export type SignoffField = { id: string; label?: string; required?: boolean };
/**
 * A decision only a person can make (#113): a security review, a product owner's validation. The window asks for it (or
 * `/factory signoff`), and the harness records the answer in factory/signoffs.json. No model, stage or command can give it.
 */
export type Signoff = {
  id: string; title: string; when: (typeof SIGNOFF_WHEN)[number];
  /** Who is asked, in the flow's own words: "security engineer", "product owner". */
  role?: string; fields?: SignoffField[];
  /** `when: "milestone"`: only these milestones. Without it, every milestone. */
  only?: string[];
};
export type Flow = {
  id: string; version: string; title: string; description?: string; extends?: string; stages: FlowStage[];
  /** Decisions a person must give during planning, before a milestone's commit, or before the run is done (#113). */
  signoffs?: Signoff[];
  /** Where packs this flow extends come from, by id: "git:github.com/acme/factory-packs#v1.0.0" (#51). */
  flowSources?: Record<string, string>;
  hooks?: Hooks;
  /** Build pipeline stages every milestone of this flow runs, after the plan's own (#47). The plan cannot drop them. */
  pipeline?: { add: any[] };
  /** Written by resolveFlow: this flow's reference, then its parent's, down to the flow it all extends. */
  chain?: string[];
  /**
   * Written by resolveFlow (#96): what this flow, or one it extends, says that the engine cannot read as it is written: a key
   * it does not know, or a list that is not a list. flowFaults refuses each.
   */
  shape?: string[];
};
type Raw = Omit<Flow, "stages"> & { stages: StagePatch[] };
/** Reads a flow by reference; `compatible` when the reference comes from an `extends` (versionFits). */
export type Loader = (ref: string, compatible?: boolean) => Raw;

/** The flow each planning mode runs. */
export const MODE_FLOWS: Record<Mode, string> = { new: "standard@1.0.0", change: "standard-change@1.0.0" };

/**
 * Whether `have` may stand for `want`. A pin (`compatible` false) is exact. A parent named in `extends` is compatible
 * when it has the same major version and is at least the one named, so a pack keeps receiving pi-factory's minor updates (#51).
 */
export function versionFits(have: string, want: string, compatible = false): boolean {
  if (have === want) return true;
  if (!compatible) return false;
  const [a, b] = [have, want].map((v) => String(v).split(".").map(Number));
  return a.length === 3 && a.every(Number.isInteger) && a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] >= b[2]));
}
/** Reads a flow by reference (`id@version`) from `dir`. Throws when it does not exist or its version does not fit (versionFits). */
export function readFlow(ref: string, dir = FLOWS, compatible = false): Raw {
  const r = parseRef(ref);
  if (!r) throw new Error(`"${ref}" is not a flow reference (id@1.2.3)`);
  const file = join(dir, r.id, "flow.json");
  if (!existsSync(file)) throw new Error(`flow "${r.id}" does not exist`);
  const raw = JSON.parse(readFileSync(file, "utf8"));
  if (!versionFits(raw.version, r.version, compatible)) throw new Error(`flow "${r.id}" is version ${raw.version}, not ${compatible ? `${r.version} or a later ${r.version.split(".")[0]}.x` : r.version}`);
  return raw;
}

/**
 * Every key the engine reads in a flow file (#96). A key that is not here does nothing, so a flow that has one is refused:
 * what a flow says it does must be what runs.
 */
export const FLOW_KEYS = ["id", "version", "title", "description", "extends", "stages", "flowSources", "hooks", "pipeline", "signoffs"] as const;
/** A sign-off (an entry of "signoffs"), and one of its fields. */
export const SIGNOFF_KEYS = ["id", "title", "when", "role", "fields", "only"] as const;
export const SIGNOFF_FIELD_KEYS = ["id", "label", "required"] as const;
/** A planning stage, as a flow or a patch of one writes it. */
export const STAGE_KEYS = ["id", "before", "title", "kind", "prompt", "run", "produces", "checks", "skills", "beforeAccept"] as const;
/** A check or a hook written as an object. */
export const COMMAND_KEYS = ["run", "about", "timeoutSec"] as const;
export const HOOK_KEYS = ["beforeCommit", "on"] as const;
/** A build stage of `pipeline.add` (StageDef in build.ts). */
export const BUILD_STAGE_KEYS = ["id", "title", "kind", "prompt", "run", "skills", "blocking", "only", "needs", "rounds", "fixCycles"] as const;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** The keys of a flow file, as it is written, that the engine does not know: each named with where it is and what is allowed there. */
export function unknownKeys(raw: unknown): string[] {
  const out: string[] = [];
  const see = (v: unknown, allowed: readonly string[], what: string, are: string) => {
    for (const k of isObject(v) ? Object.keys(v) : []) if (!allowed.includes(k)) out.push(`${what} has the key "${k}", which the engine does not know; ${are} ${allowed.join(", ")}`);
  };
  const commands = (v: unknown, what: string) => { for (const c of list(v)) see(c, COMMAND_KEYS, what, "written as an object it has"); };
  const flow = isObject(raw) ? raw : {};
  see(flow, FLOW_KEYS, "the flow", "a flow's keys are");
  for (const st of list(flow.stages).filter(isObject)) {
    const name = `stage "${st.id}"`;
    see(st, STAGE_KEYS, name, "a stage's keys are");
    commands(st.checks, `a check of ${name}`); commands(st.beforeAccept, `a beforeAccept hook of ${name}`);
  }
  see(flow.hooks, HOOK_KEYS, "hooks", "its keys are");
  if (isObject(flow.hooks)) {
    commands(flow.hooks.beforeCommit, "a beforeCommit hook");
    for (const [e, hs] of Object.entries(isObject(flow.hooks.on) ? flow.hooks.on : {})) commands(hs, `a hook on "${e}"`);
  }
  see(flow.pipeline, ["add"], "pipeline", "its only key is");
  for (const st of list(isObject(flow.pipeline) ? flow.pipeline.add : []).filter(isObject)) see(st, BUILD_STAGE_KEYS, `pipeline.add stage "${st.id}"`, "a build stage's keys are");
  for (const so of list(flow.signoffs).filter(isObject)) {
    see(so, SIGNOFF_KEYS, `sign-off "${so.id}"`, "a sign-off's keys are");
    for (const f of list(so.fields)) see(f, SIGNOFF_FIELD_KEYS, `a field of sign-off "${so.id}"`, "a field's keys are");
  }
  return out;
}

const COMMANDS = "commands, each a string or { run, about, timeoutSec }";
/**
 * A flow file with every value left out that should be a list (or an object) and is not, and a fault for each (#96): a
 * draft with `"beforeCommit": { … }` is refused in plain words, instead of failing somewhere inside the engine.
 */
function readable(raw: Raw): { flow: Raw; faults: string[] } {
  const faults: string[] = [];
  const keep = (o: any, where: string, lists: Record<string, string>, objects: Record<string, string> = {}) => {
    const out = { ...o };
    for (const [k, of] of Object.entries(lists)) if (o[k] != null && !Array.isArray(o[k])) { faults.push(`${where}${k} must be a list of ${of}`); delete out[k]; }
    for (const [k, of] of Object.entries(objects)) if (o[k] != null && !isObject(o[k])) { faults.push(`${where}${k} must be an object with ${of}`); delete out[k]; }
    return out;
  };
  const flow = keep(raw, "", { stages: "stages", signoffs: "sign-offs" }, { hooks: "beforeCommit and on", pipeline: "add" });
  const objects = (v: unknown, where: string, what: string) => list(v).filter((x, i) => isObject(x) || (faults.push(`${where}[${i}] must be ${what}: an object with an id`), false));
  flow.stages = objects(flow.stages, "stages", "a stage")
    .map((st: any) => keep(st, `stage "${st.id}": `, { checks: `check names or ${COMMANDS}`, beforeAccept: COMMANDS, skills: "paths" }));
  if (flow.signoffs) flow.signoffs = objects(flow.signoffs, "signoffs", "a sign-off")
    .map((so: any) => keep(so, `sign-off "${so.id}": `, { fields: "fields, each { id, label, required }", only: "milestone ids" }))
    .map((so: any) => (so.fields ? { ...so, fields: objects(so.fields, `sign-off "${so.id}": fields`, "a field") } : so));
  if (flow.hooks) {
    flow.hooks = keep(flow.hooks, "hooks.", { beforeCommit: COMMANDS }, { on: "a list of commands for each event" });
    if (flow.hooks.on) flow.hooks.on = keep(flow.hooks.on, "hooks.on.", Object.fromEntries(Object.keys(flow.hooks.on).map((e) => [e, COMMANDS])));
  }
  if (flow.pipeline) flow.pipeline = keep(flow.pipeline, "pipeline.", { add: "build stages" });
  return { flow, faults };
}
/** Everything in a flow file, as it is written, that the engine cannot read: a list that is not a list, a key it does not know. */
export const writtenFaults = (raw: unknown): string[] => (isObject(raw) ? [...readable(raw as Raw).faults, ...unknownKeys(raw)] : []);

const full = (s: StagePatch): FlowStage => {
  const { before: _, ...rest } = s;
  return { ...rest, title: s.title ?? s.id, kind: s.kind ?? "ask", prompt: s.prompt ?? "", produces: s.produces ?? "", checks: [...(s.checks || [])] };
};
/** Commands may be written as a bare string. */
export const cmd = (c: string | Command): Command => (typeof c === "string" ? { run: c } : c);
const key = (c: StageCheck) => (typeof c === "string" ? c : `run:${c.run}`);
/** `more` appended to `base`, without repeating what `base` already has. */
function addChecks<T extends StageCheck>(base: T[], more: T[] = []): T[] { const out = [...base]; for (const c of more) if (!out.some((x) => key(x) === key(c))) out.push(c); return out; }
/** A child's hooks after its parent's: a child can add hooks, never drop one. */
function addHooks(a: Hooks = {}, b: Hooks = {}): Hooks | undefined {
  const out: Hooks = {};
  const bc = addChecks((a.beforeCommit || []).map(cmd), (b.beforeCommit || []).map(cmd)); if (bc.length) out.beforeCommit = bc;
  const on: Record<string, Command[] | undefined> = {};   // an event the engine does not have is kept, so flowFaults names it
  for (const e of new Set([...Object.keys(a.on || {}), ...Object.keys(b.on || {})])) on[e] = addChecks(((a.on as any)?.[e] || []).map(cmd), ((b.on as any)?.[e] || []).map(cmd));
  if (Object.keys(on).length) out.on = on;
  return Object.keys(out).length ? out : undefined;
}

/** A flow with its `extends` chain applied. Throws on a cycle or a `before` that names no stage. */
export function resolveFlow(written: Raw, load: Loader = (ref, compatible) => readFlow(ref, FLOWS, compatible), seen: string[] = []): Flow {
  const raw = readable(written).flow;
  const me = `${raw.id}@${raw.version}`;
  if (seen.includes(me)) throw new Error(`flow ${[...seen, me].join(" → ")} extends itself`);
  const { stages: patches, ...head } = raw;
  // A flow further down the chain is named, so the fault says which file to change.
  const mine = writtenFaults(written).map((f) => (seen.length ? `in ${me}: ${f}` : f));
  if (!raw.extends) return { ...head, chain: [me], ...(mine.length ? { shape: mine } : {}), stages: patches.map(full) };
  const parent = resolveFlow(load(raw.extends, true), load, [...seen, me]);
  head.chain = [me, ...parent.chain!];
  // A child's sign-offs come after its parent's. It can add one; it cannot drop or rewrite one the parent declares.
  const signoffs = [...(parent.signoffs || [])];
  for (const so of raw.signoffs || []) {
    if (signoffs.some((x) => x.id === so.id)) mine.push(`${seen.length ? `in ${me}: ` : ""}sign-off "${so.id}" is declared by a flow this one extends; a flow can add sign-offs, it cannot change one`);
    else signoffs.push(so);
  }
  if (signoffs.length) head.signoffs = signoffs;
  const shape = [...mine, ...(parent.shape || [])];
  if (shape.length) head.shape = shape;
  const stages = parent.stages.map((s) => ({ ...s, checks: [...s.checks] }));
  const hooks = addHooks(parent.hooks, raw.hooks); const add = [...(parent.pipeline?.add || []), ...(raw.pipeline?.add || [])];
  Object.assign(head, { hooks, pipeline: add.length ? { add } : undefined });
  for (const k of ["hooks", "pipeline"] as const) if (!head[k]) delete head[k];
  for (const p of patches) {
    const old = stages.find((s) => s.id === p.id);
    if (old) {
      Object.assign(old, { title: p.title ?? old.title, kind: p.kind ?? old.kind, prompt: p.prompt ?? old.prompt, produces: p.produces ?? old.produces, checks: addChecks(old.checks, p.checks) });
      if (p.run !== undefined) old.run = p.run;
      if (p.skills) old.skills = addChecks(old.skills || [], p.skills);
      if (p.beforeAccept) old.beforeAccept = addChecks((old.beforeAccept || []).map(cmd), p.beforeAccept.map(cmd));
      continue;
    }
    const at = p.before === undefined ? stages.length : stages.findIndex((s) => s.id === p.before);
    if (at < 0) throw new Error(`stage "${p.id}" goes before "${p.before}", which ${parent.id} does not have`);
    stages.splice(at, 0, full(p));
  }
  return { ...head, stages };
}

/** The resolved flow of a planning mode. */
export const flowFor = (mode: Mode): Flow => resolveFlow(readFlow(MODE_FLOWS[mode]));

/** Where a project's own copies of flows live (packs are copied here, #51): approved and locked with the rest of tools/. */
export const INSTALLED_FLOWS = "tools/flow";
/** The flow a project plans with, resolved when planning starts: locked from then on, and hashed at approval (#46). */
export const RESOLVED = "factory/flow.resolved.json";

/** Every string in a pack's flow with `{pack}` replaced by the pack's folder in the project, tools/flow/<id> (#51). */
export function packPaths<T>(raw: T, id: string): T {
  const dir = `${INSTALLED_FLOWS}/${id}`;
  const walk = (v: any): any => typeof v === "string" ? v.split("{pack}").join(dir) : Array.isArray(v) ? v.map(walk) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v;
  return walk(raw);
}
/**
 * A pack may write a prompt as `{pack}/stages/x.md` (#96): it means `x.md`, which is looked up in the pack's stages/ folder
 * after the project's own factory/stages/, so the project can still replace it.
 */
export function barePrompts<T extends { stages?: any[]; pipeline?: { add?: any[] } }>(raw: T, id: string): T {
  const at = `${INSTALLED_FLOWS}/${id}/stages/`;
  const bare = (st: any) => (st && typeof st.prompt === "string" && st.prompt.startsWith(at) && !st.prompt.slice(at.length).includes("/") ? { ...st, prompt: st.prompt.slice(at.length) } : st);
  return { ...raw, ...(Array.isArray(raw.stages) ? { stages: raw.stages.map(bare) } : {}), ...(Array.isArray(raw.pipeline?.add) ? { pipeline: { ...raw.pipeline, add: raw.pipeline!.add!.map(bare) } } : {}) };
}
/** Reads a flow for a project: its copy in tools/flow/<id>/ when there is one, else the shipped flow. */
export const loaderFor = (root: string): Loader => (ref, compatible = false) => {
  const id = parseRef(ref)?.id;
  return id && existsSync(join(root, INSTALLED_FLOWS, id, "flow.json")) ? barePrompts(packPaths(readFlow(ref, join(root, INSTALLED_FLOWS), compatible), id), id) : readFlow(ref, FLOWS, compatible);
};
/** A flow reference resolved the way a project sees it. Throws as readFlow and resolveFlow do. */
export const resolveFor = (root: string, ref: string): Flow => { const load = loaderFor(root); return resolveFlow(load(ref), load); };

/** A project's own flow (#47): it extends a shipped or installed flow. Only the human writes it; it is locked like factory/stages/. */
export const PROJECT_FLOW = "factory/flow.json";
/** The project's own flow file as a flow, or null when it has none. Throws when it is not JSON. */
export function projectRaw(root: string): Raw | null {
  const f = join(root, PROJECT_FLOW);
  if (!existsSync(f)) return null;
  const raw = JSON.parse(readFileSync(f, "utf8"));
  return { id: "project", version: "1.0.0", title: "This project's flow", stages: [], ...raw };
}
/** The flow planning starts with: the one named, else the project's own flow file, else the mode's shipped flow. */
export function startFlow(root: string, mode: Mode, ref?: string): { ref: string; flow: Flow } {
  if (ref) return { ref, flow: resolveFor(root, ref) };
  const own = projectRaw(root);
  if (own) return { ref: PROJECT_FLOW, flow: resolveFlow(own, loaderFor(root)) };
  return { ref: MODE_FLOWS[mode], flow: resolveFor(root, MODE_FLOWS[mode]) };
}
/** Build pipeline stages with the flow's added stages after the plan's own; a plan stage with the same id gives way to the flow's. */
export function flowPipeline<T extends { id: string }>(stages: T[], flow: Pick<Flow, "pipeline"> | null): T[] {
  const add: T[] = flow?.pipeline?.add || [];
  return [...stages.filter((s) => !add.some((a) => a.id === s.id)), ...add];
}

/** The flow a project plans with: the copy resolved when its planning started, or, before that, its mode's shipped flow. */
export function projectFlow(root: string, mode: Mode): Flow {
  const f = join(root, RESOLVED);
  if (existsSync(f)) { try { return JSON.parse(readFileSync(f, "utf8")); } catch { /* unreadable: the mode's shipped flow, which keeps every check */ } }
  return flowFor(mode);
}

const badCommand = (c: unknown) => { const x = typeof c === "string" ? { run: c } : (c as Command); return !x || typeof x.run !== "string" || !x.run.trim(); };
/** Stages the engine runs itself, whatever their kind says: they need no prompt or command of their own. */
const BUILT_IN = ["testcheck", "approve"];

/**
 * Shape faults of a resolved flow: duplicate ids, unknown kinds and checks, prompt and skill files that do not exist,
 * commands without a command, hooks on events the engine does not have, build stages it cannot run.
 */
export function flowFaults(flow: Flow, checks: string[], promptExists: (file: string) => boolean, skillExists: (path: string) => boolean = () => true): string[] {
  const out: string[] = [...(flow.shape || [])]; const ids = new Set<string>();
  // A prompt is a file name, looked up in the project, then the packs, then pi-factory: a path finds nothing (#96).
  const asPath = (p: string) => (p.includes("/") ? `: write the prompt as the bare file name ${p.split("/").pop()}; it is looked up in factory/stages/, then in the stages/ folder of the flow's packs, then in pi-factory's own` : "");
  for (const s of flow.stages) {
    if (ids.has(s.id)) out.push(`stage "${s.id}" appears twice`);
    ids.add(s.id);
    if (!(KINDS as readonly string[]).includes(s.kind)) out.push(`stage "${s.id}" has kind "${s.kind}"; a stage is ${KINDS.join(", ")}`);
    for (const c of s.checks) {
      if (typeof c === "string") { if (!checks.includes(c)) out.push(`stage "${s.id}" names the check "${c}", which does not exist`); }
      else if (badCommand(c)) out.push(`stage "${s.id}" has a check without a command to run`);
    }
    if (s.prompt && !promptExists(s.prompt)) out.push(`stage "${s.id}" sends the prompt ${s.prompt}, which does not exist${asPath(s.prompt)}`);
    if (!BUILT_IN.includes(s.id)) {
      if (s.kind === "command" && badCommand(s.run || "")) out.push(`stage "${s.id}" is a command stage without a command to run`);
      if (s.kind === "agent" && !s.prompt) out.push(`stage "${s.id}" is an agent stage without a prompt`);
    }
    for (const k of s.skills || []) if (!skillExists(k)) out.push(`stage "${s.id}" uses the skill ${k}, which does not exist`);
    if ((s.beforeAccept || []).some(badCommand)) out.push(`stage "${s.id}" has a beforeAccept hook without a command to run`);
    if (s.id === "approve" && s.beforeAccept?.length) out.push(`stage "approve" cannot have beforeAccept hooks: put them on "plan", or use hooks.on.approved`);
  }
  if ((flow.hooks?.beforeCommit || []).some(badCommand)) out.push("a beforeCommit hook has no command to run");
  for (const [e, hs] of Object.entries(flow.hooks?.on || {})) {
    if (!(HOOK_EVENTS as readonly string[]).includes(e)) out.push(`hooks.on names the event "${e}"; the events are ${HOOK_EVENTS.join(", ")}`);
    else if ((hs || []).some(badCommand)) out.push(`a hook on "${e}" has no command to run`);
  }
  const pids = new Set<string>();
  for (const p of flow.pipeline?.add || []) {
    if (!p?.id || pids.has(p.id)) out.push(`pipeline.add has a stage without an id, or the id "${p?.id}" twice`);
    pids.add(p?.id);
    if (p?.kind === "command" ? badCommand(p.run || "") : p?.kind === "agent" ? !p.prompt || !promptExists(p.prompt) : true)
      out.push(`pipeline.add stage "${p?.id}" needs kind "command" with run, or kind "agent" with a prompt that exists${p?.kind === "agent" && p.prompt ? asPath(String(p.prompt)) : ""}`);
    for (const k of p?.skills || []) if (!skillExists(k)) out.push(`pipeline.add stage "${p.id}" uses the skill ${k}, which does not exist`);
  }
  const sids = new Set<string>(); const name = (v: unknown) => typeof v === "string" && /^[\w-]+$/.test(v);
  for (const so of flow.signoffs || []) {
    const what = `sign-off "${so.id}"`;
    if (!name(so.id) || sids.has(so.id)) out.push(`signoffs has a sign-off without an id (letters, digits, dashes), or the id "${so.id}" twice`);
    sids.add(so.id);
    if (typeof so.title !== "string" || !so.title.trim()) out.push(`${what} needs a title: what the person is asked to sign`);
    if (!(SIGNOFF_WHEN as readonly string[]).includes(so.when)) out.push(`${what} has when "${so.when}"; a sign-off is asked at ${SIGNOFF_WHEN.join(", ")}`);
    const fids = (so.fields || []).map((f) => f.id);
    if (fids.some((id, i) => !name(id) || fids.indexOf(id) !== i)) out.push(`${what} has a field without an id (letters, digits, dashes), or a field id twice`);
    if (so.only && so.when !== "milestone") out.push(`${what} has "only", which names milestones: it fits when "milestone" alone`);
  }
  return out;
}

/**
 * What the engine needs of every flow (#46): each entry is a rule of #43 and the stages and checks that hold it. A flow may
 * add stages and checks around these; it cannot leave one out. `any` lists alternatives: one of them must be complete.
 */
export const CORE_STAGES = ["contract", "tests", "testcheck", "plan", "approve"] as const;
const STAGE_RULE: Record<(typeof CORE_STAGES)[number], { rule: string; why: string }> = {
  contract: { rule: "R2", why: "so there are no numbered requirements to test" },
  tests: { rule: "R2", why: "so no requirement gets a test" },
  testcheck: { rule: "R3", why: "so no test would be tested" },
  plan: { rule: "R1", why: "so nothing says which files are approved and locked" },
  approve: { rule: "R8", why: "so nobody would approve before the build" },
};
const NEEDED: { stage: string; rule: string; any: string[][]; why: string }[] = [
  { stage: "contract", rule: "R2", any: [["requirements-numbered"]], why: "the requirements would not have to be numbered" },
  { stage: "tests", rule: "R2", any: [["tests-cover-requirements"], ["tests-change"]], why: "a requirement could go without a test" },
  { stage: "tests", rule: "R3", any: [["tests-fail-first"], ["tests-change"]], why: "a test could pass before anything is built" },
  { stage: "plan", rule: "R1", any: [["plan-valid"]], why: "a plan could leave files out of what is approved and locked" },
];

/**
 * Why a resolved flow may not run, each fault starting with the rule it would break (R1 … R8), or "shape" for a flow
 * the engine cannot read. Empty: the flow keeps every rule. The checks and prompts it names are checked by flowFaults.
 */
export function validateFlow(flow: Flow, checks: string[], promptExists: (file: string) => boolean, skillExists?: (path: string) => boolean): string[] {
  const out = flowFaults(flow, checks, promptExists, skillExists).map((f) => `shape: ${f}`);
  const ids = flow.stages.map((s) => s.id);
  for (const c of CORE_STAGES) if (!ids.includes(c)) out.push(`${STAGE_RULE[c].rule}: this flow has no "${c}" stage, ${STAGE_RULE[c].why}`);
  const at = CORE_STAGES.map((c) => ids.indexOf(c)).filter((i) => i >= 0);
  if (at.some((i, n) => n > 0 && i < at[n - 1])) out.push(`R8: the stages ${CORE_STAGES.join(", ")} must come in that order`);
  const last = flow.stages.at(-1);
  if (ids.includes("approve") && last?.id !== "approve") out.push(`R8: "approve" must be the last stage, so nothing runs after the human approved`);
  const approve = flow.stages.find((s) => s.id === "approve");
  if (approve && approve.kind !== "human") out.push(`R8: "approve" must be a human stage, not ${approve.kind}: only a person approves`);
  for (const n of NEEDED) {
    const st = flow.stages.find((s) => s.id === n.stage); if (!st) continue;
    if (!n.any.some((set) => set.every((c) => st.checks.includes(c)))) out.push(`${n.rule}: the "${n.stage}" stage needs the check ${n.any.map((x) => x.join(" + ")).join(" or ")}; without it ${n.why}`);
  }
  return out;
}
