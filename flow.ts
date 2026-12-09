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
