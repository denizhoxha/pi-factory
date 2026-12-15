/**
 * The guards of pi's own session while a planning stage is open (#273).
 *
 * A session the factory starts is stopped when it thinks in a loop or uses up its turns. The session that plans had no
 * such guard: it ran the same two commands 2,400 times in a discovery, and thought for 100,000 characters in one turn of a
 * fix note. Three guards, all by code:
 *   - the same tool call that gave the same result `repeats` times, with nothing written in between, is refused: one more
 *     run can show nothing new;
 *   - a turn's thinking is held to the limits of thinking.ts, like a worker's;
 *   - a stage has a budget of turns and output tokens. When it is used up the turn is interrupted and the budget starts
 *     again; what happens then is the caller's (a person is told, autopilot tells the session to finish and gives up the
 *     third time).
 */
import { createHash } from "node:crypto";
import { type ThinkLimits, thinkWatch } from "./thinking.ts";

export type PlanningLimits = { turns: number; tokens: number; repeats: number };
export const PLANNING_DEFAULTS: PlanningLimits = { turns: 150, tokens: 120_000, repeats: 3 };
/** The limits from factory/settings.json ("planning"); false turns the guards off. A value that is not a positive number keeps its default. */
export function planningLimits(setting: unknown): PlanningLimits | null {
  if (setting === false) return null;
  const s = (setting && typeof setting === "object" ? setting : {}) as Record<string, unknown>;
  const num = (k: keyof PlanningLimits) => (typeof s[k] === "number" && (s[k] as number) > 0 ? (s[k] as number) : PLANNING_DEFAULTS[k]);
  return { turns: num("turns"), tokens: num("tokens"), repeats: num("repeats") };
}
/** A short name for a call or a result (never undefined: a call is a pair, a result is what the tool gave back). */
const hash = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
const k = (n: number) => (n >= 2000 ? `${Math.round(n / 1000)}k` : String(n));

/** Follows pi's own session through one planning stage at a time. Every method that judges gives back why, or "". */
export function mainWatch(limits: PlanningLimits, think: ThinkLimits) {
  let stage = ""; let turns = 0; let tokens = 0;
  const same = new Map<string, { result: string; times: number }>();
  const thought = thinkWatch(think);
  const fresh = () => { turns = 0; tokens = 0; same.clear(); thought.reset(); };
  return {
    /** The stage that is open now: a new one starts everything again. */
    stage(id: string) { if (id !== stage) { stage = id; fresh(); } },
    /** Before a tool call: refused when this very call gave the same result `repeats` times already. */
    call(toolName: string, input: unknown): string {
      const seen = same.get(hash([toolName, input]));
      return seen && seen.times >= limits.repeats ? `You made this same call ${seen.times} times in this stage and got the same result every time; nothing was written in between, so one more run shows nothing new. Work with what it returned: write what the stage asks for, or look somewhere else.` : "";
    },
    /** After a tool call: its result is counted, and a call that wrote something makes every result new again. */
    result(toolName: string, input: unknown, result: unknown, wrote: boolean) {
      if (wrote) return same.clear();
      const key = hash([toolName, input]); const r = hash(result); const seen = same.get(key);
      same.set(key, seen && seen.result === r ? { result: r, times: seen.times + 1 } : { result: r, times: 1 });
    },
    /** A piece of the turn's thinking. */
    thinking: (delta: string): string => thought.add(delta),
    /** A message of the session ended: the next one thinks anew. */
    message() { thought.reset(); },
    /** A turn ended. When the stage's budget is used up it says so, and the budget starts again. */
    turn(tokensOut: number): string {
      turns++; tokens += tokensOut;
      const why = turns >= limits.turns ? `${turns} turns (the limit of a planning stage is ${limits.turns})` : tokens >= limits.tokens ? `${k(tokens)} output tokens (the limit of a planning stage is ${k(limits.tokens)})` : "";
      if (why) { turns = 0; tokens = 0; }
      return why;
    },
  };
}
/** What pi's session is told after an interruption, on autopilot: the stage has an end, and the way to it is short. */
export const FINISH_STAGE = "Your last turn was interrupted by the harness. Do not start over and do not look further: write what this stage asks for with what you know now, then stop. The harness checks it.";
