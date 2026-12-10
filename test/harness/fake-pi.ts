/**
 * Fake pi for harness tests: the object index.ts receives from pi (`on`, `registerTool`, `registerCommand`, `exec`,
 * `sendUserMessage`, …) and the context its hooks get. It records what the harness asks of pi and lets a test emit
 * pi's events. Workers are replaced by test/fixtures/fake-pi.mjs, which the harness starts in place of pi.
 */
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REPO } from "../helpers.ts";

// A person's own ~/.pi-factory/config.json (#110) never decides a test: every process that loads the harness reads an empty
// settings folder. A test that needs settings points PI_FACTORY_HOME at its own folder; it is read at each use.
process.env.PI_FACTORY_HOME = mkdtempSync(join(tmpdir(), "pf-home-"));

export const FAKE_WORKER = join(REPO, "test/fixtures/fake-pi.mjs");

/** The harness starts workers as `<node> <process.argv[1]> …`: point argv[1] at the fake worker. */
export function useFakeWorker(rules: any[], dir: string): { log: () => any[] } {
  process.argv[1] = FAKE_WORKER;
  // The script lives outside the project, so nothing the harness guards or commits ever sees it.
  const file = join(mkdtempSync(join(tmpdir(), "pf-fake-")), ".fake-pi.json"); void dir;
  writeFileSync(file, JSON.stringify(rules)); for (const x of [".uses", ".log"]) writeFileSync(file + x, x === ".uses" ? "{}" : "");
  process.env.FAKE_PI_SCRIPT = file;
  return { log: () => readFileSync(file + ".log", "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) };
}

export function run(cmd: string, args: string[], opts: { cwd?: string; timeout?: number } = {}): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((done) => {
    const p = spawn(cmd, args, { cwd: opts.cwd, stdio: ["ignore", "pipe", "pipe"] }); let stdout = "", stderr = "";
    const t = setTimeout(() => p.kill("SIGKILL"), opts.timeout || 60_000);
    p.stdout.on("data", (d) => (stdout += d)); p.stderr.on("data", (d) => (stderr += d));
    p.on("error", (e) => { clearTimeout(t); done({ code: 127, stdout, stderr: String(e.message) }); });
    p.on("close", (code) => { clearTimeout(t); done({ code: code ?? 1, stdout, stderr }); });
  });
}

export type FakePi = ReturnType<typeof fakePi>;
export function fakePi() {
  const handlers = new Map<string, ((e: any, ctx: any) => any)[]>();
  const tools = new Map<string, any>(); const commands = new Map<string, any>();
  const sent: { text: string; opts?: any }[] = []; const messages: any[] = []; const execs: string[] = [];
  let sessionName = "";
  /** MCP servers the harness registered, and the tools (with pi's sourceInfo) that getAllTools reports. */
  const mcp: [string, any][] = []; const allTools: any[] = [];
  const pi = {
    on(name: string, fn: (e: any, ctx: any) => any) { handlers.set(name, [...(handlers.get(name) || []), fn]); },
    registerTool(t: any) { tools.set(t.name, t); },
    registerCommand(name: string, c: any) { commands.set(name, c); },
    registerMcpServer(name: string, config: any) { mcp.push([name, config]); },
    getAllTools: () => allTools,
    async exec(cmd: string, args: string[], opts: any) { execs.push([cmd, ...args].join(" ")); return run(cmd, args, opts); },
    sendUserMessage(text: string, opts?: any) { sent.push({ text, opts }); },
    sendMessage(msg: any, opts?: any) { messages.push({ msg, opts }); },
    getSessionName: () => sessionName, setSessionName: (n: string) => { sessionName = n; },
  };
  const notes: { text: string; level: string }[] = [];
  let aborted = 0;
  const ctx = (cwd: string, over: any = {}) => ({
    cwd, hasUI: false, model: { provider: "fake", id: "main-model" },
    ui: { notify: (text: string, level = "info") => notes.push({ text, level }), confirm: async () => true, select: async (_q: string, o: string[]) => o[0] },
    sessionManager: { getSessionId: () => "main-session", getSessionFile: () => join(cwd, ".main-session.jsonl"), getEntries: () => [] },
    abort: () => { aborted++; }, isIdle: () => true, newSession: async () => {}, getContextUsage: () => ({ percent: 10 }),
    ...over,
  });
  /** Emit one of pi's events to every handler; returns what each handler returned. */
  async function emit(name: string, event: any, c: any): Promise<any[]> {
    const out = []; for (const fn of handlers.get(name) || []) out.push(await fn(event, c)); return out;
  }
  const factory = (args: string, c: any) => commands.get("factory").handler(args, c);
  return { pi, emit, factory, ctx, tools, commands, handlers, mcp, allTools, sent, messages, notes, execs, aborted: () => aborted, sessionName: () => sessionName };
}

/** Load a fresh copy of the harness into a fake pi. One module per process; each call gets fresh closure state. */
export async function loadHarness(): Promise<FakePi> {
  const f = fakePi();
  (globalThis as any).__piFactoryLoaded = false;
  const mod = await import("../../index.ts");
  await mod.default(f.pi);
  return f;
}

/** Events the harness logged, optionally only of one kind. */
export const events = (dir: string, kind?: string) => (existsSync(join(dir, "factory/progress.jsonl")) ? readFileSync(join(dir, "factory/progress.jsonl"), "utf8") : "")
  .split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((e) => !kind || e.event === kind);
export const append = (dir: string, p: string, text: string) => appendFileSync(join(dir, p), text);
