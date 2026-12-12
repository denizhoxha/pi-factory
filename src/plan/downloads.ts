/**
 * Downloads: files from outside that the plan declares and the harness fetches. No session downloads anything.
 * The plan names each file (`downloads` in plan.json), the person approves it with the plan, and the harness fetches it
 * at the start of a run, checks its sha256 and records it in factory/downloads.json. `fetch` is injected, so the tests
 * never touch the network.
 */
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { gunzipSync } from "node:zlib";

/** The harness's record of what it fetched. Only the harness writes it. */
export const DOWNLOADS = "factory/downloads.json";
/**
 * Where a download is declared before the plan exists: a list in the same form as the plan's `downloads`, written in the
 * contract stage. The starter puts it into plan.json when it is installed, and the test check fetches from it.
 */
export const DRAFT_DOWNLOADS = "factory/draft/downloads.json";
/** The largest file the harness fetches: 50 MB. An archive may unpack to four times that. */
export const MAX_BYTES = 50 * 1024 * 1024;
/** How long one fetch may take. */
export const TIME_LIMIT_MS = 120_000;
/** What a session is told when it tries to write a downloaded file. */
export const DOWNLOAD_LOCK = "this file was downloaded as the plan says; do not change it";

export type Download = { url: string; to: string; sha256?: string; unpack?: string };
export type Recorded = { to: string; url: string; unpack?: string; sha256: string; bytes: number; at: string };
export type Fetched = Recorded & { ms: number };
export type FetchLike = (url: string, init: { signal: AbortSignal }) => Promise<Response>;
export type Outcome = { ok: true; fetched: Fetched[]; records: Recorded[] } | { ok: false; why: string };

