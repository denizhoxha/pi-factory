/** Factory window: state building and file snapshots. No pi APIs here, so it is testable on its own. */
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, rmSync, statSync } from "node:fs";
import { isAbsolute, join, sep } from "node:path";
import { ROOT } from "../core/paths.ts";
import { allowedSummary } from "../core/regulator.ts";
import { INSTALLED } from "../project/bundles.ts";
import { DESIGN_DOC } from "../project/design.ts";
import { INSTALLED_FLOWS, PROJECT_FLOW, RESOLVED } from "../flow/flow.ts";
import { type DocGroup, docsView, type FlowView, stageAt, stageDocs } from "./flowview.ts";
import { PACK, packHash, TESTED } from "../flow/packs.ts";
import { downloadsView, readRecords } from "../plan/downloads.ts";

const here = ROOT;   // the package root: the shipped folders are there, not next to this file (#211)
export const SNAPSHOTS = "factory/.snapshots";
export const APPROVED_COPY = "factory/.approved";
const SKIP = new Set(["factory", "node_modules", ".git", ".pi"]);
/** What a project is called when its plan gives it no name (a plan a converter wrote, #87): its folder. */
export const folderName = (root: string) => (root.split("/").filter(Boolean).pop() || "project").replace(/\.nosync$/, "");

export function buildHtml(state: unknown): string {
  const html = readFileSync(join(here, "web", "index.html"), "utf8");
  const payload = JSON.stringify(state).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
  return html.replace("__INLINE_DATA__", () => payload);   // a function: the state may hold "$'" or "$&" (shell text in a session's lines), which a replacement string would expand
}

/** Copy the project's working files (not factory/, not dot folders) into factory/.snapshots/<name>. */
export function snapshot(root: string, name: string): void {
  const dest = join(root, SNAPSHOTS, name);
  rmSync(dest, { recursive: true, force: true }); mkdirSync(dest, { recursive: true });
  for (const entry of readdirSync(root)) {
    if (SKIP.has(entry) || entry.startsWith(".")) continue;
    const src = join(root, entry); const st = statSync(src);
    if (st.isFile() && st.size > 1_000_000) continue;
    cpSync(src, join(dest, entry), { recursive: true });
  }
}
export const snapshotNames = (root: string): string[] =>
  existsSync(join(root, SNAPSHOTS)) ? readdirSync(join(root, SNAPSHOTS)).filter((n) => !n.startsWith(".")) : [];

type Ev = Record<string, any>;
/** True when another pi process holds this project's run: the lock names a process id, and that process is alive. */
export function runAlive(root: string): boolean {
  try { const l = JSON.parse(readFileSync(join(root, "factory/.run.lock"), "utf8")); if (!l.pid || l.pid === process.pid) return false; process.kill(l.pid, 0); return true; } catch { return false; }
}
/**
 * Read an append-only .jsonl log without re-reading what was already read: the parsed lines are kept, and each call
 * reads only the bytes that were appended since the last one. A file that shrank or was replaced is read again from the start.
 * The logs stay the source of truth; this only makes the live window cheap on long projects.
 */
type Tail = { size: number; ino: number; mtime: number; rest: Buffer; items: any[] };
const tails = new Map<string, Tail>();
export function readJsonl(file: string): any[] {
  let st: ReturnType<typeof statSync>;
  try { st = statSync(file); } catch { tails.delete(file); return []; }
  let t = tails.get(file);
  if (!t || st.size < t.size || st.ino !== t.ino || (st.size === t.size && st.mtimeMs !== t.mtime)) { t = { size: 0, ino: st.ino, mtime: 0, rest: Buffer.alloc(0), items: [] }; tails.set(file, t); }
  if (st.size > t.size) {
    const fd = openSync(file, "r");
    try {
      const add = Buffer.alloc(st.size - t.size); const got = readSync(fd, add, 0, add.length, t.size);
      const all = Buffer.concat([t.rest, add.subarray(0, got)]); const cut = all.lastIndexOf(10);   // keep an unfinished last line for the next call
      if (cut >= 0) for (const l of all.subarray(0, cut).toString("utf8").split("\n")) { if (!l) continue; try { t.items.push(JSON.parse(l)); } catch { /* torn line */ } }
      t.rest = cut >= 0 ? all.subarray(cut + 1) : all; t.size += got;
    } finally { closeSync(fd); }
  }
  t.mtime = st.mtimeMs;
  return t.items;
}
export function readEvents(root: string): Ev[] { return readJsonl(join(root, "factory/progress.jsonl")).slice(); }

