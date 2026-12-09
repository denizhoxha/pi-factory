# Planning stage 4 of 6: Tests for the change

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

Rules:
- Test only through the seams in the contract. Never reach into internals.
- Expected values come from an independent source: a literal from the contract, today's real output (for characterisation), a worked example, or a property. Never recompute the expected value the way the code would.
- Do not change any existing file, and do not write the implementation.

Then stop. If you find a contradiction, a gap, or a choice that is the human's to make: stop and ask with the `ask_human` tool (options, your recommendation first). After the answer, update the earlier documents it affects before you continue.
