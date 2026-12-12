/**
 * R6 for a session that works in the project folder itself (bug #59): a flow's agent stage while planning has no worktree,
 * so what it writes cannot be dropped at a merge. Instead the project's files are copied aside before it runs, and after it,
 * every file it changed outside what it may write is put back (or removed, when it was new).
 *
 * The factory's own records (session logs, the progress log, planning state, evidence) are written by the harness during the
 * run and are left alone, as are .git and node_modules.
 */
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** Paths the harness itself writes while a session runs. */
export const HARNESS_OWN = [/^factory\/\.sessions\//, /^factory\/[^/]+\.jsonl$/, /^factory\/planning\.json$/, /^factory\/evidence\//, /^factory\/\.[^/]+\//, /^scratch\//];
const SKIP_DIRS = new Set([".git", "node_modules"]);
const own = (p: string) => HARNESS_OWN.some((r) => r.test(p));

/** Every file under `root` the guard watches, as paths relative to it. */
export function treeFiles(root: string, dir = ""): string[] {
  const out: string[] = [];
  for (const n of readdirSync(join(root, dir)).sort()) {
    if (SKIP_DIRS.has(n)) continue;
    const p = dir ? `${dir}/${n}` : n; const st = statSync(join(root, p));
    if (st.isDirectory()) out.push(...treeFiles(root, p)); else if (st.isFile() && !own(p)) out.push(p);
  }
  return out;
}
const hash = (f: string) => createHash("sha256").update(readFileSync(f)).digest("hex");

export type Snapshot = { dir: string; files: Map<string, string> };
/** Copies the watched files aside, with their hashes. */
export function snapshot(root: string): Snapshot {
  const dir = mkdtempSync(join(tmpdir(), "pf-guard-")); const files = new Map<string, string>();
  for (const p of treeFiles(root)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); cpSync(join(root, p), join(dir, p)); files.set(p, hash(join(root, p))); }
  return { dir, files };
}
/** May this path be written? `allowed` lists files, or folders ending in "/". */
export const mayWrite = (p: string, allowed: string[]) => allowed.some((a) => (a.endsWith("/") ? p.startsWith(a) : p === a));

/**
 * Puts back every watched file that changed, appeared or vanished outside `allowed`, and removes the snapshot.
 * Returns the paths it put back or removed.
 */
export function restoreOutside(root: string, snap: Snapshot, allowed: string[]): string[] {
  const now = new Set(treeFiles(root)); const out: string[] = [];
  for (const [p, h] of snap.files) {
    if (mayWrite(p, allowed)) continue;
    if (!now.has(p) || hash(join(root, p)) !== h) { mkdirSync(dirname(join(root, p)), { recursive: true }); cpSync(join(snap.dir, p), join(root, p)); out.push(p); }
  }
  for (const p of now) if (!snap.files.has(p) && !mayWrite(p, allowed)) { rmSync(join(root, p), { force: true }); out.push(p); }
  rmSync(snap.dir, { recursive: true, force: true });
  return out.sort();
}
