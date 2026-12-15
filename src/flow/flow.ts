/**
 * Flows: the planning stages of a kind of work, as data (issue #45, part of #43). Pure code, no model calls.
 *
 * A flow is a folder in flows/ with a `flow.json`: its stages in order, and for each one its kind, the prompt it sends,
 * the file it produces and the named checks that must pass before it can be left (`CHECKS` in planning.ts). The engine
 * runs whatever flow a project uses; the rules that every flow must keep are in code, not here.
 *
 * `extends` names a parent flow. A child may change a stage's title, prompt or produces, add stages (before a named stage,
 * or at the end) and add checks to a stage. It cannot remove a check or a stage that holds a rule (`CORE_STAGES`): what the
 * parent checks, the child checks too. A stage that holds no rule, such as the interview, it may leave out with
 * `{ "id": "interview", "remove": true }` (#111).
 *
 * Every path is a flow (#269). The fix and the light path are flows with a `profile`: it says which stages and checks the
 * flow must keep (`PROFILE`), who may come onto the path (`entry`), its numbers (`limits`) and which path a task goes up
 * to when it turns out to be more than this one (`exits`). A flow without a profile is a full path.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "../core/paths.ts";
import { parseRef } from "../project/bundles.ts";
import type { Mode } from "../project/brownfield.ts";
import { KINDS as REQUEST_KINDS, REQUIRES, takes, unmet, type Folder } from "../sessions/decide.ts";

const here = ROOT;   // the package root: the shipped folders are there, not next to this file (#211)
/** The flows shipped with pi-factory. */
export const FLOWS = join(here, "flows");
/**
 * The five kinds of stage. A flow arranges these; it cannot add a sixth. An `engine` stage is work code does itself, by a
 * named action (`ACTIONS`): it runs with the checks of the stage before it, and nobody accepts it on its own (#269).
 */
export const KINDS = ["ask", "agent", "command", "engine", "human"] as const;
/** What an engine stage can do. `note-plan`: the plan of a fix or a light change, written from the note and factory/tests.json. */
export const ACTIONS = ["note-plan"] as const;
export type StageKind = (typeof KINDS)[number];
/** A command the engine runs (a check, a hook, a command stage): exit 0 passes; a non-zero exit or a timeout refuses. */
export type Command = { run: string; about?: string; timeoutSec?: number };
/** A stage check: a named check of the engine (`CHECKS` in planning.ts), or a project's own command (#47). */
export type StageCheck = string | Command;
export type FlowStage = {
  id: string; title: string; kind: StageKind; prompt: string; produces: string; checks: StageCheck[];
  /** command stages: what runs when the stage starts. */
  run?: string;
  /** engine stages: the action of the engine (`ACTIONS`). */
  action?: string;
  /** Skills (a folder with SKILL.md, or the .md itself): added to an ask stage's prompt, granted to an agent stage's session. */
  skills?: string[];
  /** Hook 10: commands that must pass, after the engine's checks, before the human may leave the stage. */
  beforeAccept?: (string | Command)[];
};
/**
 * A stage as a child flow writes it: only `id` is required; `before` places a new stage in front of a parent's stage;
 * `remove: true` leaves a parent's stage out (#111), which validateFlow allows only for a stage that holds no rule.
 */
export type StagePatch = Partial<FlowStage> & { id: string; before?: string; remove?: boolean };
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
/** The kinds of path, from the smallest to the biggest: a task that is more than its path only goes up. */
export const PROFILES = ["fix", "light", "full"] as const;
export type Profile = (typeof PROFILES)[number];
/**
 * Who may come onto a path. `requires` names what the folder must be for triage to send a task here, each tested by code
 * (`REQUIRES` and `routed` in decide.ts): product code is here; the project has tests of its own; the factory built the
 * product. A person can still name any path. `kinds`: the kinds of request it takes. `about`: the line triage is shown.
 */
export type Entry = { kinds?: string[]; requires?: string[]; about?: string };
export type Budget = { minutes?: number; turns?: number; tokens?: number; maxOverruns?: number };
/**
 * The numbers of a path. Checks, prompts (`{limits.files}`) and the plan code writes read them here, and nowhere else.
 * A flow that extends another may make each stricter, never looser (`looser`).
 */
