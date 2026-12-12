/**
 * Graph runs (issue #149, split out of index.ts; issue #2): milestones whose needs are delivered are built at the same time,
 * each in its own worktree, and merged into the run's branch in plan order, with every delivered gate checked again after
 * each merge. What it needs comes in as a GraphRunHost.
 */
import { join } from "node:path";
import { snapshot, snapshotNames } from "../view/ui.ts";
import { blockedBy, milestoneGraph, nextInLine, readyToStart } from "../plan/graph.ts";
import { type StopKind } from "../store/db.ts";
import type { GateResult, Milestone, Pause, Place, Plan } from "../index.ts";

/** What this part of the run reads, changes and calls in the harness. */
export type GraphRunHost = {
  current: number;
  graphLogged: boolean;
  readonly lastCtx: any;
  readonly plan: Plan | null;
  readonly root: string;
  readonly running: boolean;
  G: { readonly on: boolean; readonly branch: string; readonly ident: string[] };
  buildWithWorkers: (m: Milestone, pl: Place, pause: Pause) => Promise<{ state: "done" | "halt"; last?: GateResult; }>;
  built: Map<string, Place>;
  commitAll: (msg: string, always?: boolean, dir?: string) => Promise<string>;
  deliver: (m: Milestone, pl?: Place, pause?: Pause) => Promise<boolean>;
  fanned: Set<string>;
  gate: (m: Milestone, dir?: string) => Promise<GateResult>;
  git: (args: string[], cwd?: string) => Promise<{ ok: boolean; out: string; }>;
  handedBack: Map<string, Place>;
  home: () => Place;
  inFlight: Set<string>;
  isDelivered: (m: Milestone) => boolean;
  linkShared: (dir: string) => void;
  lockBroken: () => boolean;
  log: (event: string, data?: Record<string, unknown>) => void;
  notWorker: Set<string>;
  paused: Map<string, string>;
  pausedKind: Map<string, "contract conflict" | "approach approval" | "approach too long" | "plan health" | "review findings left" | "light task escalated" | "budget used up" | "token cap" | "time cap" | "gate still red" | "locked file changed" | "you stopped it" | "pi was closed" | "finished" | "other">;
  placeOf: Map<string, Place>;
  pushState: (extra?: Record<string, unknown>) => void;
  recordMetrics: (ctx: any, reason?: string) => void;
  rv: () => string;
  serial: <T>(job: () => Promise<T>) => Promise<T>;
  stop: (ctx: any, why: string, level: string, kind: StopKind) => void;
  tail: (s: string, n?: number) => string;
  workerMilestone: (m: Milestone) => boolean;
};

