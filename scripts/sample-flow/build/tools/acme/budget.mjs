import { readFileSync } from "node:fs";
const p = JSON.parse(readFileSync("factory/plan.json", "utf8"));
const ok = (p.cap?.runTokens || 0) <= 500000; console.log(ok ? "within budget" : "over ACME budget"); process.exit(ok ? 0 : 1);