export type Limits = { files?: number; noteLines?: number; /** New tests a note may list (a fix: exactly one). */ tests?: number; assertTests?: number; attempts?: number; checker?: boolean; runTokens?: number; budget?: Budget };
export type Flow = {
  id: string; version: string; title: string; description?: string; extends?: string; stages: FlowStage[];
  /** The kind of path (#269). Without it: a full path. */
  profile?: Profile;
  /** The planning mode the path runs in. Without it, the project's own. */
  mode?: Mode;
  entry?: Entry; limits?: Limits;
  /** The path a task goes up to when it is more than this one: a bigger profile. Which flow that is, the project decides as for any start. */
  exits?: { bigger?: Profile };
  /** Written by `onProject`: the flow the project was planned with, when this one is a shorter path taken in it (#95). */
  under?: Flow;
  /** Decisions a person must give during planning, before a milestone's commit, or before the run is done (#113). */
  signoffs?: Signoff[];
  /** Where packs this flow extends come from, by id: "git:github.com/acme/factory-packs#v1.0.0" (#51). */
  flowSources?: Record<string, string>;
  hooks?: Hooks;
  /** Build pipeline stages every milestone of this flow runs, after the plan's own (#47). The plan cannot drop them. */
  pipeline?: { add: any[] };
  /** Written by resolveFlow: this flow's reference, then its parent's, down to the flow it all extends. */
  chain?: string[];
  /** Written by resolveFlow (#111): the ids of the stages this flow, or one it extends, removed from its parent. */
  removed?: string[];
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
export const FLOW_KEYS = ["id", "version", "title", "description", "extends", "profile", "mode", "entry", "limits", "exits", "stages", "flowSources", "hooks", "pipeline", "signoffs"] as const;
export const ENTRY_KEYS = ["kinds", "requires", "about"] as const;
export const BUDGET_KEYS = ["minutes", "turns", "tokens", "maxOverruns"] as const;
export const LIMIT_KEYS = ["files", "noteLines", "tests", "assertTests", "attempts", "checker", "runTokens", "budget"] as const;
/** A sign-off (an entry of "signoffs"), and one of its fields. */
export const SIGNOFF_KEYS = ["id", "title", "when", "role", "fields", "only"] as const;
export const SIGNOFF_FIELD_KEYS = ["id", "label", "required"] as const;
/** A planning stage, as a flow or a patch of one writes it. */
export const STAGE_KEYS = ["id", "before", "remove", "title", "kind", "prompt", "run", "action", "produces", "checks", "skills", "beforeAccept"] as const;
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
  see(flow.entry, ENTRY_KEYS, "entry", "its keys are"); see(flow.limits, LIMIT_KEYS, "limits", "its keys are");
  if (isObject(flow.limits)) see(flow.limits.budget, BUDGET_KEYS, "limits.budget", "its keys are");
  see(flow.exits, ["bigger"], "exits", "its only key is");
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
  const flow = keep(raw, "", { stages: "stages", signoffs: "sign-offs" }, { hooks: "beforeCommit and on", pipeline: "add", entry: ENTRY_KEYS.join(", "), limits: LIMIT_KEYS.join(", "), exits: "bigger" });
  const objects = (v: unknown, where: string, what: string) => list(v).filter((x, i) => isObject(x) || (faults.push(`${where}[${i}] must be ${what}: an object with an id`), false));
  flow.stages = objects(flow.stages, "stages", "a stage")
    .map((st: any) => keep(st, `stage "${st.id}": `, { checks: `check names or ${COMMANDS}`, beforeAccept: COMMANDS, skills: "paths" }))
    .map((st: any) => { if (st.remove === undefined || typeof st.remove === "boolean") return st;
      faults.push(`stage "${st.id}": remove must be true or false`); const { remove: _, ...rest } = st; return rest; });
  if (flow.signoffs) flow.signoffs = objects(flow.signoffs, "signoffs", "a sign-off")
    .map((so: any) => keep(so, `sign-off "${so.id}": `, { fields: "fields, each { id, label, required }", only: "milestone ids" }))
    .map((so: any) => (so.fields ? { ...so, fields: objects(so.fields, `sign-off "${so.id}": fields`, "a field") } : so));
  if (flow.hooks) {
    flow.hooks = keep(flow.hooks, "hooks.", { beforeCommit: COMMANDS }, { on: "a list of commands for each event" });
    if (flow.hooks.on) flow.hooks.on = keep(flow.hooks.on, "hooks.on.", Object.fromEntries(Object.keys(flow.hooks.on).map((e) => [e, COMMANDS])));
  }
  if (flow.pipeline) flow.pipeline = keep(flow.pipeline, "pipeline.", { add: "build stages" });
  if (flow.entry) flow.entry = keep(flow.entry, "entry.", { kinds: "kinds of request", requires: "names" });
  if (flow.limits) flow.limits = keep(flow.limits, "limits.", {}, { budget: BUDGET_KEYS.join(", ") });
  return { flow, faults };
}
/** Everything in a flow file, as it is written, that the engine cannot read: a list that is not a list, a key it does not know. */
export const writtenFaults = (raw: unknown): string[] => (isObject(raw) ? [...readable(raw as Raw).faults, ...unknownKeys(raw)] : []);

