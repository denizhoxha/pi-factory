/**
 * Decisions the harness asks a model for: a choice among fixed options, with a confidence and reasons.
 * The human always confirms. Today the answer comes from a pi agent that replies with JSON (parsed here).
 * A decision model that returns a probability per option (for example one served at /v1/systemone) can
 * replace it behind the same shape: { choice, confidence, reasons }.
 */
export type Decision = { path: string; confidence: number; reasons: { label: string; text: string }[]; files: string[]; forced?: string };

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
    files: (Array.isArray(d.files) ? d.files : []).slice(0, 8).map(String) };
  // Not sure enough to skip planning steps: take the careful path, and say so.
  if (out.path !== careful && out.path !== "talk" && out.confidence < minConfidence) { out.forced = `it suggested ${out.path}, but was only ${out.confidence}% sure`; out.path = careful; }
  return out;
}
