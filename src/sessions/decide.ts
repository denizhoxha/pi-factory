/**
 * Decisions the harness asks a model for: a choice among fixed options, with a confidence and reasons.
 * The human always confirms. Today the answer comes from a pi agent that replies with JSON (parsed here).
 * A decision model that returns a probability per option (for example one served at /v1/systemone) can
 * replace it behind the same shape: { choice, confidence, reasons }.
 */
export type Decision = { path: string; confidence: number; reasons: { label: string; text: string }[]; files: string[]; forced?: string; /** What kind of request it is (#242), when the answer says so. */ kind?: string };

/** What `forced` says when the answer could not be read. */
export const NO_ANSWER = "no answer";
/** The last JSON object in the text. A model that does not answer in the asked form gets the careful default. */
export function parseDecision(text: string, options: string[], careful: string, minConfidence = 60): Decision {
  let d: any = null;
  const ends = [...text.matchAll(/\}/g)].map((m) => m.index!).reverse();
  outer: for (const e of ends) for (let s = text.lastIndexOf("{", e); s >= 0; s = text.lastIndexOf("{", s - 1)) {
    try { const o = JSON.parse(text.slice(s, e + 1)); if (o && typeof o.path === "string") { d = o; break outer; } } catch { /* not this span */ }
    if (s === 0) break;
  }
  if (!d || !options.includes(d.path)) return { path: careful, confidence: 0, reasons: [{ label: "No clear answer", text: "The model did not give a usable answer, so the careful path is suggested." }], files: [], forced: NO_ANSWER };
  const out: Decision = { path: d.path, confidence: Math.max(0, Math.min(100, Math.round(Number(d.confidence) || 0))),
    reasons: (Array.isArray(d.reasons) ? d.reasons : []).slice(0, 4).map((r: any) => ({ label: String(r?.label || "").slice(0, 40), text: String(r?.text || r || "").slice(0, 200) })),
    files: (Array.isArray(d.files) ? d.files : []).slice(0, 8).map(String), ...(typeof d.kind === "string" ? { kind: d.kind.slice(0, 20) } : {}) };
  // Not sure enough to skip planning steps: take the careful path, and say so.
  if (out.path !== careful && out.path !== "talk" && out.confidence < minConfidence) { out.forced = `it suggested ${out.path}, but was only ${out.confidence}% sure`; out.path = careful; }
  return out;
}

/** The kinds of request triage tells apart (#242). */
export const KINDS = ["defect", "change", "product"] as const;
/** A path besides the full one, as its flow says who may enter it (#269): `entry` of flows/<id>/flow.json. */
export type PathEntry = { id: string; kinds?: string[]; requires?: string[] };
/** What a folder is: how many product files it holds, and whether it is a project with tests of its own (not a product the factory built). */
export type Folder = { files: number; existing: boolean };
/** What a path can require of the folder, each a test by code, with the words for a folder that is not that. */
const NEEDS: Record<string, { ok: (here: Folder) => boolean; why: string }> = {
  "product-files": { ok: (here) => here.files > 0, why: "there is no product here yet" },
  "own-tests": { ok: (here) => here.existing, why: "this is not a project with tests of its own" },
  "factory-built": { ok: (here) => !here.existing, why: "this project has tests of its own, and the factory did not build it" },
};
export const REQUIRES = Object.keys(NEEDS);
/** The first thing a path requires that this folder is not, in words; "" when the path can be taken here. */
export const unmet = (requires: string[] = [], here: Folder): string => { const r = requires.find((x) => NEEDS[x] && !NEEDS[x].ok(here)); return r ? NEEDS[r].why : ""; };
/**
 * The path for a triage that gave no answer (#286), with `why` it gave none: the model's server failed, the session was
 * cut off, or what it wrote is not the asked form. None of these says the task is large, so the smallest path this folder
 * allows is taken: a task that is more leaves it for a larger one by itself (#278). The full path where no other can run.
 */
export function unanswered(why: string, here: Folder, paths: PathEntry[]): Decision {
  const p = paths.find((x) => !unmet(x.requires, here));
  return { path: p?.id || "full", confidence: 0, files: [], forced: `${NO_ANSWER}: ${why}`,   // no kind: nobody read the request
    reasons: [{ label: "No answer", text: p ? `Triage gave no answer (${why}), so the smallest path that can run here is taken. A task that is more than it takes leaves it for a larger path.` : `Triage gave no answer (${why}), and only the full path can run here.` }] };
}
/**
 * Whether a path with these limits takes a task that left a smaller one for this reason (#278). More files or more tests
 * than the smaller path takes go to a path whose own limit is at least that many (a path without the limit takes any). A
 * dependency, an open decision and a file outside the design need a person and the contract: only the full path, which
 * has no limits, takes them. A build that stayed red goes one path up.
 */
export function takes(limits: { files?: number; assertTests?: number } = {}, reason: { kind: string; count?: number }): boolean {
  if (reason.kind === "files") return (limits.files ?? Infinity) >= (reason.count ?? 0);
  if (reason.kind === "assert-tests") return (limits.assertTests ?? Infinity) >= (reason.count ?? 0);
  return reason.kind === "red";
}
/**
 * The path a triage answer leads to in this folder (#242). The model names the kind and a path; what a path needs is
 * checked here, by code, from what the path's flow requires (#269). A path that cannot be taken here gives way to another
 * that takes this kind of request and can, else to the full path. `unattended`: nobody can be talked to. Sets `forced` to
 * the reason when the path is not the one the model named.
 */
export function routed(d: Decision, here: Folder & { unattended?: boolean }, paths: PathEntry[]): Decision {
  const named = paths.find((p) => p.id === d.path);
  const out = { ...d, kind: (KINDS as readonly string[]).includes(d.kind || "") ? d.kind : named?.kinds?.[0] || (d.path === "full" && !here.files ? "product" : "change") };
  const to = (path: string, why: string): Decision => ({ ...out, path, forced: why });
  if (out.path === "talk" && here.unattended) return to("full", "it found the request too vague to plan, and nobody is here to talk to");
  const no = named ? unmet(named.requires, here) : "";
  if (!no) return out;
  const other = paths.find((p) => p !== named && p.kinds?.includes(out.kind!) && !unmet(p.requires, here));
  return to(other?.id || "full", `it suggested ${named!.id}, but ${no}${other ? `; here the ${other.id} path takes a ${out.kind}` : ""}`);
}
