import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

// A store written before the model was shown (#105): its data points have no `models` column, and its sessions may have no model.
// The file is made here, in a temp folder, before the module opens it; the store of the machine is never touched.
const file = join(mkdtempSync(join(tmpdir(), "pf-db-old-")), "metrics.db");
process.env.PI_FACTORY_DB = file;
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
const root = "/projects/old";
{
  const old = new DatabaseSync(file);
  old.exec(`
    CREATE TABLE projects (root TEXT PRIMARY KEY, name TEXT, first_seen TEXT, last_seen TEXT);
    CREATE TABLE sessions (root TEXT, id TEXT, revision INTEGER, run INTEGER, role TEXT, milestone TEXT, stage TEXT, step TEXT, rework INTEGER, model TEXT,
      started INTEGER, ended INTEGER, turns INTEGER, tokens_in INTEGER, tokens_out INTEGER, cost REAL, verdict TEXT,
      pi_session TEXT, log_file TEXT, cwd TEXT, worktree TEXT, branch TEXT, commit_sha TEXT, summary TEXT, parent TEXT, PRIMARY KEY (root, id));
    CREATE TABLE session_files (root TEXT, session_id TEXT, path TEXT, off_plan INTEGER, PRIMARY KEY (root, session_id, path));
    CREATE TABLE events (root TEXT, n INTEGER, at TEXT, event TEXT, milestone TEXT, stage TEXT, pass INTEGER, data TEXT, PRIMARY KEY (root, n));
    CREATE TABLE snapshots (root TEXT, at TEXT, reason TEXT, revision INTEGER, sessions INTEGER, turns INTEGER, tokens_in INTEGER, tokens_out INTEGER,
      reasoning INTEGER, cache_read INTEGER, cost REAL, tool_calls INTEGER, tool_errors INTEGER, wall_ms INTEGER, human_ms INTEGER, red_gates INTEGER, reworks INTEGER,
      delivered INTEGER, milestones INTEGER, signals_high INTEGER, signals_medium INTEGER, PRIMARY KEY (root, at));
    CREATE TABLE signals (root TEXT, at TEXT, level TEXT, title TEXT, evidence TEXT);
    PRAGMA user_version = 2;`);
  old.prepare("INSERT INTO projects VALUES (?, 'old', '2026-01-01', '2026-01-02')").run(root);
  old.prepare("INSERT INTO sessions (root, id, role, milestone, stage, rework, model, started, ended, turns, tokens_in, tokens_out, cost, verdict, pi_session, parent) VALUES (?, ?, ?, 'M1', 'build', 0, ?, 1000, 3000, 2, 5, ?, 0, 'done', ?, ?)")
    .run(root, "w-old-1", "worker", null, 40, "w-old-1", "pi-1");
  old.prepare("INSERT INTO sessions (root, id, role, milestone, stage, rework, model, started, ended, turns, tokens_in, tokens_out, cost, verdict, pi_session, parent) VALUES (?, ?, ?, 'M1', 'build', 0, ?, 1000, 2000, 1, 5, ?, 0, 'done', ?, ?)")
    .run(root, "w-old-2", "worker", "", 10, "w-old-2", "pi-1");
  old.prepare("INSERT INTO snapshots (root, at, reason, revision, sessions, turns, tokens_out, cost, red_gates, reworks, delivered, milestones, signals_high, signals_medium) VALUES (?, '2026-01-01T00:00:00.000Z', 'an old stop', 1, 2, 3, 50, 0, 0, 0, 1, 1, 0, 0)").run(root);
  old.close();
}
const db = await import("../../../src/store/db.ts");

test("an older store is opened in place: its data points and sessions are kept, and what has no model reads as unknown (#105)", () => {
  assert.equal(db.dbAvailable(), true);
  assert.deepEqual(db.stats(root).here, { sessions: 2, files: 0, events: 0, stops: 1 }, "nothing was dropped");
  const t = db.trend(root);
  assert.deepEqual(t.stops.map((x: any) => [x.reason, x.models]), [["an old stop", "unknown"]]);
  assert.deepEqual(t.byModel.models.map((x: any) => [x.model, x.sessions, x.tokens_out, x.ms]), [["unknown", 2, 50, 3000]]);
  assert.deepEqual(t.models.map((x: any) => [x.name, x.model, x.sessions]), [["old", "unknown", 2]]);
  assert.equal(db.families(root)[0].models, "unknown");
  assert.equal(db.whereSession("w-old-1")[0].model, null, "the row itself is not rewritten");
  // A new data point is written with its models beside the old one.
  db.snapshotDb(root, "a new stop", { totals: { turns: 1, input: 0, output: 1, reasoning: 0, cacheRead: 0, cost: 0, toolCalls: 0, toolErrors: 0, wallMs: 0, humanMs: 0 }, harness: { redGates: 0, reworks: 0 }, signals: [],
    models: [{ model: "local/qwen" }] }, { revision: 1, sessions: 3, delivered: 1, milestones: 1 });
  assert.deepEqual(db.trend(root).stops.map((x: any) => x.models), ["unknown", "local/qwen"]);
  const cols = new DatabaseSync(file).prepare("PRAGMA table_info(snapshots)").all().map((c: any) => c.name);
  assert.equal(cols.filter((c: string) => c === "models").length, 1);
});
