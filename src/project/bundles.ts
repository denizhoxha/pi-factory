/**
 * Bundles: ready-made checks for a kind of project (lint after each edit, an architecture check at each gate, rules,
 * commands, prompts), chosen in the plan as `"bundles": ["ts-three-tier@1.1.0"]`. Pure code, no model calls.
 *
 * A bundle is a folder with a `bundle.json`. The plan check copies each chosen bundle into tools/bundle/<id>/, where
 * it is approved and locked with the rest of tools/**; from then on the run reads only that copy, so a later update of
 * the bundle cannot change an approved run. The plan's own keys always win over a bundle's.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join, sep } from "node:path";
import { ROOT } from "../core/paths.ts";
import { tryoutFaults } from "../plan/tryout.ts";

const here = ROOT;   // the package root: the shipped folders are there, not next to this file (#211)
/** The bundles shipped with pi-factory. */
export const BUILTIN = join(here, "bundles");
/** Where a project's chosen bundles are copied, and locked. */
export const INSTALLED = "tools/bundle";
/** The bundle every project starts from. Its keys are written into plan.json, as the starter always was. */
export const BASE = "js-plain";
const ORIGIN = ".origin.json";
const ID = /^[a-z0-9][a-z0-9-]*$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const PIP_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
/** Where the Python tools of a project's bundles live (#28): a virtual environment the harness makes, never a worker. */
export const VENV = ".venv";
/** Where tools that are neither npm nor pip packages go (#134): Go tools in .tools/bin, fetched files (jars) in .tools/lib. Like .venv it is not part of the product. */
export const TOOLS_DIR = ".tools";

export type Example = { check: "lint" | "architecture" | "command"; rule: string; file?: string; bad: string; good: string; expect?: string };
export type Manifest = {
  id: string; version: string; title: string; description?: string; detect?: string[];
  layers?: Record<string, string>; allow?: [string, string][];
  /** Layers whose direct folders are slices that may not import each other (#138): features in a feature-sliced app. */
  isolate?: string[];
  /** What the stack's build writes and git must not track (#227): "target/", "dist/". The harness adds the lines to .gitignore with its own. */
  ignore?: string[];
  lint?: { files: string; run: string }[]; lintRules?: string;
  architecture?: { run: string; after?: "milestone" };
  rules?: { id: string; match: string; decision: "deny" | "allow"; reason?: string }[];
  commands?: Record<string, { run: string; description: string }>;
  pipeline?: any[]; stages?: Record<string, string>; tryout?: any;
  /**
   * What the bundle needs (#134). devDependencies, pip, go and files are installed by the command `bundle-tools` at exact
   * versions; `dependencies` are npm packages the product itself runs with; a `toolchain` (go, java, python, node, maven)
   * is only checked: installing a compiler is the person's machine setup.
   */
  requires?: { devDependencies?: Record<string, string>; pip?: Record<string, string>; dependencies?: Record<string, string>; go?: Record<string, string>;
    files?: Record<string, { url: string; sha256: string }>; toolchain?: Record<string, string>;
    /** Browsers for end-to-end specs (#138), installed by `bundle-tools` with the pinned playwright-core, at the revision that version names. */
    browsers?: string[] };
  tested?: Record<string, string>;
  /** The end-to-end stage the bundle adds after the plan's pipeline (#134 E): how one spec is run ({spec}, {url}), and whether the product is started first. */
  e2e?: { run: string; serve?: boolean; specs?: string };
  /** One paragraph for the tests stage: how a product of this kind writes its acceptance and end-to-end tests. */
  tests?: string;
  /**
   * Dependencies without the network (#134 B): `fetch` is run by the harness once at the start of a run, and only when
   * every file of `manifests` that exists is approved; `env` is what every later command of the run gets, so that a
   * build cannot download anything.
   */
  offline?: { fetch?: string; env?: Record<string, string>; manifests?: string[] };
  /**
   * The starting files of an empty project (#135): templates in the folder `dir` ({{name}} is replaced by the plan's
   * value, {{name_path}} by the value with its dots as slashes, for a Java package's folder), the values the plan must give, commands that prove the written files, and how a file of one layer imports
   * a file of another, from which the examples of a derived layer table are generated. `prepare` commands run on the
   * written files before they are proven (a formatter, whose result depends on the values).
   */
  scaffold?: { dir: string; vars?: Record<string, string>; prepare?: string[]; prove?: string[]; probe?: { file: string; target: string; source: string } };
  examples?: Example[];
};
export type Source = "built-in" | "external" | "derived";
export type Entry = { id: string; version: string; title: string; description: string; detect: string[]; dir: string; source: Source; faults: string[]; layerDirs: string[];
  /** The tools the bundle installs, "name version" each, for the interview to recommend (#187). */
  tools?: string[];
  /** How a product of this kind writes its tests, for the tests stage (#134). */
  tests?: string;
  /** The values the bundle's scaffold takes (#135), when it has one, and whether a plan can derive its own layers from it. */
  scaffold?: string[]; derivable?: boolean };
