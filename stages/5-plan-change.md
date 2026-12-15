# Planning stage 7 of 7: Plan for the change

Write `factory/plan.json` so the harness can build the change milestone by milestone, in the existing code.

Rules:
- Milestones are vertical slices in build order. Each one ends at a gate: a command that runs one or more of the acceptance test files in `factory/tests.json` (and may run the characterisation files too). The gate runs them the way `"run"` in tests.json does and names each file by its path, its folder, or its dotted module when the runner takes modules: `python tests/runtests.py export_change.test_acceptance`.
- Split every milestone into `steps` wherever you can: each step is one topic in one to four files. Steps may name existing files they change; a file that is in no step cannot be changed.
- The design binds the plan. `factory/design.json` says which module owns which files: every file of every step belongs to a module, and one step stays inside modules that use each other. If a file has no module, the design is missing something: change `factory/design.json` (code writes DESIGN.md again), do not put the file somewhere else.
- For each step give `id`, `goal`, `files` (every file it creates or changes), and `needs` (steps of the same milestone whose output it uses). Code derives the order.
- Give a step a `check` when a test file or a command tells whether that step alone is done.
- Mark a milestone `"approach": true` when the contract leaves a real choice of method, or the work is risky.
- Always set a budget and a cap. Estimate them from the size of the work; small is better.

## Already in the plan (keep it, adjust it)
The harness has written the starter into `factory/plan.json`: `"mode": "change"`, the commands Discovery found (`install`, `build`, `test`, `project-lint`, `test-file`), the linter `tools/lint.mjs`, the rules, and:
- **`baseline`**: `{ "run": "…" }`, the existing suite. When the runner in tests.json takes one file, code starts it as every test file of the project except the new acceptance tests, with Discovery's test command as `full`; otherwise it starts as the test command from Discovery. Either way, check that it does not run the new acceptance tests, which stay red until the change is built (the characterisation tests may stay in). The plan check runs it and it must be green. After every green gate the harness runs `baseline.run`; a red baseline makes the milestone red. If Discovery's test command is slow (more than about two minutes), make `run` the part of it that covers the change areas and add `"full"`: Discovery's test command, word for word, run once before delivery. `full` is never any other command: when DISCOVERY.md says its test command is a part because the whole suite does not fit, there is no `full`, and the plan check refuses one. If DISCOVERY.md lists known failures, `run` must leave them out: the baseline must be green before the build starts.
- **Rules**: an `allow` rule for the install command, so installing what the lock file names works. Never allow a command that adds a dependency unless the contract has `## New dependencies`.
- **Downloads**: the `downloads` list the contract stage declared (`factory/draft/downloads.json`) is already in plan.json: keep it, and complete it when a file is missing. No session has a network. When the contract names a third-party file that must be in the project (a vendored library, a font, a data file), declare it in plan.json: `"downloads": [{ "url": "https://…", "to": "vendor/lib.js" }]`, with the exact https URL of a pinned version. For an npm package use `https://registry.npmjs.org/<name>/-/<name>-<version>.tgz` with `"unpack"`: the one file to take out of it, for example `"package/dist/lib.js"`. Add `"sha256"` only when you know it for certain. The human approves the downloads with the plan and the harness fetches them at the start of a run, at most 50 MB each. Never tell a worker to download, copy or write such a file, and do not put its `to` path in any step's `files`: name it in the step's `goal` as a file to read. This is for single files; packages a package manager installs stay under `## New dependencies`.
- **Lint**: add `tools/lint-rules.mjs` rules only for what the contract decides and code can check. The project's own linter is the `project-lint` command.
- **Try it**: write `tryout` (kind `web`, `api`, `cli` or `none`) for how a person tries the changed product.
- Keep `approved` and `locked`: they cover the design, `factory/tests.json`, `factory/DISCOVERY.md`, every test file and every support file of the tests, so the build cannot change the tests.
- Planning changes no file of the project. What has to change in an existing file is a step: name the file in the step's `files`.

Shape of the parts you write (the starter keys stay as they are). Everything the plan check asks for is on this page: do not search the disk for other descriptions of the format.
```json
{ "name": "…",
  "budget": { "minutes": 20, "turns": 40, "tokens": 40000, "maxOverruns": 2 },
  "cap": { "runTokens": 300000 },
  "milestones": [ { "id": "M1", "goal": "…", "gate": "<the runner of tests.json> tests/test_export_change.py", "approach": false,
      "steps": [ { "id": "total-row", "goal": "…", "files": ["src/export.py"], "check": "<the runner of tests.json> tests/test_export_change.py" } ] } ],
  "tryout": { "kind": "none" },
  "humanGates": ["what only a human can judge"] }
```
Every milestone needs `id`, `goal` and `gate`; every step `id`, `goal` and `files`. `tryout` is required: `{ "kind": "none" }` for a library with nothing to start; `web` and `api` need `"start"` (and `"url"` or `"examples"`), `cli` needs `"examples"`, each `{ "title", "run", "expect" }`.

## Bundle: ready-made checks for this kind of project
A bundle brings lint, an architecture check at every gate, commands and prompts that fit a kind of project, already tested. Available:
{bundles}

If one fits the contract (its language and its structure), add it to plan.json with its version: `"bundles": ["ts-three-tier@1.1.0"]`. If none fits, leave `bundles` out: the starter is enough. Never pick a bundle the contract contradicts (another language, other folders). When the choice is not clear, ask with `ask_human`, your recommendation first.
- The plan check copies the bundle into `tools/bundle/<id>/` and checks it; the human approves it with the plan. Read its `bundle.json`: its layers (the folders each layer owns, and which layer may use which) bind your step files. Put each file in the layer the bundle says.
- If the bundle needs tools (`requires`), run the project command `bundle-tools` once through the `check` tool: it installs exactly the versions the bundle was tested with. That is the only install allowed.
- Your own `tools/lint-rules.mjs` still comes on top: the bundle's rules are general, yours come from this contract. Do not copy the bundle's rules into it.

Check your work with `/factory validate` in mind. Then stop.

If you find a contradiction, a gap, or a choice that is the human's to make: stop and ask with the `ask_human` tool (options, your recommendation first). After the answer, update the earlier documents it affects before you continue.
