import { readFileSync, existsSync } from "node:fs";
const ok = existsSync("src/store.js") && readFileSync("src/store.js", "utf8").includes("export const save"); console.log(ok ? "✓ src/store.js" : "FAIL src/store.js"); process.exit(ok ? 0 : 1);