/** The folder a layer's file pattern lives in: its path up to the first wildcard ("src/ui/**" → "src/ui"). */
export const layerDir = (glob: string) => { const parts = glob.split("/"); const i = parts.findIndex((x) => /[*?[{]/.test(x)); return (i < 0 ? parts : parts.slice(0, i)).join("/"); };
export type Installed = { id: string; version: string; dir: string; m: Manifest; source: Source; from: string };

const readJson = (f: string): any => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };
export const globToRegex = (g: string) => new RegExp("^" + g.split("**").map((x) => x.split("*").map((y) => y.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")).join(".*") + "$");

/** Every file under a folder, as paths with forward slashes, sorted. */
export const filesUnder = (dir: string, sub = ""): string[] => readdirSync(join(dir, sub), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? filesUnder(dir, join(sub, e.name)) : [join(sub, e.name).split(sep).join("/")])).sort();
/** A value a scaffold template takes: {{name}}. */
export const SCAFFOLD_VAR = /\{\{([a-z]\w*)\}\}/g;

/** "ts-three-tier@1.1.0" → its id and version; anything else → null. */
export function parseRef(ref: unknown): { id: string; version: string } | null {
  const m = /^([^@\s]+)@([^@\s]+)$/.exec(String(ref));
  return m && ID.test(m[1]) && VERSION.test(m[2]) ? { id: m[1], version: m[2] } : null;
}

/** Faults of a manifest, as text. `dir` is the bundle's folder, for the files the manifest names. */
export function manifestFaults(m: any, dir: string): string[] {
  if (!m || typeof m !== "object") return ["bundle.json is missing or not valid JSON"];
  const p: string[] = []; const at = (k: string) => `${m.id || "bundle"}: ${k}`;
  if (typeof m.id !== "string" || !ID.test(m.id)) p.push(`${at("id")} must be lower-case letters, digits and dashes`);
  if (typeof m.version !== "string" || !VERSION.test(m.version)) p.push(`${at("version")} must be x.y.z`);
  if (!m.title) p.push(`${at("title")} is missing`);
  const file = (k: string, f: unknown) => { if (typeof f !== "string" || !existsSync(join(dir, f))) p.push(`${at(k)} names ${f}, which is not in the bundle`); };
  if (m.detect !== undefined && !(Array.isArray(m.detect) && m.detect.every((x: unknown) => typeof x === "string"))) p.push(`${at("detect")} must be a list of file names`);
  const layers = m.layers === undefined ? {} : m.layers;
  if (typeof layers !== "object" || Array.isArray(layers) || Object.values(layers).some((g) => typeof g !== "string")) p.push(`${at("layers")} must map a layer name to a file pattern`);
  for (const pair of m.allow === undefined ? [] : Array.isArray(m.allow) ? m.allow : [null])
    if (!Array.isArray(pair) || pair.length !== 2 || !pair.every((x) => typeof x === "string" && x in layers)) p.push(`${at("allow")}: ${JSON.stringify(pair)} must be a pair of layer names, [from, to]`);
  if (m.allow !== undefined && !m.architecture) p.push(`${at("allow")} has no "architecture" check to enforce it`);
  const isolated = Array.isArray(m.isolate) && m.isolate.every((x: unknown) => typeof x === "string" && x in layers && /\/\*\*$/.test(String(layers[x])));
  if (m.isolate !== undefined && !isolated) p.push(`${at("isolate")} must list layers of the bundle whose pattern ends with /**: each folder directly inside such a layer may not import another`);
  else if (m.isolate?.length && !m.architecture) p.push(`${at("isolate")} has no "architecture" check to enforce it`);
  if (m.ignore !== undefined && !(Array.isArray(m.ignore) && m.ignore.every((x: unknown) => typeof x === "string" && /^[\w.][\w./*-]*$/.test(x) && !x.startsWith("factory") && !x.startsWith("tools")))) p.push(`${at("ignore")} must list what the build writes, as .gitignore lines (like "target/" or "dist/"), and nothing under factory/ or tools/`);
  for (const l of m.lint === undefined ? [] : Array.isArray(m.lint) ? m.lint : [null]) if (!l?.files || !l?.run) p.push(`${at("lint")}: every entry needs "files" and "run"`);
  if (m.lintRules !== undefined) file("lintRules", m.lintRules);
  if (m.architecture !== undefined && (!m.architecture?.run || ![undefined, "milestone"].includes(m.architecture.after))) p.push(`${at("architecture")} needs "run" (and "after": "milestone", the only moment there is)`);
  for (const r of m.rules === undefined ? [] : Array.isArray(m.rules) ? m.rules : [null]) {
    if (!r?.id || !["allow", "deny"].includes(r?.decision) || !r?.reason) { p.push(`${at("rules")}: every rule needs id, decision (allow | deny) and a reason`); continue; }
    try { new RegExp(r.match); } catch { p.push(`${at("rules")}: rule "${r.id}" has an invalid regex`); }
  }
  for (const [k, c] of Object.entries(m.commands === undefined ? {} : m.commands || { "": null }) as [string, any][]) if (!c?.run || !c?.description) p.push(`${at("commands")}: "${k}" needs run and description`);
  for (const st of m.pipeline === undefined ? [] : Array.isArray(m.pipeline) ? m.pipeline : [null]) if (!st?.id || !st?.title || !["agent", "command"].includes(st?.kind)) p.push(`${at("pipeline")}: a stage lacks id, title or kind (agent | command)`);
  for (const [k, f] of Object.entries(m.stages || {})) file(`stages.${k}`, f);
  if (m.tryout !== undefined) p.push(...tryoutFaults(m.tryout).map((x) => `${m.id}: ${x}`));
  for (const [k, v] of Object.entries(m.requires?.devDependencies || {})) if (!VERSION.test(String(v))) p.push(`${at("requires")}: ${k} must name an exact version (x.y.z), the one the bundle was tested with`);
  for (const [k, v] of Object.entries(m.requires?.pip || {})) if (!PIP_NAME.test(k) || !/^\d+(\.\d+)+$/.test(String(v))) p.push(`${at("requires")}: pip package ${k} must name an exact version (such as 2.17 or 9.2.0), the one the bundle was tested with`);
  for (const [k, v] of Object.entries(m.requires?.dependencies || {})) if (!VERSION.test(String(v))) p.push(`${at("requires")}: ${k} must name an exact version (x.y.z), the one the product starts with`);
  for (const [k, v] of Object.entries(m.requires?.go || {})) if (!GO_PKG.test(k) || !VERSION.test(String(v))) p.push(`${at("requires")}: go tool ${k} must be a package path with an exact version (x.y.z)`);
  for (const [k, v] of Object.entries((m.requires?.files || {}) as Record<string, any>)) if (!/^[\w][\w.-]*$/.test(k) || !/^https:\/\/\S+$/.test(String(v?.url)) || !/^[0-9a-f]{64}$/.test(String(v?.sha256))) p.push(`${at("requires")}: file ${k} needs a plain file name, an https "url" and its "sha256" (64 hex digits)`);
  for (const [k, v] of Object.entries(m.requires?.toolchain || {})) if (!(k in TOOLCHAINS) || !/^\d+(\.\d+)?$/.test(String(v))) p.push(`${at("requires")}: toolchain ${k} must be one of ${Object.keys(TOOLCHAINS).join(", ")} with the lowest version that works (such as 21 or 1.24)`);
  if (m.requires?.browsers !== undefined && !(Array.isArray(m.requires.browsers) && m.requires.browsers.every((b: unknown) => BROWSERS.includes(String(b))) && m.requires.devDependencies?.["playwright-core"]))
    p.push(`${at("requires")}: "browsers" must list ${BROWSERS.join(", ")}, and devDependencies must pin playwright-core, which installs them`);
  if (m.e2e !== undefined && (typeof m.e2e?.run !== "string" || !m.e2e.run.includes("{spec}") || (m.e2e.specs !== undefined && typeof m.e2e.specs !== "string"))) p.push(`${at("e2e")} needs "run", the command for one spec with {spec} in it (and may say "serve": true and "specs", a folder)`);
  if (m.tests !== undefined && typeof m.tests !== "string") p.push(`${at("tests")} must be text: how a product of this kind writes its tests`);
  const off = m.offline;
  if (off !== undefined && (!off || typeof off !== "object" || (off.fetch !== undefined && typeof off.fetch !== "string") || (off.env !== undefined && (!off.env || typeof off.env !== "object" || Array.isArray(off.env) || Object.entries(off.env).some(([k, v]) => !/^[A-Z_][A-Z0-9_]*$/.test(k) || typeof v !== "string")))
    || (off.manifests !== undefined && !(Array.isArray(off.manifests) && off.manifests.every((x: unknown) => typeof x === "string")))))
    p.push(`${at("offline")} may have "fetch" (a command), "env" (variables in capitals, with text values) and "manifests" (file names)`);
  const sc = m.scaffold;
  if (sc !== undefined) {
    const vars = sc?.vars === undefined ? {} : sc.vars;
    if (!sc || typeof sc.dir !== "string" || !sc.dir || !existsSync(join(dir, sc.dir))) p.push(`${at("scaffold")} needs "dir", a folder of the bundle that holds the starting files`);
    else if (!vars || typeof vars !== "object" || Array.isArray(vars) || Object.entries(vars).some(([k, v]) => !/^[a-z]\w*$/.test(k) || typeof v !== "string" || !v)) p.push(`${at("scaffold")}: "vars" must map a lower-case name to a sentence that says what the value is`);
    else for (const f of filesUnder(join(dir, sc.dir))) for (const [, k] of `${f}\n${readFileSync(join(dir, sc.dir, f), "utf8")}`.matchAll(SCAFFOLD_VAR)) if (!(k.replace(/_path$/, "") in vars)) p.push(`${at("scaffold")}: ${sc.dir}/${f} uses {{${k}}}, which "vars" does not name`);
    for (const k of ["prepare", "prove"]) if (sc?.[k] !== undefined && !(Array.isArray(sc[k]) && sc[k].every((x: unknown) => typeof x === "string" && x))) p.push(`${at("scaffold")}: "${k}" must be a list of commands that pass on the starting files`);
    const pr = sc?.probe;
    if (pr !== undefined && !(pr && typeof pr.file === "string" && /^[\w.-]+\.\w+$/.test(pr.file) && typeof pr.target === "string" && typeof pr.source === "string" && /\{(rel|dotted)\}/.test(pr.source)))
      p.push(`${at("scaffold")}: "probe" needs "file" (a file name), "target" (its text) and "source" (the text of a file that imports it, with {rel} or {dotted} for where it is)`);
  }
  if ((m.requires?.devDependencies || m.requires?.pip || m.requires?.go || m.requires?.files || m.requires?.toolchain) && !m.tested) p.push(`${at("tested")} is missing: say which tool versions the bundle was tested with`);
  // The quality bar: every rule the bundle brings is proven on a bad and a good example.
  const ex: Example[] = Array.isArray(m.examples) ? m.examples : [];
  for (const e of ex) {
    if (!["lint", "architecture", "command"].includes(e?.check) || !e.rule || typeof e.bad !== "string" || typeof e.good !== "string") { p.push(`${at("examples")}: every example needs check (lint | architecture | command), rule, bad and good`); continue; }
    if (e.check === "lint" && !e.file) p.push(`${at("examples")}: lint example "${e.rule}" needs the "file" it is written to`);
    if (e.check === "architecture") { file(`examples.${e.rule}.bad`, e.bad); file(`examples.${e.rule}.good`, e.good); if (!e.expect) p.push(`${at("examples")}: architecture example "${e.rule}" needs "expect", the message it must print`); }
  }
  const has = (check: string, rule?: string) => ex.some((e) => e?.check === check && (!rule || e.rule === rule));
  for (const r of Array.isArray(m.rules) ? m.rules : []) if (r?.id && !has("command", r.id)) p.push(`${at("examples")}: rule "${r.id}" has no bad and good example`);
  if (m.architecture && !has("architecture")) p.push(`${at("examples")}: the architecture check has no bad and good example`);
  for (const l of isolated ? m.isolate : []) if (!ex.some((e) => e.check === "architecture" && e.rule === `${l}-isolated`)) p.push(`${at("examples")}: "isolate" has no bad and good example with the rule "${l}-isolated"`);
  if ((m.lint || m.lintRules) && !has("lint")) p.push(`${at("examples")}: the lint has no bad and good example`);
  return p;
}

const GO_PKG = /^[\w.-]+(\/[\w.~-]+)+$/;
/** How a toolchain says its version, and how a person gets it. Only these can be asked for. */
export const TOOLCHAINS: Record<string, { run: string; version: RegExp; get: string }> = {
  go: { run: "go version", version: /\bgo(\d+(?:\.\d+)*)/, get: "https://go.dev/dl" },
  java: { run: "java -version 2>&1", version: /version "(\d+(?:\.\d+)*)/, get: "a JDK, for example from https://adoptium.net" },
  maven: { run: "mvn -v 2>&1", version: /Apache Maven (\d+(?:\.\d+)*)/, get: "https://maven.apache.org/download.cgi" },
  python: { run: "python3 --version 2>&1", version: /Python (\d+(?:\.\d+)*)/, get: "https://www.python.org/downloads" },
  node: { run: "node --version", version: /v(\d+(?:\.\d+)*)/, get: "https://nodejs.org" },
};
/** Whether version `have` is at least `want`, compared number by number ("1.24.7" ≥ "1.24", "21.0.2" ≥ "21"). */
export const atLeast = (have: string, want: string): boolean => {
  const a = have.split(".").map(Number), b = want.split(".").map(Number);
  for (let i = 0; i < b.length; i++) { if ((a[i] ?? 0) !== b[i]) return (a[i] ?? 0) > b[i]; }
  return true;
};
/**
 * The toolchains the plan's bundles ask for that this machine does not have, or has in an older version (#134 A). They
 * are checked, never installed: the fault says where to get one.
 */
export async function toolchainFaults(bundles: Installed[], exec: (cmd: string, cwd: string, timeoutMs: number) => Promise<{ code: number; out: string }>, root: string): Promise<string[]> {
  const want = new Map<string, { version: string; by: string }>();
  for (const b of bundles) for (const [k, v] of Object.entries(b.m.requires?.toolchain || {})) { const o = want.get(k); if (!o || atLeast(String(v), o.version)) want.set(k, { version: String(v), by: b.id }); }
  const p: string[] = [];
  for (const [k, w] of want) {
    const t = TOOLCHAINS[k]; if (!t) continue;   // reported by manifestFaults
    const r = await exec(t.run, root, 30_000); const have = r.code === 0 ? t.version.exec(r.out)?.[1] : undefined;
    if (!have) p.push(`the bundle ${w.by} needs ${k} ${w.version} or newer, and this machine has none (\`${t.run.replace(/ 2>&1$/, "")}\` does not answer). The harness does not install it: get it from ${t.get}`);
    else if (!atLeast(have, w.version)) p.push(`the bundle ${w.by} needs ${k} ${w.version} or newer, and this machine has ${have}. The harness does not install it: get it from ${t.get}`);
  }
  return p;
}
/** What the plan's bundles say about dependencies without the network: the commands that fetch, the variables every later command gets, and the manifest files that must be approved first. */
export function offlineOf(bundles: Installed[]): { fetch: string[]; env: Record<string, string>; manifests: string[] } {
  const fetch: string[] = []; const env: Record<string, string> = {}; const manifests: string[] = [];
  for (const b of bundles) { const o = b.m.offline; if (!o) continue; if (o.fetch) fetch.push(o.fetch); Object.assign(env, o.env || {}); manifests.push(...(o.manifests || [])); }
  return { fetch, env, manifests: [...new Set(manifests)] };
}
/** Folders that hold bundles: the built-in ones, then each folder in PI_FACTORY_BUNDLES (separated like PATH). */
export function bundleDirs(env: Record<string, string | undefined> = process.env): { dir: string; source: Source }[] {
  return [{ dir: BUILTIN, source: "built-in" as Source }, ...String(env.PI_FACTORY_BUNDLES || "").split(delimiter).filter(Boolean).map((dir) => ({ dir, source: "external" as Source }))];
}
/** Every bundle that can be chosen. A built-in bundle wins over an external one with the same id. */
export function catalog(dirs = bundleDirs()): Entry[] {
  const out = new Map<string, Entry>();
  for (const { dir, source } of dirs) {
    for (const name of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort() : []) {
      const bdir = join(dir, name); const m = readJson(join(bdir, "bundle.json")); if (!m) continue;
      const id = String(m.id || name); if (out.has(id)) continue;
      out.set(id, { id, version: String(m.version), title: String(m.title || id), description: String(m.description || ""), detect: Array.isArray(m.detect) ? m.detect : [], dir: bdir, source, faults: manifestFaults(m, bdir),
        layerDirs: m.layers && typeof m.layers === "object" ? Object.values(m.layers).filter((g): g is string => typeof g === "string").map(layerDir).filter(Boolean) : [],
        tools: Object.entries(m.requires && typeof m.requires === "object" ? m.requires : {}).flatMap(([kind, g]: [string, any]) => (g && typeof g === "object" ? Object.entries(g).map(([n, v]) => (kind === "files" ? n : `${kind === "go" ? n.split("/").filter((x) => !/^v\d+$/.test(x)).pop() : n} ${v}${kind === "toolchain" ? " or newer (not installed by the harness)" : ""}`)) : [])),
        ...(typeof m.tests === "string" && m.tests ? { tests: m.tests } : {}),
        ...(m.scaffold && typeof m.scaffold === "object" ? { scaffold: Object.keys(m.scaffold.vars || {}), derivable: !!m.scaffold.probe } : {}) });
    }
  }
  return [...out.values()];
}
/**
 * Bundles whose `detect` files all exist in the project, and whose layer folders do too (#33: package.json and tsconfig.json alone
 * would make every TypeScript project a three-tier web app). The base bundle detects nothing: it is there anyway.
 */
export const detected = (root: string, cat: Entry[]) => cat.filter((b) => b.detect.length && [...b.detect, ...b.layerDirs].every((f) => existsSync(join(root, f)))).map((b) => b.id);

/** The list the plan stage shows the model: what can be chosen, and what the files suggest. */
export function catalogText(root: string, cat = catalog()): string {
  const fits = detected(root, cat);
  return cat.filter((b) => b.id !== BASE && !b.faults.length).map((b) => `- \`${b.id}@${b.version}\`${b.source === "external" ? " (external)" : ""}: ${b.title}. ${b.description}${b.tools?.length ? ` Tools it installs: ${b.tools.join(", ")}.` : ""}${b.tests ? ` How its tests are written: ${b.tests}` : ""}${b.scaffold ? ` In an empty folder it writes the starting files${b.scaffold.length ? `; the plan gives "scaffold": { ${b.scaffold.map((k) => `"${k}": "…"`).join(", ")} }` : ""}.` : ""}${b.derivable ? ' Its tools can carry the contract\'s own layers ("derive").' : ""}${fits.includes(b.id) ? " **The project's files fit this bundle.**" : ""}`).join("\n") || "- (no bundle besides the starter)";
}

/** The bundles a plan lists, as installed in the project. */
export function installedBundles(root: string, plan: any): Installed[] {
  const out: Installed[] = [];
  for (const ref of Array.isArray(plan?.bundles) ? plan.bundles : []) {
    const r = parseRef(ref); if (!r || out.some((x) => x.id === r.id)) continue;
    const dir = join(root, INSTALLED, r.id); const m = readJson(join(dir, "bundle.json"));
    if (!m || m.version !== r.version) continue;
    const o = readJson(join(dir, ORIGIN)) || {};
    out.push({ id: r.id, version: r.version, dir, m, source: o.source === "external" || o.source === "derived" ? o.source : "built-in", from: String(o.from || "") });
  }
  return out;
}

/**
 * Copy the plan's bundles into tools/bundle/<id>/ (only during planning). A copy that already has the right version is
 * kept as it is; a folder of a bundle the plan no longer lists is removed. Returns the faults: unknown ids, versions
 * that are not available.
 */
export function installBundles(root: string, plan: any, cat = catalog()): string[] {
  const p: string[] = []; const keep = new Set<string>();
  for (const ref of Array.isArray(plan?.bundles) ? plan.bundles : []) {
    const r = parseRef(ref); if (!r) continue;   // reported by bundleFaults
    keep.add(r.id);
    const dest = join(root, INSTALLED, r.id);
    if (readJson(join(dest, "bundle.json"))?.version === r.version) continue;
    const b = cat.find((x) => x.id === r.id);
    if (!b) { p.push(`bundle "${r.id}" does not exist. Bundles: ${cat.map((x) => x.id).join(", ")}`); continue; }
    if (b.version !== r.version) { p.push(`bundle ${r.id} is available in version ${b.version}, not ${r.version}`); continue; }
    rmSync(dest, { recursive: true, force: true }); mkdirSync(dirname(dest), { recursive: true });
    cpSync(b.dir, dest, { recursive: true, filter: (s) => !/[\\/]node_modules([\\/]|$)/.test(s) });
    writeFileSync(join(dest, ORIGIN), JSON.stringify({ source: b.source, from: b.source === "built-in" ? `pi-factory/bundles/${r.id}` : b.dir }) + "\n");
  }
  const base = join(root, INSTALLED);
  for (const d of existsSync(base) ? readdirSync(base) : []) if (!keep.has(d)) rmSync(join(base, d), { recursive: true, force: true });
  // A bundle with an end-to-end stage (#134 E) needs the runner that stage calls: the base bundle's, copied once like its linter.
  const runner = join(root, "tools/e2e.mjs"); const shipped = join(BUILTIN, BASE, "e2e.mjs");
  if (!existsSync(runner) && existsSync(shipped) && installedBundles(root, plan).some((b) => b.m.e2e)) { mkdirSync(dirname(runner), { recursive: true }); cpSync(shipped, runner); }
  // A new project gets its package.json here, before bundle-tools' npm install would write one without "type" (#186): the
  // bundles' tools and tests are ES modules, and Node warns on every gate about a package.json that does not say so.
  const pkg = join(root, "package.json");
  if (!existsSync(pkg) && installedBundles(root, plan).some((b) => Object.keys({ ...b.m.requires?.devDependencies, ...b.m.requires?.dependencies }).length)) {
    const name = String(plan?.name || "project").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "project";
    writeFileSync(pkg, JSON.stringify({ name, private: true, type: "module" }, null, 2) + "\n");
  }
  return p;
}

/** The name of the program `go install` makes from a package path: its last part that is not a major version ("…/v2/cmd/golangci-lint" → golangci-lint). */
export const goBinary = (pkg: string) => pkg.split("/").filter((x) => !/^v\d+$/.test(x)).pop()!;
/** Checks a fetched file against its sha256 with Node, which every machine that runs the harness has. */
const SHA_CHECK = `node -e 'const c=require("crypto"),f=require("fs");process.exit(c.createHash("sha256").update(f.readFileSync(process.argv[1])).digest("hex")===process.argv[2]?0:1)'`;
/**
 * The command that installs the tools of the plan's bundles, at the versions they were tested with: npm tools and the
 * product's npm packages, Python tools in .venv (#28), Go tools in .tools/bin and fetched files in .tools/lib (#134). The Go
 * install names the public proxy itself, because a run sets the variables that keep Go off the network.
 */
export function toolsCommand(bundles: Installed[]): string {
  const all = (k: "devDependencies" | "dependencies" | "pip" | "go") => { const m = new Map<string, string>(); for (const b of bundles) for (const [n, v] of Object.entries(b.m.requires?.[k] || {})) m.set(n, v); return m; };
  const dev = all("devDependencies"), deps = all("dependencies"), pip = all("pip"), go = all("go");
  const files = new Map<string, { url: string; sha256: string }>(); for (const b of bundles) for (const [n, v] of Object.entries(b.m.requires?.files || {})) files.set(n, v);
  const browsers = [...new Set(bundles.flatMap((b) => b.m.requires?.browsers || []))];
  return [dev.size ? `npm install --save-dev --save-exact --no-audit --no-fund ${[...dev].map(([k, v]) => `${k}@${v}`).join(" ")}` : "",
    deps.size ? `npm install --save-exact --no-audit --no-fund ${[...deps].map(([k, v]) => `${k}@${v}`).join(" ")}` : "",
    pip.size ? `python3 -m venv ${VENV} && ${VENV}/bin/python -m pip install --no-input --disable-pip-version-check -q ${[...pip].map(([k, v]) => `${k}==${v}`).join(" ")}` : "",
    ...[...go].map(([k, v]) => `GOBIN="$PWD/${TOOLS_DIR}/bin" GOFLAGS= GOPROXY="\${PI_FACTORY_GOPROXY:-https://proxy.golang.org,direct}" go install ${k}@v${v}`),
    ...(browsers.length ? [`node_modules/.bin/playwright-core install ${browsers.join(" ")}`] : []),
    ...[...files].map(([n, f]) => `mkdir -p ${TOOLS_DIR}/lib && curl -fsSL --retry 5 --retry-delay 5 --retry-all-errors -o ${TOOLS_DIR}/lib/${n} '${f.url}' && ${SHA_CHECK} ${TOOLS_DIR}/lib/${n} ${f.sha256}`)].filter(Boolean).join(" && ");
}
/** A pip package is installed in .venv at its version when its dist-info folder is there (names compared as pip does). */
const pipInstalled = (root: string, name: string, version: string) => {
  const lib = join(root, VENV, "lib"); const norm = (n: string) => n.toLowerCase().replace(/[-_.]+/g, "_");
  const hit = (d: string) => { const m = /^(.+?)-(\d[^-]*)\.dist-info$/.exec(d); return !!m && norm(m[1]) === norm(name) && m[2] === version; };
  return existsSync(lib) && readdirSync(lib).some((py) => { const sp = join(lib, py, "site-packages"); return existsSync(sp) && readdirSync(sp).some(hit); });
};
const BROWSERS = ["chromium", "firefox", "webkit"];
/** Where Playwright keeps its browsers on this machine: PLAYWRIGHT_BROWSERS_PATH, or the cache folder of the system. */
const browsersDir = () => { const set = process.env.PLAYWRIGHT_BROWSERS_PATH; return set && set !== "0" ? set : systemCache(); };
/* node:coverage ignore next */ // why: which cache folder there is depends on the system, and a test machine is one system
const systemCache = () => process.platform === "darwin" ? join(homedir(), "Library/Caches/ms-playwright") : process.platform === "win32" ? join(process.env.LOCALAPPDATA || join(homedir(), "AppData/Local"), "ms-playwright") : join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "ms-playwright");
/**
 * Whether a browser is installed for the project's pinned playwright-core: its browsers.json names the revision, and a
 * finished install leaves the folder <name>-<revision> with a marker file. Read from files, so no program is started.
 */
export function browserInstalled(root: string, name: string): boolean {
  const list = join(root, "node_modules/playwright-core/browsers.json"); if (!existsSync(list)) return false;
  const rev = (readJson(list).browsers || []).find((b: any) => b.name === name)?.revision;
  return !!rev && existsSync(join(browsersDir(), `${name}-${rev}`, "INSTALLATION_COMPLETE"));
}
/** Tools a bundle needs that are not installed in the project. */
export function missingTools(root: string, bundles: Installed[]): string[] {
  const npm = [...new Set(bundles.flatMap((b) => Object.keys({ ...b.m.requires?.devDependencies, ...b.m.requires?.dependencies })))].filter((k) => !existsSync(join(root, "node_modules", k, "package.json")));
  const pip = [...new Map(bundles.flatMap((b) => Object.entries(b.m.requires?.pip || {}))).entries()].filter(([k, v]) => !pipInstalled(root, k, v)).map(([k, v]) => `${k}==${v} (pip)`);
  const go = [...new Set(bundles.flatMap((b) => Object.keys(b.m.requires?.go || {})))].filter((k) => !existsSync(join(root, TOOLS_DIR, "bin", goBinary(k)))).map((k) => `${goBinary(k)} (go)`);
  const files = [...new Set(bundles.flatMap((b) => Object.keys(b.m.requires?.files || {})))].filter((n) => !existsSync(join(root, TOOLS_DIR, "lib", n))).map((n) => `${n} (file)`);
  const browsers = [...new Set(bundles.flatMap((b) => b.m.requires?.browsers || []))].filter((n) => !browserInstalled(root, n)).map((n) => `${n} (browser)`);
  return [...npm, ...pip, ...go, ...files, ...browsers];
}
/** Two bundles that set the same key. The plan itself may override any key of a bundle; two bundles may not disagree. */
export function conflicts(bundles: Installed[]): string[] {
  const p: string[] = []; const seen = new Map<string, string>();
  const claim = (key: string, id: string) => { const o = seen.get(key); if (o) p.push(`bundles ${o} and ${id} both set ${key}`); else seen.set(key, id); };
  for (const b of bundles) {
    for (const k of Object.keys(b.m.commands || {})) claim(`commands.${k}`, b.id);
    for (const r of b.m.rules || []) claim(`rules.${r.id}`, b.id);
    for (const k of Object.keys(b.m.stages || {})) claim(`stages.${k}`, b.id);
    for (const k of ["tryout", "pipeline", "layers", "e2e"] as const) if (b.m[k] !== undefined) claim(k, b.id);
  }
  return p;
}

/** Faults of the plan's `bundles` (the plan check reports them; nothing is approved while there is one). */
export function bundleFaults(root: string, plan: any): string[] {
  if (plan?.bundles === undefined) return [];
  if (!Array.isArray(plan.bundles)) return ['"bundles" must be a list like ["ts-three-tier@1.1.0"]'];
  const p: string[] = []; const ids = new Set<string>();
  for (const ref of plan.bundles) {
    const r = parseRef(ref);
    if (!r) { p.push(`bundle "${ref}" must be written id@x.y.z, with the version, for example "ts-three-tier@1.1.0"`); continue; }
    if (ids.has(r.id)) p.push(`bundle ${r.id} is listed twice`); ids.add(r.id);
    const m = readJson(join(root, INSTALLED, r.id, "bundle.json"));
    if (!m) p.push(`bundle ${r.id} is not installed in ${INSTALLED}/${r.id} (the plan check installs it)`);
    else if (m.version !== r.version) p.push(`${INSTALLED}/${r.id} holds version ${m.version}, the plan asks for ${r.version}`);
    else p.push(...manifestFaults(m, join(root, INSTALLED, r.id)));
  }
  const inst = installedBundles(root, plan);
  p.push(...conflicts(inst));
  const missing = missingTools(root, inst);
  if (missing.length) p.push(`the bundles need tools that are not installed: ${missing.join(", ")}. Run the project command "bundle-tools" (${toolsCommand(inst)})`);
  return p;
}

/**
 * The plan as a run uses it: the plan's own keys, then what its installed bundles add. Lint entries and rules are added
 * after the plan's own (the plan's rules decide first); commands, the pipeline and the try-out come from a bundle only
 * where the plan has none. The result also says which architecture checks run at the gates.
 */
export function withBundles<T extends Record<string, any>>(plan: T, root: string): T & { architecture?: { bundle: string; run: string }[] } {
  const inst = installedBundles(root, plan); if (!inst.length) return plan;
  const lint = [...(plan.lint || [])]; const rules = [...(plan.rules || [])]; let commands: Record<string, any> = {}; const architecture: { bundle: string; run: string }[] = [];
  let pipeline = plan.pipeline; let tryout = plan.tryout; let e2e = plan.e2e;
  for (const b of inst) {
    for (const l of b.m.lint || []) if (!lint.some((x: any) => x.files === l.files && x.run === l.run)) lint.push(l);
    for (const r of b.m.rules || []) if (!rules.some((x: any) => x.id === r.id)) rules.push(r);
    commands = { ...commands, ...(b.m.commands || {}) };
    if (b.m.architecture) architecture.push({ bundle: b.id, run: b.m.architecture.run });
    pipeline ??= b.m.pipeline; tryout ??= b.m.tryout; e2e ??= b.m.e2e;
  }
  const tools = toolsCommand(inst);
  if (tools) commands["bundle-tools"] = { run: tools, description: "Install the tools the plan's bundles need, at the versions they were tested with" };
  return { ...plan, lint, rules, commands: { ...commands, ...(plan.commands || {}) }, ...(pipeline !== undefined ? { pipeline } : {}), ...(tryout !== undefined ? { tryout } : {}), ...(e2e !== undefined ? { e2e } : {}), architecture };
}

/** A prompt file a bundle of the plan replaces (tools/bundle/<id>/<path>), or "" when none does. */
export function bundlePrompt(root: string, file: string): string {
  const plan = readJson(join(root, "factory/plan.json"));
  for (const b of installedBundles(root, plan)) { const f = b.m.stages?.[file]; if (f && existsSync(join(b.dir, f))) return join(b.dir, f); }
  return "";
}

/** What the window shows: each chosen bundle, its layer table, where its checks run, and every command it can run. */
export function bundleView(root: string, plan: any) {
  return installedBundles(root, plan).map((b) => ({
    id: b.id, version: b.version, title: b.m.title, description: b.m.description || "", source: b.source, from: b.from,
    layers: Object.entries(b.m.layers || {}).map(([name, files]) => ({ name, files, uses: (b.m.allow || []).filter(([a]) => a === name).map(([, x]) => x) })),
    allow: b.m.allow || [], architecture: b.m.architecture?.run || "",
    lint: (b.m.lint || []).map((l) => ({ files: l.files, run: l.run })), rules: (b.m.rules || []).map((r) => ({ id: r.id, decision: r.decision, reason: r.reason })),
    commands: Object.entries(b.m.commands || {}).map(([name, c]) => ({ name, run: c.run })), stages: Object.keys(b.m.stages || {}),
    requires: { ...(b.m.requires?.devDependencies || {}), ...(b.m.requires?.dependencies || {}), ...(b.m.requires?.pip || {}), ...Object.fromEntries(Object.entries(b.m.requires?.go || {}).map(([k, v]) => [goBinary(k), v])),
      ...Object.fromEntries(Object.entries(b.m.requires?.toolchain || {}).map(([k, v]) => [k, `${v} or newer`])) }, tested: b.m.tested || {}, examples: (b.m.examples || []).length,
    missing: missingTools(root, [b]),
  }));
}

type Exec = (cmd: string, cwd: string, timeoutMs: number) => Promise<{ code: number; out: string }>;
/**
 * The bundle's own test: every example, bad and good, run with the bundle's real commands in a scratch copy of the
 * project's tools (and its node_modules, linked). A bad example must be reported, a good one must pass.
 */
export async function selfTest(root: string, b: Installed, exec: Exec): Promise<string[]> {
  const p: string[] = [];
  const scratch = (): string => {
    const d = mkdtempSync(join(tmpdir(), `pf-bundle-${b.id}-`));
    if (existsSync(join(root, "tools"))) cpSync(join(root, "tools"), join(d, "tools"), { recursive: true });
    if (existsSync(join(root, "node_modules"))) symlinkSync(join(root, "node_modules"), join(d, "node_modules"), "dir");
    if (existsSync(join(root, VENV))) symlinkSync(join(root, VENV), join(d, VENV), "dir");
    if (existsSync(join(root, TOOLS_DIR))) symlinkSync(join(root, TOOLS_DIR), join(d, TOOLS_DIR), "dir");
    return d;
  };
  for (const e of b.m.examples || []) {
    const name = `${b.id} example "${e.rule}"`;
    if (e.check === "command") {
      const r = (b.m.rules || []).find((x) => x.id === e.rule);
      if (!r) { p.push(`${name}: no rule with that id`); continue; }
      const re = new RegExp(r.match, "s");
      if (!re.test(e.bad)) p.push(`${name}: the rule does not match its bad example \`${e.bad.slice(0, 60)}\``);
      if (re.test(e.good)) p.push(`${name}: the rule also matches its good example \`${e.good.slice(0, 60)}\``);
      continue;
    }
    for (const kind of ["bad", "good"] as const) {
      const d = scratch(); let runs: string[];
      if (e.check === "lint") {
        mkdirSync(dirname(join(d, e.file!)), { recursive: true }); writeFileSync(join(d, e.file!), e[kind]);
        runs = (b.m.lint || []).filter((l) => globToRegex(l.files).test(e.file!)).map((l) => l.run.split("{file}").join(`'${e.file}'`));
        if (!runs.length) { p.push(`${name}: no lint entry of the bundle covers ${e.file}`); rmSync(d, { recursive: true, force: true }); break; }
      } else {
        cpSync(join(b.dir, e[kind]), d, { recursive: true }); runs = [b.m.architecture!.run];
      }
      const res = await Promise.all(runs.map((cmd) => exec(cmd, d, 120_000)));
      rmSync(d, { recursive: true, force: true });
      const out = res.map((r) => r.out).join("\n"); const failed = res.some((r) => r.code !== 0);
      const want = e.check === "architecture" ? e.expect! : e.rule;
      if (kind === "bad" && !(failed && out.includes(want))) p.push(`${name}: the bad example is not reported${failed ? ` with "${want}"` : ""}: ${out.trim().split("\n").slice(-3).join(" ").slice(0, 300)}`);
      if (kind === "good" && failed) p.push(`${name}: the good example is reported: ${out.trim().split("\n").slice(-3).join(" ").slice(0, 300)}`);
    }
  }
  return p;
}

/** The starter keys every plan begins with, from the base bundle. */
export function starterKeys(): { lint: any[]; rules: any[]; commands: Record<string, any> } {
  const m = readJson(join(BUILTIN, BASE, "bundle.json"));
  return { lint: m.lint, rules: m.rules, commands: m.commands };
}
