// The bmad pack's self-test (#49), run by self-test.mjs from the project root before planning with this pack. The engine
// already checks the vendored BMad files against their sha256 (pack.json "sources") and runs each example once; this
// proves the converter is deterministic: every example, converted twice in fresh folders, gives exactly its expected files.
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { main } from "./import.mjs";

const files = (dir) => readdirSync(dir, { recursive: true }).map(String).filter((f) => statSync(join(dir, f)).isFile()).sort();

/** Returns the exit code: 0 when every example converts to its `out` files byte for byte, twice. */
export function selfTest(pack = dirname(fileURLToPath(import.meta.url)), log = console.log) {
  const m = JSON.parse(readFileSync(join(pack, "pack.json"), "utf8")); const bad = [];
  for (const ex of m.examples || []) {
    for (const round of [1, 2]) {
      const dir = mkdtempSync(join(tmpdir(), "bmad-self-test-"));
      try {
        cpSync(join(pack, ex.in), dir, { recursive: true });
        const said = []; const code = main([], dir, (l) => said.push(l));
        if (code !== 0) { bad.push(`${ex.name}: the import failed: ${said.join(" | ")}`); break; }
        for (const f of files(join(pack, ex.out)))
          if (readFileSync(join(dir, f), "utf8") !== readFileSync(join(pack, ex.out, f), "utf8")) bad.push(`${ex.name}: ${f} differs from ${ex.out}/${f} (round ${round})`);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }
  }
  for (const b of bad) log(`✗ ${b}`);
  if (!bad.length) log(`✓ bmad@${m.version}: ${(m.examples || []).length} example(s) convert to their expected files, byte for byte, twice`);
  return bad.length ? 1 : 0;
}