export function makeGraphRun(h: GraphRunHost) {
  const { G, buildWithWorkers, built, commitAll, deliver, fanned, gate, git, handedBack, home, inFlight, isDelivered, linkShared, lockBroken, log, notWorker, paused, pausedKind, placeOf, pushState, recordMetrics, rv, serial, stop, tail, workerMilestone } = h;
  /** The milestone's own worktree. A branch kept from an earlier run (a paused milestone) is picked up where it stopped. */
  async function milestonePlace(m: Milestone): Promise<Place | null> {
    const name = `ms-${m.id}`.toLowerCase().replace(/[^a-z0-9-]/g, "-"); const dir = join(h.root, ".worktrees", name); const br = `factory/${name}`;
    await git(["worktree", "remove", "--force", dir]);
    const kept = (await git(["rev-parse", "--verify", "-q", `refs/heads/${br}`])).ok;
    const r = await serial(() => git(kept ? ["worktree", "add", "-q", dir, br] : ["worktree", "add", "-q", "-b", br, dir, "HEAD"]));
    if (!r.ok) { log("git-fault", { what: "worktree", name, out: r.out.slice(0, 300) }); return null; }
    // A kept branch was made before the latest approval: it takes what was approved since (#183), or a worker builds against old tests.
    if (kept) {
      const up = await serial(() => git(["-C", dir, ...G.ident, "merge", "--no-edit", "-q", "-m", `factory: ${m.id} takes the approved files`, G.branch]));
      if (!up.ok) { await git(["-C", dir, "merge", "--abort"]); log("git-fault", { what: "update", name, out: up.out.slice(0, 300) }); await git(["worktree", "remove", "--force", dir]); return null; }
    }
    linkShared(dir);
    const base = (await git(["merge-base", "HEAD", br])).out.slice(0, 12);
    const pl = { dir, branch: br, base }; placeOf.set(m.id, pl); return pl;
  }
  /** Merge a milestone's branch into the integration branch, in the order runGraph() decides. false: it conflicted and waits for the human. */
  async function mergeMilestone(m: Milestone, pl: Place, msg: string): Promise<{ ok: boolean; commit: string }> {
    return serial(async () => {
      const mr = await git([...G.ident, "merge", "--no-ff", "-q", "-m", msg.slice(0, 120), pl.branch]);
      if (!mr.ok) { await git(["merge", "--abort"]); log("git-fault", { what: "merge", milestone: m.id, branch: pl.branch, out: mr.out.slice(0, 300) }); await git(["worktree", "remove", "--force", pl.dir]); placeOf.delete(m.id); return { ok: false, commit: "" }; }
      await git(["worktree", "remove", "--force", pl.dir]); await git(["branch", "-D", pl.branch]); placeOf.delete(m.id);
      return { ok: true, commit: (await git(["rev-parse", "--short", "HEAD"])).out };
    });
  }
  /** After every merge: the gates of every delivered milestone, on the integration branch. A red one stops the run. */
  async function regressionFree(after: string, merged: Set<string>): Promise<boolean> {
    const red: string[] = [];
    for (const m of h.plan!.milestones.filter((x) => merged.has(x.id))) {
      if (lockBroken()) return false;
      const r = await gate(m); log("gate", { milestone: m.id, pass: r.pass, ms: r.ms, by: "harness-regression", out: tail(r.output, 30) });
      if (!r.pass) red.push(m.id);
    }
    if (!red.length) return true;
    log("regression", { milestone: after, red });
    stop(h.lastCtx, `${after}: after it was merged, the gate of ${red.join(", ")} is red on ${G.branch}, so it needs the human`, "warning", "other");
    return false;
  }
  /** One milestone, built by workers in its own worktree: gate, workers and rework if red, then its pipeline and its commit. */
  async function buildMilestone(m: Milestone): Promise<void> {
    const pause: Pause = (why, kind = "other") => { paused.set(m.id, why); pausedKind.set(m.id, kind); };
    try {
      const pl = await milestonePlace(m);
      if (!pl) return pause(`${m.id}: git could not make its worktree, so it needs the human`);
      if (lockBroken()) return;
      let r = await gate(m, pl.dir); log("gate", { milestone: m.id, pass: r.pass, ms: r.ms, by: "harness-scan", out: tail(r.output, 30) });
      if (!r.pass) {
        const w = await buildWithWorkers(m, pl, pause);
        if (w.state === "halt") return;
        r = w.last ?? await gate(m, pl.dir);
        if (!r.pass) { await commitAll(`${rv()}${m.id}: workers' work, gate still red`, false, pl.dir); handedBack.set(m.id, pl); return; }
      }
      if (await deliver(m, pl, pause)) built.set(m.id, pl);
    } catch (e: any) { pause(`${m.id}: ${String(e?.message || e).slice(0, 200)}`); }
  }
  /**
   * The graph scheduler. Every milestone whose needs are merged starts at once (within the shared worker limit); merges into the
   * integration branch happen strictly in line: always the earliest-listed milestone whose needs are merged (nextInLine), so the
   * branch does not depend on who finished first. A milestone for the main session waits until nothing is building, then the run
   * hands it over (index ≥ 0). A pause stops one milestone and what needs it; the run stops when nothing else can move.
   */
  async function runGraph(): Promise<{ index: number; result?: GateResult }> {
    const g = milestoneGraph(h.plan!); const ms = h.plan!.milestones; const byId = new Map(ms.map((m) => [m.id, m]));
    if (!h.graphLogged) { h.graphLogged = true; log("graph", { waves: g.waves, edges: g.edges }); }
    const merged = new Set(ms.filter(isDelivered).map((m) => m.id));
    const jobs = new Map<string, Promise<void>>(); h.current = -1;
    const started = () => new Set([...merged, ...built.keys(), ...handedBack.keys(), ...paused.keys(), ...jobs.keys(), ...fanned]);
    while (h.running) {
      for (const id of readyToStart(g, merged, started())) {
        const m = byId.get(id)!; if (notWorker.has(id)) continue;
        if (!workerMilestone(m)) { notWorker.add(id); continue; }
        inFlight.add(id); pushState();
        jobs.set(id, buildMilestone(m).finally(() => { inFlight.delete(id); jobs.delete(id); pushState(); }));
      }
      const id = nextInLine(g, merged, new Set([...merged, ...paused.keys()]));
      if (!id) break;
      const m = byId.get(id)!;
      if (built.has(id)) {
        if (lockBroken()) break;   // the merge is the delivery
        const pl = built.get(id)!; built.delete(id);
        const mr = await mergeMilestone(m, pl, `${rv()}${m.id}: ${m.goal}`);
        if (!h.running) break;
        if (!mr.ok) { paused.set(id, `${m.id}: its branch ${pl.branch} conflicts with ${G.branch} although the plan keeps their files apart, so it needs the human`); continue; }
        merged.add(id); snapshot(h.root, id);
        log("delivered", { milestone: id, commit: mr.commit, branch: G.branch }); recordMetrics(h.lastCtx);
        if (!(await regressionFree(id, merged))) break;
        continue;
      }
      if (jobs.has(id)) { await Promise.race(jobs.values()); continue; }
      // The main session's turn. It can do one thing at a time, in the project folder: nothing may be building meanwhile.
      if (jobs.size) { await Promise.race(jobs.values()); continue; }
      if (lockBroken()) break;
      const back = handedBack.get(id);
      if (back) {
        handedBack.delete(id);
        const mr = await mergeMilestone(m, back, `${rv()}${m.id}: workers' work (gate still red)`);
        if (!mr.ok) { paused.set(id, `${m.id}: its branch ${back.branch} conflicts with ${G.branch}, so it needs the human`); continue; }
      }
      const r = await gate(m); log("gate", { milestone: id, pass: r.pass, ms: r.ms, by: "harness-scan", out: tail(r.output, 30) });
      if (!r.pass) { h.current = ms.indexOf(m); return { index: h.current, result: r }; }
      if (!snapshotNames(h.root).includes(id)) snapshot(h.root, id);
      if (!(await deliver(m, home(), (why, kind = "other") => { paused.set(id, why); pausedKind.set(id, kind); }))) { if (!h.running) break; continue; }
      merged.add(id);
      if (!(await regressionFree(id, merged))) break;
    }
    await Promise.allSettled(jobs.values());
    if (!h.running) return { index: -2 };
    if (paused.size) {
      const waits = blockedBy(g, new Set(paused.keys()));
      const why = [...paused.values()].join("; ") + (waits.size ? `. Waiting on them: ${[...waits.keys()].join(", ")}` : "");
      // One kind for the stop: the one every paused milestone has, else the first one's (the card names the first milestone that waits).
      stop(h.lastCtx, paused.size > 1 ? `${paused.size} milestones need the human: ${why}` : why, "warning", pausedKind.get([...paused.keys()][0]) || "other");
      return { index: -2 };
    }
    return { index: -1 };
  }
  return { runGraph };
}
