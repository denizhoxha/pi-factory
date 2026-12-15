# Contributing to pi-factory

pi-factory promises that code enforces what the human approved. The test suite is how the factory holds itself to the same promise. This page explains how it works and how to extend it.

## Running the tests

```bash
npm ci --ignore-scripts      # TypeScript and Node types; no native build is needed for the tests
npm run bundle-tools         # once: the tools the shipped bundles are tested with, into .cache/bundle-tools/ (needs the network)
                              # (their full dependency tree is pinned by scripts/bundle-locks/<id>.json, installed with npm ci)
npm test                     # unit + harness tests, then the coverage policy
npm run test:e2e             # slow: one project from an idea to a delivered milestone
npm run test:mutation        # mutation score of the pure modules (several minutes)
npm run typecheck            # tsc --noEmit
npm run lint                 # this repository, linted with the starter linter every project gets
```

The fast way, before a commit and before a merge, is one command (below):

```bash
npm run check                # what your change since origin/main can have broken, and nothing else
npm run check -- --full      # everything: type check, lint, docs, unit, harness and end-to-end tests
scripts/clean-check/run.sh   # the same check on a fresh clone of the commit, in a container that is thrown away
```

Node 22.18 or newer runs the `.ts` files directly; Node's built-in test runner and coverage are used, so there is no test framework to install. No test calls a model or needs a network (`npm run bundle-tools` does, once).

## Testing only what changed