const full = (s: StagePatch): FlowStage => {
  const { before: _, remove: __, ...rest } = s;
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

/**
 * The limits a child flow loosens (#269): a number above its parent's, or the checker switched off where the parent has it
 * on. A limit the parent does not set is the child's to set.
 */
export function looser(parent: Limits = {}, child: Limits = {}): string[] {
  const out: string[] = [];
  const num = (name: string, was: unknown, now: unknown) => { if (typeof was === "number" && typeof now === "number" && now > was) out.push(`limits.${name} is ${now}, above the ${was} of the flow this one extends; a flow that extends another may make a limit stricter, never looser`); };
  for (const k of ["files", "noteLines", "tests", "assertTests", "attempts", "runTokens"] as const) num(k, parent[k], child[k]);
  for (const k of BUDGET_KEYS) num(`budget.${k}`, parent.budget?.[k], child.budget?.[k]);
  if (parent.checker === true && child.checker === false) out.push("limits.checker is switched off, and the flow this one extends has it on; a flow that extends another may make a limit stricter, never looser");
  return out;
}

/** A flow with its `extends` chain applied. Throws on a cycle or a `before` that names no stage. */
export function resolveFlow(written: Raw, load: Loader = (ref, compatible) => readFlow(ref, FLOWS, compatible), seen: string[] = []): Flow {
  const raw = readable(written).flow;
  const me = `${raw.id}@${raw.version}`;
  if (seen.includes(me)) throw new Error(`flow ${[...seen, me].join(" → ")} extends itself`);
  const { stages: patches, ...head } = raw;
  // A flow further down the chain is named, so the fault says which file to change.
  const mine = writtenFaults(written).map((f) => (seen.length ? `in ${me}: ${f}` : f));
  // A flow that extends nothing has no parent's stage to remove: a stage it marks so is simply not there.
  if (!raw.extends) return { ...head, chain: [me], ...(mine.length ? { shape: mine } : {}), stages: patches.filter((p) => !p.remove).map(full) };
  const parent = resolveFlow(load(raw.extends, true), load, [...seen, me]);
  head.chain = [me, ...parent.chain!];
  // A child's sign-offs come after its parent's. It can add one; it cannot drop or rewrite one the parent declares.
  const signoffs = [...(parent.signoffs || [])];
  for (const so of raw.signoffs || []) {
    if (signoffs.some((x) => x.id === so.id)) mine.push(`${seen.length ? `in ${me}: ` : ""}sign-off "${so.id}" is declared by a flow this one extends; a flow can add sign-offs, it cannot change one`);
    else signoffs.push(so);
  }
  if (signoffs.length) head.signoffs = signoffs;
  // The path is the parent's (#269): its profile, mode, entry and exits are inherited as they are, and its limits may only get stricter.
  const at = seen.length ? `in ${me}: ` : "";
  for (const k of ["profile", "mode", "entry", "exits"] as const) {
    if (raw[k] !== undefined && JSON.stringify(raw[k]) !== JSON.stringify(parent[k])) mine.push(`${at}"${k}" belongs to the flow this one extends (${parent.id}); a flow that extends another cannot change it`);
    if (parent[k] !== undefined) (head as any)[k] = parent[k]; else delete head[k];
  }
  mine.push(...looser(parent.limits, raw.limits).map((f) => `${at}${f}`));
  if (parent.limits || raw.limits) head.limits = { ...parent.limits, ...raw.limits, ...(parent.limits?.budget || raw.limits?.budget ? { budget: { ...parent.limits?.budget, ...raw.limits?.budget } } : {}) };
  const shape = [...mine, ...(parent.shape || [])];
  if (shape.length) head.shape = shape;
  const stages = parent.stages.map((s) => ({ ...s, checks: [...s.checks] }));
  const hooks = addHooks(parent.hooks, raw.hooks); const add = [...(parent.pipeline?.add || []), ...(raw.pipeline?.add || [])];
  Object.assign(head, { hooks, pipeline: add.length ? { add } : undefined });
  for (const k of ["hooks", "pipeline"] as const) if (!head[k]) delete head[k];
  const removed = [...(parent.removed || [])];
  for (const p of patches) {
    const old = stages.find((s) => s.id === p.id);
    if (p.remove) {
      // Any stage can be taken out here; validateFlow then refuses a flow that took out one that holds a rule (#111).
      if (!old) throw new Error(`stage "${p.id}" is removed, but ${parent.id} does not have it`);
      stages.splice(stages.indexOf(old), 1); if (!removed.includes(p.id)) removed.push(p.id);
      continue;
    }
    if (old) {
      Object.assign(old, { title: p.title ?? old.title, kind: p.kind ?? old.kind, prompt: p.prompt ?? old.prompt, produces: p.produces ?? old.produces, checks: addChecks(old.checks, p.checks) });
      if (p.run !== undefined) old.run = p.run;
      if (p.action !== undefined) old.action = p.action;
      if (p.skills) old.skills = addChecks(old.skills || [], p.skills);
      if (p.beforeAccept) old.beforeAccept = addChecks((old.beforeAccept || []).map(cmd), p.beforeAccept.map(cmd));
      continue;
    }
    const at = p.before === undefined ? stages.length : stages.findIndex((s) => s.id === p.before);
    if (at < 0) throw new Error(`stage "${p.id}" goes before "${p.before}", which ${parent.id} does not have`);
    stages.splice(at, 0, full(p));
  }
  return { ...head, ...(removed.length ? { removed } : {}), stages };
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
  if (!id || !existsSync(join(root, INSTALLED_FLOWS, id, "flow.json"))) return readFlow(ref, FLOWS, compatible);
  // A copy that cannot be read, or is another version, stops the start, and the fault names its file (#111).
  try { return barePrompts(packPaths(readFlow(ref, join(root, INSTALLED_FLOWS), compatible), id), id); }
  catch (e: any) { throw new Error(`${INSTALLED_FLOWS}/${id}/flow.json: ${e.message}`); }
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

/** The kind of path a project is on (#269): its resolved flow's profile, and a full path before any planning. */
export const pathOf = (root: string): Profile => (existsSync(join(root, RESOLVED)) ? profileOf(projectFlow(root, "new")) : "full");
/**
 * A shorter path taken in a project that was planned with a flow (#95, #269). The build stages, hooks and sign-offs of the
 * project's flow still run: a shorter path cuts planning, never what a project asks of every build. The project's flow is
 * kept under `under`, so the next path taken here finds it again. A build stage the project already has keeps the project's form.
 */
export function onProject(path: Flow, was: Flow | null): Flow {
  const base = was?.under || (was && profileOf(was) === "full" ? was : null);
  if (!base) return path;
  const hooks = addHooks(base.hooks, path.hooks); const mine = base.pipeline?.add || [];
  const add = [...mine, ...(path.pipeline?.add || []).filter((s) => !mine.some((m) => m.id === s.id))]; const signoffs = [...(base.signoffs || []), ...(path.signoffs || [])];
  return { ...path, ...(hooks ? { hooks } : {}), ...(add.length ? { pipeline: { add } } : {}), ...(signoffs.length ? { signoffs } : {}), under: base };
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
    if ((s.kind === "engine") !== (s.action !== undefined) || (s.action !== undefined && !(ACTIONS as readonly string[]).includes(s.action)))
      out.push(`stage "${s.id}" ${s.kind === "engine" ? `is an engine stage with the action "${s.action ?? ""}"` : "has an action, and is not an engine stage"}; an engine stage names one action of the engine: ${ACTIONS.join(", ")}`);
    for (const k of s.skills || []) if (!skillExists(k)) out.push(`stage "${s.id}" uses the skill ${k}, which does not exist`);
    if ((s.beforeAccept || []).some(badCommand)) out.push(`stage "${s.id}" has a beforeAccept hook without a command to run`);
    if (s.id === "approve" && s.beforeAccept?.length) out.push(`stage "approve" cannot have beforeAccept hooks: put them on "plan", or use hooks.on.approved`);
  }
  if ((flow.hooks?.beforeCommit || []).some(badCommand)) out.push("a beforeCommit hook has no command to run");
  for (const [e, hs] of Object.entries(flow.hooks?.on || {})) {
    if (!(HOOK_EVENTS as readonly string[]).includes(e)) out.push(`hooks.on names the event "${e}"; the events are ${HOOK_EVENTS.join(", ")}`);
    else if ((hs || []).some(badCommand)) out.push(`a hook on "${e}" has no command to run`);
  }
  out.push(...pathFaults(flow));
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

/** Shape faults of what makes a flow a path (#269): its profile, mode, entry, limits and exit. */
function pathFaults(flow: Flow): string[] {
  const out: string[] = [];
  const among = (what: string, v: unknown, allowed: readonly string[]) => { for (const x of Array.isArray(v) ? v : v === undefined ? [] : [v]) if (!allowed.includes(x as string)) out.push(`${what} "${x}" is not known; it is one of ${allowed.join(", ")}`); };
  among("the profile", flow.profile, PROFILES); among("the mode", flow.mode, ["new", "change"]); among("exits.bigger names the path", flow.exits?.bigger, PROFILES);
  among("entry.kinds names the kind", flow.entry?.kinds, REQUEST_KINDS); among("entry.requires names", flow.entry?.requires, REQUIRES);
  if (flow.entry?.about !== undefined && typeof flow.entry.about !== "string") out.push("entry.about must be a line of text: what triage is told about this path");
  const whole = (name: string, v: unknown, min: number) => { if (v !== undefined && !(Number.isInteger(v) && (v as number) >= min)) out.push(`limits.${name} must be a whole number of at least ${min}`); };
  const l = flow.limits || {};
  whole("files", l.files, 1); whole("noteLines", l.noteLines, 1); whole("assertTests", l.assertTests, 0); whole("attempts", l.attempts, 1); whole("runTokens", l.runTokens, 1);
  for (const k of BUDGET_KEYS) whole(`budget.${k}`, l.budget?.[k], k === "maxOverruns" ? 0 : 1);
  if (l.checker !== undefined && typeof l.checker !== "boolean") out.push("limits.checker must be true or false");
  return out;
}

/**
 * What the engine needs of every flow (#46): each entry is a rule of #43 and the stages and checks that hold it. A flow may
 * add stages and checks around these; it cannot leave one out. `any` lists alternatives: one of them must be complete.
 */
/** `stage`: where the checks must be named; without it, anywhere in the flow. `any`: one of these sets, whole. */
type Need = { stage?: string; rule: string; any: string[][]; why: string };
/**
 * What each kind of path must keep (#269): its stages, in this order, each with the rule it holds, and the checks they must
 * name. The shorter paths skip planning, never a gate: a fix has one test that is red before the fix and tests nearby that
 * are green, a light change one milestone with a gate that is red, and both a size they may not pass.
 */
const PROFILE: Record<Profile, { stages: Record<string, { rule: string; why: string }>; needed: Need[] }> = {
  full: {
    stages: {
      contract: { rule: "R2", why: "so there are no numbered requirements to test" },
      design: { rule: "R1", why: "so nobody approves the modules the plan's files belong to" },
      tests: { rule: "R2", why: "so no requirement gets a test" },
      testcheck: { rule: "R3", why: "so no test would be tested" },
      plan: { rule: "R1", why: "so nothing says which files are approved and locked" },
      approve: { rule: "R8", why: "so nobody would approve before the build" },
    },
    needed: [
      { stage: "contract", rule: "R2", any: [["requirements-numbered"]], why: "the requirements would not have to be numbered" },
      { stage: "design", rule: "R1", any: [["design-valid"]], why: "the design could be one that code cannot hold the plan to" },
      { stage: "tests", rule: "R2", any: [["tests-cover-requirements"], ["tests-change"]], why: "a requirement could go without a test" },
      { stage: "tests", rule: "R3", any: [["tests-fail-first"], ["tests-change"]], why: "a test could pass before anything is built" },
      { stage: "plan", rule: "R1", any: [["plan-valid"]], why: "a plan could leave files out of what is approved and locked" },
      { stage: "plan", rule: "R1", any: [["plan-follows-design"]], why: "the plan could write files that no module of the approved design owns" },
    ],
  },
  light: {
    stages: {
      light: { rule: "R1", why: "so nothing says which files are approved and locked" },
      approve: { rule: "R8", why: "so nobody would approve before the build" },
    },
    needed: [
      // A light plan is written by the model (light-plan) or by code from a note (#278), as a fix's is; each has its own proof.
      { rule: "R1", any: [["plan-valid"]], why: "a plan could leave files out of what is approved and locked" },
      { stage: "light", rule: "R2", any: [["light-plan"], ["note", "new-tests"]], why: "the change could be more than one milestone and a few files, with no test check to make up for it" },
      { stage: "light", rule: "R3", any: [["light-gate-red"], ["tests-red", "nearby-green", "size"]], why: "the gate could pass before anything is built" },
    ],
  },
  fix: {
    stages: {
      fix: { rule: "R2", why: "so nothing says what the bug is, and no test reproduces it" },
      plan: { rule: "R1", why: "so nothing says which files are approved and locked" },
      approve: { rule: "R8", why: "so nobody would approve before the build" },
    },
    needed: [
      { stage: "fix", rule: "R2", any: [["note", "new-tests"]], why: "the bug could go without the one test that reproduces it" },
      { stage: "fix", rule: "R3", any: [["tests-red", "nearby-green", "size"]], why: "the test could pass before the fix, the tests nearby could be red already, or the task could be more than a fix with no test check to make up for it" },
      { stage: "plan", rule: "R1", any: [["plan-valid"]], why: "a plan could leave files out of what is approved and locked" },
    ],
  },
};
/** The stages of a full path that hold a rule. */
export const CORE_STAGES = Object.keys(PROFILE.full.stages) as ["contract", "design", "tests", "testcheck", "plan", "approve"];
/** The profile of a flow: what it says, or a full path. */
export const profileOf = (flow: Pick<Flow, "profile"> | null | undefined): Profile => ((PROFILES as readonly string[]).includes(flow?.profile || "") ? flow!.profile! : "full");

/**
 * Why a resolved flow may not run, each fault starting with the rule it would break (R1 … R8), or "shape" for a flow
 * the engine cannot read. Empty: the flow keeps every rule. The checks and prompts it names are checked by flowFaults.
 */
export function validateFlow(flow: Flow, checks: string[], promptExists: (file: string) => boolean, skillExists?: (path: string) => boolean): string[] {
  const out = flowFaults(flow, checks, promptExists, skillExists).map((f) => `shape: ${f}`);
  const ids = flow.stages.map((s) => s.id);
  const profile = profileOf(flow); const core = PROFILE[profile].stages; const names = Object.keys(core);
  for (const c of names) {
    if (!ids.includes(c)) out.push(`${core[c].rule}: this flow has no "${c}" stage, ${core[c].why}`);
    // Removing a stage and adding it again would drop the parent's checks of it (#111).
    else if (flow.removed?.includes(c)) out.push(`${core[c].rule}: this flow removes the "${c}" stage and puts its own in its place; only a stage that holds no rule can be removed (not ${names.join(", ")})`);
  }
  const at = names.map((c) => ids.indexOf(c)).filter((i) => i >= 0);
  if (at.some((i, n) => n > 0 && i < at[n - 1])) out.push(`R8: the stages ${names.join(", ")} must come in that order`);
  const last = flow.stages.at(-1);
  if (ids.includes("approve") && last?.id !== "approve") out.push(`R8: "approve" must be the last stage, so nothing runs after the human approved`);
  const approve = flow.stages.find((s) => s.id === "approve");
  if (approve && approve.kind !== "human") out.push(`R8: "approve" must be a human stage, not ${approve.kind}: only a person approves`);
  for (const n of PROFILE[profile].needed) {
    const st = n.stage ? flow.stages.find((s) => s.id === n.stage) : undefined; if (n.stage && !st) continue;
    const named = st ? st.checks : flow.stages.flatMap((s) => s.checks);
    if (!n.any.some((set) => set.every((c) => named.includes(c)))) out.push(`${n.rule}: ${st ? `the "${n.stage}" stage` : "a stage of this flow"} needs the check ${n.any.map((x) => x.join(" + ")).join(" or ")}; without it ${n.why}`);
  }
  // A task that is more than its path must have a bigger path to go to, and only up (#269): no way round the planning it skipped, and no circle.
  const up = flow.exits?.bigger;
  if (profile !== "full" && !up) out.push(`R3: a ${profile} path needs "exits": { "bigger": "<path>" }, so a task that is more than the path goes up to a bigger one`);
  else if (up && PROFILES.includes(up) && PROFILES.indexOf(up) <= PROFILES.indexOf(profile)) out.push(`R3: exits.bigger names the ${up} path; from a ${profile} path a task only goes up${profile === "full" ? ", and there is no bigger path than the full one" : `, to ${PROFILES.slice(PROFILES.indexOf(profile) + 1).join(" or ")}`}`);
  return out;
}
/**
 * The paths a task can take besides the full one (#269): the flows pi-factory ships that say who may enter them, from the
 * smallest. The path's name is the flow's id: `/factory fix`, `new --light`.
 */
export function pathFlows(dir = FLOWS): Flow[] {
  return folders(dir).map((id) => readJson(join(dir, id, "flow.json"))).filter((f) => f && f.entry && !f.extends).map((f) => resolveFlow(f))
    .sort((a, b) => PROFILES.indexOf(profileOf(a)) - PROFILES.indexOf(profileOf(b)));
}
/** Whether the path's plan is written by code from a note (a fix, a light change to an existing project) and not by the model. */
export const byNote = (flow: Pick<Flow, "stages"> | null | undefined): boolean => !!flow?.stages.some((s) => s.action === "note-plan");
/**
 * The flow a path's name starts in this folder (#278): the flow of that id, and where that one cannot run here, another
 * of the same kind of path that can (`light` in a project with tests of its own is `light-change`).
 */
export function pathHere(flows: Flow[], id: string, here: Folder): Flow | undefined {
  const named = flows.find((f) => f.id === id);
  if (!named || !unmet(named.entry?.requires, here)) return named;
  return flows.find((f) => profileOf(f) === profileOf(named) && !unmet(f.entry?.requires, here)) || named;
}
/**
 * Where a task can go that is more than its path (#278), from the smallest: the paths from `exits.bigger` upward that can
 * run in this folder and take the reason it left for, and always the full path ("full") at the end.
 */
export function pathsAbove(flows: Flow[], from: Pick<Flow, "exits">, here: Folder, reason: { kind: string; count?: number }): string[] {
  const floor = PROFILES.indexOf(from.exits?.bigger ?? "full");
  return [...flows.filter((f) => PROFILES.indexOf(profileOf(f)) >= floor && profileOf(f) !== "full" && !unmet(f.entry?.requires, here) && takes(f.limits, reason)).map((f) => f.id), "full"];
}

// ---------- Choosing the flow (#111): what a project can plan with, and what happens when nobody named a flow ----------
/** A flow a project can plan with: one pi-factory ships, or one in the project's tools/flow/. */
export type FlowChoice = {
  /** `id@version`: what `--flow` and the window's picker name. */
  ref: string; id: string; version: string; title: string;
  /** `settings`: the person's settings name a source for it (#110); it is fetched only when it is chosen. */
  where: "shipped" | "installed" | "settings";
  /** A flow from the person's settings: where it would be fetched from. */
  source?: string;
  /** The flow this one extends, as it is written. */
  extends?: string;
  /** An installed flow that no other installed flow extends: the one a person means by "the project's flow". */
  head: boolean;
  /** Why it cannot be chosen: its flow.json cannot be read, or its id is not its folder's name. */
  fault?: string;
};
/** A flow the person's settings name a source for (#110). It is not fetched yet: only its id and the version its tag names are known. */
export type FlowOffer = { id: string; version: string | null; source: string };
const readJson = (f: string): any => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };
const folders = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith(".")).map((d) => d.name).sort() : []);
/** The id of the flow a shipped flow extends in the end (itself when it extends nothing). */
function shippedBase(id: string, dir: string): string {
  const seen: string[] = [];
  for (let up: string | undefined = id; up && !seen.includes(up); up = parseRef(readJson(join(dir, up, "flow.json"))?.extends)?.id) seen.push(up);
  return seen.at(-1)!;
}
/**
 * The flows a project can plan with in a mode (#111): the mode's shipped flow first, then the packs pi-factory ships on
 * top of it (unless the project holds its own copy), then every flow in tools/flow/, by folder name, then the flows the
 * person's settings name a source for (`offers`, #110) that the project does not hold at that version. It reads, and writes nothing.
 */
