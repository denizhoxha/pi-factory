/**
 * Packs: flows that travel as overlays (issue #51, part of #43). A pack is a flow folder with a `pack.json` next to its
 * `flow.json`. It extends another flow (in the end a shipped one, such as standard@1.0.0), so pi-factory's own updates
 * still reach it: nothing of pi-factory is forked.
 *
 * At planning start every pack in the chain of the chosen flow is copied into tools/flow/<id>/ when it is missing there
 * or at another version: from pi-factory's flows/ when it ships there, else from the git source the project names in
 * `flowSources` (`git:github.com/acme/factory-packs#v1.0.0`). From then on the project reads only its copy, which is
 * locked and, at approval, hashed with the rest of tools/**; a pinned pack never changes under an approved run.
 *
 * A pack proves itself: its `selfTest` command and its `examples` run when it is installed, when no test of it is on
 * record, and when pi-factory's minor version changed since its last test. A failure blocks planning with the reason.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseRef } from "./bundles.ts";
import { FLOWS, INSTALLED_FLOWS, versionFits } from "./flow.ts";

const here = dirname(fileURLToPath(import.meta.url));
/** The manifest of a pack, next to its flow.json. */
export const PACK = "pack.json";
/** Where a copied pack records where it came from. */
export const ORIGIN = ".origin.json";
/** The record of each pack's last self-test, by `id@version`. Written by the engine only, under the locked factory/. */
export const TESTED = "factory/pack-tests.json";
/** The pi-factory version this code is. */
export const FACTORY_VERSION: string = JSON.parse(readFileSync(join(here, "package.json"), "utf8")).version;

export type PackSource = { repo: string; tag: string; commit?: string; path: string; to?: string; sha256?: string };
export type PackExample = { name: string; in?: string; run: string; expect?: "pass" | "fail"; out?: string };
export type PackManifest = {
  id: string; version: string; title: string; description?: string; extends?: string;
  /** What the pack vendors (skills, for example), and from where: provenance, checked against the files it ships. */
  sources?: PackSource[];
  /** A command run from the project root; exit 0 passes. `{pack}` is the pack's folder. */
  selfTest?: string;
  /** Commands run in a scratch folder holding a copy of `in`; `out` lists the files they must write, byte for byte. */
  examples?: PackExample[];
  /** Where the flows this pack extends come from, as a project's flowSources. */
  flowSources?: Record<string, string>;
};
export type Git = (args: string[], cwd: string) => string;
export type Exec = (cmd: string, cwd: string, timeoutMs: number) => Promise<{ code: number; out: string }>;

const readJson = (f: string): any => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };
/** Runs git and returns what it printed. Throws with git's own message when it fails. */
export const runGit: Git = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });

/** Every file under `dir`, relative and sorted, without .git and the origin record. */
function filesOf(dir: string, at = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(dir, at)).sort()) {
    const p = at ? `${at}/${name}` : name;
    if (name === ".git" || p === ORIGIN) continue;
    statSync(join(dir, p)).isDirectory() ? out.push(...filesOf(dir, p)) : out.push(p);
  }
  return out;
}
/** A hash of a folder's files: sha256 over "path\0bytes\0" of each file, in sorted order. */
export function packHash(dir: string): string {
  const h = createHash("sha256");
  for (const f of filesOf(dir)) { h.update(f + "\0"); h.update(readFileSync(join(dir, f))); h.update("\0"); }
  return h.digest("hex");
}

/**
 * Where a flow source points: `git:<where>#<tag>`. <where> is `github.com/owner/repo` (fetched over https), a URL, or a
 * path (absolute, or relative to the project). The tag is required: a pack is pinned, never a moving branch head.
 */
