import { readFileSync, existsSync } from "node:fs";
const ok = existsSync("src/total.js") && readFileSync("src/total.js", "utf8").includes("export const total"); console.log(ok ? "✓ src/total.js" : "FAIL src/total.js"); process.exit(ok ? 0 : 1);
