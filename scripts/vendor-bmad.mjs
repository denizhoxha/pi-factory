#!/usr/bin/env node
// Copies the BMad Method files the bmad pack uses (examples/bmad/pack.json "sources") from their git tag into the pack, and
// writes each one's sha256 (packs.ts packHash for a folder, the file's own sha256 for a file) into pack.json. The engine
// checks those hashes whenever the pack is installed (packFaults). Run it when the pack moves to a new BMad version:
//   node scripts/vendor-bmad.mjs            fetch the tag (needs the network), copy, write the hashes
//   node scripts/vendor-bmad.mjs --check    no network: every vendored file still has the hash pack.json records
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { packFaults, packHash } from "../src/flow/packs.ts";

const pack = join(dirname(fileURLToPath(import.meta.url)), "../examples/bmad");
const file = join(pack, "pack.json");
const m = JSON.parse(readFileSync(file, "utf8"));
const hash = (p) => statSync(p).isDirectory() ? packHash(p) : createHash("sha256").update(readFileSync(p)).digest("hex");
if (process.argv.includes("--check")) {
  const bad = [...m.sources.filter((s) => !s.sha256).map((s) => `${s.path}: no sha256 in pack.json`), ...packFaults(pack)];
  for (const b of bad) console.error(b);
  process.exit(bad.length ? 1 : 0);
}
const clones = {};
for (const s of m.sources) {
  const key = `${s.repo}#${s.tag}`;
  if (!clones[key]) {
    const dir = mkdtempSync(join(tmpdir(), "bmad-"));
    execFileSync("git", ["clone", "-q", "--depth", "1", "--branch", s.tag, `https://github.com/${s.repo}.git`, dir], { stdio: "inherit" });
    const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
    if (s.commit && s.commit !== commit) throw new Error(`${key} is ${commit}, not the pinned ${s.commit}`);
    clones[key] = dir;
  }
  rmSync(join(pack, s.path), { recursive: true, force: true });
  cpSync(join(clones[key], s.from), join(pack, s.path), { recursive: true });
  s.sha256 = hash(join(pack, s.path));
  console.log(`${s.path}: ${s.sha256}`);
}
writeFileSync(file, JSON.stringify(m, null, 2) + "\n");
for (const d of Object.values(clones)) rmSync(d, { recursive: true, force: true });
