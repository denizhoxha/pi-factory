// The sha256 of a file or a folder's files, the way pack.json records a vendored source: every file under it, by its
// relative path in sorted order, hashed as "path\0" and then its bytes. A file hashes as itself with the path "".
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const files = (dir) => readdirSync(dir, { recursive: true }).map(String).filter((f) => statSync(join(dir, f)).isFile());
export function folderHash(path) {
  const h = createHash("sha256");
  if (statSync(path).isFile()) { h.update("\0"); h.update(readFileSync(path)); return h.digest("hex"); }
  for (const f of files(path).map((x) => relative(path, join(path, x)).split(sep).join("/")).sort()) { h.update(`${f}\0`); h.update(readFileSync(join(path, f))); }
  return h.digest("hex");
}
