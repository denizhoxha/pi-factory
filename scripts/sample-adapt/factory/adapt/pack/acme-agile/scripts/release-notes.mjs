#!/usr/bin/env node
// Release-notes hook (on delivered): appends one line for each delivered story.
// Usage: node release-notes.mjs [notes-file] [line]
// Defaults: notes file from ACME_NOTES_FILE (or RELEASE-NOTES.md), line from ACME_RELEASE_LINE.
// A person or CI posts the line to #acme-builds; pi-factory cannot reach the channel (no allowed hosts, sessions stay offline).
import { appendFileSync, readFileSync, existsSync } from "node:fs";

const notes = process.argv[2] || process.env.ACME_NOTES_FILE || "RELEASE-NOTES.md";
let line = process.argv[3] || process.env.ACME_RELEASE_LINE;
if (!line) {
  if (existsSync(notes)) {
    const lines = readFileSync(notes, "utf8").split("\n").filter((l) => l.trim());
    const n = lines.length + 1;
    line = `- Story ${n} delivered.`;
  } else {
    line = "- Story delivered.";
  }
}
if (!existsSync(notes)) appendFileSync(notes, "# Release notes\n\n");
appendFileSync(notes, line + "\n");
console.log(`release notes: appended to ${notes}: ${line}`);
process.exit(0);