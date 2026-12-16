# Planning with Agile: Plan

The import wrote the milestones of `factory/plan.json` from the stories: one milestone per story, in an order that respects every prerequisite, each with its `id`, `gate`, `needs` and `requirements`. Keep those four fields exactly as they are: a stage check refuses a plan where they differ from the import. The architecture document in `_agile-output/` says which files and modules exist; use it for the steps.

Complete the plan around the milestones, as for any factory plan:
- Split every milestone into `steps`: each step is one topic in one to four files, with `id`, `goal`, `files` and `needs` (steps of the same milestone whose output it uses). Code derives which steps run in parallel.
- Give a step a `check` when a gate file or a command tells whether that step alone is done.
- Mark a milestone `"approach": true` when the architecture leaves a real choice of method.
- Set `budget` and `cap` from the size of the work; small is better.
- Keep the starter keys the harness wrote (`lint`, `rules`, `commands`) and add to them: project lint rules in `tools/lint-rules.mjs` taken from the contract's Decisions (each architecture decision code can check), project commands, and `tryout` (how a person starts and tries the result: kind web, api, cli or none).
- List in `humanGates` what only a person can judge when the build is done, at least one entry. In this way of working a person marks a story done; here that person tries the result and ticks these lines. Write one line per story that has something to see or to feel, each a thing a person can check in a minute (`"M2: removing an item that is not in the cart reads as a clear message, not an error dump"`), not a test the gate already runs.
- Pick a bundle only when one fits the architecture. Available:
{bundles}

Check your work: every gate file must exist and be used, every `needs` must name an earlier milestone, and plan.json must stay valid JSON. Then stop.

If you find a contradiction or a choice that is the human's to make, ask with the `ask_human` tool (options, your recommendation first).
