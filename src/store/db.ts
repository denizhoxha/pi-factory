/**
 * The store: one SQLite file for every project on this machine.
 *
 * Three layers, one job each:
 *   1. The project's log files (factory/progress.jsonl, factory/agents.jsonl) are the source of truth. A run only appends to them.
 *   2. An in-memory tail cache (ui.ts readJsonl) serves the live window.
 *   3. This store is the queryable index over time and across projects: history, trends, value numbers, and where every
 *      session physically lives (its log file, folder, worktree, branch, commit and the files it changed).
 *
 * Everything here is derived by code and can be rebuilt from the logs at any time (`/factory db rebuild`); only the
 * stop-by-stop data points are kept here alone. No model reads or writes it. If this Node has no built-in SQLite,
 * every function does nothing and the factory works as before.
 */
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const DB_FILE = process.env.PI_FACTORY_DB || join(homedir(), ".pi-factory", "metrics.db");
const VERSION = 2;
let db: any = null; let tried = false;

const DERIVED = `
  CREATE TABLE IF NOT EXISTS projects (root TEXT PRIMARY KEY, name TEXT, first_seen TEXT, last_seen TEXT);
  CREATE TABLE IF NOT EXISTS sessions (root TEXT, id TEXT, revision INTEGER, run INTEGER, role TEXT, milestone TEXT, stage TEXT, step TEXT, rework INTEGER, model TEXT,
    started INTEGER, ended INTEGER, turns INTEGER, tokens_in INTEGER, tokens_out INTEGER, cost REAL, verdict TEXT,
    pi_session TEXT, log_file TEXT, cwd TEXT, worktree TEXT, branch TEXT, commit_sha TEXT, summary TEXT, parent TEXT, PRIMARY KEY (root, id));
  CREATE TABLE IF NOT EXISTS session_files (root TEXT, session_id TEXT, path TEXT, off_plan INTEGER, PRIMARY KEY (root, session_id, path));
  CREATE TABLE IF NOT EXISTS events (root TEXT, n INTEGER, at TEXT, event TEXT, milestone TEXT, stage TEXT, pass INTEGER, data TEXT, PRIMARY KEY (root, n));
  CREATE INDEX IF NOT EXISTS sessions_started ON sessions (root, started);
  CREATE INDEX IF NOT EXISTS sessions_pi ON sessions (pi_session);
  CREATE INDEX IF NOT EXISTS sessions_parent ON sessions (root, parent);
  CREATE INDEX IF NOT EXISTS files_path ON session_files (root, path);
  CREATE INDEX IF NOT EXISTS events_event ON events (root, event);`;
const KEPT = `
  CREATE TABLE IF NOT EXISTS snapshots (root TEXT, at TEXT, reason TEXT, revision INTEGER, sessions INTEGER, turns INTEGER, tokens_in INTEGER, tokens_out INTEGER,
    reasoning INTEGER, cache_read INTEGER, cost REAL, tool_calls INTEGER, tool_errors INTEGER, wall_ms INTEGER, human_ms INTEGER, red_gates INTEGER, reworks INTEGER,
    delivered INTEGER, milestones INTEGER, signals_high INTEGER, signals_medium INTEGER, PRIMARY KEY (root, at));
  CREATE TABLE IF NOT EXISTS signals (root TEXT, at TEXT, level TEXT, title TEXT, evidence TEXT);
  CREATE INDEX IF NOT EXISTS signals_root ON signals (root, at);`;

