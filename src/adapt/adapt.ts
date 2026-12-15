/**
 * Adapt (issue #50, journey J4 of #43): an AI writes a flow pack from a framework and a description of how a company
 * delivers. The model only reads and writes drafts; code decides whether the draft may become a pack:
 *
 *   read      a read-only session reads the named sources (copied in by the harness) and writes the mapping
 *   mapping   code checks MAPPING.md: Covered, Not covered, Refused; every refused step names a rule and an alternative
 *   generate  a session writes the pack into factory/adapt/pack/<id>/, nothing else
 *   validate  code checks the pack (packFaults), resolves its flow, validates it against the rules and runs its self-test
 *             and examples; up to three rounds of fixes, then the person is asked
 *   approve   the person sees the mapping, the changes from standard, the refused steps and the self-test
 *   pin       the pack is copied to tools/flow/<id>/ as <id>@1.0.0, a plain folder usable with no model at all
 *
 * Adapting an id that already exists prepares its next version (#110): 1.0.0 becomes 1.1.0, or the version the person
 * names with `--version`. The copy that is pinned stays as it is until the new version is approved.
 *
 * Before the read step the harness decides what each source is (#108): a git repository is cloned and its files are
 * copied in, a web page is saved as readable text, a file or folder is copied. A source that gave next to nothing stops
 * the run before any model is called.
 *
 * The read session may ask the person (#109). It runs headless, so it cannot wait for an answer: it ends its answer with
 * a `## Questions` section, the harness stops at the step "questions", the person answers in the window or with
 * `/factory adapt answer`, the harness keeps the answers in factory/adapt/answers.json, and the read session runs again
 * with the answers in its prompt. The person can also change the mapping themselves (editMapping): the harness writes
 * their lines to MAPPING.md and checks them as it checks the model's.
 *
 * Adapt is not a planning flow: it makes a pack, not a product, so the core stages that every planning flow must keep
 * (contract, tests, test check, plan, approve) do not apply to it. Its steps are fixed in code, here and in index.ts.
 */
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { parseRef } from "../project/bundles.ts";
import { BUILD_STAGE_KEYS, COMMAND_KEYS, type Flow, FLOWS, FLOW_KEYS, HOOK_KEYS, INSTALLED_FLOWS, SIGNOFF_FIELD_KEYS, SIGNOFF_KEYS, SIGNOFF_WHEN, STAGE_KEYS, cmd, resolveFor, validateFlow } from "../flow/flow.ts";
import { flowChanges } from "../view/flowview.ts";
import { readUserConfig } from "../flow/userconfig.ts";
import { type Exec, FACTORY_VERSION, ORIGIN, PACK, TESTED, type Git, installPacks, newerThan, packFaults, packHash, parseSource, runGit, testPack } from "../flow/packs.ts";
import { CHECKS, packPrompt, promptPath } from "../planning/planning.ts";
import { segments } from "../core/regulator.ts";
import { RULES } from "../core/rules.ts";

export const ADAPT_DIR = "factory/adapt";
export const MAPPING = `${ADAPT_DIR}/MAPPING.md`;
export const SOURCES = `${ADAPT_DIR}/sources`;
/** What the person answered to the read session's questions (#109). Written by the harness only. */
export const ANSWERS = `${ADAPT_DIR}/answers.json`;
export const ADAPT_STATE = `${ADAPT_DIR}/state.json`;
/** Where the generated pack is drafted, before the person approves it. */
export const draftDir = (id: string) => `${ADAPT_DIR}/pack/${id}`;
/** The version of an adapted pack whose id is new. */
export const ADAPT_VERSION = "1.0.0";
/** Rounds of fixes the generator gets before the person is asked. */
export const MAX_ROUNDS = 3;
export const STEPS = ["sources", "read", "questions", "mapping", "generate", "validate", "approve", "pinned"] as const;
export type Step = (typeof STEPS)[number];

/** `/factory adapt <id> [--version x.y.z] <link…>`: the pack's id, where to read, and the version when the person names one. Returns why not, when it cannot be. */
export function parseAdapt(args: string, shipped = FLOWS): { id: string; links: string[]; version?: string } | { error: string } {
  const words = args.trim().split(/\s+/).filter(Boolean);
  const usage = "use /factory adapt <pack id> [--version x.y.z] <link or file> [more links…], for example /factory adapt acme-way https://docs.example.org/method/ docs/how-we-ship.md";
  const at = words.indexOf("--version"); const version = at < 0 ? undefined : words.splice(at, 2)[1];
  const [id, ...links] = words;
  if (!id || !links.length) return { error: usage };
  if (at >= 0 && !parseRef(`x@${version}`)) return { error: `--version needs a version like 1.1.0, not ${version ?? "nothing"}. ${usage}` };
  const no = idFault(id, shipped);
  if (no) return { error: no === notAnId(id) ? `${no} ${usage}` : no };
  return { id, links, ...(version ? { version } : {}) };
}
/**
 * The version a run of adapt prepares (#110). `have` is the highest version of this id that is already known: the pack
 * pinned in the project, or the one a source points at. Nothing known: 1.0.0. Else the next minor version, or the one
 * the person asked for, which must be higher: a version that exists is never written again.
 */
export function nextVersion(have: string | null, asked?: string): { version: string } | { error: string } {
  if (!have) return { version: asked || ADAPT_VERSION };
  const [major, minor] = have.split(".").map(Number);
  if (!asked) return { version: `${major}.${minor + 1}.0` };
  return newerThan(asked, have) ? { version: asked } : { error: `version ${have} of this pack exists already, so ${asked} cannot be written again. Leave --version out for ${major}.${minor + 1}.0, or name a higher one` };
}
const notAnId = (id: string) => `"${id}" is not a pack id: lower-case letters, digits and dashes.`;
/** Why this cannot be the id of an adapted pack, or "". The terminal and the window's form use the same check (#109). */
export function idFault(id: string, shipped = FLOWS): string {
  if (!parseRef(`${id}@${ADAPT_VERSION}`) || /[./:]/.test(id)) return notAnId(id);
  // A pack must not share an id with one pi-factory ships: it would be confused with it (bug #70).
  if (existsSync(join(shipped, id))) return `"${id}" is a flow pi-factory ships. Give the adapted pack an id of its own, for example acme-${id}`;
  return "";
}
/** The kinds of source adapt understands, in one line, for the window's form. */
export const SOURCE_KINDS = "a link to a git repository (GitHub, GitLab, Bitbucket or any link that ends with .git; also a branch, folder or file in it), a link to a web page, or a file or folder of this project";
/**
 * The window's start form (#109): the pack id and one source per row. Empty rows are left out and a source named twice
 * is read once. `faults` says what is wrong, by field; empty: the run can start.
 */
export function adaptForm(id: string, links: string[], shipped = FLOWS): { id: string; links: string[]; faults: { id?: string; links?: string } } {
  const name = id.trim(); const rows = [...new Set(links.map((l) => l.trim()).filter(Boolean))];
  const no = name ? idFault(name, shipped) : "Give the pack an id: lower-case letters, digits and dashes, for example acme-way.";
  return { id: name, links: rows, faults: { ...(no ? { id: no } : {}), ...(rows.length ? {} : { links: `Name at least one source: ${SOURCE_KINDS}.` }) } };
}

/** What a link is, decided from its text alone, before anything is read (#108). */
export type Source =
  | { kind: "repository" | "repository file"; url: string; ref?: string; path?: string }
  | { kind: "web page"; url: string }
  | { kind: "local"; path: string };
