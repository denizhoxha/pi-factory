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

Rules: no TBD or TODO. No implementation code. If two requirements contradict each other, or a requirement contradicts a must-not-change item, ask the human. Then stop.

If you find a contradiction, a gap, or a choice that is the human's to make: stop and ask with the `ask_human` tool (options, your recommendation first). After the answer, update the earlier documents it affects before you continue.
