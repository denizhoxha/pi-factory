# Planning stage 4 of 7: Design of the change

Design the change that `factory/CONTRACT.md` describes: where it goes in this project, and what the project looks like afterwards. `factory/DISCOVERY.md` says what is here. Write only `factory/design.json`. Do not write code, tests or the plan.

Describe the part of the project the change touches, not the whole project: the modules that exist there today and the ones the change adds.

`factory/design.json` has exactly these keys:
```json
{ "modules": [
    { "id": "export",       "files": ["src/export/**"],        "does": "writes the report as CSV",        "uses": ["totals"], "requirements": ["R1"] },
    { "id": "totals",       "files": ["src/totals.py"],        "does": "sums the rows of a report",       "uses": [],         "requirements": ["R2"], "new": true } ],
  "external": [],
  "decisions": [ { "id": "D1", "decision": "The sum is a module of its own.", "why": "The screen needs it too.", "insteadOf": "Summing inside the export." } ] }
```

Rules:
- **Modules that exist.** Take them from the project's own layout: a folder or a file that has one responsibility today. Give `files` as they are on disk; code checks that they are there.
- **New modules.** Mark a module the change adds with `"new": true`, and put it where Discovery's Layout and Conventions say such code belongs.
- **Every change area has an owner.** Each file or folder under `## Change areas` of Discovery belongs to a module, and so does every file the build will write. No file belongs to two modules. The plan may only write files a module owns.
- **Who uses whom.** `uses` goes one way: no circle. Say it as the code is today for the modules that exist, and as it will be for the new ones.
- **Whole against the contract.** Every requirement is carried by at least one module.
- **From outside.** `external` lists only what the change newly takes from outside, and only what the contract allows under `## New dependencies`. Write `[]` when there is nothing.
- **Decisions.** `decisions` holds the choices of structure this change makes, numbered `D1`, `D2`, …, each with the reason and with `insteadOf`: the other way you did not take. Write `[]` when the change fits the structure that is there.

Code writes `factory/DESIGN.md` from your file, with a table and a picture of who uses whom. The human reads that page and approves the design with the plan. Then stop.

If you find a contradiction, a gap, or a choice that is the human's to make: stop and ask with the `ask_human` tool (options, your recommendation first). After the answer, update the earlier documents it affects before you continue.
