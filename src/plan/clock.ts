/**
 * Time limits that hold whatever a model does (#216). Nothing the factory starts may go on for hours unnoticed:
 *
 * - A run has a time cap (`cap.runMinutes` in the plan, 120 by default, 0 turns it off). It is measured from the press of
 *   Run by a clock, not at the end of a turn, so a model call that never returns is stopped too.
 * - The main session is watched while its turn goes on: when nothing came from it for `stall.mainMinutes`
 *   (factory/settings.json, 15 by default, false turns it off), its turn is interrupted.
 * - A command the harness runs (a gate, the baseline, a check) that outlives its limit says so in its output.
 * - While such a command runs, the log says so once a minute (`withBeat`, #233): a suite that takes ten minutes is
 *   work, and whoever watches the log for a hang can tell the two apart.
 * - While a session the factory started is at work, the log says so once a minute too (`sessionBeat`, #264).
 *
 * Every such stop says why in words a person can act on, and where the time went (`whereTimeWent`), so nobody has to
 * read the log to find out. This module is pure: the clock, the timer and the stop are the caller's.
 */
export const RUN_MINUTES = 120;
export const MAIN_STALL_MINUTES = 15;

/** The plan's time cap for one run, in minutes: its own number, else the default. 0 means no cap. */
export function runMinutes(plan: { cap?: { runMinutes?: unknown } } | null | undefined): number {
  const v = plan?.cap?.runMinutes;
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : RUN_MINUTES;
}
/** Faults of `cap.runMinutes` for the plan check. */
export function runMinutesFaults(plan: { cap?: { runMinutes?: unknown } } | null | undefined): string[] {
  const v = plan?.cap?.runMinutes;
  if (v === undefined) return [];
  return typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1440 ? [] : ['plan.json "cap.runMinutes" must be a number of minutes from 0 (no time cap) to 1440'];
}
/** Whether a limit of `minutes` (0 = none) that started at `start` is reached at `now`. */
export const timeUp = (start: number, now: number, minutes: number): boolean => minutes > 0 && start > 0 && now - start >= minutes * 60_000;

/** `"stall"` in factory/settings.json: `false` (off), or `{ "mainMinutes": n }`. Bad values fall back to the default, with the fault named. */
export function stallLimits(raw: unknown): { mainMinutes: number; faults: string[] } {
  if (raw === false) return { mainMinutes: 0, faults: [] };
  if (raw === undefined || raw === true) return { mainMinutes: MAIN_STALL_MINUTES, faults: [] };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { mainMinutes: MAIN_STALL_MINUTES, faults: ['"stall" must be false or an object with "mainMinutes"'] };
  const faults: string[] = []; let mainMinutes = MAIN_STALL_MINUTES;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (k !== "mainMinutes") { faults.push(`stall.${k} is not a setting (use mainMinutes)`); continue; }
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) { faults.push("stall.mainMinutes must be a number of 0 or more"); continue; }
    mainMinutes = v;
  }
  return { mainMinutes, faults };
}

/** A length of time as a person reads it: seconds under a minute, one decimal under ten minutes. */
const span = (ms: number) => { const m = ms / 60_000; return m < 1 ? `${Math.round(ms / 1000)} s` : `${m >= 10 ? Math.round(m) : Math.round(m * 10) / 10} min`; };
export type Spent = { label?: string; role?: string; started: number; ended?: number; verdict?: string };
/**
 * Where the time of a run went, for the stop's text: the sessions that took longest since `since`, each with how it ended,
 * then the share nobody's session accounts for (gates, checks, waiting for a slot). Counted from the session records.
 */
