# Planning stage 5 of 7: Tests for the change

Write the tests for `factory/CONTRACT.md` in the project's own test folder, with its own runner and style (see `## Test suite` in `factory/DISCOVERY.md`). Two kinds:
- **Characterisation tests**, one or more per `K` item under `## Must not change`. They describe today's behaviour and must PASS now, on the unchanged code. Name each test with its id: `[K2] export keeps the CSV header`.
- **Acceptance tests**, one or more per requirement. They must FAIL now, because the change is not built, and fail cleanly (an assertion, not a syntax error). Name each test with its id: `[R3] export adds the total row`.

Put them in new files, not in existing test files, so approving them never locks code someone else owns. Then write `factory/tests.json`:
```json
{ "run": "<command that runs ONE test file, with {file} where the path goes>",
  "acceptance": ["tests/test_export_change.py"],
  "characterisation": ["tests/test_export_keep.py"] }
```
The harness runs every listed file with `run`: characterisation files must pass, acceptance files must fail. Run them yourself first.

- **A runner that takes a dotted module, not a path** (Django's `tests/runtests.py`, `python -m unittest`): write `{module}` instead of `{file}`. The harness puts in the file's path with dots and without its extension. `"moduleRoot"` names the folder the module names start under: with `"run": "python tests/runtests.py {module}"` and `"moduleRoot": "tests"`, the file `tests/export_change/test_acceptance.py` runs as `python tests/runtests.py export_change.test_acceptance`. Never change the project's runner to make paths work.
- **Files the tests cannot run without** and that are not tests themselves (a package's `__init__.py`, a `conftest.py`, a fixture, the `models.py` of a test app): list every one under `"support": ["tests/export_change/__init__.py"]`. They are approved, locked and committed with the tests. A new file that is listed nowhere stops this stage.

Rules:
- Test only through the seams in the contract. Never reach into internals.
- Expected values come from an independent source: a literal from the contract, today's real output (for characterisation), a worked example, or a property. Never recompute the expected value the way the code would.
- Do not change any existing file, and do not write the implementation. The harness refuses a change to a file of the project and names it in this stage's check; restore it with `git checkout -- <file>`.

Then stop. If you find a contradiction, a gap, or a choice that is the human's to make: stop and ask with the `ask_human` tool (options, your recommendation first). After the answer, update the earlier documents it affects before you continue.
