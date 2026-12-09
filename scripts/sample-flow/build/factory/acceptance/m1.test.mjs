import { readFileSync, existsSync } from "node:fs";
const ok = existsSync("src/expenses.js") && readFileSync("src/expenses.js", "utf8").includes("export const add"); console.log(ok ? "✓ src/expenses.js" : "FAIL src/expenses.js"); process.exit(ok ? 0 : 1);
