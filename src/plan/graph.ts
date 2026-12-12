/**
 * Milestones and pipeline stages as a dependency graph (issue #2). Pure code, no pi APIs, no model.
 * The plan states facts (`needs`, the files each step writes, the files each gate runs); code derives the order and the faults,
 * as deriveWaves() does for steps. A plan where no milestone (no stage) has `needs` is a chain in listed order, exactly as before.
 */

/** Why one milestone or stage waits for another: the plan says so, both write the same file, or both gates run the same test file. */
export type GraphEdge = { from: string; to: string; kind: "needs" | "file" | "gate"; file?: string };
export type GraphFault = { id: string; kind: "unknown-need" | "self" | "later" | "circle" | "advisory" | "reserved" | "duplicate" | "not-a-list"; need?: string; text: string };
export type Graph = {
  /** true: the plan uses `needs`, so independent work may run at the same time. false: a chain in listed order, as before. */
  graph: boolean;
  /** Ids in listed order. */
  order: string[];
  /** What each id waits for (needs and derived edges; in a chain, the one listed before it). */
  needs: Record<string, string[]>;
  /** The edges to draw. In a chain there are none: the order is the list. */
  edges: GraphEdge[];
  /** Ids that may run at the same time, earliest first: a wave starts when everything it needs is done. */
  waves: string[][];
  faults: string[];
  nodeFaults: GraphFault[];
};

const listOf = (x: any): string[] | null => (Array.isArray(x) ? x.map(String) : null);

/** Shared core: explicit needs, validated; a need must name an id listed earlier, so the listed order is always a valid order. */
function core(what: "milestone" | "stage", items: { id: string; needs?: any }[], reserved: string[] = []) {
  // Two milestones with one id are already a plan fault of their own (validatePlan); two stages with one id are reported here.
  const order = items.map((x) => x.id); const index = new Map(order.map((id, i) => [id, i]));
  const graph = items.some((x) => x.needs !== undefined);
  const faults: string[] = []; const nodeFaults: GraphFault[] = []; const edges: GraphEdge[] = [];
  const needs: Record<string, string[]> = Object.fromEntries(order.map((id) => [id, [] as string[]]));
  const fault = (f: GraphFault) => { nodeFaults.push(f); faults.push(`${what} ${f.id}: ${f.text}`); };
  if (what === "stage" && new Set(order).size !== order.length) for (const id of order.filter((id, i) => order.indexOf(id) !== i)) fault({ id, kind: "duplicate", text: `another ${what} has the same id` });
  // Circles first, so a circle is reported as one and not as a list of "listed after" faults.
  const raw = new Map(items.map((x) => [x.id, (listOf(x.needs) || []).filter((n) => index.has(n) && n !== x.id)]));
  const inCircle = new Set<string>(); const state = new Map<string, number>(); const path: string[] = [];
  const visit = (id: string) => {
    state.set(id, 1); path.push(id);
    for (const n of raw.get(id)!) { if (state.get(n) === 1) path.slice(path.indexOf(n)).forEach((c) => inCircle.add(c)); else if (!state.get(n)) visit(n); }
    state.set(id, 2); path.pop();
  };
  for (const id of order) if (!state.get(id)) visit(id);
  for (const x of items) {
    if (x.needs !== undefined && !listOf(x.needs)) { fault({ id: x.id, kind: "not-a-list", text: `"needs" must be a list of ${what} ids` }); continue; }
    for (const n of listOf(x.needs) || []) {
      if (n === x.id) fault({ id: x.id, kind: "self", need: n, text: `needs itself` });
      else if (reserved.includes(n)) fault({ id: x.id, kind: "reserved", need: n, text: `needs "${n}", which runs before every stage anyway` });
      else if (!index.has(n)) fault({ id: x.id, kind: "unknown-need", need: n, text: `needs "${n}", which is not a ${what} of this plan` });
      else if (inCircle.has(x.id) && inCircle.has(n)) fault({ id: x.id, kind: "circle", need: n, text: `waits in a circle: ${order.filter((c) => inCircle.has(c)).join(" → ")}` });
      else if (index.get(n)! > index.get(x.id)!) fault({ id: x.id, kind: "later", need: n, text: `needs ${n}, which is listed after it: list ${n} first` });
      else if (!needs[x.id].includes(n)) { needs[x.id].push(n); edges.push({ from: n, to: x.id, kind: "needs" }); }
    }
  }
  return { graph, order, needs, edges, faults, nodeFaults };
}

/** Waves from needs: all needs point to earlier ids, so one pass in listed order is enough. */
function wavesOf(order: string[], needs: Record<string, string[]>): string[][] {
  const level = new Map<string, number>(); const waves: string[][] = [];
  for (const id of order) { const l = Math.max(-1, ...needs[id].map((n) => level.get(n)!)) + 1; level.set(id, l); (waves[l] ||= []).push(id); }
  return waves;
}
/** Every milestone or stage waits for the one listed before it. */
const chain = (order: string[]) => Object.fromEntries(order.map((id, i) => [id, i ? [order[i - 1]] : []]));

/** The acceptance files a gate runs. */
export const gateFiles = (gate: string) => [...new Set([...String(gate || "").matchAll(/factory\/acceptance\/[\w.\-]+/g)].map((x) => x[0]))];

