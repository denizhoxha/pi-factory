/**
 * Knowledge (#141 step 4): what the project has decided, given to the agents that build and judge it. Unlike the run's
 * history (context.ts), it is curated: the bundles' layers, allowed directions and rules, the approved design (#277), the files a person keeps in
 * factory/knowledge/, and lessons that a person accepted from factory/IMPROVEMENTS.md. A model never adds to it: the folder
 * is the person's, and a proposal enters only through "Add to knowledge" in the window.
 *
 * Each session records the version of the knowledge it saw. A knowledge change needs no new approval; the Approval tab
 * says that it changed since the approval.
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { installedBundles } from "../project/bundles.ts";
import { DESIGN_DOC } from "../project/design.ts";

export const KNOWLEDGE = "factory/knowledge";
export const LESSONS = `${KNOWLEDGE}/lessons.md`;
export const IMPROVEMENTS = "factory/IMPROVEMENTS.md";
/** Who gets knowledge by the factory's default policy (context.ts): the sessions that write code and the ones that judge it. The checker reads only the contract. */
export const KNOWLEDGE_ROLES = ["worker", "fixer", "main", "reviewer"];
export type Kind = "bundle" | "design" | "yours" | "lesson";
/** One piece of knowledge. `path`: the file it is read from (a bundle's manifest, or a file in factory/knowledge/). */
export type Item = { id: string; title: string; kind: Kind; path: string; text: string };

/** What a bundle tells the agents up front, instead of through refusals: its layers, the allowed directions, its rules and checks. */
export function bundleText(m: any): string {
  const layers = Object.entries(m.layers || {}) as [string, string][];
  const allow = (m.allow || []) as [string, string][];
  const out: string[] = [];
  if (m.description) out.push(String(m.description));
  if (layers.length) {
    out.push("Layers:");
    for (const [name, files] of layers) { const uses = allow.filter(([a]) => a === name).map(([, b]) => b); out.push(`- ${name}: ${files}${uses.length ? ` (may use: ${uses.join(", ")})` : " (uses no other layer)"}`); }
    out.push(`Allowed directions: ${allow.length ? allow.map(([a, b]) => `${a} → ${b}`).join(", ") : "none"}. Any other import between layers is refused at the gate.`);
  }
  const rules = (m.rules || []) as { id: string; match: string; decision: string; reason?: string }[];
  if (rules.length) { out.push("Command rules:"); for (const r of rules) out.push(`- ${r.decision === "deny" ? "refused" : "allowed"}: ${r.match}${r.reason ? `. ${r.reason}` : ""}`); }
  const lint = [...new Set(((m.examples || []) as { check: string; rule: string }[]).filter((e) => e.check === "lint").map((e) => e.rule))];
  if (m.lint?.length) out.push(`Lint runs after every edit${lint.length ? `; it checks among others: ${lint.join(", ")}` : ""}.`);
  if (m.architecture?.run) out.push(`The layer check runs at every gate: ${m.architecture.run}`);
  return out.join("\n");
}

/** The title of a markdown file: its first heading, or its name. */
const titleOf = (text: string, name: string) => (/^#\s+(.+)$/m.exec(text)?.[1] || name.replace(/\.md$/, "")).trim();

/** Every piece of knowledge of the project, in a fixed order: bundles as the plan lists them, the design, then the folder's files by name, lessons last. */
export function knowledgeItems(root: string, plan: any): Item[] {
  const items: Item[] = installedBundles(root, plan).map((b) => ({ id: `bundle:${b.id}`, title: `${b.m.title} (bundle ${b.id} ${b.version})`, kind: "bundle" as Kind,
    path: `tools/bundle/${b.id}/bundle.json`, text: bundleText(b.m) }));
  // The approved design (#277): which module owns which files and who may use whom, so a worker knows it before a gate tells it.
  const design = existsSync(join(root, DESIGN_DOC)) ? readFileSync(join(root, DESIGN_DOC), "utf8").trim() : "";
  if (design) items.push({ id: "design", title: "The design: modules and who uses whom", kind: "design", path: DESIGN_DOC, text: design });
  const dir = join(root, KNOWLEDGE);
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".md") && !f.startsWith(".")).sort() : [];
  for (const f of [...files.filter((f) => `${KNOWLEDGE}/${f}` !== LESSONS), ...files.filter((f) => `${KNOWLEDGE}/${f}` === LESSONS)]) {
    const text = readFileSync(join(dir, f), "utf8").trim(); if (!text) continue;
    const path = `${KNOWLEDGE}/${f}`;
    items.push({ id: path, title: path === LESSONS ? "Lessons you accepted" : titleOf(text, f), kind: path === LESSONS ? "lesson" : "yours", path, text });
  }
  return items;
}