export function listFlows(root: string, mode: Mode, shippedDir = FLOWS, offers: FlowOffer[] = []): FlowChoice[] {
  const at = join(root, INSTALLED_FLOWS); const mine = folders(at); const std = parseRef(MODE_FLOWS[mode])!.id;
  const one = (dir: string, id: string, where: FlowChoice["where"]): FlowChoice => {
    const f = readJson(join(dir, id, "flow.json")); const file = `${INSTALLED_FLOWS}/${id}/flow.json`;
    const ok = !!f && !!parseRef(`${f.id}@${f.version}`);
    const fault = !ok ? `${file} is missing, is not valid JSON, or has no id and version` : f.id !== id ? `${file} has the id "${f.id}", not its folder's name "${id}"` : "";
    return { ref: ok ? `${f.id}@${f.version}` : id, id, version: ok ? f.version : "", title: String((ok && f.title) || id), where,
      ...(ok && typeof f.extends === "string" ? { extends: f.extends } : {}), head: false, ...(fault ? { fault } : {}) };
  };
  const shipped = [std, ...folders(shippedDir).filter((id) => id !== std && !mine.includes(id) && existsSync(join(shippedDir, id, "pack.json")) && shippedBase(id, shippedDir) === std)]
    .map((id) => one(shippedDir, id, "shipped"));
  const installed = mine.map((id) => one(at, id, "installed"));
  const extended = new Set(installed.map((f) => parseRef(f.extends)?.id));
  const offered = offers.filter((o) => !shipped.some((f) => f.id === o.id) && !installed.some((f) => f.id === o.id && (!o.version || f.version === o.version)))
    .map((o): FlowChoice => ({ ref: o.version ? `${o.id}@${o.version}` : o.id, id: o.id, version: o.version || "", title: o.id, where: "settings", source: o.source, head: false,
      ...(o.version ? {} : { fault: `the tag of ${o.source} names no version, so name the flow yourself: /factory new --flow ${o.id}@<version> <idea>` }) }));
  return [...shipped, ...installed.map((f) => ({ ...f, head: !extended.has(f.id) })), ...offered];
}
/**
 * The id of the flow a reference's chain ends at, read from the project's tools/flow/ and pi-factory's flows only (#110).
 * null when a flow of the chain is in neither place (it would have to be fetched first), or the chain goes in a circle.
 */
