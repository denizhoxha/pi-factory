/**
 * When a worker's thinking is a loop and not work (#181).
 *
 * A model that reasons can think long on a hard step (a cube solver) and still be getting somewhere. A loop repeats itself.
 * So a turn is stopped when its thinking passes `loopAfter` characters AND its recent part mostly repeats sentences it already
 * thought, or when it passes `stopAt` whatever it says. Both come from factory/settings.json ("thinking"), the hard limit
 * also from PI_FACTORY_THINK_LIMIT.
 */
export type ThinkLimits = { loopAfter: number; stopAt: number };
export const THINK_DEFAULTS: ThinkLimits = { loopAfter: 60_000, stopAt: 300_000 };
/** How much of the end of the thinking is judged, and how often (in characters added) it is judged again. */
const WINDOW = 20_000, EVERY = 5_000;
/** The share of sentences in the window seen before in the turn at which the thinking counts as repeating itself. */
export const REPEAT_SHARE = 0.5;

/** The limits from the settings and the environment. A value that is not a positive number keeps its default. */
export function thinkLimits(setting: unknown, env: Record<string, string | undefined> = process.env): ThinkLimits {
  const s = (setting && typeof setting === "object" ? setting : {}) as Record<string, unknown>;
  const num = (v: unknown, d: number) => (typeof v === "number" && v > 0 ? v : d);
  const stopAt = num(Number(env.PI_FACTORY_THINK_LIMIT) || s.stopAt, THINK_DEFAULTS.stopAt);
  return { loopAfter: Math.min(num(s.loopAfter, THINK_DEFAULTS.loopAfter), stopAt), stopAt };
}

const sentences = (t: string) => t.toLowerCase().split(/[.!?\n]+/).map((x) => x.replace(/\s+/g, " ").trim()).filter((x) => x.length >= 20);

/** The share of the sentences at the end of `text` that already came earlier in it (0 when there are too few to judge). */
export function repeatShare(text: string): number {
  const cut = Math.max(0, text.length - WINDOW);
  const before = new Set(sentences(text.slice(0, cut))); const recent = sentences(text.slice(cut));
  if (recent.length < 10) return 0;
  const seen = new Set<string>(); let again = 0;
  for (const s of recent) { if (before.has(s) || seen.has(s)) again++; seen.add(s); }
  return again / recent.length;
}

/** Follows one turn's thinking. add() gives back why to stop, or "" to go on; reset() starts a new turn. */
export function thinkWatch(limits: ThinkLimits) {
  let text = ""; let judged = 0;
  const k = (n: number) => (n > 2000 ? `${Math.round(n / 1000)}k` : String(n));
  return {
    get chars() { return text.length; },
    add(delta: string): string {
      text += delta;
      if (text.length > limits.stopAt) return `it thought for ${k(text.length)} characters in one turn without doing anything (the limit is ${k(limits.stopAt)})`;
      if (text.length <= limits.loopAfter || text.length - judged < EVERY) return "";
      judged = text.length;
      const share = repeatShare(text);
      return share >= REPEAT_SHARE ? `it thought for ${k(text.length)} characters in one turn without doing anything, repeating itself (${Math.round(share * 100)}% of its recent sentences came before)` : "";
    },
    reset() { text = ""; judged = 0; },
  };
}

// ---------- How hard a model thinks (#280) ----------
/** The levels pi itself takes (`pi --thinking <level>`). pi lowers a level a model does not have to the nearest one it has. */
export const LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh"] as const;
/** The kinds of agent a level can be set for. A fixer without one of its own takes the worker's. */
export const LEVEL_ROLES = ["worker", "fixer", "reviewer", "checker", "reference", "decider", "planner", "triage"];
export const isLevel = (v: unknown): v is (typeof LEVELS)[number] => (LEVELS as readonly unknown[]).includes(v);

/**
 * The level a session of `role` runs with, or "" for pi's own default. From factory/settings.json:
 * `"thinking": { "level": "low", "levels": { "worker": "high" } }`. PI_FACTORY_THINKING sets one level for every agent of
 * a run and wins over the settings (a run without a window). A value that is not a level counts as not set.
 */
export function levelFor(setting: unknown, role: string, env: Record<string, string | undefined> = process.env): string {
  if (isLevel(env.PI_FACTORY_THINKING)) return env.PI_FACTORY_THINKING;
  const s = (setting && typeof setting === "object" ? setting : {}) as { level?: unknown; levels?: Record<string, unknown> };
  const by = s.levels && typeof s.levels === "object" ? s.levels : {};
  return [by[role], role === "fixer" ? by.worker : undefined, s.level].find(isLevel) || "";
}

/** The settings' "thinking" with a level set for `role` ("" = the default for all agents), or taken away when `level` is "". The loop limits (#181) in it are kept. */
export function withLevel(setting: unknown, role: string, level: string): Record<string, unknown> {
  const s = { ...((setting && typeof setting === "object" ? setting : {}) as Record<string, unknown>) };
  if (!role) { if (level) s.level = level; else delete s.level; return s; }
  const by = { ...((s.levels && typeof s.levels === "object" ? s.levels : {}) as Record<string, unknown>) };
  if (level) by[role] = level; else delete by[role];
  if (Object.keys(by).length) s.levels = by; else delete s.levels;
  return s;
}
