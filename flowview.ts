/**
 * What the Factory window shows of a project's flow (#48, part of #43). Pure code: the caller resolves the flows and says
 * where files come from.
 *
 * `layers` is the flow's chain resolved one level at a time, the flow it all extends first and the project's flow last
 * (for `acme@1 → standard@1.0.0`: [standard, acme]). Every stage, check, skill and hook is credited to the first layer
 * that has it, so the window can tell the engine's own checks from the ones a pack or the project added.
 */
import { cmd, type Flow, resolveFor, type StageCheck } from "./flow.ts";
import { RULES } from "./rules.ts";

export type Where = {
  /** Does the project have its own copy of this prompt (factory/stages/<file>)? */
  projectPrompt: (file: string) => boolean;
  /** What a named engine check makes sure of (CHECKS[name].about). */
  about: (check: string) => string;
  /** The prompt a pack of the flow's chain ships for this file name (tools/flow/<id>/stages/<file>), or "" (#51). */
  packPrompt?: (file: string) => string;
};
export type CheckView = { label: string; engine: boolean; from: string };
export type StageView = {
  id: string; title: string; kind: string; produces: string; prompt: string; promptFrom: "" | "built-in" | "project" | "pack"; run: string;
  skills: { path: string; from: string }[]; checks: CheckView[]; beforeAccept: { run: string; from: string }[]; from: string;
};
export type FlowView = {
  chain: string[]; changes: string[]; stages: StageView[];
  beforeCommit: { run: string; from: string }[]; on: { event: string; run: string; from: string }[]; pipeline: { id: string; title: string; from: string }[];
};

/** How a flow reference reads in the window: the project's own flow file by its file name. */
export const flowName = (ref: string) => (ref.startsWith("project@") ? "factory/flow.json" : ref);
const refOf = (f: Flow) => flowName(`${f.id}@${f.version}`);
const checkKey = (c: StageCheck) => (typeof c === "string" ? c : `run:${c.run}`);
const checkLabel = (c: StageCheck, where: Where) => (typeof c === "string" ? where.about(c) || c : c.about || c.run);

/** The window's view of a resolved flow, from its layers (base first). An empty list gives an empty view. */
export function flowView(layers: Flow[], where: Where): FlowView {
  const top = layers.at(-1);
  if (!top) return { chain: [], changes: [], stages: [], beforeCommit: [], on: [], pipeline: [] };
  const base = layers[0];
  // The first layer that has a thing is where it comes from; the base flow's own things come from nowhere in particular ("").
  const origin = (has: (f: Flow) => boolean) => { const i = layers.findIndex(has); return i <= 0 ? "" : refOf(layers[i]); };
  const stageIn = (f: Flow, id: string) => f.stages.find((s) => s.id === id);
  const stages = top.stages.map((s): StageView => {
    const stageFrom = origin((f) => !!stageIn(f, s.id));
    return {
      id: s.id, title: s.title, kind: s.kind, produces: s.produces, prompt: s.prompt, run: s.run || "", from: stageFrom,
      promptFrom: !s.prompt ? "" : where.projectPrompt(s.prompt) ? "project" : where.packPrompt?.(s.prompt) ? "pack" : "built-in",
      skills: (s.skills || []).map((path) => ({ path, from: origin((f) => !!stageIn(f, s.id)?.skills?.includes(path)) })),
      checks: s.checks.map((c) => ({ label: checkLabel(c, where), engine: typeof c === "string" && !origin((f) => !!stageIn(f, s.id)?.checks.some((x) => checkKey(x) === checkKey(c))),
        from: origin((f) => !!stageIn(f, s.id)?.checks.some((x) => checkKey(x) === checkKey(c))) })),
      beforeAccept: (s.beforeAccept || []).map(cmd).map((h) => ({ run: h.run, from: origin((f) => !!stageIn(f, s.id)?.beforeAccept?.some((x) => cmd(x).run === h.run)) })),
    };
  });
  const beforeCommit = (top.hooks?.beforeCommit || []).map(cmd).map((h) => ({ run: h.run, from: origin((f) => !!f.hooks?.beforeCommit?.some((x) => cmd(x).run === h.run)) }));
  const on = Object.entries(top.hooks?.on || {}).flatMap(([event, hs]) => (hs || []).map(cmd).map((h) => ({ event, run: h.run,
    from: origin((f) => !!((f.hooks?.on as any)?.[event] || []).some((x: any) => cmd(x).run === h.run)) })));
  const pipeline = (top.pipeline?.add || []).map((p) => ({ id: p.id, title: p.title || p.id, from: origin((f) => !!f.pipeline?.add.some((x) => x.id === p.id)) }));
  return { chain: (top.chain || [`${top.id}@${top.version}`]).map(flowName), changes: flowChanges(base, top, where), stages, beforeCommit, on, pipeline };
}

