import { readFileSync, existsSync } from "node:fs";
const ok = existsSync("src/notes.js") && readFileSync("src/notes.js", "utf8").includes("export const add"); console.log(ok ? "✓ src/notes.js" : "FAIL src/notes.js"); process.exit(ok ? 0 : 1);
