#!/usr/bin/env node
/**
 * The bmad pack's converter (#49, slot 9 of #43): BMad Method planning documents in _bmad-output/ → the factory's core
 * artifacts. A script, never a prompt: the same documents give byte-identical files.
 *
 *   node tools/flow/bmad/import.mjs                     write factory/CONTRACT.md and factory/plan.json
 *   node tools/flow/bmad/import.mjs --check stories     the stories can be imported (exit 1 lists why not)
 *   node tools/flow/bmad/import.mjs --check architecture  an architecture document exists
 *   node tools/flow/bmad/import.mjs --check contract    CONTRACT.md still has exactly the imported requirements
 *   node tools/flow/bmad/import.mjs --check plan        plan.json still has the imported milestones, gates and needs
 *
 * What maps to what:
 *   one story (or bug) of tickets.toml          → one milestone, in build order, M1, M2, …
 *   its prerequisites (`after`)                 → the milestone's `needs`; a cycle is reported, never broken
 *   each EARS line of the story                 → one numbered requirement R1, R2, … citing the BMad id
 *   the story's Verification rows and Verify:   → the requirement's example, which the tests stage turns into a failing test
 *   a spike                                     → not built; listed under Out of scope
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** Where BMad writes its documents (its `core.output_folder` default). */
export const OUT = "_bmad-output";
export const CONTRACT = "factory/CONTRACT.md";
export const PLAN = "factory/plan.json";

// ---------- TOML, the subset tickets.toml uses ----------

/** Parses TOML: tables, arrays of tables, strings, numbers, booleans, arrays and inline tables. Throws with the line on anything else. */
export function parseToml(text) {
  const doc = {}; let cur = doc; let i = 0;
  const line = () => text.slice(0, i).split("\n").length;
  const fail = (what) => { throw new Error(`line ${line()}: ${what}`); };
  const blank = (nl) => { for (;;) { const c = text[i]; if (c === "#") while (i < text.length && text[i] !== "\n") i++; else if (c === " " || c === "\t" || c === "\r" || (nl && c === "\n")) i++; else return; } };
  const key = () => {
    if (text[i] === '"') return str();
    const m = /^[A-Za-z0-9_-]+/.exec(text.slice(i)); if (!m) fail("expected a key");
    i += m[0].length; return m[0];
  };
  const str = () => {
    const q = text[i++]; let out = "";
    while (text[i] !== q) {
      if (i >= text.length || text[i] === "\n") fail("unterminated string");
      if (q === '"' && text[i] === "\\") {
        const e = text[i + 1]; i += 2;
        if (e === "u") { out += String.fromCharCode(parseInt(text.slice(i, i + 4), 16)); i += 4; }
        else out += { n: "\n", t: "\t", '"': '"', "\\": "\\" }[e] ?? fail(`unknown escape \\${e}`);
      } else out += text[i++];
    }
    i++; return out;
  };
  const value = () => {
    const c = text[i];
    if (c === '"' || c === "'") return str();
    if (c === "[") {
      i++; const out = [];
      for (;;) { blank(true); if (text[i] === "]") { i++; return out; } out.push(value()); blank(true); if (text[i] === ",") i++; else if (text[i] !== "]") fail("expected , or ] in an array"); }
    }
    if (c === "{") {
      i++; const out = {};
      for (;;) { blank(false); if (text[i] === "}") { i++; return out; } const k = key(); blank(false); if (text[i++] !== "=") fail("expected = in an inline table"); blank(false); out[k] = value(); blank(false); if (text[i] === ",") i++; }
    }
    const m = /^(true|false|[+-]?\d[\d_]*(\.\d+)?)/.exec(text.slice(i)); if (!m) fail("expected a value");
    i += m[0].length; return m[1] === "true" ? true : m[1] === "false" ? false : Number(m[1].replace(/_/g, ""));
  };
  for (;;) {
    blank(true); if (i >= text.length) return doc;
    if (text.startsWith("[[", i)) { i += 2; const k = key(); if (!text.startsWith("]]", i)) fail("expected ]]"); i += 2; (doc[k] ||= []).push(cur = {}); continue; }
    if (text[i] === "[") { i++; const k = key(); if (text[i++] !== "]") fail("expected ]"); cur = doc[k] ||= {}; continue; }
    const k = key(); blank(false); if (text[i++] !== "=") fail("expected ="); blank(false); cur[k] = value();
    blank(false); if (i < text.length && text[i] !== "\n") fail("expected the end of the line");
  }
}

