/**
 * Decisions the harness asks a model for: a choice among fixed options, with a confidence and reasons.
 * The human always confirms. Today the answer comes from a pi agent that replies with JSON (parsed here).
 * A decision model that returns a probability per option (for example one served at /v1/systemone) can
 * replace it behind the same shape: { choice, confidence, reasons }.
 */
export type Decision = { path: string; confidence: number; reasons: { label: string; text: string }[]; files: string[]; forced?: string; /** What kind of request it is (#242), when the answer says so. */ kind?: string };

/** The last JSON object in the text. A model that does not answer in the asked form gets the careful default. */
export function parseDecision(text: string, options: string[], careful: string, minConfidence = 60): Decision {
  let d: any = null;
  const ends = [...text.matchAll(/\}/g)].map((m) => m.index!).reverse();
  outer: for (const e of ends) for (let s = text.lastIndexOf("{", e); s >= 0; s = text.lastIndexOf("{", s - 1)) {
    try { const o = JSON.parse(text.slice(s, e + 1)); if (o && typeof o.path === "string") { d = o; break outer; } } catch { /* not this span */ }
    if (s === 0) break;
  }
  if (!d || !options.includes(d.path)) return { path: careful, confidence: 0, reasons: [{ label: "No clear answer", text: "The model did not give a usable answer, so the careful path is suggested." }], files: [], forced: "no answer" };
  const out: Decision = { path: d.path, confidence: Math.max(0, Math.min(100, Math.round(Number(d.confidence) || 0))),
    reasons: (Array.isArray(d.reasons) ? d.reasons : []).slice(0, 4).map((r: any) => ({ label: String(r?.label || "").slice(0, 40), text: String(r?.text || r || "").slice(0, 200) })),
    files: (Array.isArray(d.files) ? d.files : []).slice(0, 8).map(String), ...(typeof d.kind === "string" ? { kind: d.kind.slice(0, 20) } : {}) };
  // Not sure enough to skip planning steps: take the careful path, and say so.
  if (out.path !== careful && out.path !== "talk" && out.confidence < minConfidence) { out.forced = `it suggested ${out.path}, but was only ${out.confidence}% sure`; out.path = careful; }
  return out;
}

/** The kinds of request triage tells apart (#242). */
export const KINDS = ["defect", "change", "product"] as const;
/**
 * The path a triage answer leads to in this folder (#242). The model names the kind and a path; what a path needs is
 * checked here, by code: the fix path needs an existing project with tests of its own, the light path a product whose
 * tests the factory wrote (its test is a plain Node file in factory/acceptance/), and either needs code to be here.
 * `unattended`: nobody can be talked to. Sets `forced` to the reason when the path is not the one the model named.
 */
export function routed(d: Decision, here: { files: number; existing: boolean; unattended?: boolean }): Decision {
  const out = { ...d, kind: (KINDS as readonly string[]).includes(d.kind || "") ? d.kind : d.path === "fix" ? "defect" : d.path === "full" && !here.files ? "product" : "change" };
  const to = (path: string, why: string): Decision => ({ ...out, path, forced: why });
  if ((out.path === "fix" || out.path === "light") && !here.files) return to("full", `it suggested ${out.path}, but there is no product here yet`);
  if (out.path === "talk" && here.unattended) return to("full", "it found the request too vague to plan, and nobody is here to talk to");
  if (out.path === "light" && out.kind === "defect" && here.existing) return to("fix", "a defect in a project with tests of its own takes the fix path");
  if (out.path === "light" && here.existing) return to("full", "the light path writes its test as a plain Node file in factory/acceptance/, and this project has tests of its own");
  if (out.path === "fix" && !here.existing) return to("light", "the fix path is for a project with tests of its own; in a product the factory built, the light path fixes a defect");
  return out;
}