/** Everything the window shows, derived from plan.json and progress.jsonl, so any session can display any run. */
export function buildState(root: string, plan: any, live: { running: boolean; scanning: boolean; current: number; approvals: { ok: boolean; problems: string[] } }) {
  const events = readEvents(root);
  const ms: Record<string, any> = {};
  const fresh = () => { for (const m of plan.milestones) ms[m.id] = { id: m.id, goal: m.goal, gate: m.gate, status: "unknown", attempts: 0, minutes: 0, tokensOut: 0, turns: 0, blocked: 0, lint: 0, budget: 0, out: "" }; };
  fresh();
  let prevAt = 0, prevTok = 0, prevTurns = 0, active = "", lastRun = -1, lastStop = -1;
  events.forEach((e, i) => {
    const t = Date.parse(e.at);
    // An approval starts a task of its own: its M1 is not the M1 of the task before it (#94), so nothing is carried over.
    if (e.event === "approved") fresh();
    if (e.event === "run") { prevAt = t; prevTok = 0; prevTurns = 0; active = e.milestone || ""; lastRun = i; }
    if (e.event === "worker" && ms[e.milestone]) { const m = ms[e.milestone]; m.workers = (m.workers || 0) + 1; m.tokensOut += e.tokensOut || 0; m.minutes += (e.ms || 0) / 60000; }
    if (e.event === "stop") { lastStop = i; active = ""; }
    if (e.event === "gate" && ms[e.milestone]) {
      const m = ms[e.milestone]; m.status = e.pass ? "green" : "red"; if (e.out !== undefined) m.out = e.out;
      if (e.by === "harness") {
        m.attempts++; m.minutes += prevAt ? (t - prevAt) / 60000 : 0; m.tokensOut += Math.max(0, (e.tokensOut || 0) - prevTok); m.turns += Math.max(0, (e.turns || 0) - prevTurns);
        prevAt = t; prevTok = e.tokensOut || 0; prevTurns = e.turns || 0;
      } else if (!e.pass && lastRun >= lastStop) active = e.milestone;
    }
    if (e.event === "budget" && ms[e.milestone]) ms[e.milestone].budget++;
    if (active && ms[active]) { if (e.event === "blocked" || e.event === "regulated") ms[active].blocked++; if (e.event === "lint") ms[active].lint++; }
  });
  const last = events[events.length - 1];
  const elsewhere = !live.running && lastRun > lastStop && !!last && runAlive(root);
  const currentId = live.running && live.current >= 0 ? plan.milestones[live.current].id : elsewhere ? active : "";
  if (currentId && ms[currentId] && prevAt) ms[currentId].sinceMin = (Date.now() - prevAt) / 60000;
  return {
    name: plan.name || folderName(root), root, approvals: live.approvals, running: live.running, scanning: live.scanning, elsewhere, currentId,
    budget: plan.budget || null, maxAttempts: plan.maxAttempts, humanGates: plan.humanGates || [],
    features: { lint: (plan.lint || []).length, rules: (plan.rules || []).length, commands: Object.keys(plan.commands || {}), allowed: allowedSummary(plan),
      refused: Object.entries(events.filter((e) => e.event === "regulated" && e.rule === "not-allowed").reduce((a: any, e: any) => (a[e.head] = (a[e.head] || 0) + 1, a), {})).map(([h, n]) => `${h}${(n as number) > 1 ? " ×" + n : ""}`) },
    milestones: plan.milestones.map((m: any) => ms[m.id]), snapshots: snapshotNames(root),
    events: events.slice(-150).map((e) => ({ at: e.at, event: e.event, milestone: e.milestone, pass: e.pass, attempt: e.attempt, by: e.by,
      step: e.step, verdict: e.verdict, text: e.summary || e.reason || (e.on && e.why ? `${e.on}: ${e.why}` : e.why) || (e.rule && e.command ? `${e.rule}: ${String(e.command).slice(0, 120)}` : e.rule) || e.path || e.file || (e.command ? String(e.command).slice(0, 140) : "") || (e.problems ? String(e.problems) : "") })),
    at: new Date().toISOString(),
  };
}

