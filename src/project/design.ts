/**
 * The solution design (#277): the target architecture of a product or a change, as data a person approves and code holds
 * the plan and the build to. Pure code, no model calls.
 *
 * The design stage of a full path writes `factory/design.json`: the modules (the files each owns, what it does, which
 * modules it uses, the requirements it carries), what comes from outside, and the decisions with what was not chosen.
 * `factory/DESIGN.md` is written from that file by code, so the page a person reads is the data that is enforced.
 *
 * What code can tell: that the design is whole (every requirement and every seam has a module), free of contradictions
 * (no file with two owners, no circle), fits the bundle's layers, and is followed by the plan. Whether it is a good design
 * is the person's to judge, at the approval. Where a shipped bundle's tools can carry a table of the project's own
 * (`derive`, scaffold.ts), the modules become that table and every gate checks the imports between them.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { globToRegex, layerDir } from "./bundles.ts";

export const DESIGN = "factory/design.json";
export const DESIGN_DOC = "factory/DESIGN.md";
export type Module = { id: string; files: string[]; does: string; uses: string[]; requirements: string[]; new?: boolean };
export type External = { name: string; usedBy: string[]; why: string };
export type Decision = { id: string; decision: string; why: string; insteadOf: string };
export type Design = { modules: Module[]; external: External[]; decisions: Decision[] };

export const DESIGN_KEYS = ["modules", "external", "decisions"] as const;
export const MODULE_KEYS = ["id", "files", "does", "uses", "requirements", "new"] as const;
export const EXTERNAL_KEYS = ["name", "usedBy", "why"] as const;
export const DECISION_KEYS = ["id", "decision", "why", "insteadOf"] as const;
/** A module's id is a layer's name when the modules become the project's own layer table. */
const ID = /^[a-z][a-z0-9-]*$/;
/** A path or a glob inside the project: no absolute path, no way out, not the factory's own folders. */
const FILES = /^(?!factory\/|tools\/|\.git\/|node_modules\/)[\w.@+*-]+(\/[\w.@+*-]+)*$/;
/** A module whose files are one folder: only such modules can be a layer table (LAYER_GLOB in scaffold.ts). */
const FOLDER = /^[\w.-]+(\/[\w.-]+)*\/\*\*$/;

const isObject = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown) => typeof v === "string" && !!v.trim();
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : typeof v === "string" ? [v] : []);
/** A file a glob stands for: enough to ask whether another glob would own it too. */
const sample = (glob: string) => glob.split("**").join("x/y").split("*").join("x");
const owns = (glob: string, file: string) => globToRegex(glob).test(file);

