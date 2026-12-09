#!/usr/bin/env node
// Lints pi-factory's own files with the linter every factory project gets (bundles/js-plain/lint.mjs, the js-plain bundle): syntax of scripts,
// valid JSON, no merge markers, no debugger statements. The repository holds itself to its starter rules.
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" })
  .split("\n").filter((f) => /\.(m?js|ts|json|html|md|yml)$/.test(f) && !f.startsWith("docs/"));
try { execFileSync(process.execPath, [join(root, "bundles/js-plain/lint.mjs"), ...files], { cwd: root, stdio: "inherit" }); console.log(`lint: ${files.length} files, no problem`); }
catch { process.exit(1); }
