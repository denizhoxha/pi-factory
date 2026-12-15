# pi-factory

**You approve the plan. Code enforces it. The model does the work in between.**

pi-factory is a harness for the [pi](https://pi.dev/) coding agent. You say what you want built or changed, in a new folder or in a project you already have, answer a few questions, and approve a contract, its tests and a plan. The harness then runs AI workers milestone by milestone (several at once where the plan says they are independent), through gates, reviews and budgets that are checked by code, and shows everything in one window.

**Documentation: <https://denizhoxha.github.io/pi-factory/>**

![The Factory window after a finished build](docs/img/06-build.png)

## Get started

You need macOS with the Xcode Command Line Tools (`xcode-select --install`; they build the window), Node.js 22.18 or newer, git, and pi 1.8 or newer with a model connected.

```bash
pi install git:github.com/denizhoxha/pi-factory
mkdir my-product && cd my-product
pi "/factory ui"
```

To change a project you already have, commit your work and run `pi "/factory ui"` at the root of its repository instead: planning then starts with Discovery, which reads the project and runs its install, build and test commands, and the existing suite guards every milestone ([Change an existing project](https://denizhoxha.github.io/pi-factory/getting-started.html#change)).

Then follow [Getting started](https://denizhoxha.github.io/pi-factory/getting-started.html), which shows what you should see after every step.

## What it does

1. **You decide what "correct" means.** pi interviews you, then writes a contract with numbered requirements, a design (the modules, the files each owns, who uses whom) that code holds the plan to, and a test for each requirement. You approve them. In an existing project pi first reads the code, and the contract also says what must not change, pinned by tests that pass on today's code.
2. **The tests get tested.** A fresh worker builds a throwaway version from the contract alone; small bugs are planted in it; the tests must catch at least 80%.
3. **The factory builds it.** Workers build each milestone in their own git worktree. A gate runs the tests, a reviewer reads the change, a fixer repairs findings, then it is committed. A plan can pull in a [bundle](https://denizhoxha.github.io/pi-factory/writing-bundles.html) of ready-made checks for its kind of project, for example a three-tier TypeScript app whose layers may only import in allowed directions.
4. **You try the result.** The harness starts the finished product and checks that it answers. You, or an agent, mark what only a person can judge. Nothing is merged before that.
5. **You see what it cost.** Every session is saved with its model, tokens, time and cost. The Metrics tab adds them up, in total and per model.

## Your company's way, on top

The planning stages are data: a **flow**. pi-factory ships a standard flow for a new product and one for a change. A team that works another way brings its own as a **pack**; [`examples/bmad/`](examples/bmad/) is a worked example, a pack that plans the BMad Method way.

- **Write a flow.** A project adds its own checks, stages, hooks and build stages in `factory/flow.json`. A flow can leave out the interview when it plans from a document ([Writing a flow](https://denizhoxha.github.io/pi-factory/writing-flows.html)).
- **Sign-offs.** A flow declares the decisions only a person can make: a security review before a milestone is committed, a product owner's validation before the run is done. The run pauses with a card in the window, and the harness records who answered. A model cannot sign ([Sign-offs](https://denizhoxha.github.io/pi-factory/writing-flows.html#signoffs)).
- **Adapt once.** `/factory adapt`, or the Adapt… button in the window, lets a model draft a pack from a framework's repository or documentation and your own description of how you ship. It asks you what the description leaves open, code checks the pack, and you approve it ([Adapt](https://denizhoxha.github.io/pi-factory/adapt.html)).
- **Publish, then install everywhere.** `/factory adapt publish <repository> --push` puts the pack into a git repository under a tag. Everyone else runs `/factory flow add <id> git:<repository>#<tag>` once; the pack is then in the window's Flow list in every project, and each project keeps its own pinned copy ([Publish](https://denizhoxha.github.io/pi-factory/adapt.html#publish), [Install](https://denizhoxha.github.io/pi-factory/adapt.html#install)).
- **Choose a flow.** The Flow list on the Start tab names the flow a plan will run. A project that holds a flow of its own is asked once which one to use ([Choosing the flow](https://denizhoxha.github.io/pi-factory/writing-flows.html#choose)).

Eight rules hold whatever a flow adds: approved files are locked, every requirement has a test, tests fail first and are tested, a gate is an exit code, sessions get only what the plan allows, a step writes only its files, nothing is committed while red, and a person approves, signs off and accepts ([the rules](https://denizhoxha.github.io/pi-factory/how-it-works.html#rules)).

## Documentation

| Page | What it is for |
|---|---|
| [Getting started](https://denizhoxha.github.io/pi-factory/getting-started.html) | Your first run, with a picture after every step. |
| [How it works](https://denizhoxha.github.io/pi-factory/how-it-works.html) | The eight rules, planning, the test check, the build, sign-offs, cost. |
| [The window](https://denizhoxha.github.io/pi-factory/window.html) | Every tab and what it is for. |
| [Reference](https://denizhoxha.github.io/pi-factory/reference.html) | Every command, the plan file, the flow file, the files in a project, your settings. |
| [Writing a flow](https://denizhoxha.github.io/pi-factory/writing-flows.html) | Stages, checks, hooks, sign-offs, packs, and the BMad pack as an example of onboarding an existing process. |
| [Adapt](https://denizhoxha.github.io/pi-factory/adapt.html) | One real adapt run step by step, then publish and install. |
| [Using bundles](https://denizhoxha.github.io/pi-factory/using-bundles.html) | How a plan picks ready-made checks for its kind of project, and what they do in a run. |
| [Writing a bundle](https://denizhoxha.github.io/pi-factory/writing-bundles.html) | How to write a bundle of ready-made checks for a kind of project. |
| [Benchmark](https://denizhoxha.github.io/pi-factory/benchmark.html) | SWE-bench Verified Mini through the factory on autopilot, graded by the official harness, in one command. |

## The window

The Factory window is a native window that pi opens on your machine, drawn with Glimpse; there is no web version. It is built and used on macOS. On Linux it opens through Chromium, so far only tried; Windows is untried. Without a window, every step also works from pi's terminal ([where the window runs](https://denizhoxha.github.io/pi-factory/window.html#where)).

## Not a sandbox

The file and command checks stop honest mistakes, not a determined attacker. Run pi in a container if you need isolation.

## Built on the work of others

pi-factory adapts the ideas of Gojko Adzic's [lights-on software factory](https://github.com/gojko/lights-on-software-factory) to the [pi](https://github.com/earendil-works/pi) agent created by Mario Zechner, with planning practices from Matt Pocock's [skills](https://github.com/mattpocock/skills). The window is drawn with [Glimpse](https://github.com/hazat/glimpse). The [acknowledgements](https://denizhoxha.github.io/pi-factory/acknowledgements.html) say what was taken from whom.

## Working on pi-factory

```bash
npm ci --ignore-scripts
npm run bundle-tools     # once: the tools the shipped bundles are tested with (needs the network)
npm run check            # before a commit: type check, lint, docs, and the tests your change reaches
npm test                 # unit and harness tests, with the coverage policy
npm run test:e2e         # one project from an idea to a delivered milestone (slow)
npm run test:mutation    # mutation score of the pure modules
npm run typecheck && npm run lint
```

No model is called: pi and its workers are replaced by a fake pi and a fake worker. CI runs all of this on every push to main and every pull request, on Linux, with Node 22 and the newest Node. macOS, the platform the window is built and used on, is not in CI: its hosted runners are not free for this repository. Run the same set on a Mac, or in a Docker container, before you merge.

The coverage policy is enforced by code (`test/coverage.json`): the modules that hold the rules (regulator, planning, flows, packs, bundles, the graph, the allow-list and more) stay at 100% of lines, branches and functions; `src/index.ts`, `src/store/db.ts` and the parts of the run split out of `index.ts` have a floor that may only go up; every coverage exclusion says why; and the mutation score of the pure modules is at least 80% and may only go up (`test/mutation.json`).

[CONTRIBUTING.md](CONTRIBUTING.md) explains the fake pi, the fake worker, and how to add a test or a coverage exclusion.

## Working on the documentation

The site in `docs/` is plain files. Page bodies are in `docs/_src/`; `node scripts/build-docs.mjs` wraps them with the shared navigation, and `node scripts/check-docs.mjs` checks every picture and link in the built pages. The pictures are the real window page, filled by the harness's own code from a real run or a sample project; [CONTRIBUTING.md](CONTRIBUTING.md#documentation-pictures) says which script makes which picture, and how to make them again.

## Licence

MIT