`npm run check` (`scripts/check.mjs`, issue #249) always runs the type check, lint with the layout check, and the docs build. Then it asks `scripts/affected.mjs` which tests the change since `origin/main` reaches, prints them with the changed files that reach each one, and runs them: unit and harness tests with coverage, and end-to-end tests, at the same time. Every step has a time limit, and the times are printed at the end.

How the tests are picked. Nothing is guessed and no model is asked:

- **A file depends on what it names**: every import (type-only imports aside: they are gone at run time, and the type check always runs), and, outside `src/`, every path of a repository file or folder written in its text (a test that starts `scripts/swebench/run.mjs`, reads `test/fixtures/adapt`, copies `bundles/js-plain/lint.mjs`).
- **A test runs when a changed file is reachable from it** over those names.
- **`scripts/affected.json` holds what names cannot show**: the files whose change runs everything, the folders whose entries are found by name at run time (a change in `bundles/go-service/` reaches every file that writes the word `go-service`), docs (the docs build checks them), plain text, and tooling without a test.
- **When nothing shows who uses a changed file, or a file was removed, everything runs.**

What that means in practice:

| You change | What runs |
|---|---|
| A module of `src/` | The unit tests that import it, directly or through other modules, and every harness and end-to-end test: those start the whole extension (`test/harness/fake-pi.ts` imports `src/index.ts`), so every module can change what they do. |
| A shipped bundle other than `js-plain`, or its lock file | The tests that write its name: `test/unit/project/bundles.test.ts`, its end-to-end test, a few more. |
| A test, a test helper, a fixture, a script | The tests that name it. |
| `docs/`, a `.md` file in the root | No test: the docs build and lint. |
| `package.json`, the lock file, `tsconfig.json`, the workflow, the check's own scripts, the coverage policy, `stages/`, `web/`, `assets/`, `bundles/js-plain/` | Everything. |

**When everything runs.** On its own when the change touches what every test hangs on (the last row), when a file was removed, and when nothing shows who uses a changed file. On `main` after every merge and every night, in CI. And when you ask: `npm run check -- --full`. The check before a merge is the affected check on a fresh clone (`scripts/clean-check/run.sh`).

An affected run holds the coverage policy for the changed files: every test that loads one of them is in the run, so their numbers are the full run's. The full run holds it for every file.

When a test is not picked and should have been, the fix is a name: write the path of the file the test uses in the test (`join(REPO, "scripts/x.mjs")`, not `join(REPO, "scripts", "x.mjs")`), or add the folder to `scripts/affected.json`. `test/unit/scripts/affected.test.ts` holds the rules against this repository.

### The clean check

`scripts/clean-check/run.sh` clones the current commit into a new container and runs `npm run check` there (`--full`, `--base REF` and `--serial` are passed on). What is not committed is not checked. Two things are kept between runs, so nothing is downloaded twice: the image `pi-factory-check` with Node, Chromium, Python, Go, Java 21 and Maven (built on the first run, and again when `scripts/clean-check/` changes), and the Docker volume `pi-factory-check-cache` with the caches of npm, pip, Go and Maven and the tools of the bundles. `bundle-tools` installs again only what a bundle's pinned versions changed. `--no-cache` empties the volume, `--rebuild` builds the image again. Behind a proxy with its own certificate, set `HTTPS_PROXY` and name the certificate in `CA_FILE`.

## Layout

| Folder | What is in it |
|---|---|
| `src/` | The harness. `src/index.ts` is the pi extension; every other module is in a folder of `src/` (below). |
| `test/unit/` | One file per module, in a folder with the name of the module's folder in `src/` (`test/unit/plan/graph.test.ts` tests `src/plan/graph.ts`); `test/unit/scripts/` tests the tooling. The pure modules are tested as plain functions. |
| `test/harness/` | `src/index.ts` driven through the fake pi, with the fake worker in place of pi workers. |
| `test/e2e/` | One small project from `/factory new` to a delivered milestone with a commit. |
| `test/fixtures/` | The fake worker (`fake-pi.mjs`). |
| `test/helpers.ts` | Temp project folders, a valid plan, a contract. |
| `test/coverage.json` | The coverage policy: which files must stay at 100%, and the stored floors of the others. |
| `test/mutation.json` | The mutation policy: the test files of each pure module, and the stored scores. |
| `bundles/` | The shipped bundles. `test/unit/project/bundles.test.ts` runs every example of each one (bad must be reported, good must pass) with the real tools. |
| `flows/` | The shipped flows (`standard`, `standard-change` and the path flows). `moved.json` names the packs that were shipped once and where they are fetched from now. |
| `examples/` | Packs that show how an existing process is brought to the factory. They are not shipped: a project fetches one as it fetches any company's pack. `examples/bmad/` is the `bmad` pack, with its vendored BMad skills, its import script and its self-test. |
| `stages/` | The prompts the stages and agents send, one file each. A project or pack can replace any of them. |
| `web/index.html` | The whole window: one page, filled with the state `src/view/ui.ts` builds. |
| `scripts/` | The documentation build (`build-docs.mjs`) and its link check (`check-docs.mjs`), the picture scripts, their capture step (`capture.mjs`) and their sample projects (below), coverage, mutation, the check (`check.mjs`, `affected.mjs` with `affected.json`, `clean-check/`), and `self-host/`. |

## The structure of the source, and the check that holds it

No source file is in the repository root. The harness is in `src/`, in folders that are ordered in tiers (issue #211):

| Tier | Folder | What is in it |
|---|---|---|
| 1 | `src/core/` | Building blocks that use nothing else: `paths.ts` (where the shipped folders are), `regulator.ts` (shell command rules), `treeguard.ts`, `rules.ts` (the eight rules). |
| 1 | `src/sessions/` | The pi sessions the factory starts: `allowlist.ts`, `capabilities.ts`, `codesearch.ts`, `thinking.ts`, `decide.ts`, `metrics.ts`. |
| 1 | `src/store/` | `db.ts`, the SQLite store. |
| 2 | `src/plan/` | The plan as data: `graph.ts`, `sizing.ts`, `commands.ts`, `downloads.ts`, `tryout.ts`. |
| 3 | `src/project/` | The project being worked on: `brownfield.ts` (an existing repository), `bundles.ts`. |
| 4 | `src/flow/` | Flows and packs: `flow.ts`, `packs.ts`, `signoff.ts`, `userconfig.ts`. |
| 5 | `src/view/` | What the window shows, derived from files: `ui.ts`, `build.ts`, `flowview.ts`. |
| 6 | `src/context/` | What an agent is told: `context.ts`, `knowledge.ts`, `experience.ts`. |
| 7 | `src/planning/` | The planning phase: `planning.ts` (stage checks, the plan validator, the mutation engine), `testcheck-run.ts`. |
| 8 | `src/adapt/` | `adapt.ts`, `publish.ts`. |
| 9 | `src/run/` | The parts of a run: `git.ts`, `guard.ts`, `stages.ts`, `workers.ts`, `graph-run.ts`, `signoff-run.ts`, `autopilot.ts`. |
| 9 | `src/window/` | `window.ts`, the bridge to the Factory window. |
| 9 | `src/cli/` | `command.ts`, the `/factory` command. |
| top | `src/index.ts` | The pi extension (`pi.extensions` in `package.json`): the run's state, wired to everything above. |

The rules, all held by `scripts/check-layout.mjs` from the table in `scripts/layout.json`:

- **The root holds only what is on the list** (`root` in `scripts/layout.json`): the docs, the scripts, the tests, `src/`, and what pi-factory ships to projects (`stages/`, `flows/`, `bundles/`, `web/`, `assets/`). A new `.ts` file in the root fails the check.
- **A source file is a `.ts` file in one folder of `src/`**, one level deep, and its name is unique in `src/`, so that "`planning.ts`" in a comment or a message means one file.
- **A module imports values only from its own folder or from a folder in an earlier tier.** Folders in the same tier do not import each other. Type-only imports (`import type`, or `import { type X }`) are free: they are gone at run time, and the parts of a run know the types of `src/index.ts` this way (the host pattern below). When a module needs something from a later tier, it gets it as an argument.
- **Nothing in `src/` imports from outside `src/`**, and no module computes "the folder I am in" to find a shipped file: `ROOT` in `src/core/paths.ts` is the package root.
- **`test/unit/` mirrors `src/`**: a unit test is in the folder with the name of the folder it tests. Harness and end-to-end tests are not mirrored: each drives the whole harness, so it belongs to a journey and not to a folder.

The check runs in `npm run lint`, in `npm test` (`test/unit/scripts/layout.test.ts`) and so in CI, and it says what to do about each fault. To add a module, put it in the folder its job belongs to, add it to `test/coverage.json`, and put its test in the same folder of `test/unit/`. A new folder, a new tier or a new root entry is a change to `scripts/layout.json`: that is a change of the architecture, so a person decides it, and the pull request says so.

## Where the code is

`src/index.ts` is the pi extension: it holds the run's state and wires pi's events, the `/factory` command and the window to the modules. The modules in the folders beside it each do one job and take what they need as arguments, so they are tested as plain functions in `test/unit/`. `src/index.ts` was split along its seams in #149. The parts that moved out take the run's state through a host object: getters for what they read (setters for what they change), and the operations they call, typed as `src/index.ts` declares them. These are:

| Module | What it does |
|---|---|
| `src/run/git.ts` | The run's git: its own branch, a worktree per worker, merging a worker's work (and dropping files outside its step's list), one git job at a time. `runGit(deps)` keeps whether git is on, the branch and the commit identity. Tested against a real git in a temp folder. |
| `src/run/guard.ts` | What a session may do with a tool. pi's `tool_call` hook asks `toolCallVerdict(event, deps)` before every call: locked files, the human's prompts, flows and settings, the test check's reference, the plan's shell rules, a worker's file list and its MCP servers. What the process is (worker, read-only, spawned, …) comes in as a `Session`, read from its environment once by `src/index.ts`. |
| `src/window/window.ts` | The window bridge: `handleWindowMessage(msg, ctx, host)` handles every message the Factory window sends, by its `type`. `src/index.ts` passes a `WindowHost`: the state as getters (and setters for what a click changes, such as the open question), and the operations the window calls. Tested with a recording host. |
| `src/run/stages.ts` | The pipeline stages of a milestone, between its green gate and its commit: `look` (one read-only agent), `runFix` (a fixer in its own worktree) and `runStage` (rounds and fix cycles). `makeStages(host)` gets the run's state and operations. |
| `src/run/signoff-run.ts` | The flow's sign-offs during a run (#113): what is asked before a milestone's commit, before the run is done and on the approval screen, and what an answer does. The records themselves are `src/flow/signoff.ts`. `makeSignoffRun(host)`. |
| `src/run/workers.ts` | The workers of a run: a red milestone with steps goes to parallel workers wave by wave, each in its own worktree, with rework from the gate's evidence; then the main session. Also the final checker, and `advance()`, which finds the next milestone to build. `makeWorkers(host)`. |
| `src/run/graph-run.ts` | Graph runs (#2): milestones whose needs are delivered are built at the same time, each in its own worktree, and merged in plan order, with every delivered gate checked again after each merge. `makeGraphRun(host)`. |
| `src/cli/command.ts` | The `/factory` command: `factoryCommand(args, ctx, host)` reads what the person typed and calls the harness. The help text is `src/plan/commands.ts`; `test/unit/cli/help.test.ts` checks that it names every subcommand. |
| `src/planning/testcheck-run.ts` | The test check while planning (#120): the reference built outside the project, the tests run against it and against planted bugs, the quick look that is the price of skipping it, and accepting a rate. The pure parts (mutants, reach) are `src/planning/planning.ts`. `makeTestcheckRun(host)`. |

## The fake pi

`test/harness/fake-pi.ts` builds the object pi hands an extension: `on`, `registerTool`, `registerCommand`, `exec` (which really runs the command, so gates and git are real), `sendUserMessage` and `sendMessage` (recorded in `sent` and `messages`). `ctx(dir)` gives the context a hook or command receives; `ui.notify` is recorded in `notes`.

```ts
const f = await loadHarness();                    // a fresh copy of the harness in a fake pi
await f.factory("approve", f.ctx(dir, { hasUI: true }));
await f.factory("run", f.ctx(dir));
const r = await f.emit("agent_before_settle", { entries: [] }, f.ctx(dir));   // pi's events, as pi would send them
```

`src/index.ts` reads some settings from the environment when it loads (worker mode, read-only mode). A test that needs one sets the variable at the top of its own file: the test runner runs every file in its own process. See `worker-mode.test.ts`.

## The fake worker

The harness starts each worker as `node <process.argv[1]> --mode json -p … <prompt>`. `useFakeWorker(rules, dir)` points `process.argv[1]` at `test/fixtures/fake-pi.mjs`, which speaks pi's `--mode json` event stream and makes scripted edits. The first rule whose `match` (a regex) is found in the prompt, and that has uses left, decides what it does:

```ts
useFakeWorker([
  { match: "^Step M1/b:", times: 1, write: { "b.js": "wrong\n" }, text: "DONE" },   // the first attempt is wrong
  { match: "^Step M1/b:", write: { "b.js": "B\n" }, text: "DONE" },                // the rework fixes it
  { match: "^You are the reviewer", text: "MUST-FIX: …" },
], dir);
```

Other fields: `tokens` (output tokens it reports), `exit`, `sleepMs`, `waitFor` (a file: the worker has said everything but does not end before the test writes that file, so a test of a running session does not depend on timing), `think` (characters of thinking), `stopReason`, `stderr`, `cost`, `saveCalls` (its writes are saved in the session file with their content, as pi saves tool calls), `error` (the provider's error text: the model call fails and nothing is answered), `onTerm` (its exit code when the harness terminates it during `sleepMs`; pi exits with 0 then). Like pi, it saves its session in `factory/.sessions/`: the prompt and the turn that answers it, with its tokens, its cost and its model (the one the harness names with `--model`, else `fake/fake-model`), so the Metrics tab has something to count. `log()` returns one line per worker that ran: which rule, which step, its folder, and whether it was limited to files or read-only.

## Recording fixtures from a real pi

The worker streams in the fake are written by hand, after pi 1.8's `--mode json` output. To check them against a real pi, run a worker yourself and compare the event types and fields the harness reads (`message_update`, `tool_execution_start`, `message_end` with `usage`):

```bash
pi --mode json -p "Write hello.txt with the word hi, then say DONE" > /tmp/stream.jsonl
```

When the minimum pi version changes, compare again and update `fake-pi.mjs`.

## Coverage policy

`npm test` runs the suite with Node's coverage and then `scripts/coverage.mjs` checks `test/coverage.json`:

- Files under `full` must stay at 100% of lines, branches and functions.
- Files under `ratchet` must not fall below their stored floor. After you raise their coverage, run `npm run test:update` and commit the new floors.
- A new source file must be added to one of the two lists.

Node counts lines coarsely in this code base (many statements share a line), so branches are the number to watch.

## Adding a coverage exclusion

A line that cannot be reached is deleted. If it must stay (a guard, a timeout too slow for the suite), exclude it with Node's comment and say why on the same line:

```ts
/* node:coverage ignore next */ // why: the 45 s wait for a product that never answers is too slow for the suite
```

`scripts/coverage.mjs` fails on an exclusion without `why:`, counts them, and lists them in the CI job summary, so every exclusion is visible in review.

## Mutation testing

`npm run test:mutation` uses the factory's own mutation engine (`listMutants` in `src/planning/planning.ts`): every mechanical change it can make to a pure module (`===` to `!==`, `<` to `>=`, `&&` to `||`, a number plus one, …) is applied in a scratch copy, and the module's unit tests must fail. The score must reach the stored one in `test/mutation.json`, and never less than 80%. CI runs it nightly and on pull requests labelled `mutation`. `--update` stores a higher score.

## The eight rules

`src/core/rules.ts` names the eight rules no flow can switch off (issue #43), with the functions that hold each one today. `test/harness/rules.test.ts` attacks every rule once, through the fake pi, in a test whose name starts with the rule's id (`R4: …`); a further test checks there is exactly one per rule. A change that weakens a rule makes its attack pass, so that test fails. If you move or rename a function a rule names, update `enforcedBy`: `test/unit/core/rules.test.ts` checks the names still exist.

## Bugs found by tests

A test may show a bug in the harness. Do not change behaviour in the same pull request as the tests: file an issue, and keep the test as a `todo` test that names it, so the suite stays green and the bug stays visible:

```ts
test("bareWait sees `while :;` as an endless loop", { todo: "bug #11" }, () => { … });
```

## Documentation pages

Page bodies are in `docs/_src/`. After a change, run `node scripts/build-docs.mjs` (it wraps each body with the shared header and navigation; a new page is added to `NAV` there) and `node scripts/check-docs.mjs`, which fails when a built page names a picture, a page or an anchor that does not exist. Commit the bodies and the built pages together.

## Documentation pictures

Every picture in `docs/img/` is the real window page (`web/index.html`), filled with state the harness's own code builds from a project's files. None is drawn by hand. They come from three kinds of source:

| Pictures | Source | Made by |
|---|---|---|
| 01–04, 06, 07, 08, 09 | A real run on a Mac: the Rubik's cube project, built with a local Qwen model. | `scripts/doc-shots.mjs` on that project, which only exists on that Mac. They are kept as they are; the Flow and Pipeline pictures come from the sample project instead (#10 closed). |
| 05, 05b, 06c, 10, 11-change-start, 12-discovery, 13-bundle, 14-bundle-gate, 53-knowledge, 59-scaffold, 60-scaffold-approval | Sample projects in `scripts/`: `sample-project` (hand-written plan and logs), `sample-change` and `sample-bundle` (copied and inspected by the harness's own code; run `npm run bundle-tools` first). 05b scrolls itself to the running milestone, so it comes out byte for byte. | `scripts/doc-shots.mjs scripts/sample-project <out> --png` |
| 11-flow-graph, 12-build-parallel, 13-flow-graph-running, 14-pipeline-graph | `scripts/sample-graph-project`: a real run of the harness with git, gates and stages, whose workers are the scripted fake pi. 12 and 13 rewind that run to the moment two milestones were in flight; the page's clock and the harness's are both set to that moment. | `scripts/sample-graph.mjs`, then `scripts/doc-shots.mjs scripts/sample-graph-project <out> --png` |
| 15 | The self-hosted run that fixed #11–#13 (project files of that run). | `scripts/self-host/shot.mjs` |
| 16–21 | `scripts/sample-flow/`: real harness runs with company flows, the example BMad pack, a pack fetched from a local git tag, and `/factory adapt`, with the scripted fake pi as the model. | `scripts/sample-flow.mjs`, then `scripts/flow-shots.mjs <out> --png [numbers]` |
| 29-flow-choice, 33-adapt-publish | `scripts/sample-flow/pinned/`: `/factory adapt` with the scripted model, approved and pinned. For these pictures nothing is built from the files: `pinned/window/*.json` holds what the harness itself sent the window (the state, and its answer to **Publish…**), taken from the stand-in window the tests use. `publish.json` is the pinned card with the publish rehearsal (33). `start.json` is the same project after `factory/adapt/` was deleted, as a colleague's clone has it, where the Start tab only asks which flow to plan with (29). | `scripts/sample-flow.mjs pinned`, then `scripts/flow-shots.mjs <out> --png 29 33` |
| 30-signoff-build, 31-signoff-approval, 32-metrics-models | `scripts/sample-flow/signoff/`: a harness run under a flow that declares three sign-offs. The answers are sent as the window sends them. `signoff/window/*.json` holds what the harness sent the window at three moments: `approval.json` before the architect's sign-off (31), `build.json` with M1 signed and delivered and M2 waiting (30), `metrics.json` for the Metrics tab (32). The two model names are made up, in the sample's `factory/settings.json`; the sessions are the scripted fake pi, which saves its turns as pi does. The OS user in the record is written as "you". | `scripts/sample-flow.mjs signoff`, then `scripts/flow-shots.mjs <out> --png 30 31 32` |
| 34-interview-buttons, 35-testcheck-kinds, 36-testcheck-rounds, 37-testcheck-accept, 38-approval-accepted, 39-approval-downloads, 40-limits, 41-model-error, 42-review-not-run | `scripts/sample-flow/calc/`: one harness run on a small calculator project, from the interview to a build, with the scripted fake pi as the model. `calc/window/*.json` holds what the harness sent the window at six moments: `interview.json` with the second question waiting (34; the questions are asked with the harness's own `ask_human` tool and answered as the window answers), `testcheck.json` after two rounds on one reference (35; 36 is the same page scrolled to its end; 37 has **Accept 75% and go on** clicked and a note typed, which are the page's own state), `approval.json` with the accepted rate and the plan's downloads (38; 39 scrolled to the downloads), `limits.json` after the approval (40), `model-error.json` after the worker's model call failed (41), `review.json` after **Try again**, where the reviewer ended without a verdict (42). The two downloads are answered from a table in the script: nothing reaches the network, and the files in `vendor/` and `assets/` are stand-ins. The error text, the reviewer's words and the model names are the script's. The OS user is written as "you". | `scripts/sample-flow.mjs calc`, then `scripts/flow-shots.mjs <out> --png 34 35 36 37 38 39 40 41 42` |
| 43-stopped, 44-gate-still-red, 52-session-context, 54-context-policy, 45-review-findings, 46-plan-may-be-wrong, 47-budget-used, 48-cap-reached, 49-download-failed, 50-locked-file-changed, 51-locked-file-approval | `scripts/sample-flow/stops/`: the moments a run stops for the person (the page When it stops). One small project, a word counter with two milestones, run once for each moment; each run's folder (`stops/gate/`, `stops/review/`, …) keeps its plan, log, session records, evidence and code, and `stops/window/*.json` holds what the harness sent the window when the run had stopped. `stopped.json`: Stop while a worker worked (43). `gate.json`: M1 red after two rework rounds and the main session's two attempts (44). `review.json`: a finding still open after two fix cycles (45). `health.json`: workers that answer BLOCKED and DEVIATION, and a gate that does not move (46). `budget.json`: a budget of 3000 tokens used twice (47). `cap.json`: a cap of 6000 tokens reached in M2 (48). `download.json`: two refused starts, shown on the Log tab (49; the two addresses are answered from a table in the script: first HTTP 503, then a file whose hash is not the pinned one). `locked.json` and `locked-approval.json`: an approved test changed while the main session built M2, on Build (50) and on the Approval tab (51). `gate-context.json`: the same run as 44, with the last worker of M1/words selected and its Context tab open (52). The plan of every run narrows the context policy, which 54 shows on the Approval tab of the `locked` run. Where the main session builds (44, 50), the script plays it as the tests do: it writes the file and sends pi's events, and the harness gates what is there. The change to the approved test is made by the script, as a person would with an editor. The budget and the cap are set low so that few scripted sessions reach them. The workers', reviewers' and fixers' words and the model names are the script's. | `scripts/sample-flow.mjs stops`, then `scripts/flow-shots.mjs <out> --png 43 44 45 46 47 48 49 50 51 52 54` |
| 65-bigger-path, 66-light-change, 67-thinking-level | `scripts/sample-flow/paths/`: a harness run in a small git project with tests of its own (#278). A bug fix is started as the window starts it, and the scripted note names five files. `paths/window/bigger.json` holds what the harness sent the window then: the note is more than a fix, and the light plan and the full plan are offered (65). **Take the light plan** is sent as the window sends it; `light.json` is the light note of the same request, with two requirements and two tests, ready to approve (66). Then the level of thinking is set as the Prompts tab sets it (#280), low for all agents and high for the workers; `thinking.json` holds the state and the prompts the harness sent (67). | `scripts/sample-flow.mjs paths`, then `scripts/flow-shots.mjs <out> --png 65 66 67` |
| 61-go-layers | `scripts/sample-flow/go/`: a harness run on an empty folder with the `go-service` bundle. The scaffold, golangci-lint, `go test` and the layer check are the real ones (it needs Go and `npm run bundle-tools`); the worker is the scripted fake pi. `go/window/layers.json` holds what the harness sent the window. | `scripts/sample-flow.mjs go`, then `scripts/flow-shots.mjs <out> --png 61` |
| 62-java-layers | `scripts/sample-flow/java/`: the same with the `java-service` bundle: the scaffold, google-java-format, Checkstyle, Maven and the layer check are the real ones (it needs a JDK 21, Maven and `npm run bundle-tools`); the worker is the scripted fake pi. Run it with `JAVA_TOOL_OPTIONS` unset, or the JVM's notice lands in the sample. | `scripts/sample-flow.mjs java`, then `scripts/flow-shots.mjs <out> --png 62` |
| 63-react-slices | `scripts/sample-flow/react/`: a harness run on an empty folder with the `react-spa` bundle: the scaffold, ESLint, Vitest and the layer check with isolated features are the real ones (it needs `npm run bundle-tools`, which also installs Chromium); the worker is the scripted fake pi. | `scripts/sample-flow.mjs react`, then `scripts/flow-shots.mjs <out> --png 63` |
| 64-lit-layers | `scripts/sample-flow/lit/`: the same with the `lit-components` bundle: the gate is Vitest in headless Chromium, the layer check is the real one; the worker is the scripted fake pi. | `scripts/sample-flow.mjs lit`, then `scripts/flow-shots.mjs <out> --png 64` |
| 22–28 | `scripts/sample-adapt/`: the files of a real `/factory adapt` run on a Mac with a local model (the [Adapt](https://denizhoxha.github.io/pi-factory/adapt.html) page): the description that went in, `factory/adapt/` with the mapping, the draft and the state, the pinned pack in `tools/flow/acme-bmad/`, the resolved flow and the log. Copied from that project, with the home folder in `factory/progress.jsonl` written as `~`, without the session files, and without the BMad pack's vendored skills. The run ended pinned; 22 (the stop after three rounds) and 23–24 (the approval view) set the state's step back and, for 22, take the fault from the log. 25 unfolds the steps to come. 26–28 show the window's part of adapt (#109) on the same run: the start form filled with the run's id and source, the step "questions" with two questions written in the script (the run is older than #109, so its model could not ask; they are the two things it had to guess), and the approval view with "Edit the mapping" clicked. The run is older than #96: its `flow.json` has keys the validator now refuses, on purpose, because the page shows them; do not plan with this sample. | `scripts/adapt-shots.mjs <out> --png [numbers]` |

`doc-shots.mjs` also writes stand-ins for the real-run pictures (01, 02, …) from the sample project, as pages only: `--png` never captures them, and they must never be copied over the real ones. The real-run pictures show the window as it was then. Where it has changed since (the tabs across the whole window, the Flow list and the Adapt card on the Start tab, Documents grouped by stage, By model in Metrics, Redo my last answer during a question in 02, and in 04 the kept reference with the columns Kind and Reference), the page says so next to the picture. Picture 15 needs the files of that self-hosted run, which are not in the repository; it is kept as it is.

With `--png` the three scripts capture straight into `docs/img/` through `scripts/capture.mjs`: 1440×900, device scale 2, dark colour scheme. Numbers after `--png` capture only those pictures. Playwright is not a dependency: install it globally and set `NODE_PATH` to the global `node_modules`, or install it in the clone without saving it (`npm i --no-save playwright && npx playwright install chromium`). The scripts use a temporary metrics store and settings folder, never `~/.pi-factory`. To make every script-made picture again:

```bash
export NODE_PATH="$(npm root -g)"
node scripts/doc-shots.mjs scripts/sample-project /tmp/shots --png
node scripts/doc-shots.mjs scripts/sample-graph-project /tmp/shots-graph --png
node scripts/flow-shots.mjs /tmp/shots-flow --png
node scripts/adapt-shots.mjs /tmp/shots-adapt --png
```

`scripts/sample-flow.mjs` makes the samples of `scripts/sample-flow/` again; with names (`signoff pinned`) only those. It writes the temporary folder of a run as `~/code/<name>` and the OS user as "you", and stops if a file for the window still names a folder of the machine. Run the scripts with a user name and a `HOME` whose last folder name are not common words: both are replaced, and a name like `user` also matches text in the page. As `root` the page loses its colours, because `:root` in its style sheet is replaced too. Look at every picture after you make it: no picture may show a home folder, a user name or an email address.

## Building pi-factory with pi-factory

Changes to pi-factory can be planned, tested and built by the factory itself (issue #7). The rule is **two copies, never one**: the *tool* is a pinned copy of pi-factory that pi loads, the *work* is a separate clone that the factory changes. The factory refuses to plan or run in a folder that holds the extension it is running from, so it can never edit the code it is executing.

### On a Mac, with pi and a model

```bash
# The tool: a released commit, pinned. `pi update` skips pinned packages.
pi install git:github.com/denizhoxha/pi-factory@<commit or tag>

# The work: a separate clone, with its own dependencies.
git clone https://github.com/denizhoxha/pi-factory ~/pi-factory-work
cd ~/pi-factory-work
npm ci --ignore-scripts && npm run bundle-tools
pi "/factory ui"          # Change an existing project: Discovery, interview, contract, tests, plan
```

What to tell the factory about this repository:

- **Discovery.** Test command `npm test` (it includes the coverage policy). Lint `npm run lint`, typecheck `npm run typecheck`. Name issues the change fixes.
- **Tests.** Acceptance tests are tests in `test/unit/` or `test/harness/`, run one file at a time with `node --test {file}` (`factory/tests.json`). A `todo` test that names the bug is the acceptance test of its fix: the change removes the `todo`.
- **Baseline.** `npm test` (unit, harness and coverage). A milestone that lowers coverage is red.
- **Plan.** A gate per milestone: its acceptance test file plus `npm run typecheck`. Steps name their files; `src/index.ts` is large, so give a step the smallest file list that does the job.
- **Model.** Name it in the pull request. Workers are set per role in `factory/settings.json` (`models`).

When the run is green, `factory/CHANGE.md` on the factory's branch is the start of the pull request. The planning files stay out of `main`: make the pull request from the factory's branch without `factory/` (for example `git checkout -b my-change main && git checkout factory/<name> -- . ':!factory'`). Put the run summary in the pull request: model, wall time, gate attempts, rework rounds, cost. Every problem the run showed is filed as an issue with the run's evidence (`factory/progress.jsonl`, `factory/agents.jsonl`, the metrics view).

A change built by the factory is released only after CI passes and a person has tried it, and the tool moves to the new commit only after that. If a run exposes a bug in the tool, stop the run (`/factory stop`), go back to the previous pinned commit, and file the bug.

### Without pi's window or a model API (headless, with an outside agent)

Where the window cannot open (it is macOS only) and pi has no model to call, the factory can be driven headless and its workers played by an outside coding agent, such as Claude Code:

```bash
git clone https://github.com/denizhoxha/pi-factory ~/pf-tool && git -C ~/pf-tool checkout <commit>
(cd ~/pf-tool && npm ci --ignore-scripts)
git clone https://github.com/denizhoxha/pi-factory ~/pf-work && (cd ~/pf-work && npm ci --ignore-scripts && npm run bundle-tools)
export PI_FACTORY_RELAY_MODEL=<the outside agent's model>
node ~/pf-tool/scripts/self-host/host.mjs ~/pf-work ~/pf-queue >> ~/pf-queue/host.log 2>&1 &
echo '/factory new --change <what>' >> ~/pf-queue/host.in
```

- `scripts/self-host/host.mjs` loads the tool's `src/index.ts` into a stand-in for pi's extension API and reads the human's commands from `host.in` (`/factory …`, `settle`, `start`, `quit`). Every prompt the harness gives the main session, every notification, and the result of each `settle` goes to `host.log`. The outside agent plays the main session: it writes the files each planning stage asks for, then appends `/factory next`.
- `scripts/self-host/relay-pi.mjs` is started by the factory in place of `pi` for every worker, reviewer and check. It writes the task to `~/pf-queue/tasks/<id>.md` (its folder, the files it may change, the prompt) and waits for `<id>.reply.md`, the worker's final answer. The outside agent does the work in that folder, then writes the reply.

What the first runs taught (issue #7):

- Milestones run at the same time only when the plan gives them `needs` (`"needs": []` for none). Without it they run one after another.
- A graph run builds milestones in worktrees that get only `node_modules`. Until #40 is fixed, link other ignored folders the suite needs (here `.cache`) into `.worktrees/ms-*` while the run waits, or the baseline is red there.
- `/factory next` into Test check or Approve, and the test check of a change, say nothing (#30, #32): read `factory/planning.json` (`stage`, `problems`) to see where planning is.
- `node scripts/self-host/shot.mjs <work clone> <page.html>` renders the window's Build tab from a finished run's files, for the pull request or the docs.

Everything the factory decides by code stays real: the planning checks, Discovery's commands, the test check and its mutants, the baseline, gates, reviews, worktrees and merges. What is not real is pi: no window, no per-worker tool lock (the relay tells the agent which files it may change, and the factory's checks of the diff still run), and no token count or cost from the model. Say so in the pull request.