/** A short hash of what the knowledge says: the same text, the same version. "" when there is none. */
export function knowledgeVersion(items: Item[]): string {
  if (!items.length) return "";
  return createHash("sha256").update(items.map((i) => `${i.id}\n${i.text}`).join("\n\0")).digest("hex").slice(0, 12);
}

/** The proposals in factory/IMPROVEMENTS.md: its top-level numbered items, and whether each is in the lessons already. */
export type Proposal = { n: number; title: string; text: string; added: boolean };
export function proposals(root: string): Proposal[] {
  const f = join(root, IMPROVEMENTS); if (!existsSync(f)) return [];
  const lessons = existsSync(join(root, LESSONS)) ? readFileSync(join(root, LESSONS), "utf8") : "";
  const out: Proposal[] = []; let cur: string[] | null = null; let n = 0;
  const flush = () => { if (cur) { const text = cur.join("\n").trim(); out.push({ n, title: text.split("\n")[0].replace(/\*\*/g, "").slice(0, 160), text, added: lessons.includes(marker(n, text)) }); } };
  for (const line of readFileSync(f, "utf8").split("\n")) {
    const m = /^(\d+)[.)]\s+(.*)$/.exec(line);
    if (m) { flush(); n = Number(m[1]); cur = [m[2]]; }
    else if (cur && (/^\s+\S/.test(line) || !line.trim())) cur.push(line.replace(/^ {2,4}/, ""));
    else if (cur && /^#/.test(line)) { flush(); cur = null; }
    else if (cur) cur.push(line);
  }
  flush();
  return out;
}
/** The line a lesson starts with in lessons.md; it also tells which proposal is in already. */
const marker = (n: number, text: string) => `<!-- from IMPROVEMENTS.md #${n} ${createHash("sha256").update(text).digest("hex").slice(0, 8)} -->`;

/** Add proposal `n` to the lessons, as the person asked. Returns what went wrong, or "" when it was added. */
export function addLesson(root: string, n: number, at = new Date()): string {
  const p = proposals(root).find((x) => x.n === n);
  if (!p) return `there is no proposal ${n} in ${IMPROVEMENTS}`;
  if (p.added) return `proposal ${n} is in the lessons already`;
  mkdirSync(join(root, KNOWLEDGE), { recursive: true });
  const head = existsSync(join(root, LESSONS)) ? "" : "# Lessons you accepted\n\nEach one was proposed in factory/IMPROVEMENTS.md and added by a person in the window. Edit or delete them here.\n";
  appendFileSync(join(root, LESSONS), `${head}\n${marker(n, p.text)}\n## ${p.title} (${at.toISOString().slice(0, 10)})\n${p.text.split("\n").slice(1).join("\n").trim()}\n`);
  return "";
}

/** What the window lists in the Knowledge group: each item without its text, who gets it, and the version. */
export function knowledgeView(root: string, plan: any, approvedVersion: string | undefined, roles = KNOWLEDGE_ROLES) {
  const items = knowledgeItems(root, plan); const version = knowledgeVersion(items);
  return { items: items.map((i) => ({ id: i.id, title: i.title, kind: i.kind, path: i.path, chars: i.text.length })), roles, version,
    changed: approvedVersion !== undefined && approvedVersion !== version, proposals: proposals(root).map(({ n, title, added }) => ({ n, title, added })) };
}
