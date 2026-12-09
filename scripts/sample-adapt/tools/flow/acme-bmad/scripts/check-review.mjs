#!/usr/bin/env node
// Second-person review check for the beforeCommit hook: exits non-zero unless a
// review record exists in which a named reviewer other than the author approved the change.
// Usage: node check-review.mjs [review-file]   (default REVIEW.md in the project root)
// Expected record format (Markdown lines):
//   Authored-by: <name or initials>
//   Reviewed-by: <name or initials, must differ from the author>
import { readFileSync } from "node:fs";

const file = process.argv[2] || "REVIEW.md";

function field(text, name) {
  const m = text.match(new RegExp("^\\s*[#>*-]*\\s*" + name + "\\s*:\\s*(.+)$", "im"));
  return m ? m[1].trim() : "";
}

let text;
try {
  text = readFileSync(file, "utf8");
} catch {
  console.error(`No review record: ${file} not found. A second person must review before merge (write ${file} with "Authored-by:" and "Reviewed-by:" lines).`);
  process.exit(1);
}

const author = field(text, "Authored-by");
const reviewer = field(text, "Reviewed-by");

if (!reviewer) {
  console.error(`No reviewer named in ${file}. Every change is reviewed by a second person before merge; add a "Reviewed-by:" line.`);
  process.exit(1);
}
if (!author) {
  console.error(`${file} has no "Authored-by:" line, so the reviewer cannot be checked to be a second person.`);
  process.exit(1);
}
if (reviewer.toLowerCase() === author.toLowerCase()) {
  console.error(`${file}: the reviewer is the author. A second person must review before merge.`);
  process.exit(1);
}
process.exit(0);