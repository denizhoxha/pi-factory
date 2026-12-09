import { readdirSync, readFileSync } from "node:fs";
const bad = readdirSync("src").filter((f) => !readFileSync("src/" + f, "utf8").startsWith("// SPDX-License-Identifier: ACME-1.0"));
for (const f of bad) console.log(`src/${f}: no ACME licence header`);
process.exit(bad.length ? 1 : 0);
