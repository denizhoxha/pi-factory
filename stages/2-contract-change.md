# Planning stage 3 of 6: Contract for the change

Turn `factory/draft/DECISIONS.md` into `factory/CONTRACT.md`, using `factory/DISCOVERY.md` for how the project is built. Do not interview again; synthesize. The contract is what the human approves and what the tests enforce, so every line must be checkable.

Use exactly these headings:
- `## Problem`: two or three lines, from the user's point of view.
- `## Change`: what is added or different, in a few bullets.
- `## Must not change`: behaviour that has to stay exactly as it is today, numbered `K1.`, `K2.` … Each one is checkable on today's code with a concrete example (input → output). Write "none" only if nothing existing is affected.
- `## Requirements`: numbered `R1.`, `R2.` … Each one is a single testable behaviour of the change with a concrete example (input → output). Split anything that says "and".
- `## Seams`: the existing and new interfaces the tests will use: files, functions with their signatures, endpoints, commands. Prefer seams the project's own tests already use.
- `## Decisions`: choices pinned so nobody drifts, including the project conventions from DISCOVERY.md that the change must follow.
- `## Out of scope`: Next / Later / Never, from the decisions.
- `## New dependencies`: only if the human allowed one; name it and why.

## Files from outside
No session has a network, so nobody can fetch a file later. When the Seams or Decisions name a third-party file that must be in the project (a vendored library, a font, a data file), declare it now in `factory/draft/downloads.json`, a JSON list: `[{ "url": "https://…", "to": "vendor/three.module.js" }]`. Give the exact https URL of a pinned version, never "latest", and `to`: the path in the project where the file goes. For an npm package use the registry archive, `https://registry.npmjs.org/<name>/-/<name>-<version>.tgz`, with `"unpack"`: the one file to take out of it, for example `"package/build/three.module.js"`. Add `"sha256"` only when you know the hash of the file for certain. Name the same `to` path in the contract. The harness checks the list, fetches the files for the test check, and puts the list into `factory/plan.json`, where the human approves it. If `factory/plan.json` already has a `downloads` list, change that list too. Without such a file, write no list.

Rules: no TBD or TODO. No implementation code. If two requirements contradict each other, or a requirement contradicts a must-not-change item, ask the human. Then stop.

If you find a contradiction, a gap, or a choice that is the human's to make: stop and ask with the `ask_human` tool (options, your recommendation first). After the answer, update the earlier documents it affects before you continue.