/**
 * The milestone graph. In a graph plan, code adds an edge from an earlier milestone to a later one when a step of each writes
 * the same file, or when both gates run the same acceptance file: those two can never be built at the same time.
 */
export function milestoneGraph(plan: any): Graph {
  const ms: any[] = (Array.isArray(plan?.milestones) ? plan.milestones : []).filter((m: any) => m && m.id);
  const c = core("milestone", ms);
  if (!c.graph) return { ...c, needs: chain(c.order), edges: [], waves: c.order.map((id) => [id]) };
  const writes = new Map<string, string>(); const runs = new Map<string, string>();
  const derive = (from: string | undefined, to: string, kind: "file" | "gate", file: string) => {
    if (!from || from === to || c.needs[to].includes(from)) return;
    c.needs[to].push(from); c.edges.push({ from, to, kind, file });
  };
  for (const m of ms) {
    for (const f of [...new Set<string>((m.steps || []).flatMap((s: any) => (Array.isArray(s?.files) ? s.files : [])))]) { derive(writes.get(f), m.id, "file", f); writes.set(f, m.id); }
    for (const f of gateFiles(m.gate)) { derive(runs.get(f), m.id, "gate", f); runs.set(f, m.id); }
  }
  return { ...c, waves: wavesOf(c.order, c.needs) };
}

/** The stage graph of a pipeline. A stage may not need an advisory stage: an advisory result never holds anything up. */
export function stageGraph(pipeline: any[]): Graph {
  const st = (Array.isArray(pipeline) ? pipeline : []).filter((s) => s && s.id);
  const c = core("stage", st, ["build", "gate", "commit"]);
  if (!c.graph) return { ...c, needs: chain(c.order), edges: [], waves: c.order.map((id) => [id]) };
  for (const id of new Set(c.order)) for (const n of c.needs[id]) if (st.find((x) => x.id === n)!.blocking === false) {
    c.nodeFaults.push({ id, kind: "advisory", need: n, text: `needs ${n}, which is advisory: an advisory stage only reports, so nothing can wait for its pass` });
    c.faults.push(`stage ${id}: needs ${n}, which is advisory: an advisory stage only reports, so nothing can wait for its pass`);
  }
  return { ...c, waves: wavesOf(c.order, c.needs) };
}

/** Plan faults of both graphs, for /factory validate and the plan check. */
export const graphFaults = (plan: any): string[] => [...milestoneGraph(plan).faults, ...(Array.isArray(plan?.pipeline) ? stageGraph(plan.pipeline).faults : [])];

/**
 * Which milestone merges next. Always the earliest-listed one that is not settled and whose needs are all merged:
 * so the order on the integration branch depends on the plan alone, never on which milestone finished first.
 * `settled`: merged, or paused for the human (a paused one does not hold up the others).
 */
export function nextInLine(g: Pick<Graph, "order" | "needs">, merged: Set<string>, settled: Set<string>): string | null {
  for (const id of g.order) if (!settled.has(id) && g.needs[id].every((n) => merged.has(n))) return id;
  return null;
}
/** Milestones that may start now: not started, and every need merged. */
export const readyToStart = (g: Pick<Graph, "order" | "needs">, merged: Set<string>, started: Set<string>): string[] =>
  g.order.filter((id) => !started.has(id) && g.needs[id].every((n) => merged.has(n)));
/** What can never start because something it needs (directly or not) is paused. */
export function blockedBy(g: Pick<Graph, "order" | "needs">, paused: Set<string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const id of g.order) { const n = g.needs[id].find((x) => paused.has(x) || out.has(x)); if (n) out.set(id, paused.has(n) ? n : out.get(n)!); }
  return out;
}

/** Where a stage stands for one milestone. A need is met by a pass, a waiver, a stage not run for this milestone, or a finished advisory stage. */
export type StageState = "pass" | "fail" | "advisory" | "skip" | "waived";
export const needMet = (s: StageState | undefined) => s === "pass" || s === "waived" || s === "skip" || s === "advisory";
/** Stages that may start now, and those that never will because a blocking stage they need failed. */
export function stagesReady(g: Pick<Graph, "order" | "needs">, done: Record<string, StageState>, running: Set<string>): { ready: string[]; stuck: string[] } {
  const ready: string[] = []; const stuck: string[] = [];
  for (const id of g.order) {
    if (done[id] || running.has(id)) continue;
    if (g.needs[id].some((n) => done[n] === "fail" || stuck.includes(n))) stuck.push(id);
    else if (g.needs[id].every((n) => needMet(done[n]))) ready.push(id);
  }
  return { ready, stuck };
}

/** One shared limit on processes: at most `n` run at once, the rest wait in the order they asked. */
export function limiter(n: number) {
  let active = 0; const queue: (() => void)[] = [];
  const release = () => { active--; const next = queue.shift(); if (next) { active++; next(); } };
  return {
    get active() { return active; }, get waiting() { return queue.length; },
    async run<T>(fn: () => Promise<T>): Promise<T> {
      if (active < Math.max(1, n)) active++; else await new Promise<void>((go) => queue.push(go));
      try { return await fn(); } finally { release(); }
    },
  };
}
