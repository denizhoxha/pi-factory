#!/usr/bin/env node
// Copies the BMad Method files the bmad pack uses (flows/bmad/pack.json "sources") from their git tag into the pack, and
// writes each one's sha256 into pack.json. Run it when the pack moves to a new BMad version (needs the network):
//   node scripts/vendor-bmad.mjs            fetch the tag, copy, write the hashes
//   node scripts/vendor-bmad.mjs --check    no network: every vendored folder still has the hash pack.json records
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { folderHash } from "../flows/bmad/hash.mjs";

const pack = join(dirname(fileURLToPath(import.meta.url)), "../flows/bmad");
const file = join(pack, "pack.json");
const m = JSON.parse(readFileSync(file, "utf8"));
if (process.argv.includes("--check")) {
  const bad = m.sources.filter((s) => !existsSync(join(pack, s.to)) || folderHash(join(pack, s.to)) !== s.sha256);
  for (const s of bad) console.error(`${s.to}: not what ${s.repo}@${s.tag} ${s.path} was (sha256 differs or the folder is missing)`);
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
  rmSync(join(pack, s.to), { recursive: true, force: true });
  cpSync(join(clones[key], s.path), join(pack, s.to), { recursive: true });
  s.sha256 = folderHash(join(pack, s.to));
  console.log(`${s.to}: ${s.sha256}`);
}
writeFileSync(file, JSON.stringify(m, null, 2) + "\n");
for (const d of Object.values(clones)) rmSync(d, { recursive: true, force: true });
