# Planning stage 6 of 6: Plan

Write `factory/plan.json` so the harness can build the product milestone by milestone.

Rules:
- Milestones are vertical slices in build order. Each one ends at a gate: one or more of the acceptance test files. A finished milestone is verifiable on its own and small enough for one fresh context.
- Split every milestone into `steps` wherever you can: each step is one topic in one to four files, small enough for a fresh worker with no other context. A milestone with a single file and topic needs no steps.
- The design binds the plan. `factory/design.json` says which module owns which files: every file of every step belongs to a module, and one step stays inside modules that use each other. If a file has no module, the design is missing something: change `factory/design.json` (code writes DESIGN.md again), do not put the file somewhere else.
- For each step give `id`, `goal`, `files` (every file it creates or changes), and `needs` (the steps of the same milestone whose output it uses; an import counts). Do not decide the order or the groups yourself: code derives which steps run in parallel from `files` and `needs`.
- Milestones may say what they wait for. Leave `needs` out everywhere and the milestones run one after another, in listed order. Give a milestone `"needs": ["M1", …]` (the milestones whose code or behaviour it uses; `[]` for none) and the plan becomes a graph: milestones whose needs are delivered are built at the same time, each in its own worktree, and merged in listed order. Only list milestones that come earlier in the list. Code adds the order where two milestones write the same file or their gates run the same test file; do not try to avoid that by hand. Use `needs` only when milestones really are independent (different files, different requirements); when in doubt, leave it out.
- Pipeline stages may do the same: `"needs": ["review"]` on a stage makes it wait for that stage's pass; stages without a need on each other run at the same time. A stage cannot need an advisory stage (`"blocking": false`), and without any `needs` the stages run in listed order.
- Give a step a `check` when one of the acceptance files, or a command, tells whether that step alone is done. After a red gate only steps with failing evidence are reworked.
- Mark a milestone `"approach": true` when the contract leaves a real choice of method, or the work is risky (hard algorithm, large tables, performance limits). The human approves the approach before any code.
- Always set a budget and a cap. Estimate them from the size of the work; small is better.

## Deterministic checks (already installed, extend them)
The harness has written the starter into `factory/plan.json` (keys `lint`, `rules`, `commands`) and the linter `tools/lint.mjs`. Edit that plan.json: keep those keys and what is in them, and add to them.
- **Project lint rules.** Write `tools/lint-rules.mjs` with 2 to 5 rules. Take each from a Decision or Anti-goal in the contract that code can check in a source file (for example: the logic module must not touch the DOM; no framework imports; only the allowed CDN). The file format is in the header of `tools/lint.mjs`. Each message says what to do instead. Prove each rule: run the linter on a bad example (it must be reported) and on a good one (it must pass).
- **Project commands.** Add `commands` for what a builder will run again and again, with short fixed output, so the model never writes that script by hand (for example: exercise the logic module from the command line). Put their scripts in `tools/`. Run each once.
- **Try it.** Write `tryout`: how a person starts and tries the finished product. After the last milestone the harness starts it this way and shows it to the human, who never types a command. Pick the kind the contract describes:
  - `web`, a page for a browser: `"start"` is the command that serves it, with `{port}` where the port goes (the harness picks a free one and also sets `$PORT`), or `"static"` when the page is plain files; `"url"` is the path to open, for example `/index.html`.
  - `api`, a service that answers requests: `"start"` as above, and `"examples"`: requests a person sends with one click, each `{ "title", "method", "path", "body", "expect" }`.
  - `cli`, a tool used through commands: `"examples"`: each `{ "title", "run", "expect" }`.
  - `none`, a library with nothing to start.
  `expect` is a short text the answer must contain. Use only commands the contract allows; do not add a dependency for this.
