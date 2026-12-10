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
 * Adapt is not a planning flow: it makes a pack, not a product, so the core stages that every planning flow must keep
 * (contract, tests, test check, plan, approve) do not apply to it. Its steps are fixed in code, here and in index.ts.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import { parseRef } from "./bundles.ts";
import { BUILD_STAGE_KEYS, COMMAND_KEYS, type Flow, FLOWS, FLOW_KEYS, HOOK_KEYS, INSTALLED_FLOWS, SIGNOFF_FIELD_KEYS, SIGNOFF_KEYS, SIGNOFF_WHEN, STAGE_KEYS, cmd, resolveFor, validateFlow } from "./flow.ts";
import { flowChanges } from "./flowview.ts";
import { type Exec, FACTORY_VERSION, ORIGIN, PACK, TESTED, type Git, installPacks, packFaults, packHash, runGit, testPack } from "./packs.ts";
import { CHECKS, packPrompt, promptPath } from "./planning.ts";
import { segments } from "./regulator.ts";
import { RULES } from "./rules.ts";

export const ADAPT_DIR = "factory/adapt";
export const MAPPING = `${ADAPT_DIR}/MAPPING.md`;
export const SOURCES = `${ADAPT_DIR}/sources`;
export const ADAPT_STATE = `${ADAPT_DIR}/state.json`;
/** Where the generated pack is drafted, before the person approves it. */
export const draftDir = (id: string) => `${ADAPT_DIR}/pack/${id}`;
/** Every adapted pack starts at this version. */
export const ADAPT_VERSION = "1.0.0";
/** Rounds of fixes the generator gets before the person is asked. */
export const MAX_ROUNDS = 3;
export const STEPS = ["read", "mapping", "generate", "validate", "approve", "pinned"] as const;
export type Step = (typeof STEPS)[number];

/** `/factory adapt <id> <link…>`: the new pack's id, and where to read. Returns why not, when it cannot be. */
export function parseAdapt(args: string, shipped = FLOWS): { id: string; links: string[] } | { error: string } {
  const [id, ...links] = args.trim().split(/\s+/).filter(Boolean);
  const usage = "use /factory adapt <pack id> <link or file> [more links…], for example /factory adapt acme-bmad https://docs.bmad-method.org/ docs/how-we-ship.md";
  if (!id || !links.length) return { error: usage };
  if (!parseRef(`${id}@${ADAPT_VERSION}`) || /[./:]/.test(id)) return { error: `"${id}" is not a pack id: lower-case letters, digits and dashes. ${usage}` };
  // A pack must not share an id with one pi-factory ships: it would be confused with it (bug #70).
  if (existsSync(join(shipped, id))) return { error: `"${id}" is a flow pi-factory ships. Give the adapted pack an id of its own, for example acme-${id}` };
  return { id, links };
}

