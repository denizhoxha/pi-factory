/**
 * What the Factory window shows of a project's flow (#48, part of #43). Pure code: the caller resolves the flows and says
 * where files come from.
 *
 * `layers` is the flow's chain resolved one level at a time, the flow it all extends first and the project's flow last
 * (for `acme@1 → standard@1.0.0`: [standard, acme]). Every stage, check, skill and hook is credited to the first layer
 * that has it, so the window can tell the engine's own checks from the ones a pack or the project added.
 */
import { cmd, type Flow, resolveFor, SIGNOFF_AT, type StageCheck } from "../flow/flow.ts";
import { RULES } from "../core/rules.ts";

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
  /** The decisions the flow asks a person for (#113): who, and at which moment. */
  signoffs: { id: string; title: string; role: string; when: string; at: string; fields: string[]; only: string[]; from: string }[];
};

/** How a flow reference reads in the window: the project's own flow file by its file name. */
export const flowName = (ref: string) => (ref.startsWith("project@") ? "factory/flow.json" : ref);
const refOf = (f: Flow) => flowName(`${f.id}@${f.version}`);
const checkKey = (c: StageCheck) => (typeof c === "string" ? c : `run:${c.run}`);
const checkLabel = (c: StageCheck, where: Where) => (typeof c === "string" ? where.about(c) || c : c.about || c.run);

/** The window's view of a resolved flow, from its layers (base first). An empty list gives an empty view. */
export function flowView(layers: Flow[], where: Where): FlowView {
  const top = layers.at(-1);
  if (!top) return { chain: [], changes: [], stages: [], beforeCommit: [], on: [], pipeline: [], signoffs: [] };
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
  const signoffs = (top.signoffs || []).map((so) => ({ id: so.id, title: so.title, role: so.role || "", when: so.when, at: SIGNOFF_AT[so.when], fields: (so.fields || []).map((f) => f.label || f.id),
    only: so.only || [], from: origin((f) => !!f.signoffs?.some((x) => x.id === so.id)) }));
  return { chain: (top.chain || [`${top.id}@${top.version}`]).map(flowName), changes: flowChanges(base, top, where), stages, beforeCommit, on, pipeline, signoffs };
}

