/** Factory window: state building and file snapshots. No pi APIs here, so it is testable on its own. */
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { allowedSummary } from "./regulator.ts";

const here = dirname(fileURLToPath(import.meta.url));
export const SNAPSHOTS = "factory/.snapshots";
export const APPROVED_COPY = "factory/.approved";
const SKIP = new Set(["factory", "node_modules", ".git", ".pi"]);

export function buildHtml(state: unknown): string {
  const html = readFileSync(join(here, "web", "index.html"), "utf8");
  const payload = JSON.stringify(state).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
  return html.replace("__INLINE_DATA__", payload);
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
  for (const m of plan.milestones) ms[m.id] = { id: m.id, goal: m.goal, gate: m.gate, status: "unknown", attempts: 0, minutes: 0, tokensOut: 0, turns: 0, blocked: 0, lint: 0, budget: 0, out: "" };
  let prevAt = 0, prevTok = 0, prevTurns = 0, active = "", lastRun = -1, lastStop = -1;
  events.forEach((e, i) => {
    const t = Date.parse(e.at);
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
    name: plan.name, root, approvals: live.approvals, running: live.running, scanning: live.scanning, elsewhere, currentId,
    budget: plan.budget || null, maxAttempts: plan.maxAttempts, humanGates: plan.humanGates || [],
    features: { lint: (plan.lint || []).length, rules: (plan.rules || []).length, commands: Object.keys(plan.commands || {}), allowed: allowedSummary(plan),
      refused: Object.entries(events.filter((e) => e.event === "regulated" && e.rule === "not-allowed").reduce((a: any, e: any) => (a[e.head] = (a[e.head] || 0) + 1, a), {})).map(([h, n]) => `${h}${(n as number) > 1 ? " ×" + n : ""}`) },
    milestones: plan.milestones.map((m: any) => ms[m.id]), snapshots: snapshotNames(root),
    events: events.slice(-150).map((e) => ({ at: e.at, event: e.event, milestone: e.milestone, pass: e.pass, attempt: e.attempt, by: e.by,
      step: e.step, verdict: e.verdict, text: e.summary || e.reason || (e.on && e.why ? `${e.on}: ${e.why}` : e.why) || (e.rule && e.command ? `${e.rule}: ${String(e.command).slice(0, 120)}` : e.rule) || e.path || e.file || (e.command ? String(e.command).slice(0, 140) : "") || (e.problems ? String(e.problems) : "") })),
    at: new Date().toISOString(),
  };
}