// ---------- Markdown: front matter, sections, lists, tables ----------

/** The front matter of a BMad ticket: `key: value` lines, values as JSON-like scalars or [lists]; a trailing `# comment` is dropped. */
export function frontMatter(md) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md); const out = {};
  for (const raw of (m ? m[1] : "").split("\n")) {
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(raw); if (!kv) continue;
    out[kv[1]] = scalar(kv[2].replace(/\s+#.*$/, "").trim());
  }
  return out;
}
const scalar = (v) => {
  if (/^\[.*\]$/.test(v)) return v.slice(1, -1).split(",").map((x) => x.trim()).filter(Boolean).map(scalar);
  if (/^".*"$|^'.*'$/.test(v)) return v.slice(1, -1);
  return /^-?\d+$/.test(v) ? Number(v) : v === "true" ? true : v === "false" ? false : v;
};
/** The text under `## <heading>` up to the next `## `, or "" when there is no such heading. HTML comments are left out. */
export function section(md, ...headings) {
  const lines = md.replace(/<!--[\s\S]*?-->/g, "").split("\n");
  const at = lines.findIndex((l) => headings.some((h) => l.trim().toLowerCase() === `## ${h.toLowerCase()}`));
  if (at < 0) return "";
  const rest = lines.slice(at + 1); const end = rest.findIndex((l) => /^##\s/.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n").trim();
}
const bullets = (text) => text.split("\n").map((l) => /^\s*[-*]\s+(.*\S)/.exec(l)?.[1]).filter(Boolean);
/** One line, inner whitespace collapsed. */
const flat = (s) => String(s).replace(/\s+/g, " ").trim();
/** A table cell as one Markdown code span. A cell that has code spans of its own (`tip is \`$14.83\``) loses their backticks: a span cannot hold another. */
const code = (s) => `\`${String(s).replace(/`/g, "")}\``;