/** What a flow changes from the flow it extends, one line each, in the order of its stages. */
export function flowChanges(base: Flow, top: Flow, where: Where): string[] {
  if (base === top) return [];
  // A stage the flow leaves out (#111) comes first: it changes what the person is asked.
  const out: string[] = base.stages.filter((b) => !top.stages.some((s) => s.id === b.id)).map((b) => `leaves out the stage "${b.title}"`);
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
  for (const so of top.signoffs || []) if (!base.signoffs?.some((x) => x.id === so.id)) out.push(`asks a person${so.role ? ` (${so.role})` : ""} for the sign-off "${so.title}", ${SIGNOFF_AT[so.when]}`);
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

// ---------- The Documents tab (#89): what every stage of the flow writes, where each document stands, and the stage's checks ----------
export type DocState = "missing" | "written" | "accepted" | "changed";
export type DocItem = { path: string; name: string; state: DocState; locked: boolean; since: string };
export type DocGroup = {
  id: string; n: number; title: string; kind: string; from: string; status: "done" | "now" | "todo";
  docs: DocItem[]; checks: (CheckView & { pass: boolean | null })[]; beforeAccept: { run: string; from: string }[]; evidence: string[];
};
export type DocsView = { stages: DocGroup[]; open: string; changed: string[] };

/** Which stage planning was in at a moment: from the log's `planning` events. An approval ends planning. */
export function stageAt(events: Record<string, any>[]): (t: number) => string {
  const marks = events.filter((e) => e.event === "planning" || e.event === "approved").map((e) => [Date.parse(e.at), e.event === "planning" ? String(e.stage) : ""] as const);
  return (t) => marks.reduce((s, [at, id]) => (at <= t ? id : s), "");
}

/**
 * The documents of each stage, by stage id. A stage lists the file it `produces`. A folder (a pack's output folder) is listed file by
 * file: when several stages write into the same folder, a file belongs to the one of them that was running when the file was
 * made, else to the first of them. A command stage also lists what a later stage produces when it made that file (an import
 * that writes the plan). `extra` adds a stage's other documents (the tests list of a change, the project's own lint rules).
 */
export function stageDocs(stages: { id: string; kind: string; produces: string }[],
  w: { files: (folder: string) => string[]; madeIn: (path: string) => string; extra?: Record<string, string[]> }): Record<string, string[]> {
  const out: Record<string, string[]> = Object.fromEntries(stages.map((s) => [s.id, []]));
  const add = (id: string, f: string) => { if (!out[id].includes(f)) out[id].push(f); };
  const writers = (p: string) => stages.filter((s) => s.produces === p);
  for (const s of stages) {
    if (!s.produces) continue;
    if (!s.produces.endsWith("/")) {
      const by = stages.find((x) => x.id === w.madeIn(s.produces));
      if (by?.kind === "command" && stages.indexOf(by) < stages.indexOf(s)) add(by.id, s.produces);
      add(s.id, s.produces);
    } else if (writers(s.produces)[0] === s) for (const f of w.files(s.produces)) add((writers(s.produces).find((x) => x.id === w.madeIn(f)) || s).id, f);
  }
  for (const [id, files] of Object.entries(w.extra || {})) if (out[id]) for (const f of files) add(id, f);
  return out;
}

const DOC_NAMES: Record<string, string> = { "factory/DISCOVERY.md": "Discovery", "factory/draft/DECISIONS.md": "Decisions", "factory/CONTRACT.md": "Contract", "factory/design.json": "Design (data)", "factory/DESIGN.md": "Design", "factory/tests.json": "Tests list", "factory/plan.json": "Plan" };
/** How documents read in a list: the well-known ones by their name, the others by file name, with the folder in front where two share a name. */
export function docNames(paths: string[]): string[] {
  const base = (p: string) => p.split("/").pop()!;
  return paths.map((p) => DOC_NAMES[p] || (paths.filter((x) => base(x) === base(p)).length > 1 ? p.split("/").slice(-2).join("/") : base(p)));
}

export type DocsIn = {
  stages: StageView[];
  /** Where planning stands: the index of the stage it is in, `stages.length` when it is over, -1 when it has not started. */
  at: number;
  /** What the last check of the current stage found; null when that is not known (the model is still working). */
  problems: string[] | null;
  /** stageDocs: each stage's documents. */
  files: Record<string, string[]>;
  exists: (path: string) => boolean;
  /** Documents that are not what the person accepted any more. */
  changed: string[];
  /** Is this document approved and locked now? */
  locked: (path: string) => boolean;
  /** What differs from the last approval: path → "new", "changed" or "deleted". */
  since: Record<string, string>;
  /** The evidence files a stage left (its command's output, its beforeAccept hooks). */
  evidence: (stage: string) => string[];
};
/**
 * The Documents list: one group per stage of the flow, in order. A document is `missing` (not written yet), `written`,
 * `accepted` (its stage was left) or `changed` since it was accepted. A check is green once its stage was left; in the
 * current stage it is green when the last check found nothing, red when its own command failed, and unknown otherwise.
 */
export function docsView(i: DocsIn): DocsView {
  const cur = i.stages[i.at]; const now = cur ? i.files[cur.id] : [];
  const hit = (p: string, label: string) => p.startsWith(`${label} failed (exit `);   // how checkStage reports a check that is a command
  const stages = i.stages.map((s, k): DocGroup => {
    const status = k < i.at ? "done" : k === i.at ? "now" : "todo"; const paths = i.files[s.id]; const names = docNames(paths);
    return {
      id: s.id, n: k + 1, title: s.title, kind: s.kind, from: s.from, status, beforeAccept: s.beforeAccept, evidence: i.evidence(s.id),
      docs: paths.map((path, j) => ({ path, name: names[j], locked: i.locked(path), since: i.since[path] || "",
        state: !i.exists(path) ? "missing" : i.changed.includes(path) && !now.includes(path) ? "changed" : status === "done" ? "accepted" : "written" })),
      checks: s.checks.map((c) => ({ ...c, pass: status === "done" ? true : status === "todo" || !i.problems ? null
        : i.problems.some((p) => hit(p, c.label)) ? false : i.problems.every((p) => s.checks.some((x) => hit(p, x.label))) ? true : null })),
    };
  });
  const there = stages.flatMap((g) => g.docs).filter((d) => d.state !== "missing");
  const open = stages[i.at]?.docs.find((d) => d.state !== "missing") || (cur ? undefined : there.find((d) => d.path === "factory/CONTRACT.md")) || there.at(-1);
  return { stages, open: open?.path || "", changed: [...new Set(there.filter((d) => d.state === "changed").map((d) => d.path))] };
}
