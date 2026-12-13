// #134: the test check plants bugs in Go, Java and TypeScript, runs a listed test with the list's own runner, and counts
// only a planted bug that still compiles.
import { test } from "node:test";
import assert from "node:assert/strict";
import { project } from "../../helpers.ts";
import { changedCodeLines, gateNames, isTestPath, listMutants, mutationLanguage, rawStringLines, runFile, sourceFiles, syntaxCheck, syntaxLimit, testSyntaxCheck } from "../../../src/planning/planning.ts";

const GO = `package words

import (
	"strings"
)

// Count returns a == b in a comment.
func Count(s string) int {
	if s == "" || len(s) < 1 {
		return 0
	}
	q := \`select a
where n >= 2 and x != 1\`
	_ = q
	ok := true && s != "a == b"
	if !ok { return -1 }
	return len(strings.Fields(s)) + 1
}
`;
const JAVA = `package app.domain;

import java.util.List;

public class Cart {
  @Override
  public boolean equals(Object o) { return this == o; }
  /* a block comment: x < y */
  public int total(List<Integer> xs) {
    int t = 0;
    for (int i = 0; i < xs.size(); i++) { t = t + xs.get(i); }
    return xs.isEmpty() ? 0 : t - 1;
  }
}
`;
const TS = `import { x } from "./x.ts";
export type Price = { cents: number; ok: true };
interface Row { n: 1 }
declare const y: number;
export const total = (a: number, b: number): number => (a === b ? 0 : a + b);
export { total as sum };
`;
const names = (dir: string, f: string) => listMutants(dir, [f], 1000).map((m) => `${m.line} ${m.name}: ${m.after.trim()}`).sort();

test("Go: the C family's small bugs, never in a comment, a string, a raw string of several lines, the package line or an import", () => {
  const dir = project({ "words.go": GO });
  assert.deepEqual(names(dir, "words.go"), [
    '15 != → ==: ok := true && s == "a == b"', '15 && → ||: ok := true || s != "a == b"', '15 true → false: ok := false && s != "a == b"',
    "16 n → n+1: if !ok { return -2 }",
    "17 + → -: return len(strings.Fields(s)) - 1", "17 n → n+1: return len(strings.Fields(s)) + 2",
    '9 < → >=: if s == "" || len(s) >= 1 {', '9 == → !=: if s != "" || len(s) < 1 {', '9 n → n+1: if s == "" || len(s) < 2 {', '9 || → &&: if s == "" && len(s) < 1 {',
    "10 n → n+1: return 1",
  ].sort());
  assert.deepEqual([...rawStringLines(GO)], [12, 13]);
  assert.deepEqual([...rawStringLines('a := `one line`\nb := "a ` in a string"\n// a ` in a comment\nc := 1')], [], "a raw string on one line, and a back quote in a string or a comment, open nothing");
});

test("Java: the same bugs, never in an annotation or a block comment's lines", () => {
  const dir = project({ "Cart.java": JAVA });
  assert.deepEqual(names(dir, "Cart.java"), [
    "10 n → n+1: int t = 1;",
    "11 + → -: for (int i = 0; i < xs.size(); i++) { t = t - xs.get(i); }", "11 < → >=: for (int i = 0; i >= xs.size(); i++) { t = t + xs.get(i); }", "11 n → n+1: for (int i = 1; i < xs.size(); i++) { t = t + xs.get(i); }",
    "12 - → +: return xs.isEmpty() ? 0 : t + 1;", "12 n → n+1: return xs.isEmpty() ? 0 : t - 2;",
    "7 == → !=: public boolean equals(Object o) { return this != o; }",
  ].sort());
});

test("TypeScript: JavaScript's bugs, without the lines that only declare a type", () => {
  const dir = project({ "price.ts": TS, "types.d.ts": "export const n = 1;\n" });
  assert.deepEqual(names(dir, "price.ts"), ["5 + → -: export const total = (a: number, b: number): number => (a === b ? 0 : a - b);", "5 === → !==: export const total = (a: number, b: number): number => (a !== b ? 0 : a + b);"]);
  assert.deepEqual(names(dir, "types.d.ts").length, 1, "a file handed to the engine is read as it is");
});

test("which files are code, which are tests, and which language each is", () => {
  assert.deepEqual(["a.js", "a.mjs", "a.cjs", "a.jsx", "a.ts", "a.mts", "a.cts", "a.tsx", "a.d.ts", "a.py", "a.go", "A.java", "a.rb", "a.css"].map(mutationLanguage), ["js", "js", "js", "js", "ts", "ts", "ts", "ts", "", "py", "c", "c", "", ""]);
  for (const f of ["internal/words/words_test.go", "src/test/java/acceptance/M1WordsTest.java", "app/CartTests.java", "app/CartIT.java", "web/cart.test.tsx", "tests/x.py"]) assert.equal(isTestPath(f), true, f);
  for (const f of ["internal/words/words.go", "src/main/java/app/Cart.java", "src/Contest.java", "web/cart.tsx"]) assert.equal(isTestPath(f), false, f);
  const dir = project({ "cmd/main.go": "package main\n", "internal/w/w.go": "package w\n", "internal/w/w_test.go": "package w\n", "src/main/java/app/Cart.java": "class Cart {}\n", "src/test/java/app/CartTest.java": "class CartTest {}\n",
    "web/app.tsx": "export const a = 1;\n", "web/app.test.tsx": "x\n", "web/env.d.ts": "declare const x: 1;\n", "factory/acceptance/m1/w_test.go": "package m1\n", "README.md": "x\n" });
  assert.deepEqual(sourceFiles(dir), ["cmd/main.go", "internal/w/w.go", "src/main/java/app/Cart.java", "web/app.tsx"]);
  assert.deepEqual(changedCodeLines("+++ b/internal/w/w.go\n@@ -0,0 +1,2 @@\n+++ b/internal/w/w_test.go\n@@ -0,0 +1 @@\n+++ b/web/app.tsx\n@@ -3 +3 @@\n+++ b/web/env.d.ts\n@@ -1 +1 @@\n"), { "internal/w/w.go": [1, 2], "web/app.tsx": [3] });
});

