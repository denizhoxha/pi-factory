# Planning with Agile: Acceptance tests from the stories' checks

Write the acceptance tests for `factory/CONTRACT.md`. The import already decided the files: each milestone in `factory/plan.json` has a `gate` such as `node factory/acceptance/m1-<story>.test.mjs` and lists the `requirements` it proves. Write exactly those files, one per milestone, each holding the tests of that milestone's requirements. Each file runs with `node <file>`, prints one line per test, and exits non-zero on any failure.

Rules:
- Every requirement needs at least one test, and the test name carries its id: `[R3] remove an item drops the total`.
- Start from the requirement's example in the contract: it came from the story's Verification table, so turn each row into at least one test with the row's input and expected output as literals. Where a requirement only has a story check, write the smallest test that runs that check.
- Test only through the seams in the contract. Never reach into internals.
- Expected values come from the stories or another independent source, never recomputed the way the code would.
- A test that needs a real browser goes in its own file whose first line is `// @slow`.
- Do not write the implementation. All tests must fail now, because nothing exists, and they must fail cleanly (no syntax errors).

Run each file to confirm it fails for the right reason. Then stop.

If a story's check cannot be turned into a test, or contradicts another: stop and ask with the `ask_human` tool (options, your recommendation first). The fix goes into the story in `_agile-output/`, then the import runs again.
