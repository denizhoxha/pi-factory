# Fix a bug

The report: **{idea}**

This is the fix path: a test that reproduces the bug, a short technical note, then the fix. No interview and no plan to write: the harness writes the plan from your note. Use `ask_human` only for a decision that is the human's and that the report does not answer. Change no file of the project now: the fix itself is built after the approval.

How the project runs its tests: {howto}

1. **Find the cause.** Read the code the report points at until you can name the file and the function where the behaviour goes wrong, and why.
2. **Reproduce it.** Write ONE new test file, in the project's own test style and next to its other tests, that fails now because of the bug and will pass once it is fixed. One behaviour, the report's own example where it gives one. Do not edit an existing test file.
3. **List the test** in `factory/tests.json`, then run it with that `run` command and see it fail for the bug's reason (the harness runs it too when it checks your work):
   `{ "run": "<the command that runs one test file, with {file} where the file goes>", "acceptance": ["<your new test file>"], "characterisation": [], "support": [] }`
   The lists hold file paths (`tests/app/test_x.py`), never dotted module names.
   Where the runner takes a dotted module instead of a path (Django's `runtests.py`, `python -m unittest`), write `{module}` instead of `{file}`, and `"moduleRoot"` when the names start under a folder (for example `"tests"`). A new file the test cannot run without (a package's `__init__.py`, a fixture) goes under `"support"`.
4. **Write the note**, `factory/CONTRACT.md`, at most {limits.noteLines} lines of text, with these headings:
   - `## Bug`: what happens and what should happen instead, with the input that shows it.
   - `## Cause`: the file and the function, and why it goes wrong there.
   - `## Files`: the files the fix changes, as a list, one per line, the path first and in backticks: ``- `src/app/forms.py`: what changes there``. At most {limits.files}. Only a path at the start of a line counts as a file, so explain with code as much as you like after it. The test is not one of them.
   - `## Must not change`: the behaviour around the bug that has to stay as it is today.
   - `## Nearby tests`: one command in backticks that runs the existing tests around those files and passes today. It runs again after the fix, so leave your new test out of it.
   - `## New dependencies`: `none`, or the package the fix cannot do without.
   - `## Open decisions`: `none`, or a design decision that somebody has to make before this can be fixed.
   - `## Tests that assert the bug`: only when an existing test asserts today's wrong behaviour, so that the right fix must change it. One existing test file per line, the path first and in backticks, then the assertion that is wrong and what it must say instead. At most two. The worker may then change exactly those assertions. Leave the section out when there is none: an existing test that turns red is otherwise a reason to stop.

If the fix needs more than {limits.files} files, a new dependency or a decision that is not made, say so under those headings and stop: the harness then takes the full path. Do not squeeze it in.
When the test, `factory/tests.json` and the note are written, stop and say in 3 lines what the fix will change.