const dec = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
/** The hosts whose links are read as repositories: GitHub, GitLab (also self-hosted, as gitlab.<company>) and Bitbucket. */
const FORGE = /^(?:www\.)?(github\.com|gitlab\.[a-z0-9.-]+|bitbucket\.org)$/i;
/**
 * Classifies one source of `/factory adapt`:
 * - a git repository: `https://github.com/owner/repo`, the same on GitLab and Bitbucket, any `https://….git`,
 *   `git@host:owner/repo.git`, `ssh://…`, bare `github.com/owner/repo`, and `git:<where>#<tag>` as in flowSources.
 *   A link to a branch, tag or folder keeps them: `/tree/<ref>/<path>` (GitHub), `/-/tree/<ref>/<path>` (GitLab),
 *   `/src/<ref>/<path>` (Bitbucket);
 * - one file in a repository: `/blob/<ref>/<path>` (GitHub), `/-/blob/<ref>/<path>` (GitLab), also `/raw/`;
 * - a web page: every other http(s) link, also the other pages of those hosts (issues, a wiki, a user's page);
 * - a local file or folder: everything else.
 * `ref` is the first part after `/tree/`; a branch name with a slash in it is told apart once the repository answers.
 */
export function sourceKind(link: string, root = "."): Source {
  if (/^(git@|ssh:\/\/|git:\/\/)/i.test(link)) { const [url, ref] = link.split("#"); return { kind: "repository", url, ...(ref ? { ref } : {}) }; }
  const g = /^git:([^#\s]+)(?:#([^#\s]+))?$/.exec(link);
  if (g) return { kind: "repository", url: parseSource(`git:${g[1]}#${g[2] || "HEAD"}`, root)!.url, ...(g[2] ? { ref: g[2] } : {}) };
  const local: Source = { kind: "local", path: link };
  const bare = !/^https?:\/\//i.test(link);
  if (bare && !/^[a-z0-9.-]+\.[a-z]{2,}\/\S/i.test(link)) return local;
  let u: URL; try { u = new URL(bare ? `https://${link}` : link); } catch { return local; }
  // Without http(s):// only a repository is understood: docs/how.md must stay a file, also when it is missing.
  const page: Source = bare ? local : { kind: "web page", url: link };
  const at = `${u.protocol}//${u.host}`; const segs = u.pathname.split("/").filter(Boolean);
  if (!FORGE.test(u.hostname)) return /\.git$/.test(u.pathname) ? { kind: "repository", url: at + u.pathname } : page;
  // GitLab keeps groups in the path and marks the rest with "/-/"; GitHub and Bitbucket have owner/repo, then the rest.
  const lab = /^(www\.)?gitlab\./i.test(u.hostname); const mark = segs.indexOf("-");
  const cut = !lab ? 2 : mark < 0 ? segs.length : mark;
  const repo = segs.slice(0, cut); const [verb, ref, ...path] = segs.slice(lab ? cut + 1 : cut).map(dec);
  if (repo.length < 2) return page;
  const url = `${at}/${repo.join("/").replace(/\.git$/, "")}.git`;
  if (!verb) return { kind: "repository", url };
  if (verb === "tree" || verb === "src") return { kind: "repository", url, ...(ref ? { ref } : {}), ...(path.length ? { path: path.join("/") } : {}) };
  if ((verb === "blob" || verb === "raw") && path.length) return { kind: "repository file", url, ref, path: path.join("/") };
  return page;
}

/** The hosts of the links that are web pages. The read session may fetch from these and no others; a repository is read from its copy. */
export function hostsOf(links: string[]): string[] {
  const out = new Set<string>();
  for (const l of links) { const k = sourceKind(l); if (k.kind === "web page") out.add(new URL(k.url).host); }
  return [...out].sort();
}
/** Is this URL on one of the hosts? */
export const onHosts = (url: string, hosts: string[]) => { try { return hosts.includes(new URL(url).host); } catch { return false; } };

const SECTIONS = ["Covered", "Not covered", "Refused"] as const;
/** The bullet lines of one `## <name>` section of MAPPING.md. */
export function section(text: string, name: string): string[] {
  const m = new RegExp(`^##\\s+${name}\\s*$`, "im").exec(text);
  if (!m) return [];
  const rest = text.slice(m.index + m[0].length); const end = rest.search(/^##\s/m);
  return (end < 0 ? rest : rest.slice(0, end)).split("\n").map((l) => l.trim()).filter((l) => /^[-*]\s+\S/.test(l)).map((l) => l.replace(/^[-*]\s+/, ""));
}
const RULE_IDS = RULES.map((r) => r.id);
/**
 * Does a Covered line say that a person decides (#113)? The detector is a short list of words, on purpose: "sign-off",
 * "sign off", "signs off", "signed off", and "approval by", "approved by", "validation by", "validated by", "accepted by"
 * or "acceptance by" somebody. A line where that somebody is the engine, a command, a test or a model ("validated by the
 * gate") is not a person's decision.
 */
const BY = "(?:approval|approved|validation|validated|accepted|acceptance) by";
const PERSON_DECIDES = new RegExp(`\\bsign(?:s|ed|ing)?[ -]?offs?\\b|\\b${BY}\\b`, "i");
const BY_A_MACHINE = new RegExp(`\\b${BY} (?:the |an? )?(?:engine|harness|factory|code|command|script|hook|gate|check|checks|tests?|linter|model|agent)\\b`, "gi");
export const personDecides = (line: string) => PERSON_DECIDES.test(line.replace(BY_A_MACHINE, ""));
/** What a Covered line says carries the step: the text after its first dash ("<their step> — <carrier>"), or "" without one. */
export const carrierOf = (line: string) => { const m = /\s[—–-]\s+/.exec(line); return m ? line.slice(m.index + m[0].length) : ""; };
/**
 * The engine's check of MAPPING.md: its three sections exist, every Refused entry names the rule it would break
 * (R1 … R8) and the nearest allowed alternative (`instead: …`), and every Covered step where a person decides is given to
 * a sign-off, not to a stage, a session or a command (#113). Empty: the mapping may go to the person.
 */
export function mappingFaults(text: string): string[] {
  const p: string[] = [];
  for (const s of SECTIONS) if (!new RegExp(`^##\\s+${s}\\s*$`, "im").test(text)) p.push(`MAPPING.md has no "## ${s}" section`);
  if (!p.length && !section(text, "Covered").length) p.push(`"## Covered" lists no step: the pack would change nothing`);
  for (const e of section(text, "Covered")) if (personDecides(e) && !/\bsign-?offs?\b/i.test(carrierOf(e)))
    p.push(`Covered: "${e.slice(0, 80)}" has a person decide, but gives the step to something else. Only a sign-off carries a person's decision: write "<their step> — sign-off <id> (planning, milestone or run)"`);
  for (const e of section(text, "Refused")) {
    const rule = (/\b(R\d+)\b/.exec(e) || [])[1];
    if (!rule || !RULE_IDS.includes(rule as any)) p.push(`Refused: "${e.slice(0, 80)}" names no rule of the factory (${RULE_IDS.join(", ")})`);
    if (!/\binstead:\s*\S/i.test(e)) p.push(`Refused: "${e.slice(0, 80)}" gives no nearest allowed alternative ("instead: …")`);
  }
  return p;
}
/** MAPPING.md from its three lists (#109): what the person edited in the window, written by the harness. A line is one line. */
export function mappingText(id: string, m: { covered?: unknown; notCovered?: unknown; refused?: unknown }): string {
  const lines = (x: unknown) => (Array.isArray(x) ? x : []).map((l) => String(l).replace(/\s+/g, " ").trim().replace(/^[-*]\s+/, "")).filter(Boolean).map((l) => `- ${l}\n`).join("");
  return `# Mapping for ${id}\n\n## Covered\n${lines(m.covered)}\n## Not covered\n${lines(m.notCovered)}\n## Refused\n${lines(m.refused)}`;
}

/** One question of the read session to the person (#109): the answers to choose from, the one the model recommends, and what the person said. */
export type Question = { question: string; options: string[]; recommended: string; answer?: string; by?: "person" | "recommendation" };
/** Rounds of questions the read session gets, and questions in one round. After that it decides and says what it assumed. */
export const QUESTION_ROUNDS = 2;
export const MAX_QUESTIONS = 5;
/**
 * Splits the read session's answer into the mapping and its `## Questions` section. A question is a `### …` heading or
 * a numbered line; the bullet lines under it are its answers (four at most), and the one marked "(recommended)", or
 * else the first, is the model's recommendation. A question without answers can still be answered in the person's words.
 */
export function splitQuestions(text: string): { mapping: string; questions: Question[] } {
  const m = /^##\s+Questions\s*$/im.exec(text);
  if (!m) return { mapping: text, questions: [] };
  const rest = text.slice(m.index + m[0].length); const end = rest.search(/^##\s/m);
  const questions: Question[] = [];
  for (const raw of (end < 0 ? rest : rest.slice(0, end)).split("\n")) {
    const l = raw.trim().replace(/\*\*/g, ""); const q = /^(?:###\s+|\d+[.)]\s+)(\S.*)$/.exec(l); const o = /^[-*]\s+(\S.*)$/.exec(l); const last = questions.at(-1);
    if (q) questions.push({ question: q[1], options: [], recommended: "" });
    else if (o && last && last.options.length < 4) {
      const label = o[1].replace(/\s*\(recommended\)\s*$/i, "");
      last.options.push(label); if (label !== o[1] && !last.recommended) last.recommended = label;
    }
  }
  for (const q of questions) q.recommended ||= q.options[0] || "";
  return { mapping: text.slice(0, m.index) + (end < 0 ? "" : rest.slice(end)), questions: questions.slice(0, MAX_QUESTIONS) };
}
/** The questions as text, for the terminal: each with its number, its answers by number, the recommendation marked, and the answer given. */
export const questionsText = (qs: Question[]) => qs.map((q, i) => `${i + 1}. ${q.question}\n${q.options.map((o, n) => `   ${n + 1}) ${o}${o === q.recommended ? " (recommended)" : ""}\n`).join("")}${q.answer === undefined ? "" : `   answered: ${q.answer}\n`}`).join("");

/** The refused steps, for the approval view: what was asked, the rule, and what the pack does instead. */
export function refusedItems(text: string): { step: string; rule: string; title: string; instead: string }[] {
  return section(text, "Refused").map((e) => {
    const rule = (/\b(R\d+)\b/.exec(e) || [])[1] || "";
    return { step: e.split(/\s+[—–-]\s+/)[0].trim(), rule, title: RULES.find((r) => r.id === rule)?.title || "", instead: (/\binstead:\s*(.*)$/i.exec(e) || [])[1]?.trim() || "" };
  });
}

/** Faults of a generated pack that are specific to adapting: its id and version are the ones asked for. */
export function draftFaults(m: any, flow: any, id: string, version = ADAPT_VERSION): string[] {
  const p: string[] = [];
  if (m?.id !== id || flow?.id !== id) p.push(`the pack's id must be ${id} in pack.json and flow.json`);
  if (m?.version !== version || flow?.version !== version) p.push(version === ADAPT_VERSION ? `an adapted pack starts at version ${ADAPT_VERSION} in pack.json and flow.json` : `this run writes version ${version}: pack.json and flow.json must both say so`);
  if (!m?.extends) p.push("the pack must extend a flow (standard@1.0.0, or a pack that does)");
  if (!m?.selfTest && !(m?.examples || []).length) p.push("the pack needs a selfTest or examples: a pack proves itself before it is used");
  return p;
}

/** How a name is written when it is compared: lower case, with every run of other characters as one space. */
const plain = (t: string) => ` ${t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
/**
 * Everything in a resolved flow that a Covered line can name: stage ids and titles, the prompts and documents of stages,
 * check names and what they say they check, skills, hooks, build stages, sign-offs, and the flows it extends. A command also goes by the files it
 * names (`node tools/flow/acme/checks/licence.mjs` by `licence.mjs`), a skill by its folder.
 */
export function flowNames(flow: Flow): { signoffs: string[]; all: string[] } {
  const out: unknown[] = [];
  const command = (c: string | { run: string; about?: string }) => { const x = cmd(c); out.push(x.about, x.run, ...String(x.run).split(/\s+/).filter((w) => /[\w-]\.\w+$/.test(w)).map((w) => w.split("/").pop())); };
  for (const s of flow.stages) {
    out.push(s.id, s.title, s.prompt, s.produces, s.run, ...(s.skills || []), ...(s.skills || []).map((k) => k.replace(/\/SKILL\.md$/, "").split("/").pop()));
    for (const c of s.checks) if (typeof c === "string") out.push(c); else command(c);
    (s.beforeAccept || []).forEach(command);
  }
  (flow.hooks?.beforeCommit || []).forEach(command);
  if (flow.hooks?.beforeCommit?.length) out.push("beforeCommit");
  for (const [e, hs] of Object.entries(flow.hooks?.on || {})) { (hs || []).forEach(command); out.push(`on ${e}`); }
  for (const b of flow.pipeline?.add || []) out.push(b.id, b.title, b.prompt, b.run, ...(b.skills || []));
  // A step the flow leaves to a pack it extends is carried by that pack: the line names it ("the <id>@<version> pack's stages").
  for (const ref of flow.chain || []) out.push(ref, ref.split("@")[0]);
  const signoffs = (flow.signoffs || []).flatMap((so) => [so.id, so.title]);
  const names = (list: unknown[]) => [...new Set(list.filter((n): n is string => typeof n === "string").map(plain).filter((n) => n.length > 4))];
  return { signoffs: names(signoffs), all: names([...out, ...signoffs]) };
}
/**
 * The engine's check of the mapping against the draft (#107, #113). Every Covered line must name something the pack's
 * resolved flow has: a line with nothing behind it promises the person a step that does not run. And a line where a
 * person decides must name a declared sign-off, so the decision is asked for and recorded by the harness.
 */
export function coveredFaults(mapping: string, flow: Flow): string[] {
  const names = flowNames(flow); const p: string[] = [];
  for (const e of section(mapping, "Covered")) {
    const line = plain(e); const named = (list: string[]) => list.some((n) => line.includes(n));
    if (personDecides(e) && !named(names.signoffs))
      p.push(`Covered: "${e.slice(0, 80)}" has a person decide, but the flow declares no sign-off that the line names. Add an entry to "signoffs" in flow.json (id, title, when, role) whose id or title is in the line. A person's decision is never an ask or agent stage, a beforeAccept hook or a command that checks a file`);
    else if (!named(names.all))
      p.push(`Covered: "${e.slice(0, 80)}" names nothing the pack's flow has. Give the stage, check, skill, hook, build stage or sign-off that carries it an id or title that is in the line; a step with nothing behind it belongs under "Not covered"`);
  }
  return p;
}

/**
 * One source as it was read (#108): its copy under factory/adapt/sources/, what it was read as, and how much there is.
 * `left` counts what was not copied (not text, too large, a link); `hint` is a line for the read session.
 */
export type AdaptSource = {
  link: string; file: string; kind?: "repository" | "repository file" | "web page" | "folder" | "file";
  ref?: string; files?: number; bytes?: number; left?: number; hint?: string;
};
/** Where a run of adapt stands, in factory/adapt/state.json. Written by the harness only. */
export type AdaptState = {
  id: string; links: string[]; hosts: string[]; step: Step; round: number; faults: string[];
  /** The version this run writes (#110); a run older than that has none and wrote 1.0.0. `replaces`: the version that was known before. */
  version?: string; replaces?: string;
  sources: AdaptSource[];
  /** The questions of the read session that wait for the person (step "questions"), and how many rounds of questions were asked (#109). */
  questions?: Question[]; asked?: number;
  /** When this run was started: its sessions are the adapt sessions since then. */
  started?: string;
  /** Set once the draft passed: what it changes from standard, the flows it is made of, and the hash of what passed. */
  changes?: string[]; chain?: string[]; sha256?: string; at: string;
  /** The hash of MAPPING.md as the pack that passed was written from it (#115): a mapping changed by hand after that is seen. */
  mapping?: string;
};
export type AdaptDeps = {
  /** Runs one model session from the project root. `files`: what it may write (a folder ends with "/"); without, it is read-only. */
  agent: (prompt: string, opts: { label: string; files?: string[]; hosts: string[] }) => Promise<{ code: number; text: string; /** Set when the model call itself failed (#119): nothing was answered, so there is nothing to check or to send back. */ why?: string }>;
  /** A prompt file (stages/adapt-*.md, or the project's copy) with its {vars} filled in. */
  prompt: (file: string, vars: Record<string, string>) => string;
  fetchText: (url: string) => Promise<string>;
  exec: Exec;
  log: (event: string, data: Record<string, unknown>) => void;
  /** Called after every change of the state, so the window can follow. */
  saved?: (s: AdaptState) => void;
  git?: Git;
};

const readJson = (f: string): any => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };
export const readAdapt = (root: string): AdaptState | null => readJson(join(root, ADAPT_STATE));
/** The version a run writes, and its pack as `id@version`. */
export const versionOf = (s: Pick<AdaptState, "version">): string => s.version || ADAPT_VERSION;
export const refOf = (s: Pick<AdaptState, "id" | "version">): string => `${s.id}@${versionOf(s)}`;
function save(root: string, s: AdaptState, deps?: Pick<AdaptDeps, "saved">) {
  s.at = new Date().toISOString(); mkdirSync(join(root, ADAPT_DIR), { recursive: true });
  writeFileSync(join(root, ADAPT_STATE), JSON.stringify(s, null, 1) + "\n"); deps?.saved?.(s);
}

/** A file name for a fetched page: its number, host and path, letters and digits only. */
export const sourceName = (n: number, link: string) => `${String(n + 1).padStart(2, "0")}-${link.replace(/^https?:\/\//, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "page"}.txt`;

const ENTITIES = new Map(Object.entries({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", copy: "©", reg: "®", trade: "™",
  laquo: "«", raquo: "»", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", middot: "·", bull: "•", rarr: "→", larr: "←", times: "×" }));
/** `&amp;`, `&#8212;` and `&#x2014;` as the characters they stand for; a name this does not know stays as it is. */
const entities = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
  if (e[0] !== "#") return ENTITIES.get(e.toLowerCase()) ?? m;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
});
/** The marks that hold the line breaks and spaces of a <pre> block while the rest of the page is tidied. */
const NL = "\u0001", SP = "\u0002";
/** Is this text an HTML page (and not Markdown, plain text or JSON)? */
export const isHtml = (text: string) => /<(!doctype html|html|head|body)[\s>]/i.test(text.slice(0, 5000));
/**
 * A web page as text a model can read (#108): no scripts, styles, navigation or pictures, no tags. Headings become
 * `# …`, list items `- …`, links `[text](url)` (made absolute with `base`), code blocks stay as they are written.
 * It reads what the server sent: a page that a script draws in the browser has almost no text here.
 */
export function htmlToText(html: string, base = ""): string {
  const title = entities((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || "").replace(/\s+/g, " ").trim());
  const link = (inner: string, href: string) => {
    const text = inner.replace(/<[^>]+>/g, "").trim();
    if (!text || /^(#|javascript:|mailto:)/i.test(href)) return inner;
    let url = href; try { url = new URL(href, base || undefined).href; } catch { /* a relative link and no base: kept as written */ }
    return `[${text}](${url})`;
  };
  const body = entities(html.replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|noscript|svg|nav|head|template|iframe)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<pre\b[^>]*>([\s\S]*?)<\/pre\s*>/gi, (_m, c: string) => `<p>\`\`\`\n${c.replace(/<[^>]+>/g, "").replace(/^\n|\n$/g, "")}\n\`\`\`<p>`.replace(/\n/g, NL).replace(/[ \t]/g, SP))
    .replace(/\s+/g, " ")
    .replace(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a\s*>/gi, (_m, a, b, c, inner) => link(inner, a ?? b ?? c))
    .replace(/<h([1-6])\b[^>]*>/gi, (_m, n) => `\n\n${"#".repeat(+n)} `)
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<br\b[^>]*>|<\/tr\s*>/gi, "\n")
    .replace(/<\/t[dh]\s*>/gi, " | ")
    .replace(/<\/?(p|div|section|article|main|header|footer|aside|ul|ol|dl|dt|dd|table|blockquote|h[1-6]|hr|figure|figcaption|details|summary)\b[^>]*>/gi, "\n\n")
    .replace(/<\/?code\b[^>]*>/gi, "`")
    .replace(/<[\/!]?[a-z][^>]*>/gi, ""))
    .replace(/\u00a0/g, " ").split("\n").map((l) => l.replace(/ +/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim()
    .replaceAll(NL, "\n").replaceAll(SP, " ");
  return title ? `${title}\n\n${body}\n` : `${body}\n`;
}

/** What is copied of a source: a file up to `file` bytes, a source up to `total` bytes; a page must give `text` characters. */
export const LIMITS = { file: 1_000_000, total: 20_000_000, text: 200 };
const size = (n: number) => (n < 1000 ? `${n} bytes` : n < 1e6 ? `${Math.round(n / 1000)} kB` : `${(n / 1e6).toFixed(1)} MB`);
/** The last lines of what git or fetch said when it failed. */
/** The most one web page may send (#115). A page of text a person wrote is far smaller; more is a download, not documentation. */
export const MAX_PAGE = 5_000_000;
/**
 * Fetches one web page as text and stops at `cap` bytes, so a link that sends a huge file cannot fill the memory. The size
 * the server announces is checked first; a server that announces none is counted while it sends. Throws with the reason.
 */
export async function fetchPage(url: string, get: (url: string, init: { signal: AbortSignal }) => Promise<Response> = fetch, cap = MAX_PAGE, timeoutMs = 30_000): Promise<string> {
  const r = await get(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  if (!r.body) return "";
  const tooBig = new Error(`it sends more than ${size(cap)}, the most adapt reads from one web link. Name a smaller page, or the repository the text is written in`);
  if (Number(r.headers.get("content-length")) > cap) { await r.body.cancel(); throw tooBig; }
  const parts: Uint8Array[] = []; let bytes = 0;
  for await (const part of r.body) { bytes += part.byteLength; if (bytes > cap) throw tooBig; parts.push(part); }
  return Buffer.concat(parts).toString("utf8");
}
const why = (e: any) => String(e?.stderr || e?.message || e).trim().split("\n").slice(-2).join(" ").slice(0, 300);
/**
 * Copies a file or a folder's files to `to`, without .git and node_modules. Left out and counted: a file that is not
 * text (it has a zero byte), one over `lim.file`, what would take the source over `lim.total`, and links, which are
 * not followed (a repository could point one outside itself).
 */
function copyText(from: string, to: string, lim: typeof LIMITS, n = { files: 0, bytes: 0, left: 0 }) {
  const st = statSync(from);
  if (st.isDirectory()) {
    for (const e of readdirSync(from, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name === ".git" || e.name === "node_modules") continue;
      if (e.isDirectory() || e.isFile()) copyText(join(from, e.name), join(to, e.name), lim, n); else n.left++;
    }
    return n;
  }
  const bytes = st.size > lim.file || n.bytes + st.size > lim.total ? null : readFileSync(from);
  if (!bytes || bytes.subarray(0, 8000).includes(0)) { n.left++; return n; }
  mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, bytes); n.files++; n.bytes += st.size;
  return n;
}
/**
 * Fetches a repository into `tmp`/repo: one commit, at the link's branch, tag or commit when it names one. Returns the
 * ref and the path in the repository the link points at. A branch name may hold a slash, so `/tree/feature/x/docs` is
 * split by asking the repository for its branches and tags: the longest one the link starts with is the ref.
 */
function fetchRepo(k: Extract<Source, { kind: "repository" | "repository file" }>, tmp: string, git: Git): { ref?: string; path: string } {
  let ref = k.ref; let path = k.path || "";
  if (ref && path) {
    const all = `${ref}/${path}`;
    const name = git(["ls-remote", "--heads", "--tags", "--", k.url], tmp).split("\n").map((l) => /^\S+\s+refs\/(?:heads|tags)\/(.+?)(?:\^\{\})?$/.exec(l)?.[1] || "")
      .filter((x) => x && (all === x || all.startsWith(`${x}/`))).sort((a, b) => b.length - a.length)[0];
    if (name) { ref = name; path = all.slice(name.length + 1); }
  }
  git(["init", "--quiet", "repo"], tmp);
  git(["fetch", "--quiet", "--depth", "1", "--", k.url, ref || "HEAD"], join(tmp, "repo"));
  git(["-c", "advice.detachedHead=false", "checkout", "--quiet", "FETCH_HEAD"], join(tmp, "repo"));
  return { ref, path };
}
/** What a source was read as, for the person: "repository at v1, 214 files, 1.2 MB", "web page, 12 kB of text". */
export function sourceLabel(x: AdaptSource): string {
  if (!x.kind) return "";   // a run older than #108
  const at = x.ref ? ` at ${x.ref}` : ""; const much = size(x.bytes!);
  const files = `${x.files} file${x.files === 1 ? "" : "s"}, ${much}${x.left ? `, ${x.left} left out (not text, or too large)` : ""}`;
  return x.kind === "web page" ? `web page, ${much} of text` : x.kind === "repository" ? `repository${at}, ${files}` : x.kind === "folder" ? `folder, ${files}`
    : x.kind === "repository file" ? `file from a repository${at}, ${much}` : `file, ${much}`;
}
/** The sources of a run with what each was read as, one line each, for the status message. Empty when nothing was read. */
export const sourcesRead = (s: AdaptState) => (s.sources.length ? `Read:\n${s.sources.map((x) => `- ${x.link}: ${sourceLabel(x) || x.file}`).join("\n")}\n` : "");

/**
 * Reads what the person named into factory/adapt/sources/ (#108). Each source is classified first (sourceKind):
 * - a git repository is fetched by the harness (one commit, at the link's branch or tag) and its files, or the folder
 *   or file the link points at, are copied in;
 * - a web page is saved as readable text (htmlToText); Markdown and plain text are saved as they came;
 * - a file or folder is copied.
 * The harness does this, not the model, so the model reads what the person pointed at and the run keeps a copy of it.
 * A source that cannot be read, or that gave next to nothing, is a fault that names the link and why.
 */
export async function collectSources(root: string, links: string[], fetchText: AdaptDeps["fetchText"], git: Git = runGit, lim = LIMITS): Promise<{ sources: AdaptSource[]; faults: string[] }> {
  const dir = join(root, SOURCES); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const sources: AdaptSource[] = []; const faults: string[] = []; const llms = new Map<string, boolean>();
  /** Copies a file or folder in as source `n` and records it, or says that it gave nothing. */
  const put = (n: number, link: string, from: string, name: string, repo?: { ref?: string }) => {
    const folder = statSync(from).isDirectory(); const file = `${String(n + 1).padStart(2, "0")}-${name.replace(/[^a-zA-Z0-9._-]+/g, "-")}`;
    const c = copyText(from, join(dir, file), lim);
    if (!c.files) return void faults.push(`${link} gave nothing to read: ${folder ? "it holds no text file" : "it is not a text file"} under ${size(lim.file)}`);
    sources.push({ link, file: `${SOURCES}/${file}${folder ? "/" : ""}`, kind: repo ? (folder ? "repository" : "repository file") : folder ? "folder" : "file",
      ...(repo?.ref ? { ref: repo.ref } : {}), ...(folder ? { files: c.files } : {}), bytes: c.bytes, ...(c.left ? { left: c.left } : {}) });
  };
  for (const [n, link] of links.entries()) {
    const at = isAbsolute(link) ? link : resolve(root, link);
    const k: Source = existsSync(at) ? { kind: "local", path: link } : sourceKind(link, root);
    if (k.kind === "local") {
      if (existsSync(at)) put(n, link, at, basename(at));
      else faults.push(`${link} is neither a URL nor a file or folder here`);
    } else if (k.kind === "web page") {
      let text: string;
      try { const got = await fetchText(link); text = isHtml(got) ? htmlToText(got, link) : got; } catch (e) { faults.push(`cannot fetch ${link}: ${why(e)}`); continue; }
      const chars = text.trim().length;
      if (chars < lim.text) { faults.push(`${link} gave almost no text (${chars} characters). A page that a script draws in the browser has none: name a page that holds the text itself, or the repository the documentation is written in`); continue; }
      const file = sourceName(n, link); writeFileSync(join(dir, file), text);
      // A site may list its pages for models in /llms.txt: the read session is told, once the harness saw it is there.
      const site = new URL(link).origin;
      if (!llms.has(site)) llms.set(site, await fetchText(`${site}/llms.txt`).then((t) => !!t.trim() && !isHtml(t), () => false));
      sources.push({ link, file: `${SOURCES}/${file}`, kind: "web page", bytes: Buffer.byteLength(text), ...(llms.get(site) ? { hint: `${site}/llms.txt lists the pages of this site` } : {}) });
    } else {
      const tmp = mkdtempSync(join(tmpdir(), "pf-adapt-src-"));
      try {
        let got: { ref?: string; path: string };
        try { got = fetchRepo(k, tmp, git); } catch (e) { faults.push(`cannot read the repository ${link}: ${why(e)}`); continue; }
        const repo = join(tmp, "repo"); const from = resolve(repo, got.path);
        if (relative(repo, from).startsWith("..") || !existsSync(from)) { faults.push(`${link}: the repository has no ${got.path} at ${got.ref}`); continue; }
        put(n, link, from, got.path ? basename(from) : basename(k.url).replace(/\.git$/, ""), got);
      } finally { rmSync(tmp, { recursive: true, force: true }); }
    }
  }
  return { sources, faults };
}

const rulesText = () => RULES.map((r) => `- ${r.id} (${r.title}): ${r.text}`).join("\n");
/** Every key a flow file may have (#96): the engine refuses any other, so the generator is told the whole list. */
export const keysText = () => [
  "These are all the keys flow.json may have. The engine refuses any other key, because a key it does not know does nothing:",
  `- the flow: ${FLOW_KEYS.join(", ")}`,
  `- a stage (an entry of "stages"): ${STAGE_KEYS.join(", ")}`,
  `- a check, a beforeAccept hook or a hook written as an object: ${COMMAND_KEYS.join(", ")} (or just the command as a string)`,
  `- "hooks": ${HOOK_KEYS.join(", ")}; "pipeline": add`,
  `- a build stage (an entry of "pipeline.add"): ${BUILD_STAGE_KEYS.join(", ")}`,
  `- a sign-off (an entry of "signoffs"): ${SIGNOFF_KEYS.join(", ")}; "when" is ${SIGNOFF_WHEN.join(", ")}; a field (an entry of its "fields"): ${SIGNOFF_FIELD_KEYS.join(", ")}`,
  `"stages", "checks", "skills", "beforeAccept", "hooks.beforeCommit", every "hooks.on.<event>", "pipeline.add", "signoffs" and a sign-off's "fields" and "only" are lists. A stage with "remove": true leaves out that stage of the flow it extends; only a stage that holds no rule can be left out, such as interview.`,
  "Every step the mapping lists under Covered must be carried by one of these: a stage, a check, a skill, a hook, a build stage or a sign-off. There is no other place to put it, and the engine checks that each Covered line names the id or title of what carries it.",
  "A step where a person decides (a security review, a product owner's validation, a QA sign-off) is a sign-off and nothing else: the window asks that person and the harness records the answer. Never an ask or agent stage, a beforeAccept hook or a command that looks for a file.",
].join("\n");
/** The sources for a prompt: where each copy is, what it was read as (#108), and where it came from. */
const sourcesText = (s: AdaptState) => s.sources.map((x) => `- ${x.file} (${[sourceLabel(x), `from ${x.link}`].filter(Boolean).join(", ")})${x.hint ? `. ${x.hint}` : ""}`).join("\n");
const faultsText = (f: string[]) => (f.length ? `\n\nYour last answer was refused by the engine. Fix exactly this:\n- ${f.join("\n- ")}\n` : "");

const readAnswers = (root: string): (Question & { round: number })[] => readJson(join(root, ANSWERS)) || [];
/** Keeps the answers of this round of questions in answers.json, after those of the rounds before. */
function saveAnswers(root: string, s: AdaptState) {
  const now = s.questions!.filter((q) => q.answer !== undefined).map((q) => ({ round: s.asked!, ...q }));
  writeFileSync(join(root, ANSWERS), JSON.stringify([...readAnswers(root).filter((a) => a.round !== s.asked), ...now], null, 1) + "\n");
}
/** The person's answers for the read session's prompt, and, once the rounds of questions are used up, that it may ask no more. */
const answersText = (root: string, asked: number) => {
  const a = readAnswers(root).map((x) => `- ${x.question} — ${x.answer}${x.by === "recommendation" ? " (your recommendation: the person left it to you)" : ""}`);
  return (a.length ? `\n\nYou asked the person, and these are the answers. They decide: write the mapping by them, and do not ask the same thing again.\n${a.join("\n")}\n` : "")
    + (asked < QUESTION_ROUNDS ? "" : "\n\nYou may not ask more questions now: leave out the Questions section. Where something is still unclear, decide, and say in that line what you assumed.\n");
};
/**
 * `/factory adapt answer <n> <choice or text>`, or a click in the window: the person's answer to question `n` (from 1).
 * A number picks that answer of the question; anything else is the answer in the person's own words.
 */
export function answerAdapt(root: string, n: number, text: string): AdaptState | { error: string } {
  const s = readAdapt(root); const qs = (s?.step === "questions" && s.questions) || [];
  if (!s || !qs.length) return { error: "adapt has no question waiting for an answer" };
  const q = qs[n - 1]; const t = text.trim();
  if (!q || !t) return { error: `use /factory adapt answer <question 1 to ${qs.length}> <the number of an answer, or your own words>` };
  q.answer = (/^[1-4]$/.test(t) && q.options[+t - 1]) || t; q.by = "person";
  saveAnswers(root, s); save(root, s);
  return s;
}
/** `/factory adapt skip`: every question without an answer gets the model's own recommendation, and is recorded as that. */
export function skipQuestions(root: string): AdaptState | { error: string } {
  const s = readAdapt(root);
  if (s?.step !== "questions") return { error: "adapt has no question waiting for an answer" };
  for (const q of s.questions!) if (q.answer === undefined) Object.assign(q, { answer: q.recommended || "decide yourself, and say what you assumed", by: "recommendation" });
  saveAnswers(root, s); save(root, s);
  return s;
}

/** The read step: a read-only session writes the mapping as its answer; the harness saves it and the engine checks it. */
async function readStep(root: string, s: AdaptState, deps: AdaptDeps) {
  let faults: string[] = []; const asked = s.asked || 0;
  for (let round = 1; round <= MAX_ROUNDS; round++) {
    s.step = "read"; s.round = round; delete s.questions; save(root, s, deps);
    const r = await deps.agent(deps.prompt("adapt-read.md", { id: s.id, sources: sourcesText(s), hosts: s.hosts.join(", ") || "none", rules: rulesText(), keys: keysText(), faults: answersText(root, asked) + faultsText(faults) }), { label: "adapt-read", hosts: s.hosts });
    // A model that did not answer wrote no mapping (#119): no further round is spent on it, and what is on disk stays.
    if (r.why) { s.faults = [r.why]; save(root, s, deps); return false; }
    // The answer is the mapping, and after it the questions the session has for the person (#109).
    const { mapping: text, questions } = splitQuestions(r.text.slice(Math.max(0, r.text.search(/^#/m))));
    writeFileSync(join(root, MAPPING), text.trim() + "\n");
    if (r.code === 0 && questions.length && asked < QUESTION_ROUNDS) {
      Object.assign(s, { step: "questions", questions, asked: asked + 1, faults: [] }); save(root, s, deps);
      deps.log("adapt-questions", { round: asked + 1, questions: questions.map((q) => q.question) });
      return false;
    }
    faults =r.code === 0 ? mappingFaults(text) : [`the read session ended with exit ${r.code}`];
    deps.log("adapt-mapping", { round, ok: !faults.length, faults: faults.length ? faults : undefined });
    if (!faults.length) return true;
  }
  s.step = "mapping"; s.faults = faults; save(root, s, deps);
  return false;
}

const hashOf = (text: string) => createHash("sha256").update(text).digest("hex");
/** The mapping's three lists as one text: what a change by hand is compared on (the title and blank lines do not count). */
const mappingLists = (text: string) => SECTIONS.map((x) => section(text, x).join("\n")).join("\n\u0001\n");
const mappingNow = (root: string) => (existsSync(join(root, MAPPING)) ? readFileSync(join(root, MAPPING), "utf8") : "");
/** The state of a draft that passed the engine's check: it waits for approval, with the hashes of the pack and of the mapping it was written from. */
const passed = (root: string, id: string, v: { changes?: string[]; chain?: string[] }) =>
  ({ step: "approve" as const, faults: [], changes: v.changes, chain: v.chain, sha256: packHash(join(root, draftDir(id))), mapping: hashOf(mappingLists(mappingNow(root))) });
/** True when MAPPING.md was changed (by hand) after the pack that waits for approval was written from it. A run older than #115 kept no hash: it reads as unchanged. */
export const mappingChanged = (root: string, s: Pick<AdaptState, "mapping">): boolean => s.mapping !== undefined && hashOf(mappingLists(mappingNow(root))) !== s.mapping;

/** The generate and validate steps: up to MAX_ROUNDS sessions write the draft, each checked by the engine. */
async function buildStep(root: string, s: AdaptState, deps: AdaptDeps) {
  const mapping = readFileSync(join(root, MAPPING), "utf8"); let faults: string[] = s.step === "validate" ? s.faults : [];
  if (!faults.length) rmSync(join(root, draftDir(s.id)), { recursive: true, force: true });
  for (let round = 1; round <= MAX_ROUNDS; round++) {
    s.step = "generate"; s.round = round; s.faults = []; save(root, s, deps);
    // A next version starts from what is pinned: the writer may read it, and is told so (#110).
    const before = s.replaces && existsSync(join(root, INSTALLED_FLOWS, s.id, PACK)) ? `\n\nThis is version ${versionOf(s)} of a pack that exists: ${INSTALLED_FLOWS}/${s.id}/ holds version ${s.replaces}. Read it, keep what still fits the mapping, and write the whole new pack under ${draftDir(s.id)}/. Do not change ${INSTALLED_FLOWS}/.\n` : "";
    const r = await deps.agent(deps.prompt("adapt-generate.md", { id: s.id, version: versionOf(s), dir: draftDir(s.id), mapping, sources: sourcesText(s), rules: rulesText(), keys: keysText(), faults: faultsText(faults) }) + before,
      { label: "adapt-generate", files: [`${draftDir(s.id)}/`], hosts: [] });
    s.step = "validate"; save(root, s, deps);
    if (r.why) { s.faults = [r.why]; save(root, s, deps); return false; }   // the model did not answer (#119): no further round
    const v = r.code === 0 ? await validateDraft(root, s.id, deps.exec, deps.git, versionOf(s)) : { faults: [`the generate session ended with exit ${r.code}`] };
    faults = v.faults;
    deps.log("adapt-validate", { round, ok: !faults.length, faults: faults.length ? faults : undefined });
    if (!faults.length) { Object.assign(s, passed(root, s.id, v)); save(root, s, deps); return true; }
  }
  s.faults = faults; save(root, s, deps);   // still "validate": the person decides (fix the draft by hand, or another round with /factory adapt next)
  return false;
}

/**
 * `/factory adapt <id> <links…>`: collect the sources, read, then generate and validate. Ends at "approve" or with faults.
 * `version` is what the run writes and `replaces` the version known before it (nextVersion); tools/flow/<id>/ is not touched.
 */
export async function runAdapt(root: string, id: string, links: string[], deps: AdaptDeps, version = ADAPT_VERSION, replaces?: string): Promise<AdaptState> {
  const s: AdaptState = { id, version, ...(replaces ? { replaces } : {}), links, hosts: hostsOf(links), step: "sources", round: 0, faults: [], sources: [], started: new Date().toISOString(), at: "" };
  rmSync(join(root, ADAPT_DIR), { recursive: true, force: true });
  deps.log("adapt-start", { id, version, links, hosts: s.hosts }); save(root, s, deps);
  const c = await collectSources(root, links, deps.fetchText, deps.git); s.sources = c.sources;
  if (c.faults.length) { s.faults = c.faults; save(root, s, deps); return s; }
  return (await readStep(root, s, deps)) ? (await buildStep(root, s, deps), s) : s;
}

/**
 * `/factory adapt next`: carry on from where the run stopped. A mapping the person fixed by hand is checked again; a draft
 * that still had faults gets another MAX_ROUNDS rounds (or passes at once, when the person fixed it).
 */
export async function continueAdapt(root: string, deps: AdaptDeps): Promise<AdaptState | { error: string }> {
  const s = readAdapt(root);
  if (!s) return { error: "nothing to continue: start with /factory adapt <pack id> <links…>" };
  if (s.step === "sources" || s.step === "read") return runAdapt(root, s.id, s.links, deps, versionOf(s), s.replaces);   // the sources could not be read, or the session was cut off
  if (s.step === "questions") {
    const open = s.questions!.filter((q) => q.answer === undefined).length;
    if (open) return { error: `${open} question${open === 1 ? " has" : "s have"} no answer yet: /factory adapt answer <question> <the number of an answer, or your own words>, or /factory adapt skip to use the recommendations` };
    // The mapping was written as if the recommendations were chosen. When the person chose nothing else and it passes, it
    // stands; otherwise the read session writes it again, with the answers.
    const stands = s.questions!.every((q) => q.by === "recommendation") && !mappingFaults(readFileSync(join(root, MAPPING), "utf8")).length;
    if (!stands) return (await readStep(root, s, deps)) ? (await buildStep(root, s, deps), s) : s;
    s.step = "mapping"; delete s.questions;
  }
  // At the approval stop the person may have changed MAPPING.md by hand (#115): then it is checked as the window's
  // "Check again" checks it, and the pack is written again from it. An unchanged mapping: the pack stands.
  if (s.step === "approve" && mappingChanged(root, s)) {
    const text = mappingNow(root);
    deps.log("adapt-mapping-edited", { by: "human", in: "file", covered: section(text, "Covered").length, notCovered: section(text, "Not covered").length, refused: section(text, "Refused").length });
    Object.assign(s, { step: "mapping", faults: [], changes: undefined, chain: undefined, sha256: undefined, mapping: undefined });
  }
  if (s.step === "mapping") {
    const faults = existsSync(join(root, MAPPING)) ? mappingFaults(readFileSync(join(root, MAPPING), "utf8")) : [`${MAPPING} is missing`];
    if (faults.length) { s.faults = faults; save(root, s, deps); return s; }
    s.faults = [];
  } else if (s.step === "validate" || s.step === "generate") {
    const v = await validateDraft(root, s.id, deps.exec, deps.git, versionOf(s));
    if (!v.faults.length) { Object.assign(s, passed(root, s.id, v)); save(root, s, deps); return s; }
    s.faults = v.faults;
  } else return { error: s.step === "approve" ? "the pack is ready: approve it with /factory adapt approve" : `nothing to continue (${s.step})` };
  await buildStep(root, s, deps); return s;
}

/**
 * The person changed the mapping in the window (#109): the harness writes their three lists to MAPPING.md and checks
 * them as it checks the model's. A mapping that passes goes on to the pack: after a change the pack is written again
 * from the new mapping, because the pack that was there carries the old one. Nothing changed at approval: the pack stands.
 */
export async function editMapping(root: string, m: { covered?: unknown; notCovered?: unknown; refused?: unknown }, deps: AdaptDeps): Promise<AdaptState | { error: string }> {
  const s = readAdapt(root);
  if (!s || !["mapping", "validate", "approve"].includes(s.step)) return { error: "the mapping can be changed once adapt stopped at the mapping, at the pack's check or at approval" };
  const file = join(root, MAPPING); const text = mappingText(s.id, m); const old = existsSync(file) ? readFileSync(file, "utf8") : "";
  if (s.step !== "mapping" && !mappingChanged(root, s) && SECTIONS.every((x) => section(old, x).join("\n") === section(text, x).join("\n"))) return s.step === "approve" ? s : continueAdapt(root, deps);
  writeFileSync(file, text);
  deps.log("adapt-mapping-edited", { by: "human", covered: section(text, "Covered").length, notCovered: section(text, "Not covered").length, refused: section(text, "Refused").length });
  Object.assign(s, { step: "mapping", faults: [], changes: undefined, chain: undefined, sha256: undefined }); save(root, s, deps);
  return continueAdapt(root, deps);
}

/**
 * The engine's check of the draft, in a scratch copy of the project's tools/flow/: the pack's own faults, its id and
 * version, its flow resolved with every flow it extends, that flow against the rules (validateFlow), and its self-test
 * and examples. Faults name the rule they break where there is one.
 */
export async function validateDraft(root: string, id: string, exec: Exec, git: Git = runGit, version = ADAPT_VERSION): Promise<{ faults: string[]; changes?: string[]; chain?: string[] }> {
  const dir = join(root, draftDir(id));
  if (!existsSync(join(dir, PACK))) return { faults: [`the draft has no ${PACK} in ${draftDir(id)}/`] };
  const own = [...packFaults(dir), ...draftFaults(readJson(join(dir, PACK)), readJson(join(dir, "flow.json")), id, version)];
  if (own.length) return { faults: own };
  const scratch = mkdtempSync(join(tmpdir(), `pf-adapt-${id}-`));
  try {
    if (existsSync(join(root, INSTALLED_FLOWS))) cpSync(join(root, INSTALLED_FLOWS), join(scratch, INSTALLED_FLOWS), { recursive: true });
    rmSync(join(scratch, INSTALLED_FLOWS, id), { recursive: true, force: true });
    cpSync(dir, join(scratch, INSTALLED_FLOWS, id), { recursive: true });
    const ref = `${id}@${version}`;
    // A pack the draft builds on comes from where the person's settings say (#279), else from the draft's own "flowSources" or pi-factory.
    const inst = installPacks(scratch, ref, readUserConfig().flowSources, git);
    if (inst.faults.length) return { faults: inst.faults };
    let flow;
    try { flow = resolveFor(scratch, ref); } catch (e: any) { return { faults: [`shape: the pack's flow cannot be resolved: ${e.message}`] }; }
    const skill = (p: string) => existsSync(join(scratch, p.endsWith(".md") ? p : join(p, "SKILL.md")));
    const refused = validateFlow(flow, Object.keys(CHECKS), (f) => existsSync(promptPath(f, scratch, flow.chain)), skill);
    if (refused.length) return { faults: refused };
    // The mapping is what the person approves the pack by: each Covered line must be carried by the flow (#107, #113).
    const loose = existsSync(join(root, MAPPING)) ? coveredFaults(readFileSync(join(root, MAPPING), "utf8"), flow) : [];
    if (loose.length) return { faults: loose };
    const tested = await testPack(scratch, id, exec);
    if (tested.length) return { faults: tested };
    const where = { projectPrompt: () => false, about: (c: string) => CHECKS[c].about, packPrompt: (f: string) => { const p = packPrompt(scratch, f, flow.chain); return p ? p.slice(scratch.length + 1) : ""; } };
    return { faults: [], changes: flowChanges(resolveFor(scratch, "standard@1.0.0"), flow, where), chain: flow.chain };
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}

/**
 * `/factory adapt approve`, after a person said yes: the draft that passed is copied to tools/flow/<id>/ with its mapping,
 * where it came from, and its self-test on record. From then on it is a plain pack: planning with it calls no model to
 * decide the flow. A version that was pinned before is replaced only now (#110). Returns why not, or "".
 */
export function pinAdapted(root: string): string {
  const s = readAdapt(root);
  if (!s || s.step !== "approve") return "there is no adapted pack waiting for approval";
  const dir = join(root, draftDir(s.id));
  if (!existsSync(dir) || packHash(dir) !== s.sha256) return `the draft changed after it passed: check it again with /factory adapt next`;
  if (mappingChanged(root, s)) return `${MAPPING} changed after the pack was written from it: run /factory adapt next, which checks the mapping and writes the pack again`;
  const dest = join(root, INSTALLED_FLOWS, s.id);
  rmSync(dest, { recursive: true, force: true }); mkdirSync(join(root, INSTALLED_FLOWS), { recursive: true });
  cpSync(dir, dest, { recursive: true }); cpSync(join(root, MAPPING), join(dest, "MAPPING.md"));
  writeFileSync(join(dest, ORIGIN), JSON.stringify({ source: "adapted", version: versionOf(s), ...(s.replaces ? { replaces: s.replaces } : {}), from: s.links, mapping: "MAPPING.md", approved: new Date().toISOString() }, null, 1) + "\n");
  const rec = readJson(join(root, TESTED)) || {};
  rec[refOf(s)] = { piFactory: FACTORY_VERSION, sha256: packHash(dest) };
  writeFileSync(join(root, TESTED), JSON.stringify(rec, null, 1) + "\n");
  s.step = "pinned"; save(root, s);
  return "";
}

/** What the window shows of a run of adapt (#50), or null when there is none. */
export function adaptView(root: string) {
  const s = readAdapt(root); if (!s) return null;
  const text = existsSync(join(root, MAPPING)) ? readFileSync(join(root, MAPPING), "utf8") : "";
  // A run older than #109 kept a source that could not be read under "read", before any round.
  const step: Step = s.step === "read" && !s.round && s.faults.length ? "sources" : s.step;
  return { ...s, step, sources: (s.sources || []).map((x) => ({ ...x, read: sourceLabel(x) })), version: versionOf(s), ref: refOf(s), covered: section(text, "Covered"), notCovered: section(text, "Not covered"), refused: refusedItems(text),
    // The Refused lines as they are written, for the window's editor; and where the run waits for the person ("" while it has nothing to decide).
    refusedLines: section(text, "Refused"), stop: s.faults.length || step === "questions" || step === "approve" || step === "pinned" ? step : "" };
}

const NETWORK = /^(?:sudo\s+|env\s+|command\s+|exec\s+)*(wget|nc|ncat|netcat|ssh|scp|sftp|rsync|ftp|telnet|socat|http|https|xh|aria2c|lynx|w3m|links)\b/;
const CURL_SENDS = /\s(-o|-O|-T|-K|-d|-F|--output|--remote-name\S*|--upload-file|--config|--data\S*|--form\S*|--json|-X\s*(?!GET)\S+)(\s|=|$)/;
/**
 * The adapt sessions' network rule (PI_FACTORY_FETCH_HOSTS): curl may only GET from the hosts the person named, and save
 * nothing; every other network command is refused. The generate session gets no host. Returns why not, or "".
 */
export function fetchBlock(cmd: string, hosts: string[]): string {
  const named = hosts.length ? `the hosts you were given (${hosts.join(", ")})` : "no host: this session works offline";
  for (const seg of segments(cmd)) {
    const tool = NETWORK.exec(seg)?.[1] || (/^git\s+(clone|fetch|pull|ls-remote|submodule)\b/.test(seg) ? "git" : "");
    if (tool) return `\`${tool}\` reaches the network, and this session may read only from ${named}. Use curl with a full https:// URL on those hosts.`;
    if (!/^(?:sudo\s+|env\s+|command\s+|exec\s+)*curl\b/.test(seg)) continue;
    const urls = seg.match(/https?:\/\/[^\s'"|;&)]+/gi) || [];
    if (!urls.length) return `curl here needs a full http(s):// URL, on ${named}.`;
    const off = urls.find((u) => !onHosts(u, hosts));
    if (off) return `${off} is not on ${named}.`;
    if (CURL_SENDS.test(seg)) return "curl here may only read a page to standard output: no saving to files, no uploads, no data sent.";
  }
  return "";
}