function open(): any {
  if (tried) return db; tried = true;
  try {
    const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
    mkdirSync(dirname(DB_FILE), { recursive: true });
    db = new DatabaseSync(DB_FILE);
    db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 2000;");
    const v = (db.prepare("PRAGMA user_version").get() as any).user_version as number;
    // A schema change never needs a hand-written migration for derived tables: they are dropped and filled again from the logs.
    if (v !== VERSION) db.exec("DROP TABLE IF EXISTS sessions; DROP TABLE IF EXISTS session_files; DROP TABLE IF EXISTS events; DROP TABLE IF EXISTS projects;");
    // The mother link was added later. An existing store gets the column in place, so sessions of projects whose logs are gone are kept.
    try { if (v === VERSION && !(db.prepare("PRAGMA table_info(sessions)").all() as any[]).some((c) => c.name === "parent")) db.exec("ALTER TABLE sessions ADD COLUMN parent TEXT"); } catch { /* table is created below */ }
    db.exec(DERIVED + KEPT + `PRAGMA user_version = ${VERSION};`);
    // Which models did the work up to a stop (#105). The data points are kept, so a store gets the column in place: its older rows have no value and read as "unknown".
    if (!(db.prepare("PRAGMA table_info(snapshots)").all() as any[]).some((c) => c.name === "models")) db.exec("ALTER TABLE snapshots ADD COLUMN models TEXT");
  } catch { db = null; }
  return db;
}
export const dbAvailable = () => !!open();
/** A session's model, in SQL: a row without one (recorded before the model was kept, or a session that never answered) reads as "unknown". */
const MODEL = (col = "model") => `CASE WHEN COALESCE(${col}, '') = '' THEN 'unknown' ELSE ${col} END`;
/** What a session is counted under: its model, and the level of thinking it was started with when one was set (#280), so two levels of one model can be compared. */
export const modelLabel = (r: { model?: string; thinking?: string }): string => (r.model && r.thinking ? `${r.model} · ${r.thinking}` : r.model || "");
const J = (s: string) => { try { return JSON.parse(s || "{}"); } catch { return {}; } };

