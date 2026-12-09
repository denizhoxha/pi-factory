// The bmad pack's self-test (#49), run by self-test.mjs. The engine runs it from the project root before planning with this pack:
//   1. every vendored BMad file is byte for byte what pack.json pinned (repo, tag, sha256);
//   2. the converter turns each example's _bmad-output/ into exactly the expected CONTRACT.md and plan.json, twice.
// Exit 0 passes. Any difference is printed and exits 1.
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { folderHash } from "./hash.mjs";
import { CONTRACT, OUT, PLAN, main } from "./import.mjs";

export function selfTest(pack = dirname(fileURLToPath(import.meta.url)), log = console.log) {
  const m = JSON.parse(readFileSync(join(pack, "pack.json"), "utf8")); const bad = [];
  for (const s of m.sources || []) {
    let h = ""; try { h = folderHash(join(pack, s.to)); } catch { /* missing: reported below */ }
    if (h !== s.sha256) bad.push(`${s.to} is not ${s.repo}@${s.tag} ${s.path} (sha256 ${h || "missing"}, pinned ${s.sha256})`);
  }
  for (const ex of m.examples || []) {
    for (const round of [1, 2]) {
      const dir = mkdtempSync(join(tmpdir(), "bmad-self-test-"));
      try {
        cpSync(join(pack, ex, OUT), join(dir, OUT), { recursive: true });
        const said = []; const code = main([], dir, (l) => said.push(l));
        if (code !== 0) { bad.push(`${ex}: the import failed: ${said.join(" | ")}`); break; }
        for (const f of [CONTRACT, PLAN]) {
          const want = readFileSync(join(pack, ex, "expected", f.replace("factory/", "")), "utf8");
          if (readFileSync(join(dir, f), "utf8") !== want) bad.push(`${ex}: ${f} differs from ${ex}/expected/ (round ${round})`);
        }
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }
  }
  for (const b of bad) log(`✗ ${b}`);
  if (!bad.length) log(`✓ bmad@${m.version}: ${(m.sources || []).length} vendored sources match their pins, ${(m.examples || []).length} example(s) convert byte for byte`);
  return bad.length ? 1 : 0;
}