export function whereTimeWent(recs: Spent[], since: number, now: number, top = 4): string {
  const mine = recs.filter((r) => r.started >= since).map((r) => ({ r, ms: Math.max(0, (r.ended || now) - r.started) })).sort((a, b) => b.ms - a.ms);
  if (!mine.length) return "no session was started in that time, so it went into gates and checks";
  const name = (r: Spent) => (r.label && r.role && !r.label.includes(r.role) ? `${r.role} ${r.label}` : r.label || r.role || "session");
  const lines = mine.slice(0, top).map(({ r, ms }) => `${name(r)} ${span(ms)} (${r.ended ? r.verdict || "ended" : "still working"})`);
  const rest = mine.length - lines.length;
  return `${lines.join("; ")}${rest > 0 ? `; ${rest} more session${rest === 1 ? "" : "s"}` : ""}`;
}
/** The text of the stop at the time cap. */
export function timeCapText(minutes: number, where: string): string {
  return `the run worked for ${span(minutes * 60_000)}, its time cap, so it needs the human. Where the time went: ${where}. Run goes on for another ${span(minutes * 60_000)}; /factory limits runMinutes=<n> changes the cap`;
}
/** What is said when the main session went silent in the middle of its turn. */
export function mainStallText(quietMs: number, last: string, stage: string): string {
  return `pi's own session gave no sign of life for ${span(quietMs)}${stage ? ` (${stage})` : ""}, so its turn was interrupted. The last thing it did: ${last || "nothing yet"}. Nothing was lost: say "go on" in Chat, or check the model server first`;
}
/** A harness command's result when it outlived its limit: what the output says instead of a bare exit code. */
export function lateNote(what: string, limitMs: number): string {
  return `${what} did not finish within ${span(limitMs)} and was stopped at that limit. A command that waits for input, a server that never exits, or a test that hangs does this`;
}
/** Whether a finished command hit its limit: the runner says it was killed, or the clock does. */
export const wasLate = (r: { killed?: boolean }, startedAt: number, now: number, limitMs: number): boolean => !!r.killed || now - startedAt >= limitMs;

/** A harness command at or above this limit says in the log when it starts; a shorter one only once it has run for a beat. */
export const ANNOUNCE_MS = 5 * 60_000;
export const BEAT_MS = 60_000;
export type Beat = { log: (event: string, data: Record<string, unknown>) => void; now?: () => number; beatMs?: number; every?: (fn: () => void, ms: number) => () => void };
/**
 * Runs a command of the harness's own with signs of life in the log (#233). A command that may take long (`limitMs` of five
 * minutes or more: a test suite, a gate, the baseline) is logged when it starts (`command`); every command is logged once a
 * minute while it runs (`command-running`), and when it ends if the log knew of it (`command-done`, with exit code and time).
 * A quick command writes nothing. `what` says what the command is for ("the test command of Discovery", "the gate of M2").
 */
export async function withBeat<T>(o: { what: string; cmd: string; limitMs: number }, b: Beat, run: () => Promise<T>): Promise<T> {
  const now = b.now || Date.now; const beatMs = b.beatMs || BEAT_MS;
  /* node:coverage ignore next */ // why: the real timer; tests pass their own `every`
  const every = b.every || ((fn: () => void, ms: number) => { const t = setInterval(fn, ms); (t as any).unref?.(); return () => clearInterval(t); });
  const start = now(); const cmd = o.cmd.slice(0, 200); let known = o.limitMs >= ANNOUNCE_MS;
  if (known) b.log("command", { what: o.what, cmd, limitMs: o.limitMs });
  const stop = every(() => { known = true; b.log("command-running", { what: o.what, cmd, seconds: Math.round((now() - start) / 1000) }); }, beatMs);
  let r: T;
  try { r = await run(); } catch (e) {
    stop();
    if (known) b.log("command-done", { what: o.what, cmd, error: String((e as any)?.message || e).slice(0, 200), ms: now() - start });
    throw e;
  }
  stop();
  if (known) b.log("command-done", { what: o.what, cmd, code: (r as { code?: number } | null)?.code, ms: now() - start });
  return r;
}

/**
 * Signs of life from a session the factory started (#264): the reference of the test check, the quick check, a planner, a
 * worker, a reviewer. Such a session writes nothing to the log while it works, so a watcher of the log took fifteen
 * minutes of work for silence. Once a minute the log gets `session-running` with the role, the seconds and the turns and
 * tokens so far, but only when something came from the session since the last line: a session that went silent writes
 * nothing, and is still found by whoever watches for a hang. Returns what stops the lines.
 */
export function sessionBeat(o: { session: string; role: string; label: string; stage?: string; milestone?: string }, b: Beat,
  state: () => { lastEvent: number; turns: number; tokensIn: number; tokensOut: number }): () => void {
  const now = b.now || Date.now;
  /* node:coverage ignore next */ // why: the real timer; tests pass their own `every`
  const every = b.every || ((fn: () => void, ms: number) => { const t = setInterval(fn, ms); (t as any).unref?.(); return () => clearInterval(t); });
  const start = now(); let seen = start;
  return every(() => {
    const s = state(); if (s.lastEvent <= seen) return;
    seen = now();
    b.log("session-running", { session: o.session, role: o.role, label: o.label, ...(o.stage ? { stage: o.stage } : {}), ...(o.milestone ? { milestone: o.milestone } : {}), seconds: Math.round((seen - start) / 1000), turns: s.turns, tokensIn: s.tokensIn, tokensOut: s.tokensOut });
  }, b.beatMs || BEAT_MS);
}