export function chainEnd(root: string, ref: string, shippedDir = FLOWS): string | null {
  const seen: string[] = [];
  for (let cur = parseRef(ref); cur; ) {
    if (seen.includes(cur.id)) return null;
    seen.push(cur.id);
    const f: any = readJson(join(root, INSTALLED_FLOWS, cur.id, "flow.json")) || readJson(join(shippedDir, cur.id, "flow.json"));
    if (!f) return null;
    if (!f.extends) return cur.id;
    cur = parseRef(f.extends);
  }
  return null;
}
/**
 * What the start of planning does about the flow when nobody named one (#111). `ask`: the project holds a flow of its own
 * (a head in tools/flow/), has no factory/flow.json, and nobody chose the standard flow for it, so planning must not start
 * on the standard flow without a word. `preselect` is what the window's picker shows first: "" stands for the project's
 * own flow file when there is one (`own`), and for "choose one" when several heads are installed.
 *
 * `user` is what the person's settings say (#110): the flows they name a source for are listed too, and `defaultFlow` is
 * shown first when nothing of the project decides and the flow can be for this mode (its chain ends at the mode's
 * shipped flow, or is not known before it is fetched and the mode is a new product). `default` is that setting, or "".
 */
export function flowPick(root: string, mode: Mode, standardChosen = false, shippedDir = FLOWS, user: { offers?: FlowOffer[]; defaultFlow?: string } = {}):
  { flows: FlowChoice[]; standard: string; own: boolean; ask: boolean; preselect: string; default: string } {
  const flows = listFlows(root, mode, shippedDir, user.offers); const heads = flows.filter((f) => f.where === "installed" && f.head);
  const own = existsSync(join(root, PROJECT_FLOW)); const standard = MODE_FLOWS[mode];
  const ask = !own && !standardChosen && heads.length > 0;
  const def = user.defaultFlow || ""; const end = def ? chainEnd(root, def, shippedDir) : null;
  const fits = flows.some((f) => f.ref === def && !f.fault) && (end === parseRef(standard)!.id || (end === null && mode === "new"));
  return { flows, standard, own, ask, default: def, preselect: own ? "" : ask ? (heads.length === 1 && !heads[0].fault ? heads[0].ref : "") : !standardChosen && fits ? def : standard };
}
/** What the terminal says instead of starting on the standard flow: the installed flows, and the exact command for each choice. */
export function askFlowText(pick: Pick<ReturnType<typeof flowPick>, "flows" | "standard">, idea = "<idea>"): string {
  const heads = pick.flows.filter((f) => f.where === "installed" && f.head); const good = heads.filter((f) => !f.fault);
  return [
    `factory: planning did not start. This project holds ${good.length === 1 ? "the flow" : "flows"} ${good.map((f) => `${f.ref} (${INSTALLED_FLOWS}/${f.id}/)`).join(", ") || `in ${INSTALLED_FLOWS}/ that cannot be read`}, and no flow was named. Say which flow to plan with:`,
    ...good.map((f) => `  /factory new --flow ${f.ref} ${idea}`),
    `  /factory new --flow ${pick.standard} ${idea}   (the standard flow)`,
    ...heads.filter((f) => f.fault).map((f) => `Not usable: ${f.fault}.`),
    `The choice is remembered for this project, so you are asked once. In the window, pick the flow next to "Start planning".`,
  ].join("\n");
}
/** The file a resolved flow was written in: the project's own flow file, its copy in tools/flow/, or "" for a flow pi-factory ships. */
export function flowFileOf(root: string, flow: Pick<Flow, "id">): string {
  return flow.id === "project" ? PROJECT_FLOW : existsSync(join(root, INSTALLED_FLOWS, flow.id, "flow.json")) ? `${INSTALLED_FLOWS}/${flow.id}/flow.json` : "";
}
/**
 * A refused flow's faults with the file each missing prompt was expected in (#111): "stage "design" sends the prompt
 * design.md, which does not exist" also names tools/flow/<id>/stages/design.md, the stages/ folder of the flow's nearest pack.
 */
