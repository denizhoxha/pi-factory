# Fix a bug

The report: **{idea}**

This is the fix path: a test that reproduces the bug, a short technical note, then the fix. No interview and no plan to write: the harness writes the plan from your note. Use `ask_human` only for a decision that is the human's and that the report does not answer. Change no file of the project now: the fix itself is built after the approval.

How the project runs its tests: {howto}

1. **Find the cause.** Read the code the report points at until you can name the file and the function where the behaviour goes wrong, and why.
2. **Reproduce it.** Write ONE new test file, in the project's own test style and next to its other tests, that fails now because of the bug and will pass once it is fixed. One behaviour, the report's own example where it gives one. Run it and see it fail for that reason. Do not edit an existing test file.
3. **List the test** in `factory/tests.json`:
   `{ "run": "<the command that runs one test file, with {file} where the file goes>", "acceptance": ["<your new test file>"], "characterisation": [], "support": [] }`
   Where the runner takes a dotted module instead of a path (Django's `runtests.py`, `python -m unittest`), write `{module}` instead of `{file}`, and `"moduleRoot"` when the names start under a folder (for example `"tests"`). A new file the test cannot run without (a package's `__init__.py`, a fixture) goes under `"support"`.
4. **Write the note**, `factory/CONTRACT.md`, at most {lines} lines, with exactly these headings:
   - `## Bug`: what happens and what should happen instead, with the input that shows it.
   - `## Cause`: the file and the function, and why it goes wrong there.
   - `## Files`: the files the fix changes, one per line, each in backticks. At most {files}. The test is not one of them.
   - `## Must not change`: the behaviour around the bug that has to stay as it is today.
   - `## Nearby tests`: one command in backticks that runs the existing tests around those files and passes today. It runs again after the fix, so leave your new test out of it.
   - `## New dependencies`: `none`, or the package the fix cannot do without.
   - `## Open decisions`: `none`, or a design decision that somebody has to make before this can be fixed.

If the fix needs more than {files} files, a new dependency or a decision that is not made, say so under those headings and stop: the harness then takes the full path. Do not squeeze it in.
When the test, `factory/tests.json` and the note are written, stop and say in 3 lines what the fix will change.