/** Bring the store up to date with one project's logs. Idempotent: rows are replaced, never duplicated; a log that was started over is read again. */
export function syncDb(root: string, name: string, recs: any[], events: any[], logs: Record<string, string> = {}): void {
  const d = open(); if (!d) return;
  try {
    const now = new Date().toISOString();
    const approved = events.filter((e) => e.event === "approved").map((e) => Date.parse(e.at));
    d.exec("BEGIN");
    d.prepare("INSERT INTO projects (root, name, first_seen, last_seen) VALUES (?, ?, ?, ?) ON CONFLICT (root) DO UPDATE SET name = excluded.name, last_seen = excluded.last_seen").run(root, name, events[0]?.at || now, now);
    const s = d.prepare(`INSERT OR REPLACE INTO sessions (root, id, revision, run, role, milestone, stage, step, rework, model, started, ended, turns, tokens_in, tokens_out, cost, verdict,
      pi_session, log_file, cwd, worktree, branch, commit_sha, summary, parent) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const delF = d.prepare("DELETE FROM session_files WHERE root = ? AND session_id = ?");
    const insF = d.prepare("INSERT OR REPLACE INTO session_files (root, session_id, path, off_plan) VALUES (?, ?, ?, ?)");
    for (const r of recs) {
      const id = String(r.id);
      s.run(root, id, approved.filter((t) => t <= r.started).length, r.run || 0, r.role || "", r.milestone || "", r.stage || "", r.step || "", r.rework || 0, modelLabel(r),
        r.started || 0, r.ended || null, r.turns || 0, r.tokensIn || 0, r.tokensOut || 0, r.cost || 0, r.verdict || "",
        r.piSession || (r.role === "main" ? "" : id), r.logFile || logs[id] || logs[r.piSession || ""] || "", r.cwd || (r.worktree ? r.worktree : "."), r.worktree || "", r.branch || "", r.commit || "",
        String(r.summary || "").slice(0, 600), r.role === "main" ? "" : r.parent || "");
      delF.run(root, id);
      const off = new Set<string>(r.offPlan || []);
      for (const f of new Set<string>([...(r.changed || []), ...off])) insF.run(root, id, f, off.has(f) ? 1 : 0);
    }
    const first = d.prepare("SELECT at FROM events WHERE root = ? AND n = 0").get(root) as any;
    let have = (d.prepare("SELECT COALESCE(MAX(n), -1) AS n FROM events WHERE root = ?").get(root) as any).n as number;
    if ((first && first.at !== (events[0]?.at || "")) || have >= events.length) { d.prepare("DELETE FROM events WHERE root = ?").run(root); have = -1; }
    const e = d.prepare("INSERT OR REPLACE INTO events (root, n, at, event, milestone, stage, pass, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
    for (let i = have + 1; i < events.length; i++) { const { at, event, milestone, stage, pass, out, text, ...rest } = events[i];
      e.run(root, i, at || "", event || "", milestone || "", stage || "", pass === undefined ? null : pass ? 1 : 0, JSON.stringify(rest).slice(0, 3000)); }
    d.exec("COMMIT");
  } catch { try { d.exec("ROLLBACK"); } catch { /* nothing open */ } }
}

/** Forget what was derived for one project, so the next sync reads its logs from the start. The data points over time are kept. */
export function forgetProject(root: string): void {
  const d = open(); if (!d) return;
  try { for (const t of ["sessions", "session_files", "events"]) d.prepare(`DELETE FROM ${t} WHERE root = ?`).run(root); } catch { /* optional */ }
}

/** One data point of the project's state, taken by code when a run stops: the totals so far and the signals above the thresholds. */
export function snapshotDb(root: string, reason: string, a: any, extra: { revision: number; sessions: number; delivered: number; milestones: number }): void {
  const d = open(); if (!d) return;
  try {
    const at = new Date().toISOString(); const T = a.totals, H = a.harness;
    d.prepare(`INSERT OR REPLACE INTO snapshots (root, at, reason, revision, sessions, turns, tokens_in, tokens_out, reasoning, cache_read, cost, tool_calls, tool_errors, wall_ms, human_ms,
      red_gates, reworks, delivered, milestones, signals_high, signals_medium, models) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(root, at, reason.slice(0, 200), extra.revision, extra.sessions, T.turns, T.input, T.output, T.reasoning, T.cacheRead, T.cost, T.toolCalls, T.toolErrors, T.wallMs, T.humanMs,
        H.redGates, H.reworks, extra.delivered, extra.milestones, a.signals.filter((x: any) => x.level === "high").length, a.signals.filter((x: any) => x.level === "medium").length,
        (a.models || []).map((m: any) => m.model).join(", "));
    const s = d.prepare("INSERT INTO signals (root, at, level, title, evidence) VALUES (?, ?, ?, ?, ?)");
    for (const x of a.signals) s.run(root, at, x.level, String(x.title).replace(/\s*×\d+/g, "").replace(/\b\d+(\.\d+)?k?\b\s*/g, "").trim(), String(x.evidence || "").slice(0, 400));
  } catch { /* the store is optional */ }
}

// ---------- value: what the factory delivered, what it cost, and what it caught ----------
const NOT_CLEAN = (v: string) => !!v && !/^(done|ok)$/.test(v) && !/note/.test(v) && !/^0 /.test(v) && !/must-fix/.test(v);
/** Why a run stopped, as a kind. The harness sets it where the stop is raised (#127); the window's cards and the metrics read it. */
export const STOP_KINDS = ["contract conflict", "approach approval", "approach too long", "plan health", "review findings left", "review gave no verdict", "light task escalated", "budget used up", "token cap", "time cap", "gate still red",
  "locked file changed", "you stopped it", "pi was closed", "finished", "other"] as const;
export type StopKind = (typeof STOP_KINDS)[number];
/**
 * The kind of a stop in a log written before stops carried one: read from its text. "approved files changed" is tested first,
 * because that text ends with file names and those can hold any of the other words (`src/budget.js`, `docs/cap.md`).
 */
export const stopKind = (reason: string): StopKind =>
  /approved files changed|approach note changed/.test(reason) ? "locked file changed"
  : /conflicts with the contract/.test(reason) ? "contract conflict" : /approach note is ready/.test(reason) ? "approach approval" : /approach note took too long/.test(reason) ? "approach too long" : /plan may be wrong/.test(reason) ? "plan health"
  : /open findings|did not pass/.test(reason) ? "review findings left" : /did not run to a verdict/.test(reason) ? "review gave no verdict" : /bigger than a light task/.test(reason) ? "light task escalated" : /budget/.test(reason) ? "budget used up" : /its time cap/.test(reason) ? "time cap" : /\bcap\b/.test(reason) ? "token cap"
  : /still red after/.test(reason) ? "gate still red" : /stopped by the human/.test(reason) ? "you stopped it"
  : /pi was closed|ended without stopping/.test(reason) ? "pi was closed" : /gates are green|every milestone/i.test(reason) ? "finished" : "other";
/** The kind of a logged stop: the one it carries, else (an older log) the one its text shows. */
export const stopKindOf = (e: { kind?: unknown; reason?: unknown }): StopKind =>
  (STOP_KINDS as readonly unknown[]).includes(e.kind) ? (e.kind as StopKind) : stopKind(String(e.reason || ""));
const NEEDS_YOU = new Set(["contract conflict", "approach approval", "approach too long", "plan health", "review findings left", "review gave no verdict", "light task escalated", "budget used up", "token cap", "time cap", "gate still red", "locked file changed", "other"]);

/** The numbers that say whether the factory is worth it, for one project. Counted from the stored events and sessions. */
export function value(root: string): any {
  const d = open(); if (!d) return null;
  try {
    const ev = (d.prepare("SELECT at, event, milestone, stage, pass, data FROM events WHERE root = ? ORDER BY n").all(root) as any[]).map((e) => ({ ...J(e.data), at: e.at, event: e.event, milestone: e.milestone, stage: e.stage, pass: e.pass }));
    const ses = d.prepare("SELECT id, role, milestone, stage, started, ended, tokens_out, cost, verdict FROM sessions WHERE root = ?").all(root) as any[];
    const build = ses.filter((s) => s.milestone);
    const delivered = [...new Set(ev.filter((e) => e.event === "delivered").map((e) => e.milestone))];
    const of = (m: string) => build.filter((s) => s.milestone === m);
    const sum = (xs: any[], k: string) => xs.reduce((n, x) => n + (x[k] || 0), 0);
    const dl = build.filter((s) => delivered.includes(s.milestone));
    // first time right: delivered with no rework round and no worker that ended badly
    const firstTime = delivered.filter((m) => !ev.some((e) => e.event === "rework" && e.milestone === m) && !of(m).some((s) => s.role === "worker" && NOT_CLEAN(s.verdict)));
    // review: what it found, what the build fixed by itself, what came back to the human
    const stages = ev.filter((e) => e.event === "stage" && e.by !== "human");
    const keys = [...new Set(stages.map((e) => `${e.milestone}/${e.stage}`))];
    let found = 0, left = 0, withFindings = 0;
    for (const k of keys) { const mine = stages.filter((e) => `${e.milestone}/${e.stage}` === k); const f = Math.max(...mine.map((e) => e.found ?? e.mustFix ?? 0)); const last = mine[mine.length - 1];
      found += f; left += last.mustFix || 0; if (f > 0) withFindings++; }
    // the human: how often asked, for what, and how long the build then waited
    const stops = ev.filter((e) => e.event === "stop").map((e) => ({ at: e.at, kind: stopKindOf(e) }));
    const kinds = new Map<string, number>(); for (const s of stops) kinds.set(s.kind, (kinds.get(s.kind) || 0) + 1);
    let waitMs = 0, waits = 0;
    for (const s of stops) { if (!NEEDS_YOU.has(s.kind)) continue;
      const next = ev.find((e) => e.at > s.at && ["run", "approved", "approach-approved", "approach-rejected", "replan", "plan-health-waived"].includes(e.event));
      if (next) { waitMs += Math.max(0, Date.parse(next.at) - Date.parse(s.at)); waits++; } }
    const bad = build.filter((s) => NOT_CLEAN(s.verdict));
    const n = (name: string, pred: (e: any) => boolean = () => true) => ev.filter((e) => e.event === name && pred(e)).length;
    return {
      delivered: delivered.length, sessions: build.length, tokensOut: sum(build, "tokens_out"), cost: sum(build, "cost"),
      perDelivered: delivered.length ? { tokens: Math.round(sum(dl, "tokens_out") / delivered.length), cost: sum(dl, "cost") / delivered.length,
        ms: Math.round(dl.reduce((x, s) => x + Math.max(0, (s.ended || s.started) - s.started), 0) / delivered.length) } : null,
      firstTime: firstTime.length,
      review: { stages: keys.length, withFindings, found, fixedByBuild: Math.max(0, found - left), left, fixes: n("fix"), fixesMerged: n("fix", (e) => !!e.merged), askedYou: n("stage-blocked") },
      human: { stops: [...kinds.entries()].map(([kind, count]) => ({ kind, count })).sort((a, b) => b.count - a.count), asked: stops.filter((s) => NEEDS_YOU.has(s.kind)).length, waitMs, waits,
        decisions: n("approved") + n("approach-approved") + n("approach-rejected") + n("plan-health-waived") + n("replan") + n("answer") },
      notClean: { sessions: bad.length, tokensOut: sum(bad, "tokens_out"), cost: sum(bad, "cost") },
      caught: { planHealth: n("plan-health"), quickRefused: n("quickcheck", (e) => (e.findings || 0) > 0), reworks: n("rework"), fixesRejected: n("fix", (e) => !e.merged), blockedCommands: n("blocked") + n("regulated"),
        lint: n("lint"), offList: n("off-list"), lockViolations: n("lock-violation"), budget: n("budget") + n("approach-budget"), caps: n("cap"), escalations: n("escalate") },
    };
  } catch { return null; }
}

/**
 * Which model did the work (#105), for one project: per model its sessions, tokens, cost and time, the same per role, how
 * many of its sessions were a rework or did not end clean, and the red gates of the milestones it built. A red gate is
 * counted for a model only when one model built that milestone in that approval revision; the others are in `redGatesShared`.
 */
export function byModel(root: string): { models: any[]; redGatesShared: number } {
  const d = open(); if (!d) return { models: [], redGatesShared: 0 };
  try {
    const rows = d.prepare(`SELECT ${MODEL()} AS model, CASE WHEN role = 'main' AND stage = 'planning' THEN 'planning (main session)' WHEN role = 'main' THEN 'build (main session)' ELSE role END AS role,
        COUNT(*) AS sessions, SUM(turns) AS turns, SUM(tokens_in) AS tokens_in, SUM(tokens_out) AS tokens_out, SUM(cost) AS cost, SUM(COALESCE(ended, started) - started) AS ms,
        SUM(CASE WHEN rework > 0 THEN 1 ELSE 0 END) AS reworks,
        SUM(CASE WHEN verdict IN ('', 'done', 'ok') OR verdict LIKE '%note%' OR verdict LIKE '%must-fix%' OR verdict LIKE '0 %' THEN 0 ELSE 1 END) AS not_clean
        FROM sessions WHERE root = ? GROUP BY 1, 2 ORDER BY tokens_out DESC, 1, 2`).all(root) as any[];
    const models = new Map<string, any>();
    for (const r of rows) { const m = models.get(r.model) || { model: r.model, sessions: 0, turns: 0, tokens_in: 0, tokens_out: 0, cost: 0, ms: 0, reworks: 0, not_clean: 0, red_gates: 0, roles: [] }; models.set(r.model, m);
      for (const k of ["sessions", "turns", "tokens_in", "tokens_out", "cost", "ms", "reworks", "not_clean"]) m[k] += r[k]; m.roles.push(r); }
    // Who built a milestone: its workers, its fixers and the main session, in the approval revision the gate ran in.
    const built = new Map<string, Set<string>>();
    for (const b of d.prepare(`SELECT DISTINCT ${MODEL()} AS model, milestone, revision FROM sessions WHERE root = ? AND milestone <> '' AND role IN ('worker', 'fixer', 'main')`).all(root) as any[]) {
      const k = `${b.revision}/${b.milestone}`; built.set(k, (built.get(k) || new Set<string>()).add(b.model)); }
    let revision = 0, redGatesShared = 0;
    for (const e of d.prepare("SELECT event, milestone, pass, data FROM events WHERE root = ? AND event IN ('approved', 'gate') ORDER BY n").all(root) as any[]) {
      if (e.event === "approved") { revision++; continue; }
      if (e.pass !== 0 || J(e.data).by !== "harness") continue;
      const by = [...(built.get(`${revision}/${e.milestone}`) || [])];
      if (by.length === 1) models.get(by[0])!.red_gates++; else redGatesShared++;
    }
    return { models: [...models.values()].sort((a, b) => b.tokens_out - a.tokens_out), redGatesShared };
  } catch { return { models: [], redGatesShared: 0 }; }
}

/** What the Metrics tab shows over time: this project stop by stop, per milestone and role, every project side by side. */
export function trend(root: string): any {
  const d = open(); if (!d) return null;
  try {
    const projects = d.prepare(`SELECT p.name, p.root, p.last_seen, COUNT(s.id) AS sessions, COALESCE(SUM(s.tokens_out), 0) AS tokens_out, COALESCE(SUM(s.cost), 0) AS cost,
        (SELECT COUNT(*) FROM events e WHERE e.root = p.root AND e.event = 'run') AS runs
        FROM projects p LEFT JOIN sessions s ON s.root = p.root AND s.milestone <> '' GROUP BY p.root ORDER BY p.last_seen DESC LIMIT 20`).all() as any[];
    for (const p of projects) { const v = value(p.root); p.delivered = v?.delivered || 0; p.first_time = v?.firstTime || 0; p.per_delivered = v?.perDelivered?.cost ?? null; p.not_clean_tokens = v?.notClean.tokensOut || 0; p.asked = v?.human.asked || 0; }
    return {
      file: DB_FILE, value: value(root),
      stops: (d.prepare("SELECT at, reason, revision, COALESCE(NULLIF(models, ''), 'unknown') AS models, sessions, turns, tokens_out, reasoning, cost, tool_calls, tool_errors, red_gates, reworks, delivered, milestones, signals_high, signals_medium FROM snapshots WHERE root = ? ORDER BY at DESC LIMIT 30").all(root) as any[]).reverse(),
      byMilestone: d.prepare(`SELECT milestone, COUNT(*) AS sessions, SUM(tokens_out) AS tokens_out, SUM(cost) AS cost, SUM(COALESCE(ended, started) - started) AS ms,
        SUM(CASE WHEN role = 'worker' THEN tokens_out ELSE 0 END) AS workers, SUM(CASE WHEN role IN ('reviewer', 'fixer') THEN tokens_out ELSE 0 END) AS review,
        SUM(CASE WHEN role = 'main' THEN tokens_out ELSE 0 END) AS main,
        SUM(CASE WHEN verdict IN ('', 'done', 'ok') OR verdict LIKE '%note%' OR verdict LIKE '%must-fix%' OR verdict LIKE '0 %' THEN 0 ELSE 1 END) AS not_clean
        FROM sessions WHERE root = ? AND milestone <> '' GROUP BY milestone ORDER BY MIN(started)`).all(root),
      projects,
      // The same split for every project (#105): two runs of one plan with different models are two rows to compare.
      byModel: byModel(root),
      models: d.prepare(`SELECT p.name, p.root, ${MODEL("s.model")} AS model, COUNT(*) AS sessions, SUM(s.tokens_out) AS tokens_out, SUM(s.cost) AS cost, SUM(COALESCE(s.ended, s.started) - s.started) AS ms,
        SUM(CASE WHEN s.rework > 0 THEN 1 ELSE 0 END) AS reworks
        FROM sessions s JOIN projects p ON p.root = s.root GROUP BY s.root, 3 ORDER BY p.last_seen DESC, p.root, tokens_out DESC LIMIT 60`).all(),
      repeated: d.prepare("SELECT title, COUNT(DISTINCT at) AS times FROM signals WHERE root = ? GROUP BY title HAVING times >= 2 ORDER BY times DESC LIMIT 8").all(root),
    };
  } catch { return null; }
}

// ---------- location: where a session lives, and which sessions touched a file ----------
const LOC = `s.id, s.root, p.name AS project, s.role, s.milestone, s.stage, s.step, s.rework, s.revision, s.model, s.started, s.ended, s.tokens_out, s.cost, s.verdict,
  s.pi_session, s.log_file, s.cwd, s.worktree, s.branch, s.commit_sha, s.parent`;
/** Find sessions by the start of their id (or of the pi session id), in any project. */
export function whereSession(prefix: string): any[] {
  const d = open(); if (!d || !/^[\w-]{4,}$/.test(prefix)) return [];
  try { return (d.prepare(`SELECT ${LOC} FROM sessions s JOIN projects p ON p.root = s.root WHERE s.id LIKE ? OR s.pi_session LIKE ? ORDER BY s.started DESC LIMIT 12`).all(`${prefix}%`, `${prefix}%`) as any[])
    .map((r) => ({ ...r, files: (d.prepare("SELECT path, off_plan FROM session_files WHERE root = ? AND session_id = ? ORDER BY path").all(r.root, r.id) as any[]) })); } catch { return []; }
}
/** Every session whose commit changed this file, oldest first. */
export function fileHistory(root: string, path: string): any[] {
  const d = open(); if (!d) return [];
  try { return d.prepare(`SELECT ${LOC}, f.off_plan FROM session_files f JOIN sessions s ON s.root = f.root AND s.id = f.session_id JOIN projects p ON p.root = s.root
    WHERE f.root = ? AND f.path = ? ORDER BY s.started`).all(root, path) as any[]; } catch { return []; }
}
/** What is in the store, for `/factory db`. */
export function stats(root: string): any {
  const d = open(); if (!d) return null;
  try { const c = (t: string, w = "") => (d.prepare(`SELECT COUNT(*) AS n FROM ${t} ${w}`).get(...(w ? [root] : [])) as any).n;
    return { file: DB_FILE, version: VERSION, projects: c("projects"), models: d.prepare(`SELECT ${MODEL()} AS model, COUNT(*) AS sessions FROM sessions WHERE root = ? GROUP BY 1 ORDER BY sessions DESC, 1`).all(root), here: { sessions: c("sessions", "WHERE root = ?"), files: c("session_files", "WHERE root = ?"), events: c("events", "WHERE root = ?"), stops: c("snapshots", "WHERE root = ?") },
      all: { sessions: c("sessions"), events: c("events") } }; } catch { return null; }
}

/**
 * What each pi session of the human cost in full: its own turns plus every session it started (workers, reviewers,
 * fixers, checks). One row per mother session, newest first. Sessions recorded before the link existed have no mother
 * and are summed under "".
 */
export function families(root: string): any[] {
  const d = open(); if (!d) return [];
  try {
    return d.prepare(`SELECT CASE WHEN role = 'main' THEN pi_session ELSE parent END AS mother,
        GROUP_CONCAT(DISTINCT ${MODEL()}) AS models,
        SUM(role = 'main') AS main_rows, SUM(role <> 'main') AS children, SUM(turns) AS turns, SUM(tokens_in) AS tokens_in, SUM(tokens_out) AS tokens_out, SUM(cost) AS cost,
        SUM(CASE WHEN role = 'main' THEN tokens_out ELSE 0 END) AS own_tokens_out, MIN(started) AS started, MAX(ended) AS ended
      FROM sessions WHERE root = ? GROUP BY mother ORDER BY started DESC`).all(root) as any[];
  } catch { return []; }
}