export function faultsWithFiles(root: string, flow: Pick<Flow, "chain">, faults: string[]): string[] {
  const pack = (flow.chain || []).map((ref) => ref.split("@")[0]).find((id) => existsSync(join(root, INSTALLED_FLOWS, id)));
  return faults.map((f) => { const m = /sends the prompt ([^\s/]+), which does not exist$/.exec(f); return m ? `${f}: ${pack ? `${INSTALLED_FLOWS}/${pack}/stages/${m[1]}` : `factory/stages/${m[1]}`} is not there` : f; });
}
/**
 * What a stage's brief says about the flow it belongs to (#111): its reference, its stages, where this stage stands, and
 * that tools/flow/ is the flow's machinery, not instructions. A `# Planning stage N of M: Title` heading gets the flow's
 * own numbers. A shipped flow run as it is keeps its brief unchanged.
 */
export function flowBrief(text: string, flow: Flow, stageId: string): string {
  const chain = (flow.chain || [`${flow.id}@${flow.version}`]).map((ref) => (ref.startsWith("project@") ? PROJECT_FLOW : ref));
  const work = flow.stages.filter((s) => s.id !== "approve"); const i = work.findIndex((s) => s.id === stageId);
  if (i < 0 || (chain.length < 2 && (Object.values(MODE_FLOWS).includes(chain[0]) || !!flow.entry))) return text;
  const wrote = work.slice(0, i).map((s) => s.produces).filter(Boolean);
  const note = [
    `## The flow this stage belongs to`,
    `Planning runs the flow ${chain.join(" → ")}. Its stages, in order: ${work.map((s, k) => `${k + 1}. ${s.title}`).join(", ")}; then the human approves. This is stage ${i + 1} of ${work.length}: ${work[i].title}.`,
    `The files under ${INSTALLED_FLOWS}/ are the flow's own machinery. The factory reads them, and this brief already holds what they say for this stage. Do not look there for more instructions, do not follow them on your own, and do not change them.`,
    ...(flow.stages.some((s) => s.id === "interview") ? [] : [`This flow has no Interview stage, so there is no factory/draft/DECISIONS.md. Do not write it and do not interview the human for it. Where this brief names that file, use the human's request${wrote.length ? ` and what the earlier stages of this flow wrote (${wrote.join(", ")})` : ""} instead.`]),
  ].join("\n\n");
  return `${text.replace(/^# Planning stage \d+ of \d+: [^\n]*/, `# Planning stage ${i + 1} of ${work.length}: ${work[i].title}`).trimEnd()}\n\n${note}\n`;
}