- **Rules.** Add a `rules` entry only for something the contract forbids. Each needs a reason that says what to do instead.
- **Downloads.** The `downloads` list the contract stage declared (`factory/draft/downloads.json`) is already in plan.json: keep it, and complete it when a file is missing; do not write it again from memory. No session has a network, so nobody can fetch a file during the build. When the contract or the decisions name a third-party file that must be in the project (a vendored library, a font, a data file), declare it in plan.json: `"downloads": [{ "url": "https://…", "to": "vendor/three.module.js" }]`. Give the exact https URL of a pinned version, never "latest". For an npm package use the registry archive, `https://registry.npmjs.org/<name>/-/<name>-<version>.tgz`, with `"unpack"`: the one file to take out of it, for example `"package/build/three.module.js"` (an unscoped package's files are under `package/`). Add `"sha256"` only when you know the hash of the file for certain; without it the harness records the hash at the first fetch. The human approves the downloads with the plan, and the harness fetches them at the start of a run, at most 50 MB each. Never tell a worker to download, copy or write such a file, and do not put its `to` path in any step's `files`: name it in the step's `goal` as a file to read.

## Bundle: ready-made checks for this kind of project
A bundle brings lint, an architecture check at every gate, commands and prompts that fit a kind of project, already tested. Available:
{bundles}

If `factory/draft/DECISIONS.md` names a bundle (`Bundle: <id>@<version>` or `Bundle: none`), the human already chose: use exactly that. Otherwise, if one fits the contract (its language and its structure), add it to plan.json with its version: `"bundles": ["ts-three-tier@1.1.0"]`. If none fits, leave `bundles` out: the starter is enough. Never pick a bundle the contract contradicts (another language, other folders). When the choice is not clear, ask with `ask_human`, your recommendation first.

**An empty folder.** When the project holds no product file yet and the bundle has a scaffold, the harness writes the bundle's starting files before the first milestone (the layer folders, the config, one passing test) and proves them. You write none of them. Give the values the list above names, for example `"scaffold": { "name": "orders" }`, and plan the first milestone to build into those folders. Do not set `scaffold` when the folder already holds product files or for a change.

**The design's modules as the layer table.** When plan.json already holds `"bundles": ["project@1.0.0"]` and `"derive"`, code wrote them from the design: the modules are the layers, and every gate checks the imports between them. Keep both as they are.

**The contract's own architecture.** When the contract names its own layers and directions (for example "hexagonal: domain, ports, adapters; adapters use ports, ports use domain") and a bundle in the list says its tools can carry them, do not invent checks. Put `"bundles": ["project@1.0.0"]` and
`"derive": { "from": "ts-three-tier@1.1.0", "layers": { "domain": "src/domain/**", "ports": "src/ports/**", "adapters": "src/adapters/**" }, "allow": [["adapters", "ports"], ["ports", "domain"]] }`
into plan.json. The harness writes that bundle into `tools/bundle/project/` with the shipped bundle's linters and commands and your layer table, and proves the layer check with examples it generates. You may change the layers and the directions, never the tools.
- The plan check copies the bundle into `tools/bundle/<id>/` and checks it; the human approves it with the plan. Read its `bundle.json`: its layers (the folders each layer owns, and which layer may use which) bind your step files. Put each file in the layer the bundle says.
- If the bundle needs tools (`requires`), run the project command `bundle-tools` once through the `check` tool: it installs exactly the versions the bundle was tested with. That is the only install allowed.
- Your own `tools/lint-rules.mjs` still comes on top: the bundle's rules are general, yours come from this contract. Do not copy the bundle's rules into it.

Shape of the parts you write (the starter keys stay as they are):
```json
{ "name": "…",
  "budget": { "minutes": 20, "turns": 40, "tokens": 40000, "maxOverruns": 2 },
  "cap": { "runTokens": 300000 },
  "milestones": [ { "id": "M1", "goal": "…", "gate": "node factory/acceptance/m1-….test.mjs", "approach": false,
      "steps": [ { "id": "model", "goal": "…", "files": ["src/cube.js"] },
                 { "id": "page", "goal": "…", "files": ["index.html"], "needs": ["model"], "check": "node factory/acceptance/m1-….test.mjs" } ] },
    { "id": "M2", "goal": "…", "gate": "node factory/acceptance/m2-….test.mjs", "needs": ["M1"], "steps": [ … ] },
    { "id": "M3", "goal": "…", "gate": "node factory/acceptance/m3-….test.mjs", "needs": ["M1"], "steps": [ … ] } ],
  "tryout": { "kind": "web", "start": "static", "url": "/index.html" },
  "humanGates": ["what only a human can judge"] }
```
When the tests are listed in `factory/tests.json` (Go, Java, TypeScript), a gate runs that milestone's files with the runner the list names, and must name each of them by its file, its folder or its class: `go test -count=1 ./factory/acceptance/m1`, `mvn -o -q -B test -Dtest=M1WordsTest,M1LinesTest`, `node --experimental-strip-types factory/acceptance/m1-words.test.ts`.

Check your work with `/factory validate` in mind: every gate file must exist and be used, every `needs` must name an earlier milestone (or stage), and plan.json must stay valid JSON.
Then stop.

If you find a contradiction, a gap, or a choice that is the human's to make: stop and ask with the `ask_human` tool (options, your recommendation first). Do not bury the question in a message, and do not decide it yourself. After the answer, update the earlier documents it affects (`factory/draft/DECISIONS.md`, `factory/CONTRACT.md`) before you continue.