/** The hosts of the links that are URLs. The read session may fetch from these and no others. */
export function hostsOf(links: string[]): string[] {
  const out = new Set<string>();
  for (const l of links) { try { const u = new URL(l); if (u.protocol === "https:" || u.protocol === "http:") out.add(u.host); } catch { /* a file, not a URL */ } }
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
/** The refused steps, for the approval view: what was asked, the rule, and what the pack does instead. */
export function refusedItems(text: string): { step: string; rule: string; title: string; instead: string }[] {
  return section(text, "Refused").map((e) => {
    const rule = (/\b(R\d+)\b/.exec(e) || [])[1] || "";
    return { step: e.split(/\s+[—–-]\s+/)[0].trim(), rule, title: RULES.find((r) => r.id === rule)?.title || "", instead: (/\binstead:\s*(.*)$/i.exec(e) || [])[1]?.trim() || "" };
  });
}

/** Faults of a generated pack that are specific to adapting: its id and version are the ones asked for. */
export function draftFaults(m: any, flow: any, id: string): string[] {
  const p: string[] = [];
  if (m?.id !== id || flow?.id !== id) p.push(`the pack's id must be ${id} in pack.json and flow.json`);
  if (m?.version !== ADAPT_VERSION || flow?.version !== ADAPT_VERSION) p.push(`an adapted pack starts at version ${ADAPT_VERSION} in pack.json and flow.json`);
  if (!m?.extends) p.push("the pack must extend a flow (standard@1.0.0, or a pack such as bmad@7.2.1)");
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
  // A step the flow leaves to a pack it extends is carried by that pack: the line names it ("the bmad@7.2.1 pack's stages").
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

/** Where a run of adapt stands, in factory/adapt/state.json. Written by the harness only. */
export type AdaptState = {
  id: string; links: string[]; hosts: string[]; step: Step; round: number; faults: string[];
  sources: { link: string; file: string }[];
  /** Set once the draft passed: what it changes from standard, the flows it is made of, and the hash of what passed. */
  changes?: string[]; chain?: string[]; sha256?: string; at: string;
};
export type AdaptDeps = {
  /** Runs one model session from the project root. `files`: what it may write (a folder ends with "/"); without, it is read-only. */
  agent: (prompt: string, opts: { label: string; files?: string[]; hosts: string[] }) => Promise<{ code: number; text: string }>;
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
function save(root: string, s: AdaptState, deps?: Pick<AdaptDeps, "saved">) {
  s.at = new Date().toISOString(); mkdirSync(join(root, ADAPT_DIR), { recursive: true });
  writeFileSync(join(root, ADAPT_STATE), JSON.stringify(s, null, 1) + "\n"); deps?.saved?.(s);
}

/** A file name for a fetched page: its number, host and path, letters and digits only. */
export const sourceName = (n: number, link: string) => `${String(n + 1).padStart(2, "0")}-${link.replace(/^https?:\/\//, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "page"}.txt`;
/**
 * Copies what the person named into factory/adapt/sources/: a file or folder as it is, a URL as the text it returned.
 * The harness does this, not the model, so the model reads what the person pointed at and the run keeps a copy of it.
 */
export async function collectSources(root: string, links: string[], fetchText: AdaptDeps["fetchText"]): Promise<{ sources: AdaptState["sources"]; faults: string[] }> {
  const dir = join(root, SOURCES); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const sources: AdaptState["sources"] = []; const faults: string[] = [];
  for (const [n, link] of links.entries()) {
    if (/^https?:\/\//i.test(link)) {
      const file = sourceName(n, link);
      try { writeFileSync(join(dir, file), await fetchText(link)); sources.push({ link, file: `${SOURCES}/${file}` }); }
      catch (e: any) { faults.push(`cannot fetch ${link}: ${String(e?.message || e).slice(0, 200)}`); }
      continue;
    }
    const at = isAbsolute(link) ? link : resolve(root, link);
    if (!existsSync(at)) { faults.push(`${link} is neither a URL nor a file or folder here`); continue; }
    const file = `${String(n + 1).padStart(2, "0")}-${basename(at)}`;
    cpSync(at, join(dir, file), { recursive: true, filter: (x) => !/[\\/](\.git|node_modules)([\\/]|$)/.test(x) });
    sources.push({ link, file: `${SOURCES}/${file}${statSync(at).isDirectory() ? "/" : ""}` });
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
  `"stages", "checks", "skills", "beforeAccept", "hooks.beforeCommit", every "hooks.on.<event>", "pipeline.add", "signoffs" and a sign-off's "fields" and "only" are lists.`,
  "Every step the mapping lists under Covered must be carried by one of these: a stage, a check, a skill, a hook, a build stage or a sign-off. There is no other place to put it, and the engine checks that each Covered line names the id or title of what carries it.",
  "A step where a person decides (a security review, a product owner's validation, a QA sign-off) is a sign-off and nothing else: the window asks that person and the harness records the answer. Never an ask or agent stage, a beforeAccept hook or a command that looks for a file.",
].join("\n");
const sourcesText = (s: AdaptState) => s.sources.map((x) => `- ${x.file} (from ${x.link})`).join("\n");
const faultsText = (f: string[]) => (f.length ? `\n\nYour last answer was refused by the engine. Fix exactly this:\n- ${f.join("\n- ")}\n` : "");

/** The read step: a read-only session writes the mapping as its answer; the harness saves it and the engine checks it. */
async function readStep(root: string, s: AdaptState, deps: AdaptDeps) {
  let faults: string[] = [];
  for (let round = 1; round <= MAX_ROUNDS; round++) {
    s.step = "read"; s.round = round; save(root, s, deps);
    const r = await deps.agent(deps.prompt("adapt-read.md", { id: s.id, sources: sourcesText(s), hosts: s.hosts.join(", ") || "none", rules: rulesText(), keys: keysText(), faults: faultsText(faults) }), { label: "adapt-read", hosts: s.hosts });
    const text = r.text.slice(Math.max(0, r.text.search(/^#/m)));
    writeFileSync(join(root, MAPPING), text.trim() + "\n");
    faults = r.code === 0 ? mappingFaults(text) : [`the read session ended with exit ${r.code}`];
    deps.log("adapt-mapping", { round, ok: !faults.length, faults: faults.length ? faults : undefined });
    if (!faults.length) return true;
  }
  s.step = "mapping"; s.faults = faults; save(root, s, deps);
  return false;
}

/** The generate and validate steps: up to MAX_ROUNDS sessions write the draft, each checked by the engine. */
async function buildStep(root: string, s: AdaptState, deps: AdaptDeps) {
  const mapping = readFileSync(join(root, MAPPING), "utf8"); let faults: string[] = s.step === "validate" ? s.faults : [];
  if (!faults.length) rmSync(join(root, draftDir(s.id)), { recursive: true, force: true });
  for (let round = 1; round <= MAX_ROUNDS; round++) {
    s.step = "generate"; s.round = round; s.faults = []; save(root, s, deps);
    const r = await deps.agent(deps.prompt("adapt-generate.md", { id: s.id, version: ADAPT_VERSION, dir: draftDir(s.id), mapping, sources: sourcesText(s), rules: rulesText(), keys: keysText(), faults: faultsText(faults) }),
      { label: "adapt-generate", files: [`${draftDir(s.id)}/`], hosts: [] });
    s.step = "validate"; save(root, s, deps);
    const v = r.code === 0 ? await validateDraft(root, s.id, deps.exec, deps.git) : { faults: [`the generate session ended with exit ${r.code}`] };
    faults = v.faults;
    deps.log("adapt-validate", { round, ok: !faults.length, faults: faults.length ? faults : undefined });
    if (!faults.length) { Object.assign(s, { step: "approve", faults: [], changes: v.changes, chain: v.chain, sha256: packHash(join(root, draftDir(s.id))) }); save(root, s, deps); return true; }
  }
  s.faults = faults; save(root, s, deps);   // still "validate": the person decides (fix the draft by hand, or another round with /factory adapt next)
  return false;
}

/** `/factory adapt <id> <links…>`: collect the sources, read, then generate and validate. Ends at "approve" or with faults. */
export async function runAdapt(root: string, id: string, links: string[], deps: AdaptDeps): Promise<AdaptState> {
  const s: AdaptState = { id, links, hosts: hostsOf(links), step: "read", round: 0, faults: [], sources: [], at: "" };
  rmSync(join(root, ADAPT_DIR), { recursive: true, force: true });
  deps.log("adapt-start", { id, links, hosts: s.hosts });
  const c = await collectSources(root, links, deps.fetchText); s.sources = c.sources;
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
  if (s.step === "read") return runAdapt(root, s.id, s.links, deps);   // the sources could not be read, or the session was cut off
  if (s.step === "mapping") {
    const faults = existsSync(join(root, MAPPING)) ? mappingFaults(readFileSync(join(root, MAPPING), "utf8")) : [`${MAPPING} is missing`];
    if (faults.length) { s.faults = faults; save(root, s, deps); return s; }
    s.faults = [];
  } else if (s.step === "validate" || s.step === "generate") {
    const v = await validateDraft(root, s.id, deps.exec, deps.git);
    if (!v.faults.length) { Object.assign(s, { step: "approve", faults: [], changes: v.changes, chain: v.chain, sha256: packHash(join(root, draftDir(s.id))) }); save(root, s, deps); return s; }
    s.faults = v.faults;
  } else return { error: s.step === "approve" ? "the pack is ready: approve it with /factory adapt approve" : `nothing to continue (${s.step})` };
  await buildStep(root, s, deps); return s;
}

/**
 * The engine's check of the draft, in a scratch copy of the project's tools/flow/: the pack's own faults, its id and
 * version, its flow resolved with every flow it extends, that flow against the rules (validateFlow), and its self-test
 * and examples. Faults name the rule they break where there is one.
 */
export async function validateDraft(root: string, id: string, exec: Exec, git: Git = runGit): Promise<{ faults: string[]; changes?: string[]; chain?: string[] }> {
  const dir = join(root, draftDir(id));
  if (!existsSync(join(dir, PACK))) return { faults: [`the draft has no ${PACK} in ${draftDir(id)}/`] };
  const own = [...packFaults(dir), ...draftFaults(readJson(join(dir, PACK)), readJson(join(dir, "flow.json")), id)];
  if (own.length) return { faults: own };
  const scratch = mkdtempSync(join(tmpdir(), `pf-adapt-${id}-`));
  try {
    if (existsSync(join(root, INSTALLED_FLOWS))) cpSync(join(root, INSTALLED_FLOWS), join(scratch, INSTALLED_FLOWS), { recursive: true });
    rmSync(join(scratch, INSTALLED_FLOWS, id), { recursive: true, force: true });
    cpSync(dir, join(scratch, INSTALLED_FLOWS, id), { recursive: true });
    const ref = `${id}@${ADAPT_VERSION}`;
    const inst = installPacks(scratch, ref, {}, git);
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
 * decide the flow. Returns why not, or "".
 */
export function pinAdapted(root: string): string {
  const s = readAdapt(root);
  if (!s || s.step !== "approve") return "there is no adapted pack waiting for approval";
  const dir = join(root, draftDir(s.id));
  if (!existsSync(dir) || packHash(dir) !== s.sha256) return `the draft changed after it passed: check it again with /factory adapt next`;
  const dest = join(root, INSTALLED_FLOWS, s.id);
  rmSync(dest, { recursive: true, force: true }); mkdirSync(join(root, INSTALLED_FLOWS), { recursive: true });
  cpSync(dir, dest, { recursive: true }); cpSync(join(root, MAPPING), join(dest, "MAPPING.md"));
  writeFileSync(join(dest, ORIGIN), JSON.stringify({ source: "adapted", from: s.links, mapping: "MAPPING.md", approved: new Date().toISOString() }, null, 1) + "\n");
  const rec = readJson(join(root, TESTED)) || {};
  rec[`${s.id}@${ADAPT_VERSION}`] = { piFactory: FACTORY_VERSION, sha256: packHash(dest) };
  writeFileSync(join(root, TESTED), JSON.stringify(rec, null, 1) + "\n");
  s.step = "pinned"; save(root, s);
  return "";
}

/** What the window shows of a run of adapt (#50), or null when there is none. */
export function adaptView(root: string) {
  const s = readAdapt(root); if (!s) return null;
  const text = existsSync(join(root, MAPPING)) ? readFileSync(join(root, MAPPING), "utf8") : "";
  return { ...s, ref: `${s.id}@${ADAPT_VERSION}`, covered: section(text, "Covered"), notCovered: section(text, "Not covered"), refused: refusedItems(text) };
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
