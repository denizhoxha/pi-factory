# Planning stage 3 of 6: Design

Design the solution for `factory/CONTRACT.md`: the target architecture the plan and the build are held to. The contract says what the product does; you say how it is put together. Write only `factory/design.json`. Do not write code, tests or the plan.

Read the contract and `factory/draft/DECISIONS.md` first. If the decisions name a bundle (`Bundle: <id>@<version>`), its layers bind the design: each module lies in one layer and uses only what that layer may use. The bundles:
{bundles}

`factory/design.json` has exactly these keys:
```json
{ "modules": [
    { "id": "orders-api",   "files": ["src/api/orders/**"],  "does": "takes an order and answers with its total", "uses": ["orders-store"], "requirements": ["R1", "R3"] },
    { "id": "orders-store", "files": ["src/data/orders/**"], "does": "keeps the orders",                          "uses": [],               "requirements": ["R2"] } ],
  "external": [ { "name": "better-sqlite3", "usedBy": ["orders-store"], "why": "decision 4 of the contract" } ],
  "decisions": [ { "id": "D1", "decision": "One table per kind of record.", "why": "Each query stays simple.", "insteadOf": "One table of keys and values." } ] }
```

Rules:
- **Modules.** A module is one responsibility with files of its own. Give it an `id` in lower case, the `files` it owns (a folder as `src/orders/**`, or single files), what it `does` in one line, the modules it `uses`, and the `requirements` of the contract it fulfils. Prefer one folder per module: then code checks the imports between the modules at every gate.
- **Every file has one owner.** No file belongs to two modules, and every file the build will write belongs to one: the files the contract's Seams name, and the project's own files (`package.json`, `index.html`) too. The plan may only write files a module owns.
- **Who uses whom.** `uses` goes one way: no circle. A module that needs nothing uses nothing.
- **Whole against the contract.** Every requirement is carried by at least one module. A module that only serves others may carry none.
- **From outside.** `external` lists what the product takes from outside (a library, a service), which modules use it and why. Only what the contract's Decisions allow. Write `[]` when there is nothing.
- **Decisions.** `decisions` holds the choices of structure a reader would ask about, numbered `D1`, `D2`, …, each with the reason and with `insteadOf`: the other way you did not take. Do not repeat the contract's decisions. Write `[]` when the structure follows from the bundle and the contract alone.
- Keep it as small as the product: a small product may have one module.

Code writes `factory/DESIGN.md` from your file, with a table and a picture of who uses whom. The human reads that page and approves the design with the plan. Then stop.

If you find a contradiction, a gap, or a choice that is the human's to make: stop and ask with the `ask_human` tool (options, your recommendation first). Do not bury the question in a message, and do not decide it yourself. After the answer, update the earlier documents it affects (`factory/draft/DECISIONS.md`, `factory/CONTRACT.md`) before you continue.
