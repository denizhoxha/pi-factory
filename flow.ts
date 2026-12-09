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
export type FlowStage = { id: string; title: string; kind: StageKind; prompt: string; produces: string; checks: string[] };
/** A stage as a child flow writes it: only `id` is required; `before` places a new stage in front of a parent's stage. */
export type StagePatch = Partial<FlowStage> & { id: string; before?: string };
export type Flow = { id: string; version: string; title: string; description?: string; extends?: string; stages: FlowStage[] };
type Raw = Omit<Flow, "stages"> & { stages: StagePatch[] };

/** The flow each planning mode runs. */
export const MODE_FLOWS: Record<Mode, string> = { new: "standard@1.0.0", change: "standard-change@1.0.0" };

/** Reads a flow by reference (`id@version`) from `dir`. Throws when it does not exist or its version differs. */
export function readFlow(ref: string, dir = FLOWS): Raw {
  const r = parseRef(ref);
  if (!r) throw new Error(`"${ref}" is not a flow reference (id@1.2.3)`);
  const file = join(dir, r.id, "flow.json");
  if (!existsSync(file)) throw new Error(`flow "${r.id}" does not exist`);
  const raw = JSON.parse(readFileSync(file, "utf8"));
  if (raw.version !== r.version) throw new Error(`flow "${r.id}" is version ${raw.version}, not ${r.version}`);
  return raw;
}

const full = (s: StagePatch): FlowStage => ({ id: s.id, title: s.title ?? s.id, kind: s.kind ?? "ask", prompt: s.prompt ?? "", produces: s.produces ?? "", checks: [...(s.checks || [])] });

/** A flow with its `extends` chain applied. Throws on a cycle or a `before` that names no stage. */
export function resolveFlow(raw: Raw, load: (ref: string) => Raw = (ref) => readFlow(ref), seen: string[] = []): Flow {
  const me = `${raw.id}@${raw.version}`;
  if (seen.includes(me)) throw new Error(`flow ${[...seen, me].join(" → ")} extends itself`);
  const { stages: patches, ...head } = raw;
  if (!raw.extends) return { ...head, stages: patches.map(full) };
  const parent = resolveFlow(load(raw.extends), load, [...seen, me]);
  const stages = parent.stages.map((s) => ({ ...s, checks: [...s.checks] }));
  for (const p of patches) {
    const old = stages.find((s) => s.id === p.id);
    if (old) {
      Object.assign(old, { title: p.title ?? old.title, kind: p.kind ?? old.kind, prompt: p.prompt ?? old.prompt, produces: p.produces ?? old.produces });
      for (const c of p.checks || []) if (!old.checks.includes(c)) old.checks.push(c);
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

/** Reads a flow for a project: its copy in tools/flow/<id>/ when there is one, else the shipped flow. */
export const loaderFor = (root: string) => (ref: string): Raw => {
  const id = parseRef(ref)?.id;
  return id && existsSync(join(root, INSTALLED_FLOWS, id, "flow.json")) ? readFlow(ref, join(root, INSTALLED_FLOWS)) : readFlow(ref);
};
/** A flow reference resolved the way a project sees it. Throws as readFlow and resolveFlow do. */
export const resolveFor = (root: string, ref: string): Flow => { const load = loaderFor(root); return resolveFlow(load(ref), load); };

/** The flow a project plans with: the copy resolved when its planning started, or, before that, its mode's shipped flow. */
export function projectFlow(root: string, mode: Mode): Flow {
  const f = join(root, RESOLVED);
  if (existsSync(f)) { try { return JSON.parse(readFileSync(f, "utf8")); } catch { /* unreadable: the mode's shipped flow, which keeps every check */ } }
  return flowFor(mode);
}

/** Shape faults of a resolved flow: duplicate ids, unknown kinds and checks, prompt files that do not exist. */
export function flowFaults(flow: Flow, checks: string[], promptExists: (file: string) => boolean): string[] {
  const out: string[] = []; const ids = new Set<string>();
  for (const s of flow.stages) {
    if (ids.has(s.id)) out.push(`stage "${s.id}" appears twice`);
    ids.add(s.id);
    if (!(KINDS as readonly string[]).includes(s.kind)) out.push(`stage "${s.id}" has kind "${s.kind}"; a stage is ${KINDS.join(", ")}`);
    for (const c of s.checks) if (!checks.includes(c)) out.push(`stage "${s.id}" names the check "${c}", which does not exist`);
    if (s.prompt && !promptExists(s.prompt)) out.push(`stage "${s.id}" sends the prompt ${s.prompt}, which does not exist`);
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
export function validateFlow(flow: Flow, checks: string[], promptExists: (file: string) => boolean): string[] {
  const out = flowFaults(flow, checks, promptExists).map((f) => `shape: ${f}`);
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
