import { readFileSync, existsSync } from "node:fs";
const ok = existsSync("src/cli.js") && readFileSync("src/cli.js", "utf8").includes("process.argv"); console.log(ok ? "✓ src/cli.js" : "FAIL src/cli.js"); process.exit(ok ? 0 : 1);
