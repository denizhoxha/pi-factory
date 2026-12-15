# Planning stage 1 of 7: Discovery

The human wants to change this existing project: **{idea}**

Before anyone plans the change, find out what is here. You read; you do not change the project. Write only `factory/DISCOVERY.md`. The harness refuses other writes.

What code already found in the tracked files:
```
{summary}
```

How to read a repository you cannot read all of:
- Read the manifests and CI files listed above first: they name the language, the package manager and the commands.
- Then read at most 30 other files: the README, one or two files per top-level folder, and the files the change will most likely touch. Use `git ls-files`, `ls` and `grep` to choose; do not open everything.
- Do not install, build or run the suite yourself. Name the commands; the harness runs them when you finish and records what happens.

Write `factory/DISCOVERY.md` with these headings:
- `## Stack`: languages, frameworks, package manager, versions you can see.
- `## Commands`: exactly four lines, each a command in backticks, or the word none:
  `- install: \`…\`` (install what the lock file already names, never a new package), `- build: \`…\``, `- test: \`…\`` (the existing suite), `- lint: \`…\``.
  When the project has no such command, or the human answers "none", write `- lint: none`. Never invent a command that does nothing (`python -c "pass"`, `true`) to fill a line: a command that checks nothing reads as a check.
  When the whole suite takes more than about ten minutes, the `test` line is the part of it that covers the change areas (the test modules or folders near them), and `## Test suite` says how the whole suite runs. The harness runs the `test` line now and waits for it.
- `## Test suite`: where the tests are, which runner, roughly how many, how to run one file, and whether part of it is slow.
- `## Layout`: the folders and the layers you can see (for example `api/`, `services/`, `db/`) and what each holds.
- `## Conventions`: naming, error handling, module style, formatting: what new code must follow to fit in.
- `## Change areas`: the files and modules the requested change will probably touch, one line each with why.
- `## Known failures` (only when the suite is red now): the failing tests the human confirms are known, one per line, each by the name of its test as the run printed it (for example `test_unicode_filename (forms_tests.tests.tests.FormsModelTestCase)`). Ask with `ask_human` before you write them. A sentence such as "none reported" does not account for a red suite: the harness compares the names with the run's output.

Then stop. The harness runs install, build and test from `## Commands`. If one fails, you get its output: fix the command, not the project. A command must exit with the result of what it runs: one that hides its exit code (`… || true`, `|| :`, `|| exit 0`, a last `; true` or `; echo …`) is refused, because a red suite would look green. In a loop over files write `… || exit 1`.

If something the human must decide comes up (which suite counts, a command you cannot find), ask with the `ask_human` tool (options, your recommendation first).
