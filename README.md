# pi-factory

**You approve the plan. Code enforces it. The model does the work in between.**

pi-factory is a harness for the [pi](https://pi.dev/) coding agent. You say what you want, answer a few questions, and approve a contract, its tests and a plan. The harness then runs AI workers milestone by milestone, through gates, reviews and budgets that are checked by code, and shows everything in one window.

**Documentation: <https://denizhoxha.github.io/pi-factory/>**

![The Factory window after a finished build](docs/img/06-build.png)

## Get started

You need macOS, Node.js 22 or newer, git, and pi 1.8 or newer with a model connected.

```bash
pi install git:github.com/denizhoxha/pi-factory
mkdir my-product && cd my-product
pi "/factory ui"
```

Then follow [Getting started](https://denizhoxha.github.io/pi-factory/getting-started.html), which shows what you should see after every step.

## What it does

1. **You decide what "correct" means.** pi interviews you, then writes a contract with numbered requirements and a test for each. You approve them.
2. **The tests get tested.** A fresh worker builds a throwaway version from the contract alone; small bugs are planted in it; the tests must catch at least 80%.
3. **The factory builds it.** Workers build each milestone in their own git worktree. A gate runs the tests, a reviewer reads the change, a fixer repairs findings, then it is committed.
4. **You try the result.** The harness starts the finished product and checks that it answers. You, or an agent, mark what only a person can judge. Nothing is merged before that.

More: [How it works](https://denizhoxha.github.io/pi-factory/how-it-works.html) · [The window](https://denizhoxha.github.io/pi-factory/window.html) · [Reference](https://denizhoxha.github.io/pi-factory/reference.html)

## Not a sandbox

The file and command checks stop honest mistakes, not a determined attacker. Run pi in a container if you need isolation.

## Built on the work of others

pi-factory adapts the ideas of Gojko Adzic's [lights-on software factory](https://github.com/gojko/lights-on-software-factory) to the [pi](https://github.com/earendil-works/pi) agent created by Mario Zechner, with planning practices from Matt Pocock's [skills](https://github.com/mattpocock/skills). The window is drawn with [Glimpse](https://github.com/hazat/glimpse). The [acknowledgements](https://denizhoxha.github.io/pi-factory/acknowledgements.html) say what was taken from whom.

## Working on the documentation

The site in `docs/` is plain files. Page bodies are in `docs/_src/`; `node scripts/build-docs.mjs` wraps them with the shared navigation. `scripts/doc-shots.mjs` rebuilds the pages the screenshots are taken from, out of a real finished project.

## Licence

MIT
