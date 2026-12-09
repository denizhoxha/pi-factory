# pi-factory

**You approve the plan. Code enforces it. The model does the work in between.**

pi-factory is a harness for the [pi](https://pi.dev/) coding agent. You say what you want built or changed, in a new folder or in a project you already have, answer a few questions, and approve a contract, its tests and a plan. The harness then runs AI workers milestone by milestone (several at once where the plan says they are independent), through gates, reviews and budgets that are checked by code, and shows everything in one window.

**Documentation: <https://denizhoxha.github.io/pi-factory/>**

![The Factory window after a finished build](docs/img/06-build.png)

## Get started

You need macOS, Node.js 22 or newer, git, and pi 1.8 or newer with a model connected.

```bash
pi install git:github.com/denizhoxha/pi-factory
mkdir my-product && cd my-product
pi "/factory ui"
```

To change a project you already have, commit your work and run `pi "/factory ui"` at the root of its repository instead: planning then starts with Discovery, which reads the project and runs its install, build and test commands, and the existing suite guards every milestone ([Change an existing project](https://denizhoxha.github.io/pi-factory/getting-started.html#change)).

Then follow [Getting started](https://denizhoxha.github.io/pi-factory/getting-started.html), which shows what you should see after every step.

## What it does

1. **You decide what "correct" means.** pi interviews you, then writes a contract with numbered requirements and a test for each. You approve them. In an existing project pi first reads the code, and the contract also says what must not change, pinned by tests that pass on today's code.
2. **The tests get tested.** A fresh worker builds a throwaway version from the contract alone; small bugs are planted in it; the tests must catch at least 80%.
3. **The factory builds it.** Workers build each milestone in their own git worktree. A gate runs the tests, a reviewer reads the change, a fixer repairs findings, then it is committed. A plan can pull in a [bundle](https://denizhoxha.github.io/pi-factory/writing-bundles.html) of ready-made checks for its kind of project, for example a three-tier TypeScript app whose layers may only import in allowed directions.
4. **You try the result.** The harness starts the finished product and checks that it answers. You, or an agent, mark what only a person can judge. Nothing is merged before that.

More: [How it works](https://denizhoxha.github.io/pi-factory/how-it-works.html) · [The window](https://denizhoxha.github.io/pi-factory/window.html) · [Reference](https://denizhoxha.github.io/pi-factory/reference.html)

## Not a sandbox

The file and command checks stop honest mistakes, not a determined attacker. Run pi in a container if you need isolation.

## Built on the work of others

pi-factory adapts the ideas of Gojko Adzic's [lights-on software factory](https://github.com/gojko/lights-on-software-factory) to the [pi](https://github.com/earendil-works/pi) agent created by Mario Zechner, with planning practices from Matt Pocock's [skills](https://github.com/mattpocock/skills). The window is drawn with [Glimpse](https://github.com/hazat/glimpse). The [acknowledgements](https://denizhoxha.github.io/pi-factory/acknowledgements.html) say what was taken from whom.

## Working on pi-factory

```bash
npm ci --ignore-scripts
npm run bundle-tools     # once: the tools the shipped bundles are tested with (needs the network)
npm test                 # unit and harness tests, with the coverage policy
npm run test:e2e         # one project from an idea to a delivered milestone (slow)
npm run test:mutation    # mutation score of the pure modules
npm run typecheck && npm run lint
```

No model is called: pi and its workers are replaced by a fake pi and a fake worker. CI runs all of this on every push and pull request, on macOS (supported) and Linux (reported only), with Node 22 and the newest Node.

The coverage policy is enforced by code (`test/coverage.json`):

- `regulator.ts`, `decide.ts`, `planning.ts`, `metrics.ts`, `build.ts`, `tryout.ts`, `bundles.ts`, `bundles/js-plain/lint.mjs` and `bundles/ts-three-tier/lint-rules.mjs` stay at **100%** of lines, branches and functions.
- `index.ts`, `ui.ts` and `db.ts` have a stored floor that may only go up. `npm run test:update` raises it after an improvement.
- Every coverage exclusion carries its reason on the same line, and CI lists them.
- The mutation score of the pure modules is at least 80% and may only go up (`test/mutation.json`).

[CONTRIBUTING.md](CONTRIBUTING.md) explains the fake pi, the fake worker, and how to add a test or a coverage exclusion.

## Working on the documentation

The site in `docs/` is plain files. Page bodies are in `docs/_src/`; `node scripts/build-docs.mjs` wraps them with the shared navigation. `scripts/doc-shots.mjs` rebuilds the pages the screenshots are taken from, out of a real finished project.

## Licence

MIT