// ---------- Documents and approval: what each stage of the flow wrote, and what an approval covers (#89, #90, #97) ----------
const json = (file: string): any => { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return null; } };
const NOT_YET = "(does not exist yet)";
/**
 * A document for the window. Only a file inside the project is read: no absolute path, no `..`, no hidden name
 * (.git, .env), and no link that leads out of the project.
 */
export function readDoc(root: string, path: unknown, max = 200_000): string {
  const p = String(path ?? "");
  if (!p || isAbsolute(p) || /[\\\0]/.test(p) || p.split("/").some((x) => x === "" || x.startsWith("."))) return "(not a file of this project)";
  try {
    const file = join(root, p);
    if (!statSync(file).isFile()) return NOT_YET;
    if (!realpathSync(file).startsWith(realpathSync(root) + sep)) return "(not a file of this project)";
    return readFileSync(file, "utf8").slice(0, max);
  } catch { return NOT_YET; }
}
/** The files under a folder of the project (or the file itself), relative to the project and sorted. Hidden names are left out. */
export function filesUnder(root: string, path: string, max = 300): string[] {
  const out: string[] = [];
  const walk = (p: string) => {
    let st; try { st = statSync(join(root, p)); } catch { return; }
    if (!st.isDirectory()) { if (out.length < max) out.push(p); return; }
    for (const n of readdirSync(join(root, p)).sort()) if (!n.startsWith(".")) walk(`${p}/${n}`);
  };
  walk(path.replace(/\/+$/, ""));
  return out;
}
/** Each stage's documents (stageDocs), read from the project: a folder's files, and the stage that was running when each file was made. */
export function projectStageDocs(root: string, stages: { id: string; kind: string; produces: string }[], extra: Record<string, string[]> = {}): Record<string, string[]> {
  const when = stageAt(readEvents(root));
  return stageDocs(stages, { files: (d) => filesUnder(root, d), extra, madeIn: (p) => { try { return when(statSync(join(root, p)).birthtimeMs); } catch { return ""; } } });
}

/** What a pinned pack or bundle is: scaffolding the project did not write. It is locked and hashed like every approved file, and shown as one line. */
export type Pin = { kind: "flow" | "bundle"; id: string; ref: string; dir: string; files: string[] };
/** The packs (tools/flow/<id>/) and bundles (tools/bundle/<id>/) copied into the project, with the files of each. */
export function pins(root: string): Pin[] {
  return ([["flow", INSTALLED_FLOWS, PACK], ["bundle", INSTALLED, "bundle.json"]] as const).flatMap(([kind, at, manifest]) => {
    let ids: string[] = []; try { ids = readdirSync(join(root, at)).filter((n) => !n.startsWith(".") && statSync(join(root, at, n)).isDirectory()).sort(); } catch { /* none installed */ }
    return ids.map((id) => { const v = (json(join(root, at, id, manifest)) || json(join(root, at, id, "flow.json")) || {}).version;
      return { kind, id, ref: v ? `${id}@${v}` : id, dir: `${at}/${id}`, files: filesUnder(root, `${at}/${id}`, 5000) }; });
  });
}
/** What is known of a pin's own test: a pack's last self-test is on record with the hash of the folder it ran on; a bundle's examples run in pi-factory's suite or at the Plan stage. */
function pinTested(root: string, p: Pin, hash: string): string {
  if (p.kind === "bundle") return ["external", "derived"].includes(json(join(root, p.dir, ".origin.json"))?.source) ? "its examples ran at the Plan stage" : "built-in, tested with pi-factory";
  const rec = (json(join(root, TESTED)) || {})[p.ref];
  return !rec ? "no self-test on record" : rec.sha256 === hash ? "self-test passed" : "changed since its self-test";
}
/**
 * What an approval covers, for the person who gives it (#97): the documents to judge, grouped by the stage that wrote them,
 * and the pinned scaffolding, one line per pack or bundle. `files` is every file the approval hashes; nothing is left out of
 * it here, the list is only told apart. A document two stages list is judged where it was last worked on. A stage's
 * document that the approval does not cover is listed as `open`: it can be read, it is not locked.
 */
