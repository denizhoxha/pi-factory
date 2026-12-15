# Planning stage 4 of 6: Acceptance tests

Write the acceptance tests for `factory/CONTRACT.md` in `factory/acceptance/`, as files named `m1-<topic>.test.mjs`, `m2-…` in the order the product should be built. Each file runs with `node <file>`, prints one line per test, and exits non-zero on any failure. If the contract says the product is written in Python, write `m1-<topic>.test.py` files instead: plain scripts that run with `python3 <file>`, use the standard library only (no pytest), and follow the same rules.

If the contract says the product is written in **Go, Java or TypeScript**, the tests are written in that language and run by its own test runner. Write them, and write `factory/tests.json` to say how one test file is run and which files there are:

| Language | Where the test files go | `"run"` in factory/tests.json |
|---|---|---|
| Go | one folder per milestone: `factory/acceptance/m1/<topic>_test.go` (package `m1_test`; import the product by the module path the contract names) | `go test -count=1 ./$(dirname {file})` |
| Java (Maven) | `src/test/java/acceptance/M1<Topic>Test.java` (JUnit 5, package `acceptance`) | `mvn -o -q -B test -Dtest=$(basename {file} .java)` |
| TypeScript | `factory/acceptance/m1-<topic>.test.ts` (plain scripts, `node:assert`, no test framework) | `node --experimental-strip-types {file}` |

```json
{ "run": "go test -count=1 ./$(dirname {file})", "acceptance": ["factory/acceptance/m1/words_test.go", "factory/acceptance/m2/top_test.go"] }
```

`{file}` is where the harness puts one file of the list. Name the milestone in every file or folder (`m1`, `M1`). The rules below hold in every language; a test's name carries the requirement id in the way the language allows (Go: `t.Run("[R3] …", …)`; JUnit: `@DisplayName("[R3] …")`). A slow test's first line is `// @slow`.

Rules:
- Test only through the seams in the contract. Never reach into internals. `factory/DESIGN.md` says which module owns each seam; a test does not depend on how a module is built inside.
- Every requirement needs at least one test, and the test name must carry its id: `[R3] solve on an empty history changes nothing`.
- A failing test prints a line that names the file it exercises (the module it imports, or the script it runs): `FAIL src/solver.mjs: [R3] solve on an empty history changes nothing — got 2 moves`. The harness sends a failure back to the step that owns that file; a line without a file name can only go to the main session.
- Expected values must come from an independent source: a literal from the contract, a worked example, or a property (applying the output gives the wanted state). Never recompute the expected value the way the code would. If a value needs computing, write a tiny independent oracle and commit its output as a fixture.
- Prefer properties and many seeded random cases over a few hand-picked examples.
- A test that needs a real browser goes in its own file whose first line is `// @slow` (`# @slow` in Python).
- Do not write the implementation. All tests must fail now, because nothing exists, and they must fail cleanly (no syntax errors in the tests).

Run each file to confirm it fails for the right reason. Then stop.

If you find a contradiction, a gap, or a choice that is the human's to make: stop and ask with the `ask_human` tool (options, your recommendation first). Do not bury the question in a message, and do not decide it yourself. After the answer, update the earlier documents it affects (`factory/draft/DECISIONS.md`, `factory/CONTRACT.md`) before you continue.
