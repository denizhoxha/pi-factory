import { readFileSync, existsSync } from "node:fs";
const ok = existsSync("src/search.js") && readFileSync("src/search.js", "utf8").includes("export const search"); console.log(ok ? "✓ src/search.js" : "FAIL src/search.js"); process.exit(ok ? 0 : 1);