export function parseSource(src: unknown, root: string): { url: string; tag: string } | null {
  const m = /^git:([^#\s]+)#([^#\s]+)$/.exec(String(src));
  if (!m) return null;
  const where = m[1];
  const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(where) || /^git@/.test(where) ? where
    : /^[a-z0-9.-]+\.[a-z]{2,}\//i.test(where) ? `https://${where}${where.endsWith(".git") ? "" : ".git"}`
    : pathToFileURL(isAbsolute(where) ? where : resolve(root, where)).href;
  return { url, tag: m[2] };
}

/** Faults of a pack folder: its manifest, its agreement with its flow.json, the files it names. */
export function packFaults(dir: string): string[] {
  const m = readJson(join(dir, PACK)); const f = readJson(join(dir, "flow.json"));
  if (!m || typeof m !== "object") return [`${PACK} is missing or not valid JSON`];
  const p: string[] = []; const at = (k: string) => `${m.id || "pack"}: ${k}`;
  if (!parseRef(`${m.id}@${m.version}`)) p.push(`${at("id and version")} must be lower-case letters, digits and dashes, and x.y.z`);
  if (!m.title) p.push(`${at("title")} is missing`);
  if (!f) p.push(`${at("flow.json")} is missing or not valid JSON`);
  else for (const k of ["id", "version", "extends"] as const) if (f[k] !== m[k]) p.push(`${at(k)} is ${JSON.stringify(m[k])} in ${PACK} but ${JSON.stringify(f[k])} in flow.json`);
  if (m.extends !== undefined && !parseRef(m.extends)) p.push(`${at("extends")} must be a flow reference like standard@1.0.0`);
  const inside = (x: unknown) => typeof x === "string" && x !== "" && !isAbsolute(x) && !relative(dir, resolve(dir, x)).startsWith("..");
  for (const s of m.sources === undefined ? [] : Array.isArray(m.sources) ? m.sources : [null]) {
    if (!s?.repo || !s?.tag || !inside(s?.path)) { p.push(`${at("sources")}: every source needs repo, tag and the path in the pack it was copied to`); continue; }
    if (!existsSync(join(dir, s.path))) { p.push(`${at("sources")}: ${s.path} (from ${s.repo}#${s.tag}) is not in the pack`); continue; }
    if (s.sha256 !== undefined) {
      const st = statSync(join(dir, s.path)); const got = st.isDirectory() ? packHash(join(dir, s.path)) : createHash("sha256").update(readFileSync(join(dir, s.path))).digest("hex");
      if (got !== s.sha256) p.push(`${at("sources")}: ${s.path} does not match its sha256 (it changed since it was copied from ${s.repo}#${s.tag})`);
    }
  }
  if (m.selfTest !== undefined && (typeof m.selfTest !== "string" || !m.selfTest.trim())) p.push(`${at("selfTest")} must be a command`);
  for (const e of m.examples === undefined ? [] : Array.isArray(m.examples) ? m.examples : [null]) {
    if (!e?.name || typeof e.run !== "string" || !e.run.trim() || ![undefined, "pass", "fail"].includes(e.expect)) { p.push(`${at("examples")}: every example needs name, run, and expect pass or fail`); continue; }
    for (const k of ["in", "out"] as const) if (e[k] !== undefined && !(inside(e[k]) && existsSync(join(dir, e[k])))) p.push(`${at("examples")}: "${e.name}" names ${k} ${e[k]}, which is not in the pack`);
  }
  for (const [id, src] of Object.entries(m.flowSources || {})) if (!parseSource(src, dir)) p.push(`${at("flowSources")}: ${id} must be git:<repo>#<tag>, not ${src}`);
  return p;
}

/** The pack installed in the project under `id`, or null. */
export function installedPack(root: string, id: string): { dir: string; m: PackManifest; origin: any } | null {
  const dir = join(root, INSTALLED_FLOWS, id); const m = readJson(join(dir, PACK));
  return m ? { dir, m, origin: readJson(join(dir, ORIGIN)) || {} } : null;
}

/** Copies a pack folder into tools/flow/<id>/ and records where it came from. */
function place(root: string, id: string, from: string, origin: Record<string, string>) {
  const dest = join(root, INSTALLED_FLOWS, id);
  rmSync(dest, { recursive: true, force: true }); mkdirSync(dirname(dest), { recursive: true });
  cpSync(from, dest, { recursive: true, filter: (s) => !/[\\/](\.git|node_modules)([\\/]|$)/.test(s) });
  writeFileSync(join(dest, ORIGIN), JSON.stringify(origin, null, 1) + "\n");
}

/** Fetches `id` at the source's tag into tools/flow/<id>/. The repository holds the pack at its root or in <id>/. */
export function fetchPack(root: string, id: string, version: string, src: string, compatible: boolean, git: Git = runGit): string[] {
  const s = parseSource(src, root);
  if (!s) return [`the source of ${id} must be git:<repo>#<tag>, for example git:github.com/acme/factory-packs#v1.0.0, not ${src}`];
  const tmp = mkdtempSync(join(tmpdir(), `pf-pack-${id}-`));
  try {
    try { git(["-c", "advice.detachedHead=false", "clone", "--quiet", "--depth", "1", "--branch", s.tag, s.url, "repo"], tmp); }
    catch (e: any) { return [`cannot fetch ${id} from ${src}: ${String(e.stderr || e.message).trim().split("\n").slice(-2).join(" ")}`]; }
    const repo = join(tmp, "repo"); const commit = git(["rev-parse", "HEAD"], repo).trim();
    const dir = readJson(join(repo, PACK))?.id === id ? repo : join(repo, id);
    const m = readJson(join(dir, PACK));
    if (!m) return [`${src} has no pack "${id}" (no ${PACK} with that id at its root or in ${id}/)`];
    if (!versionFits(m.version, version, compatible)) return [`${src} holds ${id} version ${m.version}, not ${version}`];
    const faults = packFaults(dir); if (faults.length) return faults.map((f) => `${src}: ${f}`);
    place(root, id, dir, { source: "git", from: src, commit });
    return [];
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

/**
 * Makes every pack in the chain of `ref` available in tools/flow/ (only at planning start). A copy that fits is kept as
 * it is, so a pinned pack is fetched once. A shipped flow without a pack.json (standard, standard-change) is read from
 * pi-factory itself and not copied. Returns the faults and the packs it copied.
 */
export function installPacks(root: string, ref: string, sources: Record<string, string> = {}, git: Git = runGit, shippedDir = FLOWS): { faults: string[]; installed: string[] } {
  const faults: string[] = []; const installed: string[] = []; const seen = new Set<string>();
  const known = { ...sources };
  let cur: string | undefined = ref; let compatible = false;
  while (cur) {
    const r = parseRef(cur);
    if (!r || seen.has(r.id)) break;   // not a reference, or a cycle: resolveFlow says which
    seen.add(r.id);
    const shipped = join(shippedDir, r.id); const have = installedPack(root, r.id);
    if (existsSync(join(shipped, "flow.json")) && !existsSync(join(shipped, PACK))) break;   // a plain shipped flow ends the chain
    if (!(have && versionFits(have.m.version, r.version, compatible))) {
      const shippedPack = readJson(join(shipped, PACK));
      const no = shippedPack && versionFits(shippedPack.version, r.version, compatible)
        ? (place(root, r.id, shipped, { source: "built-in", from: `pi-factory/flows/${r.id}` }), [])
        : known[r.id] ? fetchPack(root, r.id, r.version, known[r.id], compatible, git)
        : have ? [`${INSTALLED_FLOWS}/${r.id} holds ${r.id} version ${have.m.version}, not ${r.version}; name where to fetch ${r.id}@${r.version} in "flowSources"`]
        : existsSync(join(root, INSTALLED_FLOWS, r.id, "flow.json")) ? []
        : [`flow "${r.id}" does not exist: pi-factory does not ship it and ${INSTALLED_FLOWS}/${r.id} does not hold it; name where to fetch it in "flowSources", for example { "${r.id}": "git:github.com/<owner>/<repo>#v${r.version}" }`];
      if (no.length) { faults.push(...no); break; }
      if (installedPack(root, r.id)) installed.push(r.id);
    }
    const now = installedPack(root, r.id);
    if (!now) break;   // a hand-written flow in tools/flow/ without a pack.json: resolveFlow reads it as it is
    for (const [k, v] of Object.entries(now.m.flowSources || {})) known[k] ??= v;
    cur = now.m.extends; compatible = true;
  }
  return { faults, installed };
}

const minor = (v: string) => String(v).split(".").slice(0, 2).join(".");
/** The packs among `chain` whose self-test must run now: just copied, never tested, or tested with another pi-factory minor version. */
export function packsToTest(root: string, chain: string[], installed: string[], version = FACTORY_VERSION): string[] {
  const rec = readJson(join(root, TESTED)) || {};
  return chain.filter((ref) => { const id = parseRef(ref)?.id!; return !!installedPack(root, id) && (installed.includes(id) || !rec[ref] || minor(rec[ref].piFactory) !== minor(version)); });
}

/** Runs a pack's self-test and examples. Returns the faults; none means it passed. */
export async function testPack(root: string, id: string, exec: Exec): Promise<string[]> {
  const pk = installedPack(root, id)!; const p = packFaults(pk.dir).map((f) => `${id}: ${f}`);
  if (p.length) return p;
  const dir = `${INSTALLED_FLOWS}/${id}`; const sub = (c: string, abs: boolean) => c.split("{pack}").join(abs ? join(root, dir) : dir);
  if (pk.m.selfTest) {
    const r = await exec(sub(pk.m.selfTest, false), root, 300_000);
    if (r.code !== 0) p.push(`${id}: its self-test (${pk.m.selfTest}) failed with exit ${r.code}: ${r.out.trim().split("\n").slice(-3).join(" ").slice(0, 300)}`);
  }
  for (const e of pk.m.examples || []) {
    const d = mkdtempSync(join(tmpdir(), `pf-pack-${id}-`));
    try {
      if (e.in) cpSync(join(pk.dir, e.in), d, { recursive: true });
      const r = await exec(sub(e.run, true), d, 120_000); const want = e.expect || "pass";
      if ((r.code === 0) !== (want === "pass")) { p.push(`${id} example "${e.name}": expected to ${want}, it exited ${r.code}: ${r.out.trim().split("\n").slice(-3).join(" ").slice(0, 300)}`); continue; }
      if (e.out) for (const f of filesOf(join(pk.dir, e.out))) {
        const got = join(d, f);
        if (!existsSync(got)) p.push(`${id} example "${e.name}": it did not write ${f}`);
        else if (!readFileSync(got).equals(readFileSync(join(pk.dir, e.out, f)))) p.push(`${id} example "${e.name}": ${f} differs from ${e.out}/${f}`);
      }
    } finally { rmSync(d, { recursive: true, force: true }); }
  }
  return p;
}

/** Tests the packs that need it (packsToTest) and records each that passed. Returns the faults. */
export async function testPacks(root: string, chain: string[], installed: string[], exec: Exec, version = FACTORY_VERSION): Promise<string[]> {
  const out: string[] = []; const rec = readJson(join(root, TESTED)) || {};
  for (const ref of packsToTest(root, chain, installed, version)) {
    const id = parseRef(ref)!.id; const p = await testPack(root, id, exec);
    if (p.length) { out.push(...p); delete rec[ref]; continue; }
    rec[ref] = { piFactory: version, commit: installedPack(root, id)!.origin.commit, sha256: packHash(join(root, INSTALLED_FLOWS, id)) };
  }
  mkdirSync(join(root, "factory"), { recursive: true }); writeFileSync(join(root, TESTED), JSON.stringify(rec, null, 1) + "\n");
  return out;
}

/** What a flow changes compared with the shipped flow its chain ends in: one line per change (#51, J5; the window shows them). */
export function flowChanges(flow: { stages: any[]; hooks?: any; pipeline?: { add: any[] } }, base: { stages: any[] }, promptFrom: (file: string) => string = () => ""): string[] {
  const out: string[] = [];
  for (const s of flow.stages) {
    const b = base.stages.find((x) => x.id === s.id);
    if (!b) { out.push(`adds the ${s.kind} stage "${s.id}"`); continue; }
    for (const k of ["title", "kind", "prompt", "produces", "run"]) if ((s[k] ?? "") !== (b[k] ?? "")) out.push(`stage "${s.id}": ${k} is ${JSON.stringify(s[k] ?? "")}`);
    const from = s.prompt && s.prompt === b.prompt ? promptFrom(s.prompt) : "";   // the same file name, replaced by a pack or the project
    if (from) out.push(`stage "${s.id}": prompt from ${from}`);
    for (const c of s.checks.slice(b.checks.length)) out.push(`stage "${s.id}": adds the check ${typeof c === "string" ? c : c.about || c.run}`);
    for (const k of s.skills || []) if (!(b.skills || []).includes(k)) out.push(`stage "${s.id}": grants the skill ${k}`);
    for (const h of s.beforeAccept || []) out.push(`stage "${s.id}": beforeAccept ${h.about || h.run}`);
  }
  for (const h of flow.hooks?.beforeCommit || []) out.push(`beforeCommit ${h.about || h.run}`);
  for (const [e, hs] of Object.entries(flow.hooks?.on || {})) for (const h of hs as any[]) out.push(`on ${e}: ${h.about || h.run}`);
  for (const s of flow.pipeline?.add || []) out.push(`adds the build stage "${s.id}"`);
  return out;
}
