# A small change to an existing project

The request: **{idea}**

This is the light path for a project with tests of its own: the tests that prove the change, a short technical note, then the change. No interview and no plan to write: the harness writes the plan from your note. Use `ask_human` only for a decision that is the human's and that the request does not answer. Change no file of the project now: the change itself is built after the approval.

How the project runs its tests: {howto}

1. **Find where it changes.** Read the code the request points at until you can name the files and the functions the change touches.
2. **Say what must hold.** One to {limits.tests} requirements, each one behaviour with an example of input and result.
3. **Write the tests.** One to {limits.tests} new test files, in the project's own test style and next to its other tests. Each fails now because the behaviour is missing and will pass once it is built. Every requirement is named in a test (`[R1]` in the test's name or a comment). Do not edit an existing test file.
4. **List the tests** in `factory/tests.json`, then run each with that `run` command and see it fail (the harness runs them too when it checks your work):
   `{ "run": "<the command that runs one test file, with {file} where the file goes>", "acceptance": ["<your new test files>"], "characterisation": [], "support": [] }`
   The lists hold file paths (`tests/app/test_x.py`), never dotted module names.
   Where the runner takes a dotted module instead of a path (Django's `runtests.py`, `python -m unittest`), write `{module}` instead of `{file}`, and `"moduleRoot"` when the names start under a folder (for example `"tests"`). A new file a test cannot run without (a package's `__init__.py`, a fixture) goes under `"support"`.
5. **Write the note**, `factory/CONTRACT.md`, at most {limits.noteLines} lines of text, with these headings:
   - `## Change`: what the project does today and what it will do instead.
   - `## Requirements`: one per line, numbered `R1.`, `R2.`, …, each with its example.
   - `## Files`: the files the change touches, as a list, one per line, the path first and in backticks: ``- `src/app/forms.py`: what changes there``. At most {limits.files}, in the order they are best built: the harness builds them in steps of four. Only a path at the start of a line counts as a file. The tests are not among them.
   - `## Must not change`: the behaviour around the change that has to stay as it is today.
   - `## Nearby tests`: one command in backticks that runs the existing tests around those files and passes today. It runs again after the change, so leave your new tests out of it.
   - `## New dependencies`: `none`, or the package the change cannot do without.
   - `## Open decisions`: `none`, or a design decision that somebody has to make before this can be built.
   - `## Tests that assert the bug`: only when an existing test asserts behaviour the change replaces, so that the change must alter it. One existing test file per line, the path first and in backticks, then the assertion that is wrong and what it must say instead. At most {limits.assertTests}. Leave the section out when there is none.

If the change needs more than {limits.files} files, a new dependency or a decision that is not made, say so under those headings and stop: the harness then takes the full path. Do not squeeze it in.
When the tests, `factory/tests.json` and the note are written, stop and say in 3 lines what the change will do.