const tidy = (p: string) => p.replace(/^(\.\/)+/, "");
const isArchive = (url: string) => /\.(tgz|tar\.gz)$/i.test(url.split(/[?#]/)[0]);
const mb = (n: number) => `${Math.round((n / 1024 / 1024) * 10) / 10} MB`;
export const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Why a path cannot be the place of a download ("" when it can): it stays inside the project, outside the folders that are not the product's. */
function placeFault(to: unknown): string {
  if (typeof to !== "string" || !to.trim()) return '"to" is missing: the path in the project where the file goes, e.g. "vendor/three.module.js"';
  if (isAbsolute(to) || /^[A-Za-z]:/.test(to) || to.includes("\\")) return `"to" must be a relative path inside the project, with forward slashes`;
  if (to.split("/").includes("..")) return `"to" must stay inside the project (no "..")`;
  if (to.endsWith("/") || !tidy(to)) return `"to" must name a file, not a folder`;
  if (/^(factory|tools|\.git|\.worktrees)(\/|$)/.test(tidy(to))) return `"to" must not be under factory/, tools/, .git or .worktrees`;
  return "";
}

/** Faults of the plan's `downloads`, in plain words, each naming its entry. */
export function downloadFaults(plan: any): string[] {
  const list = plan?.downloads;
  if (list === undefined) return [];
  if (!Array.isArray(list)) return ['"downloads" must be a list of files to fetch, e.g. [{ "url": "https://…", "to": "vendor/lib.js" }]'];
  const p: string[] = []; const seen = new Set<string>();
  list.forEach((d: any, i: number) => {
    const at = `download ${i + 1}${typeof d?.to === "string" && d.to ? ` (${d.to})` : ""}`;
    if (!d || typeof d !== "object" || Array.isArray(d)) { p.push(`${at}: must be an object with "url" and "to"`); return; }
    let url: URL | null = null; try { url = new URL(String(d.url)); } catch { /* not a URL */ }
    if (typeof d.url !== "string" || !url || url.protocol !== "https:") p.push(`${at}: "url" must be an https:// address`);
    const place = placeFault(d.to);
    if (place) p.push(`${at}: ${place}`);
    else if (seen.has(tidy(d.to))) p.push(`${at}: another download has the same "to"`);
    else seen.add(tidy(d.to));
    if (d.sha256 !== undefined && !(typeof d.sha256 === "string" && /^[0-9a-f]{64}$/i.test(d.sha256))) p.push(`${at}: "sha256" must be 64 hex characters (leave it out and the harness records the hash at the first fetch)`);
    if (d.unpack !== undefined) {
      if (typeof d.unpack !== "string" || !d.unpack.trim()) p.push(`${at}: "unpack" must name one file inside the archive, e.g. "package/build/three.module.js"`);
      else if (!isArchive(String(d.url))) p.push(`${at}: "unpack" needs a url that ends in .tgz or .tar.gz`);
    }
  });
  // The harness puts these files in place: no step writes them.
  for (const m of Array.isArray(plan.milestones) ? plan.milestones : []) for (const s of m?.steps || []) for (const f of s?.files || [])
    if (typeof f === "string" && seen.has(tidy(f))) p.push(`${m.id}/${s.id}: ${f} is a download. The harness fetches it, so no step writes it: take it out of the step's files`);
  return p;
}

/** The plan's downloads, as the harness uses them: `to` without a leading "./", `sha256` in lower case. */
export const downloadsOf = (plan: any): Download[] => (Array.isArray(plan?.downloads) ? plan.downloads : [])
  .filter((d: any) => d && typeof d.url === "string" && typeof d.to === "string" && d.to)
  .map((d: any) => ({ url: d.url, to: tidy(d.to), ...(typeof d.sha256 === "string" ? { sha256: d.sha256.toLowerCase() } : {}), ...(typeof d.unpack === "string" ? { unpack: d.unpack } : {}) }));

/** The list in factory/draft/downloads.json: [] when there is no file or it is not a list. */
export function readDraft(root: string): any[] {
  try { const j = JSON.parse(readFileSync(join(root, DRAFT_DOWNLOADS), "utf8")); return Array.isArray(j) ? j : []; } catch { return []; }
}
/** Faults of factory/draft/downloads.json, by the same rules as the plan's `downloads`. No file, no fault. */
export function draftFaults(root: string): string[] {
  if (!existsSync(join(root, DRAFT_DOWNLOADS))) return [];
  let j: unknown; try { j = JSON.parse(readFileSync(join(root, DRAFT_DOWNLOADS), "utf8")); } catch { return [`${DRAFT_DOWNLOADS} is not valid JSON: write a list, e.g. [{ "url": "https://…", "to": "vendor/lib.js" }]`]; }
  return downloadFaults({ downloads: j }).map((f) => `${DRAFT_DOWNLOADS}: ${f}`);
}
/**
 * Everything declared so far: the plan's downloads, then the entries of the draft list whose place the plan does not name.
 * This is what the starter writes into the plan, and what the test check fetches for its reference.
 */
export function declaredDownloads(plan: any, root: string): Download[] {
  const own = downloadsOf(plan);
  return [...own, ...downloadsOf({ downloads: readDraft(root) }).filter((d) => !own.some((o) => o.to === d.to))];
}
/** plan.json's `downloads` with the draft list's new entries added, as written (null when the draft adds nothing). */
export function mergeDraft(plan: any, root: string): any[] | null {
  const have = Array.isArray(plan?.downloads) ? plan.downloads : [];
  const taken = new Set(downloadsOf(plan).map((d) => d.to));
  const add = readDraft(root).filter((d) => d && typeof d.url === "string" && typeof d.to === "string" && d.to && !taken.has(tidy(d.to)) && !!taken.add(tidy(d.to)));
  return add.length ? [...have, ...add] : null;
}

/** factory/downloads.json as a list; a missing or unreadable file is an empty list. */
export function readRecords(root: string): Recorded[] {
  try { const j = JSON.parse(readFileSync(join(root, DOWNLOADS), "utf8")); return Array.isArray(j) ? j.filter((r) => r && typeof r.to === "string" && typeof r.url === "string" && typeof r.sha256 === "string") : []; } catch { return []; }
}
export function writeRecords(root: string, records: Recorded[]): void {
  mkdirSync(join(root, "factory"), { recursive: true });
  writeFileSync(join(root, DOWNLOADS), JSON.stringify(records, null, 1) + "\n");
}

/** The record of this download: the same place, the same url and the same member of the archive. */
const recordOf = (d: Download, known: Recorded[]) => known.find((k) => k.to === d.to && k.url === d.url && (k.unpack || "") === (d.unpack || ""));

/** For the window: what the person approves, one line per download. */
export function downloadsView(plan: any, known: Recorded[]) {
  return downloadsOf(plan).map((d) => { const r = recordOf(d, known);
    return { url: d.url, to: d.to, unpack: d.unpack || "", pinned: !!d.sha256, sha256: d.sha256 || r?.sha256 || "", bytes: r?.bytes || 0, at: r?.at || "" }; });
}

/**
 * One file out of a .tgz, by its path inside the archive. A small tar reader: 512-byte headers, the name from the ustar
 * prefix and name fields, or from a pax (`x`) or GNU (`L`) long-name entry before it.
 */
export function tarMember(tgz: Uint8Array, member: string, maxBytes = MAX_BYTES): Buffer {
  let tar: Buffer;
  try { tar = gunzipSync(tgz, { maxOutputLength: maxBytes * 4 }); }
  catch (e: any) { throw new Error(e.code === "ERR_BUFFER_TOO_LARGE" ? `the archive unpacks to more than ${mb(maxBytes * 4)}` : "it is not a gzip archive"); }
  let long = "";
  for (let at = 0; at + 512 <= tar.length;) {
    const h = tar.subarray(at, at + 512);
    if (h.every((b) => b === 0)) break;
    const text = (from: number, n: number) => { const s = h.subarray(from, from + n); const z = s.indexOf(0); return s.subarray(0, z < 0 ? n : z).toString("utf8"); };
    const size = parseInt(text(124, 12).trim(), 8);
    if (!Number.isFinite(size)) throw new Error("it is not a tar archive");
    const body = tar.subarray(at + 512, at + 512 + size); const type = h[156];
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === 76) { long = body.toString("utf8").replace(/\0+$/, ""); continue; }                                   // L: the next entry's name
    if (type === 120) { long = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(body.toString("utf8"))?.[1] || long; continue; }      // x: pax header
    const name = long || (text(345, 155) ? `${text(345, 155)}/` : "") + text(0, 100); long = "";
    if ((type !== 0 && type !== 48) || tidy(name) !== tidy(member)) continue;
    if (body.length !== size) throw new Error("the archive is cut short");
    if (size > maxBytes) throw new Error(`"${member}" is larger than ${mb(maxBytes)}`);
    return Buffer.from(body);
  }
  throw new Error(`the archive has no file "${member}"`);
}

/** The bytes at a URL, with a time limit and a size limit. Anything else than a full answer throws, with the reason. */
export function fetchBytes(url: string, fetchFn: FetchLike, maxBytes = MAX_BYTES, timeoutMs = TIME_LIMIT_MS): Promise<Buffer> {
  const big = new Error(`it is larger than ${mb(maxBytes)}`);
  // An own timer, not AbortSignal.timeout: that one does not keep the process alive, and a wait on it alone ends without an answer.
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(new DOMException("timed out", "TimeoutError")), timeoutMs);
  const read = async () => {
    const r = await fetchFn(url, { signal: stop.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    if (Number(r.headers.get("content-length")) > maxBytes) throw big;
    const parts: Uint8Array[] = []; let n = 0;
    for await (const c of (r.body || []) as AsyncIterable<Uint8Array>) { n += c.length; if (n > maxBytes) throw big; parts.push(c); }
    if (!n) throw new Error("the answer was empty");
    return Buffer.concat(parts);
  };
  return read()
    .catch((e: any) => { throw e.name === "TimeoutError" ? new Error(`no full answer within ${Math.round(timeoutMs / 1000)} s`) : e; })
    .finally(() => clearTimeout(timer));
}

/** Why the harness will not write to this place ("" when it will): a link must not lead the file out of the project. */
function escapes(root: string, to: string): string {
  const full = join(root, to);
  if (lstatSync(full, { throwIfNoEntry: false })?.isSymbolicLink()) return `${to} is a link: the harness does not write through it`;
  let dir = dirname(full); while (!existsSync(dir)) dir = dirname(dir);
  const r = relative(realpathSync(root), realpathSync(dir));
  return r.startsWith("..") || isAbsolute(r) ? `${to} would land outside the project (a folder on its way is a link)` : "";
}

/**
 * Put every declared file in place under `root`. A file that is there with the hash the plan pins (or, without a pin, the
 * hash recorded at its first fetch) is left alone. Everything else is fetched, unpacked when the plan says so, and
 * hashed. All files are checked before the first is written: a failed fetch, a hash that is not the pinned one, or a
 * file that changed since its first fetch writes nothing and says why. `records` is what factory/downloads.json should hold.
 */
export async function fetchDownloads(root: string, list: Download[], known: Recorded[],
  deps: { fetch: FetchLike; maxBytes?: number; timeoutMs?: number; now?: () => number }): Promise<Outcome> {
  const now = deps.now || Date.now; const max = deps.maxBytes ?? MAX_BYTES;
  const ready: { d: Download; bytes: Buffer; hash: string; ms: number }[] = [];
  for (const d of list) {
    const place = placeFault(d.to) || escapes(root, d.to);
    if (place) return { ok: false, why: `download ${d.to}: ${place}. Nothing was written.` };
    const rec = recordOf(d, known); const want = d.sha256 || rec?.sha256;
    const full = join(root, d.to);
    if (want && lstatSync(full, { throwIfNoEntry: false })?.isFile() && sha256(readFileSync(full)) === want) continue;
    const t0 = now(); let bytes: Buffer;
    try { bytes = await fetchBytes(d.url, deps.fetch, max, deps.timeoutMs); if (d.unpack) bytes = tarMember(bytes, d.unpack, max); }
    catch (e: any) { return { ok: false, why: `could not fetch ${d.url} for ${d.to}: ${String(e.message).slice(0, 300)}. Nothing was written.` }; }
    const hash = sha256(bytes);
    if (d.sha256 && hash !== d.sha256) return { ok: false, why: `${d.to}: the file at ${d.url} has sha256 ${hash}, and the plan says ${d.sha256}. Nothing was written. If the plan's hash is wrong, reopen planning and correct it.` };
    if (rec && hash !== rec.sha256) return { ok: false, why: `${d.to}: the file at ${d.url} changed since it was first fetched (sha256 then ${rec.sha256}, now ${hash}). Nothing was written. If the change is meant, reopen planning and pin the new sha256 in the plan's downloads.` };
    ready.push({ d, bytes, hash, ms: now() - t0 });
  }
  const written: string[] = []; const fetched: Fetched[] = []; const fresh = new Map<string, Recorded>();
  try {
    for (const { d, bytes, hash, ms } of ready) {
      const full = join(root, d.to);
      mkdirSync(dirname(full), { recursive: true });
      written.push(`${full}.part`); writeFileSync(`${full}.part`, bytes);
      renameSync(`${full}.part`, full); written.push(full);
      const rec: Recorded = { to: d.to, url: d.url, ...(d.unpack ? { unpack: d.unpack } : {}), sha256: hash, bytes: bytes.length, at: new Date(now()).toISOString() };
      fresh.set(d.to, rec); fetched.push({ ...rec, ms });
    }
  } catch (e: any) {
    for (const f of written) rmSync(f, { force: true });
    return { ok: false, why: `could not write a download: ${String(e.message).slice(0, 300)}. Nothing was kept.` };
  }
  // The record keeps one line per place the plan still names: what was fetched now, else what was recorded before.
  const records = list.flatMap((d): Recorded[] => { const r = fresh.get(d.to) || recordOf(d, known); return r ? [r] : []; });
  return { ok: true, fetched, records };
}
