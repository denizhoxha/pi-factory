/** Shared test helpers: temporary project folders and a valid plan to start from. */
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");

/** A fresh folder with the given files (path → text). */
export function project(files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "pf-test-"));
  write(dir, files);
  return dir;
}
export function write(dir: string, files: Record<string, string>): void {
  for (const [p, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), text); }
}
export const read = (dir: string, p: string) => readFileSync(join(dir, p), "utf8");

/** The BMad example pack (#279). pi-factory does not ship it: a project names where it comes from, as for any outside pack. */
export const BMAD = join(REPO, "examples/bmad");
let withPack = ""; let packRepo = "";
/** pi-factory's flows/ with a pack beside them (the example one): what a pack the factory ships looks like to the code that serves one. */
export function shippedWithPack(): string {
  if (!withPack) { withPack = mkdtempSync(join(tmpdir(), "pf-shipped-")); cpSync(join(REPO, "flows"), withPack, { recursive: true }); cpSync(BMAD, join(withPack, "bmad"), { recursive: true }); }
  return withPack;
}
/** The source to name for the example pack: a git repository made from this clone's examples/, tagged, as a project fetches it. */
export function bmadSource(): string {
  if (!packRepo) {
    packRepo = mkdtempSync(join(tmpdir(), "pf-examples-")); cpSync(BMAD, join(packRepo, "examples/bmad"), { recursive: true });
    const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: packRepo, stdio: "ignore" });
    git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-q", "-m", "examples"); git("tag", "bmad-v7.2.1");
  }
  return `git:${packRepo}#bmad-v7.2.1`;
}

/** The starter part of every plan (lint, rules, commands), as the harness installs it. */
export const starter = () => { const m = JSON.parse(readFileSync(join(REPO, "bundles/js-plain/bundle.json"), "utf8")); return { lint: m.lint, rules: m.rules, commands: m.commands }; };

/** A plan that passes validatePlan, for a project made by validProject(). */
export function validPlan(over: Record<string, unknown> = {}): any {
  return {
    name: "demo", contract: "factory/CONTRACT.md",
    approved: ["factory/CONTRACT.md", "factory/plan.json", "factory/acceptance/**", "tools/**", "factory/design.json", "factory/DESIGN.md"], locked: ["factory/**", "tools/**"],
    maxAttempts: 3, budget: { minutes: 10, tokens: 1000, turns: 10, maxOverruns: 2 }, cap: { runTokens: 100000 },
    ...starter(),
    tryout: { kind: "cli", examples: [{ title: "run", run: "node src/a.js" }] },
    milestones: [{ id: "M1", goal: "first", gate: "node factory/acceptance/m1.test.mjs", steps: [{ id: "a", goal: "write a", files: ["src/a.js"] }] }],
    ...over,
  };
}
export const CONTRACT = `# Contract

## Problem
Something.

## Solution
Something else.

## Requirements
- R1. add(1, 2) returns 3
- R2. \`sub(3, 1)\` → 2
- R3. mul(2, 2) equals 4

## Seams
add, sub, mul.

## Decisions
1. Plain functions.

## Out of scope
Division.
`;
/** A design that fits CONTRACT and the plans of validPlan() and the harness tests: one module that owns their files and carries every requirement (#277). */
export const DESIGN_JSON = JSON.stringify({ modules: [{ id: "code", files: ["src/**", "js/**", "a.js", "b.js", "c.js"], does: "adds, subtracts and multiplies", uses: [], requirements: ["R1", "R2", "R3"] }], external: [], decisions: [] }, null, 2) + "\n";
/** A valid project with its design, as the plan stage of a full path finds it. */
export const designedProject = (over: Record<string, unknown> = {}, extra: Record<string, string> = {}): string => validProject(validPlan(over), { "factory/design.json": DESIGN_JSON, ...extra });
export function validProject(plan: any = validPlan(), extra: Record<string, string> = {}): string {
  return project({
    "factory/plan.json": JSON.stringify(plan, null, 2),
    "factory/CONTRACT.md": CONTRACT,
    "factory/acceptance/m1.test.mjs": "// [R1] [R2] [R3]\nprocess.exit(1);\n",
    "tools/lint.mjs": "process.exit(0);\n",
    ...extra,
  });
}
/** A shell for checkStage that runs nothing: answers by command text. */
export const fakeExec = (answers: Record<string, { code: number; out: string }>, calls: string[] = []) =>
  async (cmd: string) => { calls.push(cmd); for (const [k, v] of Object.entries(answers)) if (cmd.includes(k)) return v; return { code: 1, out: "" }; };

/** One entry of a tar archive made in a test. `type`: "0" a file (default), "5" a folder, "x" a pax header, "L" a GNU long name. */
export type TarEntry = { name: string; body?: string | Uint8Array; type?: string; prefix?: string; size?: string };
/** A tar archive in memory, so no test needs the system's tar or the network. */
export function tarOf(entries: TarEntry[], end = true): Buffer {
  const blocks: Buffer[] = [];
  for (const e of entries) {
    const body = Buffer.from(e.body ?? ""); const h = Buffer.alloc(512);
    h.write(e.name, 0, 100); h.write(e.size ?? body.length.toString(8).padStart(11, "0"), 124, 12); h.write(e.type ?? "0", 156, 1); h.write("ustar", 257);
    if (e.prefix) h.write(e.prefix, 345, 155);
    blocks.push(h, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  return Buffer.concat([...blocks, ...(end ? [Buffer.alloc(1024)] : [])]);
}
export const tgzOf = (entries: TarEntry[]): Buffer => gzipSync(tarOf(entries));
/**
 * A stand-in for `fetch` that answers from a table (url → bytes, text, an HTTP status, or a function), and counts the
 * calls. A url that is not in the table is answered 404, so a test never reaches the network.
 */
export function fakeWeb(pages: Record<string, string | Uint8Array | number | (() => Response | Promise<Response>)>) {
  const calls: string[] = [];
  const fetch = async (url: string): Promise<Response> => {
    calls.push(url); const p = pages[url];
    if (typeof p === "function") return p();
    if (p === undefined || typeof p === "number") return new Response("no", { status: p ?? 404 });
    return new Response(p as BodyInit);
  };
  return { fetch, calls, pages };
}
