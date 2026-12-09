#!/usr/bin/env node
// ACME licence-header check: exits non-zero if a touched source file lacks the header.
// Usage: node check-licence.mjs [file ...]
// With no file arguments, checks the files changed against HEAD (git diff --name-only HEAD).
// A file carries the header when one of its first 10 lines contains "ACME".
import { readFileSync, existsSync } from "node:fs";
import { execSync } from "node:child_process";

const args = process.argv.slice(2).filter((a) => !a.startsWith("-"));
let files = args;
if (files.length === 0) {
  try {
    const out = execSync("git diff --name-only HEAD", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    files = out.split("\n").map((s) => s.trim()).filter(Boolean);
  } catch {
    files = [];
  }
}

const sourceRe = /\.(mjs|cjs|js|jsx|ts|tsx|py|go|rs|java|c|h|cpp|hpp|sh|css|sql|html)$/;
const missing = [];
for (const f of files) {
  if (!sourceRe.test(f) || !existsSync(f)) continue;
  const head = readFileSync(f, "utf8").split("\n").slice(0, 10).join("\n");
  if (!/ACME/.test(head)) missing.push(f);
}

if (missing.length > 0) {
  console.error("Missing the ACME licence header in:");
  for (const f of missing) console.error("  " + f);
  console.error("Add the header line (a line containing \"ACME\", e.g. \"ACME Corp — proprietary, see LICENSE\") near the top of each file.");
  process.exit(1);
}
process.exit(0);