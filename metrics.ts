/** Session metrics: where tokens, time and context went, and what code could take over. Pure: reads session entries, calls no model. */

type Entry = { type: string; timestamp?: string; message?: any; [k: string]: any };
const tok = (s: string) => Math.ceil((s || "").length / 4);
const textOf = (content: any): string =>
  typeof content === "string" ? content : (content || []).map((c: any) => c.text || c.thinking || "").join("\n");

/** Group bash commands so repeats show up: `cd x && node -e "…"` → `node -e`, `node tools/a.mjs b` → `node tools/a.mjs`. */
export function family(cmd: string): string {
  let c = cmd.trim().replace(/^(cd\s+\S+\s*(&&|;)\s*)+/, "").replace(/^(timeout\s+\d+\s+|time\s+)/, "");
  const w = c.split(/\s+/);
  if (!w[0]) return "(empty)";
  if (["node", "python3", "python", "git", "npm", "npx", "bash", "sh"].includes(w[0]) && w[1]) {
    if (w[1].startsWith("-")) return `${w[0]} ${w[1].replace(/^(--input-type=\S+)$/, "-e")}`;
    return `${w[0]} ${w[1].replace(/['"]/g, "").split("/").slice(0, 2).join("/")}`;
  }
  return w[0];
}

/**
 * Which model wrote an assistant turn (#105): pi records the provider and the model on the message. A log without them
 * falls back to what the session's record says (`__model`), and to "unknown" when nothing names one.
 */
export const modelOf = (e: Entry): string =>
  (e.message?.model ? `${e.message.provider ? `${e.message.provider}/` : ""}${e.message.model}` : e.__model) || "unknown";

/**
 * A session's log with its figures and without its content (#117): who spoke when, the tokens, cost and model of each
 * turn, and which tool ran how long. No prompt, no answer, no tool call and no tool result is kept, so nothing that was
 * written in the session can be read back from it. analyze() counts the same turns, tokens, cost, time and models from it.
 */
export function figuresOnly(entries: Entry[]): Entry[] {
  return entries.map((e) => {
    const at = e.timestamp ? { timestamp: e.timestamp } : {}; const m = e.message;
    if (e.type !== "message" || !m) return { type: e.type, ...at };
    const keep: Record<string, unknown> = { role: m.role, content: m.role === "assistant" ? [] : "" };
    for (const k of ["usage", "model", "provider", "stopReason", "toolName", "isError", "durationMs"]) if (m[k] !== undefined) keep[k] = m[k];
    return { type: "message", ...at, message: keep };
  });
}

/** One model's share of the totals. `modelMs` and `timedOutput` are the two sums of its speed (#192). */
const newModel = (name: string) => ({ model: name, sessions: 0, turns: 0, input: 0, output: 0, cost: 0, wallMs: 0, failed: 0, modelMs: 0, timedOutput: 0 });

/**
 * Output tokens per second of model time (#192): the output of the replies that say how long they took and whose output was
 * reported, over that time. The time of a reply includes the wait for its first token. null when no reply was timed.
 */
export const tokensPerSecond = (timedOutput: number, modelMs: number): number | null => (modelMs > 0 ? timedOutput / (modelMs / 1000) : null);

export type Signal = { level: "high" | "medium" | "low"; title: string; evidence: string; suggest: string };