export function approvalView(root: string, files: string[], stages: DocGroup[] = []) {
  const pinned = pins(root).map((p) => ({ ...p, files: files.filter((f) => f.startsWith(p.dir + "/")) })).filter((p) => p.files.length)
    .map((p) => { const hash = packHash(join(root, p.dir)); return { ...p, hash, tested: pinTested(root, p, hash) }; });
  const own = files.filter((f) => !pinned.some((p) => f.startsWith(p.dir + "/")));
  const left = new Set(own); const groups: { title: string; files: string[]; open: string[] }[] = [];
  for (const g of [...stages].reverse()) {
    const mine = g.docs.map((d) => d.path).filter((f) => left.delete(f));
    const open = g.docs.filter((d) => d.state !== "missing" && !own.includes(d.path)).map((d) => d.path);
    if (mine.length || open.length) groups.unshift({ title: `${g.n} · ${g.title}`, files: mine, open });
  }
  const flow = [PROJECT_FLOW, RESOLVED].filter((f) => left.delete(f));
  if (flow.length) groups.push({ title: "Flow", files: flow, open: [] });
  if (left.size) groups.push({ title: "Other", files: [...left], open: [] });
  // What the harness will fetch once this is approved (downloads.ts): the person approves each address with the plan.
  let plan: any = null; try { plan = JSON.parse(readFileSync(join(root, "factory/plan.json"), "utf8")); } catch { /* no plan to read */ }
  return { groups, pinned, downloads: downloadsView(plan, readRecords(root)), documents: own.length, counts: { documents: own.length, pinned: Object.fromEntries(pinned.map((p) => [p.ref, p.files.length])) } };
}

/**
 * The Documents tab (#89), from the project's files: one group per stage of the flow with its documents and checks
 * (docsView), the product code (what the plan's steps write; before a plan has steps, the project's other files), and the
 * pinned packs and bundles, one line each.
 */
const DECISIONS = "factory/draft/DECISIONS.md";
export function docsFor(root: string, o: { view: FlowView | null; planning: any; plan: any; mode: string; approvals: { ok: boolean; problems: string[] }; changed: string[]; product: string[]; working: boolean;
  /** The flow documents the approval covers besides the plan's approved list (`folder/**`, or a file). */ docs?: string[] }) {
  const stages = o.view?.stages || []; const P = o.planning; const lastId = stages.map((s) => s.id).pop();
  const planned = () => readEvents(root).some((e) => e.event === "planning" && e.stage === lastId);   // a light plan is not a stage of the flow
  const at = !P ? (o.plan ? stages.length : -1) : P.light ? (planned() ? stages.length : -1) : P.active ? stages.findIndex((s) => s.id === P.stage) : stages.length;
  // The interview's summary is the engine's own (the `decisions` check reads it), whatever the flow says the stage produces:
  // A pack's first stage may name a folder for its brief and PRD (#107), and still writes the decisions.
  const files = projectStageDocs(root, stages, { interview: [DECISIONS].filter((f) => existsSync(join(root, f))), design: [DESIGN_DOC].filter((f) => existsSync(join(root, f))), tests: o.mode === "change" ? ["factory/tests.json"] : [], plan: o.product.filter((f) => f.startsWith("tools/")) });
  const since: Record<string, string> = {};
  for (const x of o.approvals.problems) { const m = /^(.+): (changed after approval|added after approval|missing)$/.exec(x); if (m) since[m[1]] = m[2] === "missing" ? "deleted" : m[2] === "added after approval" ? "new" : "changed"; }
  const covered = (p: string) => [...(o.plan?.approved || []), ...(o.docs || [])].some((pat: string) => (pat.endsWith("/**") ? p.startsWith(pat.slice(0, -2)) : p === pat));
  const view = docsView({ stages, at, files, since, changed: o.changed, problems: P?.active && !P.light && !o.working ? P.problems || [] : null,
    exists: (p) => existsSync(join(root, p)), locked: (p) => o.approvals.ok && !P?.active && covered(p),
    evidence: (id) => [`factory/evidence/planning/${id}.txt`, `factory/evidence/planning/${id}.beforeAccept.txt`].filter((f) => existsSync(join(root, f))) });
  const listed = new Set(Object.values(files).flat()); const folders = stages.map((s) => s.produces).filter((p) => p.endsWith("/"));
  const steps = [...new Set<string>((o.plan?.milestones || []).flatMap((m: any) => (m.steps || []).flatMap((s: any) => s.files || [])))].filter((f) => existsSync(join(root, f)));
  const code = steps.length ? steps : o.product.filter((f) => !f.startsWith("tools/") && !listed.has(f) && !folders.some((d) => f.startsWith(d)));
  return { ...view, code, pinned: pins(root).map((p) => ({ kind: p.kind, ref: p.ref, dir: p.dir, files: p.files.length })) };
}
