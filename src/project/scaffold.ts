/**
 * The scaffold (#135): the starting files of a new product in an empty folder, decided by the bundle the plan chose.
 * Pure code, no model calls.
 *
 * A bundle brings templates in its `scaffold` folder. The plan gives the values the templates take
 * (`"scaffold": { "name": "orders" }`). Before the first milestone the harness writes the files, one folder per layer
 * with a README that says what the layer may use, and proves them with the bundle's own lint, architecture check and
 * `prove` commands. A red line means the bundle is broken, not the project: what was written is taken back and the run
 * stops. Nothing is written into a folder that already holds product files, and never for a change.
 *
 * A plan can also derive its own layer table from a shipped bundle (`"derive"`): the bundle's tools with the
 * contract's layers. The harness writes that bundle into tools/bundle/project/ and generates a bad and a good example
 * for every direction the table forbids, so the derived check is proven like a shipped one.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, extname, join, posix } from "node:path";
import { INSTALLED, SCAFFOLD_VAR, filesUnder, globToRegex, installedBundles, layerDir, parseRef, withBundles, type Entry, type Installed, type Manifest } from "./bundles.ts";

/** What the scaffold step wrote and proved. Its presence says the project is not scaffolded twice. */
export const SCAFFOLD_RECORD = "factory/scaffold.json";
/** The id of the bundle a plan derives. */
export const DERIVED = "project";
export const DERIVED_REF = `${DERIVED}@1.0.0`;
const VALUE = /^\w[\w./-]*$/;
const LAYER = /^[a-z][a-z0-9-]*$/;
const LAYER_GLOB = /^[\w.-]+(\/[\w.-]+)*\/\*\*$/;
/** What the harness and its tools put into a project before any product file exists. */
const NOT_PRODUCT = new Set(["factory", "tools", "node_modules", "package.json", "package-lock.json", "scratch"]);
const CHECK_MS = 300_000;

const readJson = (f: string): any => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };

/**
 * The product files a folder already holds, at most five: everything but the factory's own folders, dot files, and
 * the files the plan's approved list names (a listed test may be in the tree before the first milestone).
 */
