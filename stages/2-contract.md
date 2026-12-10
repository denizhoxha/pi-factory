# Planning stage 2 of 5: Contract

Turn `factory/draft/DECISIONS.md` into `factory/CONTRACT.md`. Do not interview again; synthesize. The contract is what the human approves and what the tests enforce, so every line must be checkable.

Use exactly these headings:
- `## Problem` and `## Solution`: two or three lines each, from the user's point of view.
- `## Requirements`: numbered `R1.`, `R2.` … Each one is a single testable behavior with a concrete example (input → output). Split anything that says "and".
- `## Seams`: the public interfaces the tests will use: file names, exported functions with their signatures, DOM ids. Prefer few, high-level seams. Logic must be testable without a browser.
- `## Decisions`: choices that are pinned so nobody drifts: the algorithm or approach for anything hard, size and time limits, allowed dependencies.
- `## Out of scope`: Next / Later / Never, from the decisions.

## Files from outside
No session has a network, so nobody can fetch a file later. When the Seams or Decisions name a third-party file that must be in the project (a vendored library, a font, a data file), declare it now in `factory/draft/downloads.json`, a JSON list: `[{ "url": "https://…", "to": "vendor/three.module.js" }]`. Give the exact https URL of a pinned version, never "latest", and `to`: the path in the project where the file goes. For an npm package use the registry archive, `https://registry.npmjs.org/<name>/-/<name>-<version>.tgz`, with `"unpack"`: the one file to take out of it, for example `"package/build/three.module.js"`. Add `"sha256"` only when you know the hash of the file for certain. Name the same `to` path in the contract. The harness checks the list, fetches the files for the test check, and puts the list into `factory/plan.json`, where the human approves it. If `factory/plan.json` already has a `downloads` list, change that list too. Without such a file, write no list.

Rules: no TBD or TODO. No implementation code. If two requirements contradict each other, ask the human. Then stop.

If you find a contradiction, a gap, or a choice that is the human's to make: stop and ask with the `ask_human` tool (options, your recommendation first). Do not bury the question in a message, and do not decide it yourself. After the answer, update the earlier documents it affects (`factory/draft/DECISIONS.md`, `factory/CONTRACT.md`) before you continue.