/** A story's EARS lines: `- **E01-REQ-01 — Handle:** WHEN …, the system shall …`. */
export function earsLines(md) {
  return bullets(section(md, "Requirements", "Acceptance Criteria")).map((b) => {
    const m = /^\*\*(.+?):?\*\*:?\s*(.*)$/.exec(b);
    const label = m ? m[1] : ""; const text = flat(m ? m[2] : b);
    const [id, ...handle] = label.split(/\s+[—–-]\s+/);
    return { id: id.replace(/\([^)]*\)/g, "").trim(), handle: handle.join(" — ").trim(), text };
  });
}
/** A story's Verification table rows, and its `Verify:` line. */
export function verification(md) {
  const v = section(md, "Verification");
  const rows = v.split("\n").filter((l) => /^\s*\|/.test(l)).map((l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => flat(c)))
    .filter((c, n) => n > 0 && !/^:?-+:?$/.test(c[0]))
    .map(([id, input, expected, method]) => ({ id: id.replace(/[[\]`*]/g, "").trim(), input, expected, method }));
  const verify = flat(/^Verify:\s*(.+)$/m.exec(v)?.[1] || "");
  return { rows, verify };
}

// ---------- reading _bmad-output ----------

const walk = (dir) => readdirSync(dir, { recursive: true }).map(String).map((f) => f.split(sep).join("/")).sort();

/**
 * The stories under `out`, in build order, grouped by the container (epic) that lists them. Returns `problems` for what
 * cannot be imported; it never guesses.
 */
export function readStories(root, out = OUT) {
  const base = join(root, out); const problems = [];
  if (!existsSync(base)) return { problems: [`${out}/ does not exist yet: plan with the BMad skills first`], boxes: [], files: [], top: { folder: "", md: "" } };
  const files = walk(base);
  const tomls = files.filter((f) => basename(f) === "tickets.toml");
  const parsed = {};
  for (const f of tomls) { try { parsed[f] = parseToml(readFileSync(join(base, f), "utf8")); } catch (e) { problems.push(`${out}/${f}: ${e.message}`); } }
  // An [[epic]] table names a child folder in the same tickets/ folder; that child's own tickets.toml lists its stories.
  const epicOf = {};
  for (const [f, doc] of Object.entries(parsed)) (doc.epic || []).forEach((e, n) => { epicOf[`${dirname(f)}/${e.slug}/tickets/tickets.toml`] = { id: e.id, order: n, parent: f, after: e.after || [], title: e.title }; });
  const boxes = Object.entries(parsed).filter(([, doc]) => doc.entry?.length).map(([f, doc]) => {
    const folder = dirname(f); const container = dirname(folder);
    const head = `${container}/${basename(container)}.md`;
    const leaves = files.filter((x) => dirname(x) === folder && x.endsWith(".md") && !x.endsWith("-plan.md")).map((x) => ({ path: x, md: readFileSync(join(base, x), "utf8") }));
    return { toml: f, folder, container, slug: basename(container), epic: epicOf[f], head: files.includes(head) ? readFileSync(join(base, head), "utf8") : "", entries: doc.entry, leaves };
  });
  const parents = new Set(boxes.map((b) => b.epic?.parent || b.toml));
  if (parents.size > 1) problems.push(`${out}/ holds stories of ${parents.size} separate containers (${[...parents].map((p) => p.split("/")[0]).sort().join(", ")}): import one initiative or epic at a time, and move the others out of ${out}/`);
  boxes.sort((a, b) => (a.epic?.order ?? 0) - (b.epic?.order ?? 0));
  // The container the stories belong to: the initiative (or program) that lists the epics, or the epic itself.
  const one = boxes[0]; const name = one ? (one.epic ? dirname(dirname(one.epic.parent)) : one.container) : "";
  const file = `${name}/${basename(name)}.md`;
  const top = { folder: name, md: files.includes(file) ? readFileSync(join(base, file), "utf8") : "" };
  return { problems, boxes, files, top };
}

const slug = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40).replace(/-$/, "") || "story";

/**
 * The factory's view of the stories: milestones in an order that respects every prerequisite, requirements numbered across
 * them, and every problem that stops the import.
 */
export function convert(root, out = OUT) {
  const read = readStories(root, out); const problems = [...read.problems];
  const stories = []; const spikes = [];
  for (const box of read.boxes) for (const e of box.entries) {
    const ref = box.epic ? `${box.epic.id}.${e.id}` : String(e.id);
    const leaf = box.leaves.find((l) => String(frontMatter(l.md).id) === String(e.id));
    const where = `${out}/${box.folder}/tickets.toml entry ${ref} "${e.title}"`;
    if (e.type === "spike") { spikes.push({ ref, title: e.title }); continue; }
    if (!leaf) { problems.push(`${where} has no story file: refine it with the product owner (bmad-agent-po) so it has Requirements and Verification`); continue; }
    const fm = frontMatter(leaf.md); const ears = earsLines(leaf.md); const ver = verification(leaf.md);
    const check = ver.verify || flat(e.verify || "") || flat(section(leaf.md, "Reproduction"));
    const at = `${out}/${leaf.path}`;
    if (!ears.length) problems.push(`${at} has no EARS lines under "## Requirements": write them with the product owner (bmad-agent-po)`);
    for (const r of ears) if (!/\bshall\b/i.test(r.text)) problems.push(`${at}: "${r.id || r.text.slice(0, 40)}" is not an EARS line (it has no "shall")`);
    if (!ver.rows.length && !check) problems.push(`${at} has no verification: add rows to "## Verification" or a "Verify:" line, so each requirement gets a test`);
    stories.push({ ref, box, entry: e, leaf, title: fm.title || e.title, description: flat(section(leaf.md, "Description") || e.description || ""), ears, rows: ver.rows, check,
      after: Array.isArray(fm.after) ? fm.after : e.after || [], context: Array.isArray(fm.context) ? fm.context : [], mustNot: bullets(section(leaf.md, "Invariants & Boundaries")).filter((b) => /^Must not change:/i.test(b)) });
  }
  // Prerequisites: a sibling id, "<epic id>.<entry id>", or "epic-<slug>"; an epic's own `after` makes its stories wait for that whole epic.
  const byRef = new Map(stories.map((s) => [s.ref, s])); const notes = [];
  for (const s of stories) {
    const needs = new Set();
    const add = (ref, from) => {
      const one = byRef.get(ref); const sp = spikes.find((x) => x.ref === ref);
      if (one) needs.add(one); else if (sp) notes.push(`${s.title} waited on the spike "${sp.title}", which the factory does not build: its answer is part of the BMad documents`);
      else problems.push(`${out}/${s.leaf.path}: the prerequisite ${JSON.stringify(from)} names no story`);
    };
    for (const a of s.after) {
      const t = String(a);
      if (t.startsWith("epic-")) { const box = read.boxes.find((b) => b.slug === t); if (!box) problems.push(`${out}/${s.leaf.path}: the prerequisite "${t}" names no epic`); else stories.filter((x) => x.box === box).forEach((x) => needs.add(x)); }
      else add(/^\d+$/.test(t) && s.box.epic ? `${s.box.epic.id}.${t}` : t, a);
    }
    for (const a of s.box.epic?.after || []) { const id = a?.epic ?? a; stories.filter((x) => String(x.box.epic?.id) === String(id)).forEach((x) => needs.add(x)); }
    needs.delete(s); s.needs = [...needs];
  }
  const order = buildOrder(stories, problems, out);
  let n = 0;
  order.forEach((s, k) => {
    s.id = `M${k + 1}`; s.at = k;
    s.gate = `node factory/acceptance/m${k + 1}-${slug(s.title)}.test.mjs`;
    s.reqs = s.ears.map((r) => {
      const rows = s.rows.filter((x) => x.id === r.id);
      if (!rows.length && !s.check && s.rows.length) problems.push(`${out}/${s.leaf.path}: ${r.id || r.text.slice(0, 40)} has no row in "## Verification" and the story has no "Verify:" line, so nothing says how to test it`);
      const ex = rows.length ? rows.map((x) => `${code(x.input)} → ${code(x.expected)}${x.method ? ` (${x.method})` : ""}`).join("; ") : `story check: ${s.check}`;
      return { r: `R${++n}`, line: `- **R${n}** [${s.id}${r.id ? ` · ${r.id}` : ""}] ${r.text} Example: ${ex}` };
    });
  });
  return { problems, stories: order, spikes, notes, read };
}

/** Stories in build order (table order) moved after their prerequisites. A cycle is a problem, never broken. */
function buildOrder(stories, problems, out) {
  const done = []; const state = new Map();
  const visit = (s, path) => {
    if (state.get(s) === "done") return;
    if (state.get(s) === "open") { const loop = [...path.slice(path.indexOf(s)), s]; problems.push(`the prerequisites form a cycle: ${loop.map((x) => `${x.ref} "${x.title}"`).join(" → ")}. Change "after" in ${out}/ so one of them comes first`); return; }
    state.set(s, "open"); for (const x of s.needs) visit(x, [...path, s]); state.set(s, "done"); done.push(s);
  };
  for (const s of stories) visit(s, []);
  return done;
}

// ---------- writing the core artifacts ----------

/** CONTRACT.md for the converted stories. Deterministic: no dates, no absolute paths. */
export function contractText(c) {
  const { top } = c.read; const heads = [top.md, ...c.read.boxes.map((b) => b.head).filter((h) => h !== top.md)];
  const title = frontMatter(top.md).title || basename(top.folder);
  const problem = flat(section(top.md, "Description") || section(top.md, "Outcome")) || c.stories.map((s) => s.description).filter(Boolean).join(" ");
  const archs = c.read.files.filter(isArch).map((f) => `${OUT}/${f}`);
  const ctx = [...new Set(c.stories.flatMap((s) => s.context.map((p) => String(p).replace("{project-root}/", ""))))].filter((p) => !archs.includes(p));
  const seams = [...archs.map((a) => `- Architecture: ${a}`), ...ctx.map((p) => `- Context: ${p}`)];
  const decisions = [...new Set([...heads.flatMap((h) => bullets(section(h, "Invariants"))), ...c.stories.flatMap((s) => s.mustNot), ...c.notes])];
  const out = [...new Set(heads.flatMap((h) => bullets(section(h, "Boundaries"))).filter((b) => /^Non-goal:/i.test(b))), ...c.spikes.map((s) => `Spike ${s.ref} "${s.title}": research, not built by the factory`)];
  return [
    `# Contract: ${title}`, "",
    `Imported from the BMad Method stories in ${OUT}/${top.folder}/ by tools/flow/bmad/import.mjs. The requirements are generated: to change one, change its story and import again.`, "",
    "## Problem", "", problem || `See the BMad documents in ${OUT}/${top.folder}/.`, "",
    "## Solution", "", ...c.stories.map((s) => `- ${s.id} ${s.title}${s.description ? `: ${s.description}` : ""}`), "",
    "## Requirements", "", ...c.stories.flatMap((s) => s.reqs.map((r) => r.line)), "",
    "## Seams", "", ...(seams.length ? seams : ["- None named in the BMad documents."]), "",
    "## Decisions", "", ...(decisions.length ? decisions.map((d, k) => `${k + 1}. ${d}`) : ["1. The BMad documents name no invariant."]), "",
    "## Out of scope", "", ...(out.length ? out.map((o) => `- ${o}`) : ["- Anything the stories above do not require."]), "",
  ].join("\n");
}
const isArch = (f) => /(^|\/)arch[\w-]*\.md$/i.test(f);

/** The milestones for plan.json: id, goal, gate, needs and the requirements each one proves. */
export function milestones(c) {
  return c.stories.map((s) => ({ id: s.id, goal: `${s.title}${s.description ? `: ${s.description}` : ""}`, gate: s.gate, needs: [...s.needs].sort((a, b) => a.at - b.at).map((x) => x.id), requirements: s.reqs.map((r) => r.r), source: `${OUT}/${s.leaf.path}` }));
}
/** plan.json after the import: the milestones replaced, every other key kept (the plan stage and the engine's starter fill them in). */
export function planText(c, existing) {
  return JSON.stringify({ ...(existing || {}), contract: CONTRACT, milestones: milestones(c) }, null, 2) + "\n";
}

// ---------- the checks the flow runs ----------

const req = (md) => section(md, "Requirements").split("\n").filter((l) => /^- \*\*R\d+\*\*/.test(l));
/** Problems for `--check <what>`; empty when it passes. */
export function check(root, what) {
  if (what === "architecture") return existsSync(join(root, OUT)) && walk(join(root, OUT)).some(isArch) ? [] : [`No architecture document in ${OUT}/ (a file named arch….md): write it with the architect (bmad-agent-architect)`];
  const c = convert(root);
  if (what === "stories" || c.problems.length) return c.problems;
  if (what === "contract") {
    const md = existsSync(join(root, CONTRACT)) ? readFileSync(join(root, CONTRACT), "utf8") : "";
    const want = c.stories.flatMap((s) => s.reqs.map((r) => r.line));
    return JSON.stringify(req(md)) === JSON.stringify(want) ? [] : [`The requirements in ${CONTRACT} are not the ones imported from the stories. Change the stories in ${OUT}/, then go back to the import stage`];
  }
  if (what === "plan") {
    let plan = {}; try { plan = JSON.parse(readFileSync(join(root, PLAN), "utf8")); } catch { return [`${PLAN} is not valid JSON`]; }
    const pick = (ms) => JSON.stringify((ms || []).map((m) => ({ id: m.id, gate: m.gate, needs: [...(m.needs || [])].sort(), requirements: m.requirements })));
    return pick(plan.milestones) === pick(milestones(c)) ? [] : [`The milestones in ${PLAN} (id, gate, needs, requirements) are not the ones imported from the stories. Keep them; add steps, budget and the rest around them`];
  }
  return [`unknown check "${what}": use stories, architecture, contract or plan`];
}

/** The command line. Returns the exit code. */
export function main(argv, root, log = console.log) {
  const k = argv.indexOf("--check");
  if (k >= 0) { const p = check(root, argv[k + 1]); for (const x of p) log(`✗ ${x}`); if (!p.length) log(`✓ ${argv[k + 1]}`); return p.length ? 1 : 0; }
  const c = convert(root);
  if (c.problems.length) { for (const x of c.problems) log(`✗ ${x}`); return 1; }
  mkdirSync(join(root, "factory"), { recursive: true });
  writeFileSync(join(root, CONTRACT), contractText(c));
  let existing = null; try { existing = JSON.parse(readFileSync(join(root, PLAN), "utf8")); } catch { /* none yet, or not JSON: the import writes a fresh one */ }
  writeFileSync(join(root, PLAN), planText(c, existing));
  log(`✓ ${c.stories.length} stories → ${c.stories.length} milestones, ${c.stories.reduce((a, s) => a + s.reqs.length, 0)} requirements (${CONTRACT}, ${PLAN})`);
  return 0;
}

/* node:coverage disable */ // why: runs only as a script; the tests call main()
// Run as a script. The paths are compared resolved: under a symlinked folder (every macOS temp folder, a project reached
// through a link) Node gives import.meta.url resolved and argv[1] as typed, and the import would silently do nothing (#99).
if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) process.exitCode = main(process.argv.slice(2), process.cwd());
/* node:coverage enable */