/** What a flow changes from the flow it extends, one line each, in the order of its stages. */
export function flowChanges(base: Flow, top: Flow, where: Where): string[] {
  if (base === top) return [];
  const out: string[] = [];
  for (const s of top.stages) {
    const b = base.stages.find((x) => x.id === s.id);
    if (!b) { out.push(`adds the ${s.kind} stage "${s.title}"${s.produces ? `, which writes ${s.produces}` : ""}`); continue; }
    for (const k of ["title", "kind", "prompt", "produces", "run"] as const) if ((s[k] || "") !== (b[k] || "")) out.push(`${b.title}: ${k} ${b[k] ? `${b[k]} → ` : ""}${s[k] || "none"}`);
    const packed = s.prompt && s.prompt === b.prompt && !where.projectPrompt(s.prompt) ? where.packPrompt?.(s.prompt) : "";
    if (packed) out.push(`${b.title}: prompt from ${packed}`);
    for (const k of s.skills || []) if (!b.skills?.includes(k)) out.push(`${b.title}: adds the skill ${k}`);
    for (const c of s.checks) if (!b.checks.some((x) => checkKey(x) === checkKey(c))) out.push(`${b.title}: adds the check "${checkLabel(c, where)}"`);
    for (const h of (s.beforeAccept || []).map(cmd)) if (!(b.beforeAccept || []).some((x) => cmd(x).run === h.run)) out.push(`${b.title}: before accepting, runs ${h.run}`);
  }
  for (const h of (top.hooks?.beforeCommit || []).map(cmd)) if (!(base.hooks?.beforeCommit || []).some((x) => cmd(x).run === h.run)) out.push(`before each delivery commit, runs ${h.run}`);
  for (const [e, hs] of Object.entries(top.hooks?.on || {})) for (const h of (hs || []).map(cmd))
    if (!((base.hooks?.on as any)?.[e] || []).some((x: any) => cmd(x).run === h.run)) out.push(`on ${e}, runs ${h.run}`);
  for (const p of top.pipeline?.add || []) if (!base.pipeline?.add.some((x) => x.id === p.id)) out.push(`adds the build stage "${p.title || p.id}" to every milestone`);
  return out;
}

/** A resolved flow's layers, base first: each flow of its chain resolved on its own, the flow itself last. A flow of the chain that cannot be read any more is left out. */
export function layersFor(root: string, flow: Flow): Flow[] {
  const below = (flow.chain || []).slice(1).reverse().flatMap((ref) => { try { return [resolveFor(root, ref)]; } catch { return []; } });
  return [...below, flow];
}

/** A refused flow's faults (validateFlow) for the window: each with its rule's id and title, or none for a shape fault. */
export function refusalView(faults: string[]): { rule: string; title: string; text: string }[] {
  return faults.map((f) => {
    const m = /^(R\d|shape): (.*)$/s.exec(f);
    const rule = m && m[1] !== "shape" ? RULES.find((r) => r.id === m[1]) : undefined;
    return rule ? { rule: rule.id, title: rule.title, text: m![2] } : { rule: "", title: "", text: m ? m[2] : f };
  });
}
