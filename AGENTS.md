# For agents working on this repository

Read `CONTRIBUTING.md` before you change anything. The rules below are held by code: `npm run lint` and `npm test` fail when one is broken, so check with them before you commit.

## Where things go

- **No source file in the repository root.** The harness is in `src/`: `src/index.ts` is the pi extension, and every other module is a `.ts` file in exactly one folder of `src/`, one level deep.
- **The folders of `src/` are ordered in tiers** (`scripts/layout.json`):
  `core`, `sessions`, `store` < `plan` < `project` < `flow` < `view` < `context` < `planning` < `adapt` < `run`, `window`, `cli` < `src/index.ts`.
  A module imports values only from its own folder or from a folder in an earlier tier. Type-only imports are free. When a module needs something from a later tier, pass it in as an argument (see the host pattern in `CONTRIBUTING.md`).
- **A new module** goes into the folder its job belongs to (the table in `CONTRIBUTING.md` says what each folder is for), joins `test/coverage.json`, and gets its test in the folder of the same name under `test/unit/`.
- **Shipped files are found from `ROOT`** in `src/core/paths.ts`. Do not compute a path from `import.meta.url` in another module.
- **Tooling** is in `scripts/`, **tests** in `test/` (`unit/` mirrors `src/`; `harness/`, `e2e/` and `fixtures/` are grouped by kind), **what pi-factory ships to projects** in `stages/`, `flows/`, `bundles/`, `web/` and `assets/`.

## What you may not do on your own

- Do not add an entry to the repository root, a folder to `src/`, or a tier: these are changes to `scripts/layout.json`, and only a person decides them. If your work seems to need one, stop and ask.
- Do not weaken `scripts/check-layout.mjs`, `scripts/layout.json`, `test/unit/scripts/layout.test.ts`, the coverage policy or the CI workflow to make a change pass. Fix the change.
- Do not turn a value import into a "type" import that is not one, or move code into `src/index.ts` to get around a tier.

## Before you commit

```bash
npm run check
```

It runs the type check, lint with the layout check (it names what to do about each fault), the docs build, and the tests your change since `origin/main` reaches (`scripts/affected.mjs` picks them from imports and named paths; `CONTRIBUTING.md` says how). `npm run check -- --full` runs everything; the check picks that on its own when the change touches what every test hangs on. Before a merge: `scripts/clean-check/run.sh`, the same check on a fresh clone in a container. Do not edit `scripts/affected.json` to make a check smaller: a test that is not picked and should be is fixed by naming the file it uses.
