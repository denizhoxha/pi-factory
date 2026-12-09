/** Shared test helpers: temporary project folders and a valid plan to start from. */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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

/** The starter part of every plan (lint, rules, commands), as the harness installs it. */
export const starter = () => { const m = JSON.parse(readFileSync(join(REPO, "bundles/js-plain/bundle.json"), "utf8")); return { lint: m.lint, rules: m.rules, commands: m.commands }; };

/** A plan that passes validatePlan, for a project made by validProject(). */
export function validPlan(over: Record<string, unknown> = {}): any {
  return {
    name: "demo", contract: "factory/CONTRACT.md",
    approved: ["factory/CONTRACT.md", "factory/plan.json", "factory/acceptance/**", "tools/**"], locked: ["factory/**", "tools/**"],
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
export function validProject(plan: any = validPlan(), extra: Record<string, string> = {}): string {
  return project({
    "factory/plan.json": JSON.stringify(plan, null, 2),
    "factory/CONTRACT.md": CONTRACT,
    "factory/acceptance/m1.test.mjs": "// [R1] [R2] [R3]\nprocess.exit(1);\n",
    "tools/lint.mjs": "process.exit(0);\n",
    ...extra,
  });
}
/** A shell for checkStage/checkLight that runs nothing: answers by command text. */
export const fakeExec = (answers: Record<string, { code: number; out: string }>, calls: string[] = []) =>
  async (cmd: string) => { calls.push(cmd); for (const [k, v] of Object.entries(answers)) if (cmd.includes(k)) return v; return { code: 1, out: "" }; };