/** The design file as it is written, with its lists made lists: null when it is missing or not JSON. */
export function readDesign(root: string): Design | null {
  let raw: any; try { raw = JSON.parse(readFileSync(join(root, DESIGN), "utf8")); } catch { return null; }
  if (!isObject(raw)) return null;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter(isObject) : []);
  return { modules: list(raw.modules).map((m) => ({ ...m, id: String(m.id ?? ""), files: strings(m.files), does: String(m.does ?? ""), uses: strings(m.uses), requirements: strings(m.requirements) })) as Module[],
    external: list(raw.external).map((e) => ({ ...e, name: String(e.name ?? ""), usedBy: strings(e.usedBy), why: String(e.why ?? "") })) as External[],
    decisions: list(raw.decisions).map((d) => ({ ...d, id: String(d.id ?? ""), decision: String(d.decision ?? ""), why: String(d.why ?? ""), insteadOf: String(d.insteadOf ?? "") })) as Decision[] };
}
/** The module that owns a file, or undefined. */
export const ownerOf = (d: Design, file: string): Module | undefined => d.modules.find((m) => m.files.some((g) => owns(g, file.replace(/^\.\//, ""))));
/** The first circle in who uses whom, as "a → b → a"; "" when there is none. For a design whose uses all name a module. */
function circle(d: Design): string {
  const walk = (id: string, path: string[]): string => {
    if (path.includes(id)) return [...path.slice(path.indexOf(id)), id].join(" → ");
    for (const u of d.modules.find((m) => m.id === id)!.uses) { const c = walk(u, [...path, id]); if (c) return c; }
    return "";
  };
  for (const m of d.modules) { const c = walk(m.id, []); if (c) return c; }
  return "";
}

/** Faults of the design's own shape (the check `design-valid`): what code needs before it can hold anything to the design. */
export function designFaults(root: string): string[] {
  if (!existsSync(join(root, DESIGN))) return [`${DESIGN} does not exist yet`];
  let raw: any; try { raw = JSON.parse(readFileSync(join(root, DESIGN), "utf8")); } catch (e: any) { return [`${DESIGN} is not valid JSON: ${e.message}`]; }
  const d = readDesign(root);
  if (!d || !d.modules.length) return [`${DESIGN} needs "modules": a list with at least one module, each { ${MODULE_KEYS.slice(0, 5).join(", ")} }`];
  const p: string[] = [];
  const keys = (v: object, allowed: readonly string[], what: string) => { for (const k of Object.keys(v)) if (!allowed.includes(k)) p.push(`${what} has the key "${k}", which the design does not have; its keys are ${allowed.join(", ")}`); };
  keys(raw, DESIGN_KEYS, DESIGN);
  for (const k of ["external", "decisions"] as const) if (!Array.isArray(raw[k])) p.push(`${DESIGN} needs "${k}": a list (an empty one when there is none)`);
  const ids = d.modules.map((m) => m.id);
  for (const m of d.modules) {
    const what = `module "${m.id}"`;
    keys(m, MODULE_KEYS, what);
    if (!ID.test(m.id) || ids.indexOf(m.id) !== ids.lastIndexOf(m.id)) p.push(`${what} needs an id of its own in lower case (letters, digits, dashes), like "orders-store"`);
    if (!m.files.length || m.files.some((g) => !FILES.test(g) || g.split("/").includes(".."))) p.push(`${what} needs "files": the folder or the files it owns, as paths inside the project like "src/orders/**" (not factory/ or tools/)`);
    if (!text(m.does) || m.does.length > 200) p.push(`${what} needs "does": what it is responsible for, in one line of at most 200 characters`);
    for (const u of m.uses) if (u === m.id || !ids.includes(u)) p.push(`${what} uses "${u}", which is ${u === m.id ? "itself" : "not a module of the design"}`);
    for (const r of m.requirements) if (!/^R\d+$/.test(r)) p.push(`${what} names the requirement "${r}"; a requirement is named by its number in the contract, like "R1"`);
  }
  for (const [i, a] of d.modules.entries()) for (const b of d.modules.slice(i + 1)) {
    const both = a.files.find((g) => b.files.some((h) => owns(g, sample(h)) || owns(h, sample(g))));
    if (both) p.push(`modules "${a.id}" and "${b.id}" both own ${both}: a file belongs to exactly one module`);
  }
  const round = p.length ? "" : circle(d);
  if (round) p.push(`the modules use each other in a circle (${round}): say which one the others build on`);
  for (const e of d.external) {
    keys(e, EXTERNAL_KEYS, `external "${e.name}"`);
    if (!text(e.name) || !text(e.why) || !e.usedBy.length || e.usedBy.some((u) => !ids.includes(u))) p.push(`external "${e.name}" needs a name, "why", and "usedBy": the modules of the design that use it`);
  }
  const dids = d.decisions.map((x) => x.id);
  for (const x of d.decisions) {
    keys(x, DECISION_KEYS, `decision "${x.id}"`);
    if (!/^D\d+$/.test(x.id) || dids.indexOf(x.id) !== dids.lastIndexOf(x.id)) p.push(`decision "${x.id}" needs a number of its own: D1, D2, …`);
    if (!text(x.decision) || !text(x.why) || !text(x.insteadOf)) p.push(`decision "${x.id}" needs "decision", "why" and "insteadOf": what was chosen, the reason, and the other way that was not taken`);
  }
  return p;
}

/** The files a contract's Seams name: what is in backticks and has the shape of a path with a file extension. */
export const seamFiles = (seams: string): string[] =>
  [...new Set([...seams.matchAll(/`([^`\s]+)`/g)].map((m) => m[1].replace(/^\.\//, "")).filter((n) => /^[\w.@+-]+(\/[\w.@+-]+)*\.(m?js|cjs|tsx?|jsx|py|go|java|html|css|json|md|sql|ya?ml|toml|sh)$/.test(n)))];
/** The folders a module's glob lies in, from the project's root down, as far as they are written out: "tests/orders/**" gives tests, orders. */
const literalFolders = (glob: string): string[] => { const dirs = glob.split("/").slice(0, -1); const star = dirs.findIndex((x) => x.includes("*")); return star < 0 ? dirs : dirs.slice(0, star); };
/**
 * The paths from the project's root a name in the Seams can stand for under a glob (#285): a bare file name in any of the
 * glob's folders, and a path that starts at one of those folders (`orders/models.py` under "tests/orders/**").
 */
const meant = (glob: string, f: string): string[] => { const lit = literalFolders(glob); const first = f.split("/")[0];
  return lit.flatMap((dir, i) => (!f.includes("/") ? [`${lit.slice(0, i + 1).join("/")}/${f}`] : i > 0 && dir === first ? [`${lit.slice(0, i).join("/")}/${f}`] : [])); };
/** The module that owns a file the Seams name: by its path from the project's root, or by what the name can stand for in one of the module's folders. */
const seamOwner = (d: Design, f: string): Module | undefined => ownerOf(d, f) || d.modules.find((m) => m.files.some((g) => meant(g, f).some((at) => owns(g, at))));
/**
 * Whether the design is whole against the contract (the check `design-covers-contract`): every requirement has a module
 * that carries it, every file the Seams name has an owner, and nothing comes from outside that the contract does not name.
 */
export function coverFaults(d: Design, contract: { requirements: string[]; seams: string; text: string }): string[] {
  const p: string[] = []; const carried = new Set(d.modules.flatMap((m) => m.requirements));
  const none = contract.requirements.filter((r) => !carried.has(r));
  if (none.length) p.push(`no module of the design carries ${none.join(", ")}: name each requirement under "requirements" of the module that fulfils it`);
  for (const m of d.modules) for (const r of m.requirements) if (!contract.requirements.includes(r)) p.push(`module "${m.id}" carries ${r}, which the contract does not have`);
  // Only what a module may own is asked for (the rule of `design-valid`, #285), and a name can be given from a module's folder.
  for (const f of seamFiles(contract.seams)) if (FILES.test(f) && !seamOwner(d, f)) p.push(`the contract's Seams name ${f}, and no module of the design owns it: add it to "files" of the module it belongs to. If it is not a file the product is built of, ask to have the Seams reworded`);
  for (const e of d.external) if (!contract.text.toLowerCase().includes(e.name.toLowerCase())) p.push(`the design takes "${e.name}" from outside, and the contract does not name it: a dependency is the human's to allow, in the contract's Decisions`);
  return p;
}

export type LayerTable = { id: string; layers: Record<string, string>; allow: [string, string][] };
/** The layer of a bundle a module lies in: one name, "" for none, or the two it is spread over. */
const layersOf = (m: Module, t: LayerTable): string[] => [...new Set(m.files.flatMap((g) => Object.entries(t.layers).filter(([, lg]) => owns(lg, sample(g))).map(([l]) => l)))];
/** Whether the design fits a bundle's layers (the check `design-fits-bundle`): a module lies in one layer, and uses only what its layer may use. */
export function bundleFitFaults(d: Design, t: LayerTable): string[] {
  const p: string[] = []; const at = new Map(d.modules.map((m) => [m.id, layersOf(m, t)]));
  for (const m of d.modules) {
    const mine = at.get(m.id)!;
    if (mine.length > 1) { p.push(`module "${m.id}" lies in the layers ${mine.join(" and ")} of the bundle ${t.id}: a module belongs to one layer, so split it`); continue; }
    for (const u of m.uses) {
      const theirs = at.get(u) || [];
      if (mine.length && theirs.length === 1 && theirs[0] !== mine[0] && !t.allow.some(([a, b]) => a === mine[0] && b === theirs[0]))
        p.push(`module "${m.id}" (layer ${mine[0]}) uses "${u}" (layer ${theirs[0]}), and the bundle ${t.id} allows only: ${t.allow.map(([a, b]) => `${a} → ${b}`).join(", ") || "no direction"}`);
    }
  }
  return p;
}

/** Whether a path of the project exists under a glob: the walk starts at the glob's folder and leaves at the first file found. */
function anyFile(root: string, glob: string): boolean {
  const re = globToRegex(glob);
  const walk = (dir: string): boolean => {
    for (const e of existsSync(join(root, dir)) ? readdirSync(join(root, dir), { withFileTypes: true }) : []) {
      if (e.name === ".git" || e.name === "node_modules") continue;
      const path = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory() ? walk(path) : re.test(path)) return true;
    }
    return false;
  };
  return /[*]/.test(glob) ? walk(layerDir(glob)) : existsSync(join(root, glob));
}
/**
 * Whether the design of a change fits the project (the check `design-fits-project`): a module that exists owns files that
 * are there, a module marked `"new": true` owns none yet, and every change area Discovery found has an owner.
 */
export function projectFitFaults(root: string, d: Design, changeAreas: string[]): string[] {
  const p: string[] = [];
  for (const m of d.modules) {
    const missing = m.files.filter((g) => !anyFile(root, g));
    if (!m.new && missing.length) p.push(`module "${m.id}" is said to exist, and nothing in the project matches ${missing.join(", ")}: give the files it has today, or mark it "new": true`);
    if (m.new && missing.length < m.files.length) p.push(`module "${m.id}" is marked new, and the project already has files under ${m.files.filter((g) => !missing.includes(g)).join(", ")}: describe it as a module that exists`);
  }
  for (const f of changeAreas) if (!ownerOf(d, f) && !ownerOf(d, `${f.replace(/\/+$/, "")}/x`)) p.push(`Discovery names ${f} as a change area, and no module of the design owns it`);
  return p;
}

/** The layer table the modules make, when each is one folder and at least one direction is forbidden: what `derive` of a plan takes. */
export function designTable(d: Design): { layers: Record<string, string>; allow: [string, string][] } | null {
  if (d.modules.length < 2 || d.modules.some((m) => m.files.length !== 1 || !FOLDER.test(m.files[0]))) return null;
  const allow = d.modules.flatMap((m) => m.uses.map((u) => [m.id, u] as [string, string]));
  if (allow.length >= d.modules.length * (d.modules.length - 1)) return null;
  return { layers: Object.fromEntries(d.modules.map((m) => [m.id, m.files[0]])), allow };
}

/**
 * Whether the plan follows the design (the check `plan-follows-design`): every file a step writes has a module, and a step
 * stays inside modules that use each other. `derive`: what the plan's own layer table must be, when the modules can be one.
 */
export function planFaults(d: Design, plan: any, derive?: { from: string; layers: Record<string, string>; allow: [string, string][] } | null): string[] {
  const p: string[] = [];
  const linked = (ids: string[]): boolean => {
    const seen = new Set([ids[0]]);
    for (let grew = true; grew; ) { grew = false; for (const id of ids) if (!seen.has(id) && [...seen].some((s) => d.modules.find((m) => m.id === s)!.uses.includes(id) || d.modules.find((m) => m.id === id)!.uses.includes(s))) { seen.add(id); grew = true; } }
    return seen.size === ids.length;
  };
  for (const ms of Array.isArray(plan?.milestones) ? plan.milestones : []) for (const st of Array.isArray(ms?.steps) ? ms.steps : []) {
    const files = strings(st?.files); const outside = files.filter((f) => !ownerOf(d, f));
    if (outside.length) p.push(`step "${st.id}" of ${ms.id} writes ${outside.join(", ")}, which no module of the design owns. Put the file where its module is, or add it to the design (${DESIGN})`);
    const mods = [...new Set(files.map((f) => ownerOf(d, f)?.id).filter((x): x is string => !!x))];
    if (mods.length > 1 && !linked(mods)) p.push(`step "${st.id}" of ${ms.id} writes in the modules ${mods.join(", ")}, which do not use each other: make it one step per module`);
  }
  if (derive && JSON.stringify(plan?.derive) !== JSON.stringify(derive)) p.push(`"derive" must be the design's modules, so that every gate checks the imports between them. Write exactly: "derive": ${JSON.stringify(derive)}`);
  return p;
}

/** The files of a fix or a light change that no module of an existing design owns (the check `in-design`): a new module is a design decision. */
export const outsideDesign = (d: Design, files: string[]): string[] => files.filter((f) => !ownerOf(d, f));

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
/** DESIGN.md: the design as a page, written from design.json. */
export function designDoc(d: Design): string {
  const node = (id: string) => id.replace(/-/g, "_");
  const edges = d.modules.flatMap((m) => m.uses.map((u) => `  ${node(m.id)} --> ${node(u)}`));
  return [
    "# Design", "", `Written by pi-factory from \`${DESIGN}\`. To change the design, change that file: this page is written again from it.`, "",
    "## Modules", "", "| Module | Files | What it does | Uses | Requirements |", "|---|---|---|---|---|",
    ...d.modules.map((m) => `| ${cell(m.id)}${m.new ? " (new)" : ""} | ${m.files.map((g) => `\`${g}\``).join(", ")} | ${cell(m.does)} | ${m.uses.join(", ") || "nothing"} | ${m.requirements.join(", ") || "none"} |`), "",
    "## Who uses whom", "", "```mermaid", "flowchart LR", ...d.modules.map((m) => `  ${node(m.id)}["${m.id}"]`), ...edges, "```", "",
    "## From outside", "", ...(d.external.length ? d.external.map((e) => `- **${cell(e.name)}**, used by ${e.usedBy.join(", ")}: ${cell(e.why)}`) : ["Nothing."]), "",
    "## Decisions", "", ...(d.decisions.length ? d.decisions.map((x) => `- **${x.id}.** ${cell(x.decision)} Why: ${cell(x.why)} Instead of: ${cell(x.insteadOf)}`) : ["None."]), "",
  ].join("\n");
}
/** Keeps DESIGN.md what design.json says. Returns whether a page is there now: a design that cannot be read writes none. */
export function writeDesignDoc(root: string): boolean {
  const d = readDesign(root); if (!d || !d.modules.length) return false;
  const page = designDoc(d); const at = join(root, DESIGN_DOC);
  if (!existsSync(at) || readFileSync(at, "utf8") !== page) writeFileSync(at, page);
  return true;
}
/** A design in the shape its check asks for, filled with another task: shown when the check failed twice (#246). */
export const designExample = (): string => JSON.stringify({
  modules: [{ id: "text", files: ["src/text/**"], does: "turns a text into capitals", uses: [], requirements: ["R1", "R2", "R3"] },
    { id: "cli", files: ["src/cli/**"], does: "reads the text from the command line and prints the result", uses: ["text"], requirements: [] }],
  external: [], decisions: [{ id: "D1", decision: "The logic is one module without input or output.", why: "It is tested without starting a process.", insteadOf: "One script that reads, converts and prints." }],
}, null, 2) + "\n";