export function analyze(entries: Entry[], events: any[] = [], contextPct = 0) {
  const msgs = entries.filter((e) => e.type === "message" && e.message);
  const assistants = msgs.filter((e) => e.message.role === "assistant");
  const T = { turns: assistants.length, input: 0, output: 0, reasoning: 0, cacheRead: 0, cost: 0, costFromProvider: 0, modelMs: 0, timedOutput: 0, toolMs: 0, humanMs: 0, wallMs: 0,
    compactions: entries.filter((e) => e.type === "compaction").length, contextPct, toolCalls: 0, toolErrors: 0, resultTokens: 0, carried: 0 };
  const tools = new Map<string, { name: string; calls: number; errors: number; ms: number; resultTokens: number; carried: number }>();
  const fams = new Map<string, { family: string; calls: number; resultTokens: number; carried: number; inline: number; example: string }>();
  const reads = new Map<string, { path: string; count: number; tokens: number }>();
  const big: { what: string; tokens: number; carried: number }[] = [];
  const errors = new Map<string, number>();
  const calls = new Map<string, { name: string; args: any }>();
  const phases: { name: string; turns: number; input: number; output: number; toolMs: number; start: number; end: number; models: string[] }[] = [];
  let phase: (typeof phases)[number] | null = null; let turnNo = 0;
  const ts = (e: Entry) => Date.parse(e.timestamp || "") || 0;
  const open = (name: string, e: Entry) => { phase = { name, turns: 0, input: 0, output: 0, toolMs: 0, start: ts(e), end: ts(e), models: [] }; phases.push(phase); };
  // Per model: its turns and tokens, and its time. The time between two entries of a session belongs to the model that is
  // at work in it; what comes before a session's first turn belongs to the model of that turn.
  // `failed`: model calls the provider answered with an error (#119), from the log's `model-error` events.
  const models = new Map<string, ReturnType<typeof newModel>>();
  const walk = new Map<any, { model: string; last: number; waiting: number; seen: string[] }>();

  // Entries may come from several sessions (main sessions, workers, reviewers): `__s` names the session, `__label` its phase.
  // Context is re-sent within one session only, so "turns left" is counted per session.
  const perS = new Map<any, number>(); for (const e of assistants) perS.set(e.__s || 0, (perS.get(e.__s || 0) || 0) + 1);
  const spanS = new Map<any, [number, number]>(); let curS: any = Symbol("none");
  for (const e of msgs) {
    const m = e.message; const text = textOf(m.content);
    const sk = e.__s || 0;
    if (sk !== curS) { curS = sk; phase = null; turnNo = 0; if (e.__label) open(String(e.__label), e); }
    const sp = spanS.get(sk); if (!sp) spanS.set(sk, [ts(e), ts(e)]); else sp[1] = ts(e);
    const w = walk.get(sk) || { model: "", last: ts(e), waiting: 0, seen: [] }; walk.set(sk, w);
    const gap = Math.max(0, ts(e) - w.last); w.last = ts(e);
    if (m.role !== "assistant") { if (w.model) models.get(w.model)!.wallMs += gap; else w.waiting += gap; }
    if (m.role === "user") {
      const st = text.match(/^# Planning stage (\d) of \d: ([^\n]+)/); const ms = text.match(/Milestone (\S+) of \d+:/) || text.match(/^Before any code for milestone (\S+)/);
      if (st) open(`Planning: ${st[2]}`, e); else if (ms) open(`Build: ${ms[1]}`, e); else if (!phase) open("Chat", e);
    }
    if (!phase) open("Start", e);
    phase!.end = ts(e);
    if (m.role === "assistant") {
      turnNo++; const u = m.usage || {};
      T.input += u.input || 0; T.output += u.output || 0; T.reasoning += u.reasoning || 0; T.cacheRead += u.cacheRead || 0; T.cost += u.cost?.total || 0;
      if (u.cost?.totalFromProvider) T.costFromProvider += u.cost.total || 0;
      // Speed (#192): a reply counts, in both sums, when it says how long it took and its output was reported. A reply that was
      // cut off (a stop, the thinking guard) has its time and no output on record: counting it would make the model look slow.
      const replyMs = m.durationMs > 0 && u.output > 0 ? m.durationMs : 0; if (replyMs) { T.modelMs += replyMs; T.timedOutput += u.output || 0; }
      phase!.turns++; phase!.input += (u.input || 0) + (u.cacheRead || 0); phase!.output += u.output || 0;
      const name = modelOf(e); const x = models.get(name) || newModel(name); models.set(name, x);
      if (!w.seen.includes(name)) { w.seen.push(name); x.sessions++; }
      if (!phase!.models.includes(name)) phase!.models.push(name);
      x.turns++; x.input += (u.input || 0) + (u.cacheRead || 0); x.output += u.output || 0; x.cost += u.cost?.total || 0; if (replyMs) { x.modelMs += replyMs; x.timedOutput += u.output || 0; } x.wallMs += gap + w.waiting; w.waiting = 0; w.model = name;
      for (const c of m.content || []) if (c.type === "toolCall") {
        let args: any = c.arguments; if (typeof args === "string") { try { args = JSON.parse(args.replace(/'/g, '"')); } catch { args = { raw: args }; } }
        calls.set(c.id, { name: c.name, args: args || {} });
      }
    }
    if (m.role === "toolResult") {
      const call = calls.get(m.toolCallId) || { name: m.toolName || "?", args: {} }; const name = m.toolName || call.name;
      const rt = tok(text); const left = Math.max(0, (perS.get(sk) || 0) - turnNo); const carried = rt * left; const ms = m.durationMs || 0;
      T.toolCalls++; T.resultTokens += rt; T.carried += carried; if (m.isError) T.toolErrors++;
      if (name === "ask_human") T.humanMs += ms; else { T.toolMs += ms; phase!.toolMs += ms; }
      const t = tools.get(name) || { name, calls: 0, errors: 0, ms: 0, resultTokens: 0, carried: 0 };
      t.calls++; t.ms += ms; t.resultTokens += rt; t.carried += carried; if (m.isError) t.errors++; tools.set(name, t);
      const what = name === "bash" ? String(call.args.command || call.args.raw || "").split("\n")[0].slice(0, 110) : name === "read" ? String(call.args.path || "") : name;
      if (name === "bash") {
        const cmd = String(call.args.command || call.args.raw || ""); const f = family(cmd);
        const x = fams.get(f) || { family: f, calls: 0, resultTokens: 0, carried: 0, inline: 0, example: what };
        x.calls++; x.resultTokens += rt; x.carried += carried; if (/\s-e\s/.test(cmd) && cmd.length > 300) x.inline++; fams.set(f, x);
      }
      if (name === "read" && call.args.path) { const r = reads.get(call.args.path) || { path: call.args.path, count: 0, tokens: 0 }; r.count++; r.tokens += rt; reads.set(call.args.path, r); }
      if (rt >= 1500) big.push({ what: `${name}: ${what}`, tokens: rt, carried });
      if (m.isError) { const k = `${name}: ${text.split("\n").find((l) => l.trim())?.slice(0, 90) || "error"}`; errors.set(k, (errors.get(k) || 0) + 1); }
    }
  }
  for (const [a, b] of spanS.values()) T.wallMs += Math.max(0, b - a);
  for (const e of events) if (e.event === "model-error") { const name = e.model || "unknown"; const x = models.get(name) || newModel(name); models.set(name, x); x.failed++; }
  const by = <X>(m: Map<string, X>, key: (x: X) => number) => [...m.values()].sort((a, b) => key(b) - key(a));
  const toolList = by(tools, (x) => x.carried + x.resultTokens); const famList = by(fams, (x) => x.calls * 1000 + x.resultTokens);
  const readList = by(reads, (x) => x.count * 1000 + x.tokens).filter((r) => r.count > 1);
  const ev = (name: string) => events.filter((e) => e.event === name).length;
  const H = { blocked: ev("blocked") + ev("regulated"), lint: ev("lint"), budget: ev("budget"), caps: ev("cap"), reworks: ev("rework"),
    redGates: events.filter((e) => e.event === "gate" && e.by === "harness" && !e.pass).length, workers: ev("worker"), modelErrors: ev("model-error") };

  // ---- signals: evidence that points at something code could do instead of the model
  const S: Signal[] = []; const k = (n: number) => (n >= 999950 ? `${(n / 1e6).toFixed(n >= 9995000 ? 1 : 2)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
  for (const f of famList) {
    if (f.inline >= 2) S.push({ level: "high", title: `Long inline scripts: ${f.family} ×${f.inline}`, evidence: `${f.inline} scripts over 300 characters were written and run inline, e.g. \`${f.example}\``, suggest: "Turn the recurring ones into named project commands (plan.json `commands`), and add a rule that denies long inline scripts." });
    else if (f.calls >= 4 && !/^(ls|cat|cd|pwd|echo)$/.test(f.family)) S.push({ level: f.calls >= 8 ? "high" : "medium", title: `Repeated command: ${f.family} ×${f.calls}`, evidence: `Run ${f.calls} times, ${k(f.resultTokens)} tokens of output. Example: \`${f.example}\``, suggest: "Make it a named project command with short, fixed output, so each call costs a few tokens." });
  }
  for (const r of readList.slice(0, 5)) if (r.count >= 3) S.push({ level: "medium", title: `Same file read ${r.count} times: ${r.path}`, evidence: `${k(r.tokens)} tokens read in total.`, suggest: "Put the facts the model keeps looking up into AGENTS.md or the contract, or add a command that prints just the needed part." });
  for (const b of big.sort((a, b) => b.carried - a.carried).slice(0, 4)) S.push({ level: b.carried > 40000 ? "high" : "medium", title: `Large tool output: ${k(b.tokens)} tokens`, evidence: `${b.what}. It stayed in the context for later turns: about ${k(b.carried)} tokens re-sent.`, suggest: "Give the model a command that prints a summary (counts, first failure) instead of the full output." });
  for (const [e, n] of errors) if (n >= 2) S.push({ level: "medium", title: `Same failure ${n} times`, evidence: e, suggest: "A lint rule or a command rule with a clear reason would stop this at the first try." });
  if (T.compactions >= 1) S.push({ level: T.compactions >= 3 ? "high" : "medium", title: `Context compacted ${T.compactions} time${T.compactions > 1 ? "s" : ""}`, evidence: "Earlier work was summarized to fit, so the model may have lost details.", suggest: "Split the work: more milestones or steps, so each runs in a fresh context." });
  if (contextPct >= 60) S.push({ level: contextPct >= 80 ? "high" : "medium", title: `Context is ${Math.round(contextPct)}% full`, evidence: "Every further turn re-sends all of it.", suggest: "Finish the stage and continue in a fresh session, or move the next work to workers." });
  if (T.turns && T.reasoning / Math.max(1, T.output) > 0.7 && T.output > 20000) S.push({ level: "medium", title: `${Math.round((100 * T.reasoning) / T.output)}% of output tokens were reasoning`, evidence: `${k(T.reasoning)} of ${k(T.output)} output tokens.`, suggest: "Pin the open choice in the contract or ask for an approach note first, so the model does not deliberate it every turn." });
  if (H.redGates >= 3) S.push({ level: "medium", title: `${H.redGates} red gate attempts`, evidence: "The model stopped several times with the gate still failing.", suggest: "Give steps their own `check`, and add lint rules for the mistakes the gate output shows." });
  if (H.blocked >= 3) S.push({ level: "low", title: `${H.blocked} blocked commands`, evidence: "The model kept trying things the harness refuses.", suggest: "Say in AGENTS.md what to use instead, or loosen the rule if it blocks honest work." });
  if (H.budget) S.push({ level: "medium", title: `${H.budget} budget overrun${H.budget > 1 ? "s" : ""}`, evidence: "A milestone used up its time or token budget.", suggest: "Split that milestone, or mark it as needing an approved approach." });
  const order = { high: 0, medium: 1, low: 2 }; S.sort((a, b) => order[a.level] - order[b.level]);

  const merged = new Map<string, { name: string; turns: number; input: number; output: number; toolMs: number; wallMs: number; models: string[] }>();
  for (const p of phases) { const x = merged.get(p.name) || { name: p.name, turns: 0, input: 0, output: 0, toolMs: 0, wallMs: 0, models: [] };
    for (const n of p.models) if (!x.models.includes(n)) x.models.push(n);
    x.turns += p.turns; x.input += p.input; x.output += p.output; x.toolMs += p.toolMs; x.wallMs += p.end - p.start; merged.set(p.name, x); }
  return { totals: T, harness: H, phases: [...merged.values()], models: by(models, (x) => x.output),
    tools: toolList, commands: famList.slice(0, 12), reads: readList.slice(0, 8), big: big.slice(0, 6), signals: S };
}

/** The signals as plain text, for the model: evidence first, no interpretation beyond what code measured. */
export function signalsText(a: ReturnType<typeof analyze>): string {
  const T = a.totals; const k = (n: number) => (n >= 999950 ? `${(n / 1e6).toFixed(n >= 9995000 ? 1 : 2)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
  return [`Session so far: ${T.turns} turns, ${k(T.output)} output tokens (${k(T.reasoning)} reasoning), ${k(T.input + T.cacheRead)} tokens of context sent, ${T.toolCalls} tool calls (${T.toolErrors} failed), ${T.compactions} compactions.`,
    `Models that did the work: ${a.models.map((m) => `${m.model} (${m.turns} turns, ${k(m.output)} output tokens)`).join(", ") || "none recorded"}.`,
    "", "Signals measured by the harness:", ...(a.signals.length ? a.signals.map((s, i) => `${i + 1}. [${s.level}] ${s.title}\n   Evidence: ${s.evidence}\n   Harness hint: ${s.suggest}`) : ["(none above the thresholds)"]),
    "", "Most used commands:", ...a.commands.slice(0, 8).map((c) => `- ${c.family} ×${c.calls}, ${k(c.resultTokens)} output tokens${c.inline ? `, ${c.inline} long inline scripts` : ""}. e.g. ${c.example}`)].join("\n");
}