export function leftovers(root: string, plan: any): string[] {
  const approved = new Set<string>(Array.isArray(plan?.approved) ? plan.approved : []); const out: string[] = [];
  const walk = (sub: string) => {
    for (const e of readdirSync(join(root, sub), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.length >= 5 || (!sub && (e.name.startsWith(".") || NOT_PRODUCT.has(e.name)))) continue;
      const path = sub ? `${sub}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path); else if (!approved.has(path)) out.push(path);
    }
  };
  walk("");
  return out;
}

/** {{name}} is the plan's value; {{name_path}} is the value with its dots as slashes (a Java package as a folder). */
const fill = (text: string, values: Record<string, string>) => text.replace(SCAFFOLD_VAR, (_, k: string) => (k in values ? values[k] : values[k.replace(/_path$/, "")].split(".").join("/")));

/** The README of a layer's folder: what belongs there and what it may use, from the bundle's table. */
export function layerReadme(m: Manifest, layer: string): string {
  const uses = (m.allow || []).filter(([a]) => a === layer).map(([, b]) => b);
  const not = Object.keys(m.layers!).filter((x) => x !== layer && !uses.includes(x));
  return `# The ${layer} layer\n\nFiles: \`${m.layers![layer]}\`.\n\n${uses.length ? `It may use: ${uses.join(", ")}.` : "It uses no other layer."}${not.length ? `\nIt may not use: ${not.join(", ")}.` : ""}\n\nThe architecture check of the bundle ${m.id} enforces this at every gate.\n`;
}

export type ScaffoldFile = { path: string; text: string; bundle: string };
/** The files one bundle's scaffold writes: its templates with the plan's values, and a README in every layer folder. */
export function scaffoldFiles(b: Installed, values: Record<string, string>): ScaffoldFile[] {
  const base = join(b.dir, b.m.scaffold!.dir);
  const out: ScaffoldFile[] = filesUnder(base).map((f) => ({ path: fill(f, values), text: fill(readFileSync(join(base, f), "utf8"), values), bundle: b.id }));
  // Layers that share one folder (Java packages under src/main/java) get no generated README: there is no folder of their own to put it in.
  const dirs = Object.values(b.m.layers || {}).map(layerDir);
  for (const [layer, glob] of Object.entries(b.m.layers || {})) {
    const path = `${layerDir(glob)}/README.md`;
    if (dirs.filter((d) => d === layerDir(glob)).length === 1 && !out.some((f) => f.path === path)) out.push({ path, text: layerReadme(b.m, layer), bundle: b.id });
  }
  return out;
}

const scaffolders = (root: string, plan: any) => installedBundles(root, plan).filter((b) => b.m.scaffold);

/** Faults of the plan's `scaffold`, for the plan check. */
export function scaffoldFaults(root: string, plan: any): string[] {
  const given = plan?.scaffold;
  if (given !== undefined && (!given || typeof given !== "object" || Array.isArray(given) || Object.values(given).some((v) => typeof v !== "string" || !VALUE.test(v))))
    return ['"scaffold" must map a name to a plain value (letters, digits, and . / - _), like { "name": "orders" }'];
  if (plan?.mode === "change") return given ? ['"scaffold" is for a new product in an empty folder. A change never scaffolds: remove it'] : [];
  if (existsSync(join(root, SCAFFOLD_RECORD))) return [];
  const there = leftovers(root, plan);
  if (there.length) return given ? [`"scaffold" is set, but the folder already holds product files (${there.join(", ")}). A scaffold is only written into an empty project, so nothing would be written: remove "scaffold" from the plan`] : [];
  const sc = scaffolders(root, plan); const p: string[] = [];
  if (given && !sc.length) p.push('"scaffold" is set, but no bundle of the plan has a scaffold');
  const want: Record<string, string> = Object.assign({}, ...sc.map((b) => b.m.scaffold!.vars || {}));
  for (const [k, about] of Object.entries(want)) if (!given?.[k]) p.push(`the folder is empty, so the scaffold of ${sc.map((b) => b.id).join(" and ")} is written before the first milestone. It needs "scaffold": { "${k}": "…" } in the plan (${about})`);
  for (const k of Object.keys(given || {})) if (sc.length && !(k in want)) p.push(`"scaffold" has "${k}", which no scaffold of the plan's bundles uses${Object.keys(want).length ? ` (they use: ${Object.keys(want).join(", ")})` : ""}`);
  return p;
}

/** What the scaffold step would write now, or null when there is nothing to scaffold: a change, a folder with product files, a project scaffolded before, no bundle with a scaffold. */
export function scaffoldPlan(root: string, plan: any): { files: ScaffoldFile[]; prepare: string[]; prove: string[]; bundles: string[] } | null {
  if (!plan || plan.mode === "change" || existsSync(join(root, SCAFFOLD_RECORD)) || leftovers(root, plan).length) return null;
  const sc = scaffolders(root, plan); if (!sc.length) return null;
  const files: ScaffoldFile[] = [];
  for (const f of sc.flatMap((b) => scaffoldFiles(b, plan.scaffold || {}))) if (!files.some((x) => x.path === f.path)) files.push(f);
  return { files, prepare: sc.flatMap((b) => b.m.scaffold!.prepare || []), prove: sc.flatMap((b) => b.m.scaffold!.prove || []), bundles: sc.map((b) => `${b.id}@${b.version}`) };
}

export type ScaffoldRecord = { at: string; bundles: string[]; files: string[]; kept: string[]; checks: { name: string; ok: boolean }[] };
/** What the window shows: the scaffold that was written, or the one the next run writes first. */
export function scaffoldView(root: string, plan: any): { done: boolean; bundles: string[]; files: string[]; kept: string[]; checks: { name: string; ok: boolean }[]; layers: string[] } | null {
  const layers = installedBundles(root, plan).flatMap((b) => Object.keys(b.m.layers || {}));
  const rec = readJson(join(root, SCAFFOLD_RECORD)) as ScaffoldRecord | null;
  if (rec) return { done: true, bundles: rec.bundles, files: rec.files, kept: rec.kept, checks: rec.checks, layers };
  const sp = scaffoldFaults(root, plan).length ? null : scaffoldPlan(root, plan);
  return sp && { done: false, bundles: sp.bundles, files: sp.files.map((f) => f.path), kept: [], checks: [], layers };
}

type Exec = (cmd: string, cwd: string, timeoutMs: number) => Promise<{ code: number; out: string }>;
/**
 * The scaffold step: write the files, prove them, record it. A file that is there already is kept. Returns null when
 * there was nothing to scaffold; otherwise the record, and `why` when a check was red (then nothing stays written).
 */
export async function runScaffold(root: string, plan: any, exec: Exec, now = () => new Date().toISOString(),
  /** Called when the files are written and before they are proven: the harness fetches the dependencies the new manifests name (#134 B). Returns why it could not, or "". */
  fetch: (written: string[]) => Promise<string> = async () => ""): Promise<{ record: ScaffoldRecord; why: string } | null> {
  const sp = scaffoldPlan(root, plan); if (!sp) return null;
  const before = new Set(readdirSync(root)); const written: string[] = []; const kept: string[] = [];
  for (const f of sp.files) {
    if (existsSync(join(root, f.path))) { kept.push(f.path); continue; }
    mkdirSync(dirname(join(root, f.path)), { recursive: true }); writeFileSync(join(root, f.path), f.text); written.push(f.path);
  }
  const eff = withBundles(plan, root) as any;
  const todo: { name: string; run: string }[] = [
    ...sp.prepare.map((run) => ({ name: run, run })),
    ...written.flatMap((f) => eff.lint.filter((l: any) => globToRegex(l.files).test(f)).map((l: any) => ({ name: `lint ${f}`, run: String(l.run).split("{file}").join(`'${f}'`) }))),
    ...eff.architecture.map((a: any) => ({ name: `architecture (${a.bundle})`, run: a.run })),
    ...sp.prove.map((run) => ({ name: run, run })),
    ...(eff.e2e && sp.files.some((f) => /(^|\/)m0[^0-9/][^/]*$/i.test(f.path)) ? [{ name: "end to end: the product starts", run: "node tools/e2e.mjs m0" }] : []),
  ];
  const record: ScaffoldRecord = { at: now(), bundles: sp.bundles, files: written, kept, checks: [] };
  const undo = () => { for (const f of written) rmSync(join(root, f), { force: true }); for (const n of readdirSync(root)) if (!before.has(n)) rmSync(join(root, n), { recursive: true, force: true }); };
  const noDeps = await fetch(written);
  if (noDeps) { undo(); return { record, why: noDeps }; }
  for (const c of todo) {
    const r = await exec(c.run, root, CHECK_MS); record.checks.push({ name: c.name, ok: r.code === 0 });
    if (r.code === 0) continue;
    undo();
    return { record, why: `The scaffold of ${sp.bundles.join(" and ")} did not pass its own check "${c.name}", so the bundle is broken, not the project. Nothing of it was kept.\n${r.out.trim().split("\n").slice(-15).join("\n")}` };
  }
  writeFileSync(join(root, SCAFFOLD_RECORD), JSON.stringify(record, null, 2) + "\n");
  return { record, why: "" };
}

/** The bundles whose tools can carry a layer table of the project's own: the ones that say how one layer uses another (`scaffold.probe`). */
export const derivable = (cat: Entry[]): string[] => cat.filter((b) => !b.faults.length && readJson(join(b.dir, "bundle.json"))?.scaffold?.probe).map((b) => `${b.id}@${b.version}`);
/** Faults of the plan's `derive`: its own layer table on a shipped bundle's tools. */
export function deriveFaults(plan: any, cat: Entry[]): string[] {
  const d = plan?.derive; if (d === undefined) return [];
  const can = derivable(cat);
  if (!d || typeof d !== "object" || !can.includes(String(d.from))) return [`"derive" needs "from", the bundle whose tools the project's own layers use. It can be: ${can.join(", ") || "(no bundle can be derived from)"}`];
  const p: string[] = []; const layers = d.layers; const bundles: string[] = Array.isArray(plan.bundles) ? plan.bundles : [];
  if (!layers || typeof layers !== "object" || Array.isArray(layers) || Object.keys(layers).length < 2 || Object.entries(layers).some(([k, g]) => !LAYER.test(k) || typeof g !== "string" || !LAYER_GLOB.test(g)))
    return ['"derive.layers" must name at least two layers, each with its folder, like { "domain": "src/domain/**", "adapters": "src/adapters/**" }'];
  const names = Object.keys(layers);
  for (const pair of Array.isArray(d.allow) ? d.allow : [null]) if (!Array.isArray(pair) || pair.length !== 2 || pair[0] === pair[1] || !pair.every((x) => names.includes(x))) p.push(`"derive.allow": ${JSON.stringify(pair)} must be a pair of two of the layers, [from, to]`);
  if (!p.length && !forbidden(layers, d.allow).length) p.push('"derive.allow" allows every direction between the layers, so there is nothing to check');
  if (!bundles.includes(DERIVED_REF)) p.push(`"derive" is set, so "bundles" must list "${DERIVED_REF}", the bundle the harness writes from it`);
  if (bundles.some((b) => parseRef(b)?.id === parseRef(d.from)!.id)) p.push(`"bundles" lists ${d.from} and "${DERIVED_REF}", which is derived from it. Keep only "${DERIVED_REF}"`);
  return p;
}
const forbidden = (layers: Record<string, string>, allow: [string, string][]): [string, string][] =>
  Object.keys(layers).flatMap((a) => Object.keys(layers).filter((b) => a !== b && !allow.some(([x, y]) => x === a && y === b)).map((b) => [a, b] as [string, string]));

/**
 * Write the derived bundle into tools/bundle/project/ (only during planning, before the plan's bundles are installed):
 * the parent's files and commands, the plan's layers, and a generated example for every forbidden direction. A copy
 * made from the same `derive` is kept. Does nothing when the plan derives nothing or `derive` has a fault.
 */
export function deriveBundle(root: string, plan: any, cat: Entry[]): void {
  if (plan?.derive === undefined || deriveFaults(plan, cat).length) return;
  const d = plan.derive as { from: string; layers: Record<string, string>; allow: [string, string][] };
  const dest = join(root, INSTALLED, DERIVED); const stamp = JSON.stringify(d);
  if (readJson(join(dest, ".origin.json"))?.derive === stamp) return;
  const parent = cat.find((b) => `${b.id}@${b.version}` === d.from)!; const pm = readJson(join(parent.dir, "bundle.json")) as Manifest;
  rmSync(dest, { recursive: true, force: true }); mkdirSync(dirname(dest), { recursive: true });
  cpSync(parent.dir, dest, { recursive: true, filter: (s) => !/[\\/]node_modules([\\/]|$)/.test(s) });
  // The parent's starting files inside its own layers belong to a table this project does not have.
  const sdir = join(dest, pm.scaffold!.dir);
  for (const g of Object.values({ ...pm.layers })) rmSync(join(sdir, layerDir(g)), { recursive: true, force: true });
  const probe = pm.scaffold!.probe!; const ext = extname(probe.file); const stem = probe.file.slice(0, -ext.length);
  const put = (dir: string, files: Record<string, string>) => { for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(dest, dir, f)), { recursive: true }); writeFileSync(join(dest, dir, f), text); } };
  const target = (l: string) => ({ [`${layerDir(d.layers[l])}/${probe.file}`]: probe.target });
  const source = (a: string, b: string) => {
    const from = layerDir(d.layers[a]); const to = `${layerDir(d.layers[b])}/${stem}`; const rel = posix.relative(from, to);
    return { [`${from}/uses_${b.replace(/-/g, "_")}${ext}`]: probe.source.split("{rel}").join(rel.startsWith(".") ? rel : `./${rel}`).split("{dotted}").join(to.split("/").join(".")) };
  };
  const names = Object.keys(d.layers);
  put("examples/derived/good", Object.assign({}, ...names.map(target), ...d.allow.map(([a, b]) => source(a, b))));
  const examples = forbidden(d.layers, d.allow).map(([a, b]) => {
    put(`examples/derived/${a}-to-${b}`, { ...target(a), ...target(b), ...source(a, b) });
    return { check: "architecture" as const, rule: `${a}-to-${b}`, bad: `examples/derived/${a}-to-${b}`, good: "examples/derived/good", expect: `the ${a} layer may not use the ${b} layer` };
  });
  const m = JSON.parse(JSON.stringify(pm).split(`${INSTALLED}/${parent.id}/`).join(`${INSTALLED}/${DERIVED}/`)) as Manifest;
  Object.assign(m, { id: DERIVED, version: "1.0.0", title: `${pm.title}, with this project's layers`, detect: [],
    description: `The tools of ${d.from} with the layers of this project: ${names.join(", ")}. Allowed directions: ${d.allow.map(([a, b]) => `${a} → ${b}`).join(", ") || "none"}.`,
    layers: d.layers, allow: d.allow, examples: [...pm.examples!.filter((e) => e.check !== "architecture"), ...examples] });
  writeFileSync(join(dest, "bundle.json"), JSON.stringify(m, null, 2) + "\n");
  writeFileSync(join(dest, ".origin.json"), JSON.stringify({ source: "derived", from: d.from, derive: stamp }) + "\n");
}
