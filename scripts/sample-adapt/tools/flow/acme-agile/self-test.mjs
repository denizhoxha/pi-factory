#!/usr/bin/env node
// Self-test for the acme-agile pack: exits 0 only when the pack's own scripts and
// checks behave. Run from the project root: node <pack>/self-test.mjs
// No dependencies. Each check script is run on a small good input and a small
// bad input, and the exit codes are compared with what the pack promises.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";

const pack = dirname(fileURLToPath(import.meta.url));
let failures = 0;

function ok(name, cond) {
  if (cond) console.log("  ok  " + name);
  else {
    console.log("  FAIL " + name);
    failures++;
  }
}

function run(script, args, cwd) {
  const r = spawnSync(process.execPath, [join(pack, "scripts", script), ...args], {
    cwd,
    encoding: "utf8",
  });
  return r.status;
}

const tmp = join(tmpdir(), "acme-agile-self-test-" + process.pid);
rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });

try {
  // --- pack and flow metadata -------------------------------------------
  console.log("pack and flow metadata");
  const packJson = JSON.parse(readFileSync(join(pack, "pack.json"), "utf8"));
  const flowJson = JSON.parse(readFileSync(join(pack, "flow.json"), "utf8"));
  ok("pack.json id/version", packJson.id === "acme-agile" && packJson.version === "1.0.0");
  ok("flow.json matches pack id/version/extends",
    flowJson.id === packJson.id && flowJson.version === packJson.version && flowJson.extends === packJson.extends);
  ok("extends is standard@1.0.0 or a pack id", /^[a-z0-9-]+@[0-9.]+$/.test(packJson.extends));
  ok("selfTest command names this script", typeof packJson.selfTest === "string" && packJson.selfTest.includes("self-test.mjs"));

  // every {pack}/... path named in the flow exists on disk
  const referenced = [];
  const walk = (v) => {
    if (typeof v === "string") referenced.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(flowJson);
  const tokens = referenced.flatMap((s) => s.split(/\s+/)).filter((t) => t.includes("{pack}"));
  const refs = tokens.map((t) => t.replace(/[.,;)]+$/, ""));
  ok("flow references {pack} paths", refs.length > 0);
  ok("all {pack} references exist", refs.every((s) => existsSync(s.replace("{pack}", pack))));

  // --- check-licence.mjs -------------------------------------------------
  console.log("check-licence.mjs");
  const lic = join(tmp, "licence");
  mkdirSync(lic, { recursive: true });
  writeFileSync(join(lic, "good.js"), "// ACME Corp — proprietary, see LICENSE\nexport const a = 1;\n");
  writeFileSync(join(lic, "bad.js"), "export const a = 1;\n");
  writeFileSync(join(lic, "readme.md"), "no header needed here\n");
  ok("good file exits 0", run("check-licence.mjs", [join(lic, "good.js")], lic) === 0);
  ok("bad file exits 1", run("check-licence.mjs", [join(lic, "bad.js")], lic) === 1);
  ok("good+bad together exit 1", run("check-licence.mjs", [join(lic, "good.js"), join(lic, "bad.js")], lic) === 1);

  // --- check-review.mjs --------------------------------------------------
  console.log("check-review.mjs");
  const rev = join(tmp, "review");
  mkdirSync(rev, { recursive: true });
  writeFileSync(join(rev, "good.md"), "Authored-by: mia\nReviewed-by: sam\n");
  writeFileSync(join(rev, "self.md"), "Authored-by: mia\nReviewed-by: mia\n");
  writeFileSync(join(rev, "empty.md"), "Authored-by: mia\n");
  ok("second-person record exits 0", run("check-review.mjs", [join(rev, "good.md")], rev) === 0);
  ok("author reviewing own change exits 1", run("check-review.mjs", [join(rev, "self.md")], rev) === 1);
  ok("record without reviewer exits 1", run("check-review.mjs", [join(rev, "empty.md")], rev) === 1);
  ok("missing record exits 1", run("check-review.mjs", [join(rev, "nope.md")], rev) === 1);

  // --- release-notes.mjs ---------------------------------------------------
  console.log("release-notes.mjs");
  const notesDir = join(tmp, "notes");
  mkdirSync(notesDir, { recursive: true });
  const notesFile = join(notesDir, "RELEASE-NOTES.md");
  ok("first append exits 0", run("release-notes.mjs", [notesFile, "- ACME-1 delivered: story one."], notesDir) === 0);
  ok("second append exits 0", run("release-notes.mjs", [notesFile, "- ACME-2 delivered: story two."], notesDir) === 0);
  const notes = existsSync(notesFile) ? readFileSync(notesFile, "utf8") : "";
  ok("both lines appended in order",
    notes.includes("- ACME-1 delivered: story one.") && notes.includes("- ACME-2 delivered: story two.") &&
    notes.indexOf("ACME-1") < notes.indexOf("ACME-2"));

  // --- licence-header check named by the pipeline --------------------------
  console.log("pipeline wiring");
  const licStage = (flowJson.pipeline?.add || []).find((s) => s.id === "licence-header");
  ok("pipeline adds a build stage for the licence header", !!licStage);
  ok("its check is the licence script", !!licStage && JSON.stringify(licStage.checks || []).includes("check-licence.mjs"));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

if (failures > 0) {
  console.error(`self-test: ${failures} failure(s)`);
  process.exit(1);
}
console.log("self-test: all checks passed");
process.exit(0);