test("a listed test runs with the list's runner; a planted bug counts only when the code still compiles", () => {
  const dir = project({ "factory/tests.json": JSON.stringify({ run: "go test -count=1 ./$(dirname {file})", acceptance: ["factory/acceptance/m1/words_test.go"] }) });
  assert.equal(runFile("factory/acceptance/m1/words_test.go", dir), "go test -count=1 ./$(dirname 'factory/acceptance/m1/words_test.go')");
  assert.equal(runFile("factory/acceptance/m2-x.test.mjs", dir), "node 'factory/acceptance/m2-x.test.mjs'", "a file the list does not name runs by its language");
  assert.equal(runFile("factory/acceptance/m1-x.test.py", dir), "python3 'factory/acceptance/m1-x.test.py'");
  assert.equal(runFile("factory/acceptance/m1/words_test.go"), "node 'factory/acceptance/m1/words_test.go'", "without a project there is no list");
  const none = project({ "factory/tests.json": JSON.stringify({ run: "go test ./...", acceptance: ["a_test.go"] }) });
  assert.equal(runFile("a_test.go", none), "node 'a_test.go'", "a runner without {file} runs no single file");
  assert.equal(syntaxCheck("a.mjs"), "node --check 'a.mjs'"); assert.match(syntaxCheck("a.py"), /^python3 -c 'import ast/);
  assert.equal(syntaxCheck("internal/w/w.go"), "go build ./..."); assert.equal(syntaxCheck("src/main/java/A.java"), "if [ -f pom.xml ]; then mvn -o -q -B compile; fi");
  assert.equal(syntaxCheck("web/a.tsx"), "if [ -x node_modules/.bin/tsc ] && [ -f tsconfig.json ]; then node_modules/.bin/tsc --noEmit -p .; fi");
  assert.deepEqual(["a.js", "a.py", "a.go", "A.java", "a.ts"].map(syntaxLimit), [20_000, 20_000, 180_000, 180_000, 180_000]);
  assert.deepEqual(["a.test.mjs", "a.test.py", "m1/a_test.go", "M1Test.java", "a.test.ts"].map(testSyntaxCheck).map((c) => c === "true"), [false, false, true, true, true], "a test in a compiled language is judged by failing first");
});

test("a gate names a listed test by its file, its folder or its class", () => {
  const go = "factory/acceptance/m1/words_test.go", java = "src/test/java/acceptance/M1WordsTest.java";
  assert.equal(gateNames(`go test ${go}`, go), true);
  for (const g of ["go test -count=1 ./factory/acceptance/m1", "go test ./factory/acceptance/m1/...", "go test factory/acceptance/m1/", "cd x && go test './factory/acceptance/m1'"]) assert.equal(gateNames(g, go), true, g);
  for (const g of ["go test ./factory/acceptance/m10", "go test ./factory/acceptance", "go test ./..."]) assert.equal(gateNames(g, go), false, g);
  for (const g of ["mvn -o -q test -Dtest=M1WordsTest", "mvn test -Dtest=M1LinesTest,M1WordsTest", "mvn test -Dtest='M1WordsTest'"]) assert.equal(gateNames(g, java), true, g);
  for (const g of ["mvn test -Dtest=M1WordsTestX", "mvn test -Dtest=XM1WordsTest", "mvn test"]) assert.equal(gateNames(g, java), false, g);
  assert.equal(gateNames("node a.test.ts", "a.test.ts"), true); assert.equal(gateNames("node b.test.ts", "a.test.ts"), false);
  // #239: a runner that takes dotted modules (Django, unittest) names a test by its module, whole or from any folder on.
  const dj = "tests/fastdelete_contract/test_acceptance.py";
  for (const g of ["python tests/runtests.py fastdelete_contract.test_acceptance", "python -m unittest tests.fastdelete_contract.test_acceptance", "python tests/runtests.py 'fastdelete_contract.test_acceptance' -v 2",
    "python tests/runtests.py fastdelete_contract.test_acceptance.FastDeleteTests", "python tests/runtests.py auth_tests fastdelete_contract.test_acceptance"]) assert.equal(gateNames(g, dj), true, g);
  for (const g of ["python tests/runtests.py other.test_acceptance", "python tests/runtests.py fastdelete_contract.test_acceptance_more", "python tests/runtests.py xfastdelete_contract.test_acceptance", "python tests/runtests.py a.fastdelete_contract.test_acceptance", "python tests/runtests.py auth_tests"]) assert.equal(gateNames(g, dj), false, g);
});
