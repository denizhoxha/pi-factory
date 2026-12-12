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
