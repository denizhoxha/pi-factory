# Planning with Agile: Contract

The import wrote `factory/CONTRACT.md` from the stories in `_agile-output/`. Its `## Requirements` are generated, one per EARS line, each with its example: do not change them. To change a requirement, the human changes the story and goes back to the import stage. A stage check refuses a contract whose requirements differ from the import.

Complete the rest of the contract from the Agile documents, without interviewing again:
- `## Seams`: the import lists the architecture document. Add the public interfaces the tests will use, from that document: file names, commands with their arguments and output, exported functions with their signatures. Prefer few, high-level seams. Logic must be testable without a browser.
- `## Problem`, `## Solution`, `## Decisions`, `## Out of scope`: correct or shorten them where the import left them thin. Keep every invariant under Decisions.

Rules: no TBD or TODO. No implementation code. If the Agile documents contradict each other, ask the human with the `ask_human` tool (options, your recommendation first). Then stop.
