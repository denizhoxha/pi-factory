#!/usr/bin/env node
// A stand-in for Semble (#168): `--version`, a search that "downloads" the two models into $HF_HOME, and the MCP server,
// which ends at once when its stdin is closed. Each call is appended to $FAKE_SEMBLE_LOG.
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const args = process.argv.slice(2);
if (process.env.FAKE_SEMBLE_LOG) appendFileSync(process.env.FAKE_SEMBLE_LOG, JSON.stringify({ args, offline: process.env.HF_HUB_OFFLINE || "" }) + "\n");
if (args[0] === "--version") { console.log("0.9.0"); process.exit(0); }
if (args[0] === "search") {
  for (const name of ["minishlab/blink-code-16M-int8", "minishlab/shimmer"]) {
    const base = join(process.env.HF_HOME, "hub", `models--${name.replace("/", "--")}`);
    mkdirSync(join(base, "refs"), { recursive: true }); mkdirSync(join(base, "snapshots", "c0ffee"), { recursive: true });
    writeFileSync(join(base, "refs", "main"), "c0ffee"); writeFileSync(join(base, "snapshots", "c0ffee", "model.safetensors"), name);
  }
  console.log("start.py:1"); process.exit(0);
}
process.exit(0);
