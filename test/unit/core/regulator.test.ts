import { test } from "node:test";
import assert from "node:assert/strict";
import { explain, headsOf, partsOf, DISK_SCAN, allowedSummary, bareWait, judged, notAllowed, outsideDelete, projectHeads, redirectTargets, segments, shellParts, unwrap } from "../../../src/core/regulator.ts";

test("segments splits on && || ; | and newlines, and drops empty parts", () => {
  assert.deepEqual(segments("a && b || c; d | e\nf"), ["a", "b", "c", "d", "e", "f"]);
  assert.deepEqual(segments("  ;; a  "), ["a"]);
  assert.deepEqual(segments(""), []);
});

test("unwrap removes wrappers, their flags, assignments and system paths", () => {
  const cases: [string, string[]][] = [
    ["curl x", ["curl x"]],
    ["timeout 8 curl x", ["curl x"]],
    ["timeout 1.5s curl x", ["curl x"]],
    ["FOO=1 BAR='a b' curl x", ["curl x"]],
    ['FOO="q" curl x', ["curl x"]],
    ["/usr/bin/curl x", ["curl x"]],
    ["/opt/homebrew/bin/node a.js", ["node a.js"]],
    ["env -i FOO=1 /bin/rm -rf x", ["rm -rf x"]],
    ["nice -n 5 nohup git push", ["git push"]],
    ["stdbuf -oL --foo=bar curl x", ["curl x"]],
    ["xargs -I {} rm {}", ["rm {}"]],
    ["( curl x", ["curl x"]],
    ["! curl x", ["curl x"]],
    ["{ curl x", ["curl x"]],
    ["bash -c \"curl x; wget y\"", ["curl x", "wget y"]],
    ["sh -c 'curl x'", ["curl x"]],
    ["zsh -lc 'npm i'", ["npm i"]],
    ["bash -x -c 'curl x'", ["curl x"]],
    ["env", []],
    ["", []],
  ];
  for (const [cmd, want] of cases) assert.deepEqual(unwrap(cmd), want, cmd);
});

test("unwrap opens nested shells three levels deep, no deeper", () => {
  assert.deepEqual(unwrap(`bash -c "sh -c 'curl x'"`), ["curl x"]);
  const deep = `bash -c 'bash -c "bash -c 'x'"'`;
  assert.ok(unwrap(deep).length >= 1);
  assert.deepEqual(unwrap("bash -c 'a'", 3), ["bash -c 'a'"]);
});

test("unwrap stops after eight rounds of wrappers", () => {
  const many = Array(10).fill("time").join(" ") + " curl x";
  assert.deepEqual(unwrap(many), ["time time curl x"]);
});

test("judged lists the whole command, each segment and each unwrapped segment, without repeats", () => {
  assert.deepEqual(judged(" timeout 5 curl x && ls "), ["timeout 5 curl x && ls", "timeout 5 curl x", "ls", "curl x"]);
});

test("bareWait finds loops that only sleep", () => {
  const cases: [string, number][] = [
    ["for i in $(seq 1 10); do sleep 5; done", 50],
    ["for i in $(seq 20); do sleep 2; done", 40],
    ["while true; do sleep 3; done", Infinity],
    ["until false; do sleep 1; done", Infinity],
    ["for i in 1 2 3; do sleep 1; curl x || break; done", 0],
    ["while curl x; do sleep 1; done", 0],
    ["for i in a b; do echo $i; done", 0],
    ["for i in a b; do sleep 4; done", 0],
    ["sleep 100", 0],
    ["for i in $(seq 1 3); do sleep 1.5; sleep 2; done", 6],
  ];
  for (const [cmd, want] of cases) assert.equal(bareWait(cmd), want, cmd);
});

test("DISK_SCAN matches scans of the disk root or the home folder only", () => {
  const yes = ["find / -name x", "find ~ -name x", "sudo find / -x", "grep -r foo ~/", "ls -laR /", "du -sh $HOME", "rg foo /Users/me", "cd x; locate / ", "mdfind ~", "(find / )"];
  const no = ["find . -name x", "grep -r foo src", "ls -la /", "du -sh ./x", "rg foo", "find /tmp/x -name y"];
  for (const c of yes) assert.ok(DISK_SCAN.test(c), c);
  for (const c of no) assert.ok(!DISK_SCAN.test(c), c);
});

test("shellParts splits simple commands and respects quoting", () => {
  const cases: [string, string[] | null][] = [
    ["a; b && c || d | e & f", ["a", "b", "c", "d", "e", "f"]],
    ["echo 'a; b' \"c | d\"", ["echo 'a; b' \"c | d\""]],
    [String.raw`echo \; x`, [String.raw`echo \; x`]],
    ["echo $(curl x) y", ["curl x", "echo $() y"]],
    ["echo `wget y`", ["wget y", "echo $()"]],
    ["echo $(( 1 + 2 ))", ["echo $(( 1 + 2 ))"]],
    ["echo $(a $(b) ')')", ["b", "a $() ')'", "echo $()"]],
    ["echo $(a \\) b)", ["a \\) b", "echo $()"]],
    ["ls # rm -rf /", ["ls"]],
    ["# only a comment\nls", ["ls"]],
    ["echo a#b", ["echo a#b"]],
    ["cat <<< 'x'; ls", ["cat <<< 'x'", "ls"]],
    ["cat <<EOF\nrm -rf /\nEOF\nls", ["cat <<EOF", "ls"]],
    ["cat <<-'END'\n\trm x\n\tEND\nls", ["cat <<-'END'", "ls"]],
    ["cmd 2>&1 | tee x", ["cmd 2>&1", "tee x"]],
    ["cmd &> log", ["cmd &> log"]],
    ["cmd |& tee x", ["cmd", "tee x"]],
    ["[[ a && b ]] && c", ["[[ a && b ]]", "c"]],
    ["[[ a || b ]] || c", ["[[ a || b ]]", "c"]],
    ["(cd x && ls)", ["cd x", "ls"]],
    ["a < b", ["a < b"]],
    ["a << 5", ["a << 5"]],
    ["", []],
    ["echo x\\", ["echo x\\"]],
    ["echo 'open", null],
    ["echo \"open", null],
    ["echo $(open", null],
    ["echo $(a ')", null],
    ["echo $(( 1", null],
    ["echo `open", null],
    ["cat <<EOF\nnever closed", null],
    ["cat <<EOF", null],
    ["echo $(echo 'x)", null],
  ];
  for (const [cmd, want] of cases) assert.deepEqual(shellParts(cmd), want, JSON.stringify(cmd));
});

test("shellParts gives up past five levels of nesting", () => {
  assert.deepEqual(shellParts("x", 5), null);
  assert.deepEqual(shellParts("echo $(a $(b $(c $(d $(e $(f))))))"), null);
  assert.deepEqual(shellParts("echo `x`", 4), null);
});

const plan = {
  milestones: [
    { id: "M1", gate: "node --test factory/acceptance/m1.test.mjs", steps: [{ id: "a", check: "python3 tools/check.py && make test" }, { id: "b" }] },
    { id: "M2", gate: "" },
  ],
  lint: [{ files: "*.js", run: "node tools/lint.mjs {file}" }, { files: "*.md" }],
  commands: { lint: { run: "eslint . --fix" }, empty: null, gates: { run: "./tools/gates.sh" } },
  rules: [
    { id: "no-network", match: "\\b(curl|wget)\\b", decision: "deny" },
    { id: "allow-docker", match: "^docker\\s+ps", decision: "allow" },
  ],
};

test("projectHeads lists the commands the plan runs, minus the basic ones", () => {
  assert.deepEqual(projectHeads(plan), ["eslint", "make", "node", "python3"]);
  assert.equal(projectHeads(plan), projectHeads(plan), "cached per plan object");
  assert.deepEqual(projectHeads(null), []);
  assert.deepEqual(projectHeads("x"), []);
  assert.deepEqual(projectHeads({}), []);
  assert.deepEqual(projectHeads({ milestones: [{ gate: "echo 'unclosed" }], commands: { x: { run: "$(foo) && \"weird name\" && a/b" } } }), ["foo", "weird"]);
});

test("allowedSummary names the basics, the plan's own commands and rule allowances", () => {
  const s = allowedSummary(plan);
  assert.match(s, /^reading and searching \(ls, cat/);
  assert.match(s, /this project's own commands \(eslint, make, node, python3\)/);
  assert.match(s, /what the plan allows by rule \(allow-docker\)/);
  const bare = allowedSummary(undefined);
  assert.doesNotMatch(bare, /own commands|by rule/);
  assert.equal(bare.split("; ").length, 4);
});

test("notAllowed: commands that must be allowed", () => {
  const ok = [
    "ls -la && cat x | grep y",
    "git status", "git -C sub --no-pager diff HEAD", "git log --oneline", "git worktree list",
    "npm test", "npm run build", "npm -v",
    "node tools/lint.mjs a.js", "python3 x.py", "eslint .",
    "./tools/gates.sh", "scripts/run.sh", "/home/p/proj/run.sh",
    "docker ps -a",
    "for f in a b; do echo $f; done",
    "if test -f x; then cat x; fi",
    "X=1 Y=2", "export A=b", "> out.txt",
    "timeout 5 node a.js", "bash -c 'ls; cat x'",
    "/bin/ls", "\"ls\" -l",
    "time ls",
  ];
  for (const c of ok) assert.equal(notAllowed(c, plan, "/home/p/proj"), null, c);
});

test("notAllowed: commands that must be denied, including wrapped forms", () => {
  const no: [string, string][] = [
    ["curl http://x", "curl"],
    ["bash -c 'curl http://x'", "curl"],
    ["env FOO=1 curl x", "curl"],
    ["(cd x && wget y)", "wget"],
    ["ls | nc host 80", "nc"],
    ["echo $(python -c 1)", "python"],
    ["/usr/local/bin/ssh host", "ssh"],
    ["/weird/path/ssh host", "ssh"],
    ["git push", "git"],
    ["git commit -m x", "git"],
    ["git -C x reset --hard", "git"],
    ["npm install left-pad", "npm"],
    ["npm publish", "npm"],
    ["docker run x", "docker"],
    ["sudo rm -rf x", "sudo"],
    ["/usr/ x", "/usr/"],
  ];
  for (const [c, head] of no) {
    const r = notAllowed(c, plan, "/home/p/proj");
    assert.ok(r, c); assert.equal(r!.head, head, c);
  }
  assert.match(notAllowed("git push", plan, "")!.reason, /^Agents only read from git/);
  assert.match(notAllowed("npm ci", plan, "")!.reason, /^Of npm, agents may run only test and run/);
  assert.deepEqual(notAllowed("check gates 2>/dev/null", plan, ""), { head: "check", reason: "`check` is a tool, not a shell command. Call the check tool with the project command's name as `name` and its arguments as `args`; name \"list\" lists the commands." }, "#155");
  assert.match(notAllowed("node x.mjs; check:lint", plan, "")!.reason, /^`check` is a tool, not a shell command/, "#164");
  for (const c of ["for f in tools/b*; do cat $f; done 2>/dev/null", "while read l; do echo $l; done < f", "if true; then echo; fi >/dev/null", "for f in a; do cat $f; done &"]) assert.equal(notAllowed(c, plan, ""), null, `#160 ${c}`);
  assert.match(notAllowed("ssh x", plan, "")!.reason, /`ssh` is not a command an agent may run in this project\. You may run: .*eslint/);
});

test("notAllowed refuses commands it cannot read or check", () => {
  assert.deepEqual(notAllowed("echo 'open", plan, "")!.head, "(unreadable)");
  assert.match(notAllowed("$CMD x", plan, "")!.reason, /comes from a variable/);
  assert.match(notAllowed("$(which curl) x", plan, "")!.reason, /comes from a variable/);
});

test("notAllowed lets a caller allow extra parts", () => {
  assert.equal(notAllowed("curl http://127.0.0.1:1/x", plan, "", (p) => p.startsWith("curl http://127.0.0.1")), null);
  assert.equal(notAllowed("wget x", null, "")!.head, "wget");
});

test("outsideDelete returns the first path a delete reaches outside the project and temp folders", () => {
  const root = "/home/p/proj";
  const cases: [string, string][] = [
    ["rm -rf build", ""],
    ["rm -rf ./a ../proj/b", ""],
    ["rm /tmp/x /private/tmp/y /var/folders/z", ""],
    ["rm -rf /tmp/scratch/x", ""],
    ["rm -rf $TMPDIR_X", ""],
    ["rm -rf ../other", "../other"],
    ["rm -rf /etc/x", "/etc/x"],
    ["rm -rf ~/x", "~/x"],
    ["rm -rf $HOME/x", "$HOME/x"],
    ["rm -rf ${HOME}/x", "${HOME}/x"],
    ["rmdir /usr/x", "/usr/x"],
    ["rm -rf .", "."],
    ["rm \"/etc/x\"", "/etc/x"],
    ["rm x 2>/dev/null", ""],
    ["rm x >log", ""],
    ["ls /etc", ""],
    ["bash -c 'rm -rf /opt/x'", "/opt/x"],
    ["rm 'unclosed", ""],
    ["rm '' x", ""],
  ];
  for (const [c, want] of cases) assert.equal(outsideDelete(c, root, root, "/var/tmpdir"), want, c);
  assert.equal(outsideDelete("rm /var/tmpdir/a", root, root, "/var/tmpdir/"), "");
  assert.equal(outsideDelete("rm sub/x", root, "", ""), "", "no cwd: resolved from the root");
  assert.equal(outsideDelete("rm x", root, "/elsewhere", ""), "", "the cwd counts as a safe folder");
});

test("bareWait: `while :;` and `until false` are endless, `until true` is a real condition (#11)", () => {
  assert.equal(bareWait("while :; do sleep 3; done"), Infinity);
  assert.equal(bareWait("until false; do sleep 3; done"), Infinity);
  assert.equal(bareWait("until true; do sleep 3; done"), 0);
  assert.equal(bareWait("while :x; do sleep 3; done"), 0);
});

test("#151 redirectTargets: only real shell redirects, never a > inside quotes", () => {
  assert.deepEqual(redirectTargets("echo a > out.txt; echo b >> 'log file.txt' 2>err.txt"), ["out.txt", "log file.txt", "err.txt"]);
  assert.deepEqual(redirectTargets(`node -e "import('./src/words.mjs').then(m=>{console.log(m.words(\\"one two\\"))})"`), [], "the arrow of a function is text");
  assert.deepEqual(redirectTargets(`node -e 'const a = 2; console.log(a > 1 && typeof a)' > scratch/x.txt`), ["scratch/x.txt"]);
  assert.deepEqual(redirectTargets(`echo x 2>&1 >&2; diff <(ls) >(cat); echo \\> not`), []);
  assert.deepEqual(redirectTargets(`bash -c "echo x > a.js" && sh -e -c 'cat b > c.js'; eval "echo > d.js"`), ["a.js", "c.js", "d.js"], "a string handed to a shell is a command again");
  assert.deepEqual(redirectTargets(`echo x >"src/a b.js"`), ["src/a b.js"]);
  assert.deepEqual(redirectTargets(`echo 'open`), [], "an open quote ends the scan");
  assert.deepEqual(redirectTargets(`echo x > "open`), ["open"]);
  assert.deepEqual(redirectTargets(`echo x >`), []);
  assert.deepEqual(redirectTargets(`> empty.txt`), ["empty.txt"], "a redirect may start the command");
});

test("#206 shellParts: empty quotes and backticks, arithmetic, comments, here-documents and || inside a test", () => {
  const cases: [string, string[] | null][] = [
    ["echo '' x", ["echo '' x"]],
    ["echo `` x", ["echo $() x"]],
    ["echo `ls a` x", ["ls a", "echo $() x"]],
    ["echo $((1+2)); ls", ["echo $((1+2))", "ls"]],
    ["echo $((1+2)", null],
    ["ls # c\npwd", ["ls", "pwd"]],
    ["# only a comment", []],
    ["#x\nls", ["ls"]],
    ["echo a#b", ["echo a#b"]],
    ["cat <<EOF\nfoo; bar | baz\nEOF\necho x", ["cat <<EOF", "echo x"]],
    ["cat <<-'END'\n\tone && two\n\tEND\nls", ["cat <<-'END'", "ls"]],
    ["cat <<EOF\nnever closed", null],
    ["cat <<< 'a; b'", ["cat <<< 'a; b'"]],
    ["[[ -f a || -f b ]] && ls", ["[[ -f a || -f b ]]", "ls"]],
    ["[[ -f a && -f b ]] || ls", ["[[ -f a && -f b ]]", "ls"]],
    ["a || b", ["a", "b"]],
    ["a |& b", ["a", "b"]],
    ["a | b", ["a", "b"]],
    ["echo x >&2; ls", ["echo x >&2", "ls"]],
  ];
  for (const [cmd, want] of cases) assert.deepEqual(shellParts(cmd), want, JSON.stringify(cmd));
});

test("#206 redirectTargets: escapes, stream copies, process substitution and what follows a quote", () => {
  assert.deepEqual(redirectTargets(`echo a \\> b > c.txt`), ["c.txt"], "an escaped > is text, the next one is a redirect");
  assert.deepEqual(redirectTargets(`echo "a" > one.txt; echo 'b' > two.txt`), ["one.txt", "two.txt"], "the scan goes on right after a closing quote");
  assert.deepEqual(redirectTargets(`echo ">" > q.txt`), ["q.txt"]);
  assert.deepEqual(redirectTargets(`echo x >&2 > after.txt`), ["after.txt"]);
  assert.deepEqual(redirectTargets(`echo x >>&2; echo y >> more.txt`), ["more.txt"]);
  assert.deepEqual(redirectTargets(`tee >(cat) > t.txt`), ["t.txt"]);
  assert.deepEqual(redirectTargets(`a>b`), ["b"]);
  assert.deepEqual(redirectTargets(`a 2>&1>b`), ["b"]);
  assert.deepEqual(redirectTargets(`''>x`), ["x"]);
});

test("#206 DISK_SCAN: each scanner and each form of the root and the home folder", () => {
  const yes = ["du /", "rg x ~", "rg x ~/", "grep -R x /", "grep -ir x $HOME/", "ls -R ~", "locate x /Users", "mdfind x /Users/me/", "ls; find /", "a && du ~", "a | rg x /", "find / | head", "find /; ls", "find /&", "sudo du -sh /"];
  const no = ["grep foo /", "ls -l ~", "finder /", "dux /", "find /usr", "rg x ~other", "echo find /x", "du $HOMEX"];
  for (const c of yes) assert.ok(DISK_SCAN.test(c), c);
  for (const c of no) assert.ok(!DISK_SCAN.test(c), c);
});

test("#245 a process substitution is not followed, so the command is not readable, and the refusal says how to write it instead", () => {
  assert.equal(shellParts("diff <(sort a) <(curl http://x)"), null);
  assert.equal(shellParts("tee >(gzip > x.gz)"), null);
  assert.deepEqual(shellParts('node -e "a<(b)"'), ['node -e "a<(b)"'], "inside quotes it is text");
  assert.notEqual(shellParts("[[ $a < (b) ]] && ls"), null, "inside a test it is a comparison");
  assert.equal(notAllowed("diff <(sort a) b", plan, "")!.reason, "This command uses a process substitution, <(…) or >(…), which runs a command where a file name stands, so it cannot be checked. Write that command's output to a file under scratch/ first, then name the file.");
  assert.match(notAllowed("echo $(diff <(ls) x)", plan, "")!.reason, /process substitution/, "inside $( ) too");
  assert.match(notAllowed("cat <<EOF\nnever closed", plan, "")!.reason, /^This command could not be read: a quote or a here-document is not closed/);
});

test("#245 pi's own session on autopilot: the same list, the project's own commands, git to read and to put a file back", () => {
  const own = { who: "main" as const, heads: headsOf(["python tests/runtests.py forms", "cd tests && ./runtests.py"]), parts: partsOf("npm ci && pip install -e .") };
  assert.deepEqual(own.heads, ["python"]); assert.deepEqual(own.parts, ["npm ci", "pip install -e ."]);
  assert.deepEqual(partsOf("echo 'open"), [], "a command that cannot be read has no parts");
  for (const c of ["python -m pytest tests/a.py", "PYTHONPATH=. timeout 60 python x.py", "npm ci", "pip install -e .", "git checkout -- src/a.py", "git checkout HEAD -- src/a.py", "git -C sub checkout -- a", "git diff", "grep -rn x src | head", "cat > scratch/x.py <<'EOF'\nprint(1)\nEOF"])
    assert.equal(notAllowed(c, plan, "/p", undefined, own), null, c);
  assert.equal(notAllowed("curl https://example.com", null, "/p", undefined, own)!.reason, "`curl` is not a command pi may run while autopilot is on: nobody is there to see what it does. You may run: reading and searching (ls, cat, head, tail, grep, rg, find, sed, awk, diff, wc, sort, jq); files inside the project (mkdir, touch, cp, mv, rm); git status, diff, log, show, and git checkout -- <file> to put a file back; npm test, npm run; this project's own commands (python). Do not try another way of running the same thing. If the stage cannot be done without it, say so in your last message and stop.");
  assert.match(notAllowed("git checkout main", plan, "/p", undefined, own)!.reason, /^On autopilot pi only reads from git \(status, diff, log, show\) and puts a file back \(git checkout -- <file>\); the harness makes the commits\./);
  assert.match(notAllowed("git commit -m x", plan, "/p", undefined, own)!.reason, /^On autopilot pi only reads from git/);
  assert.match(notAllowed("npm install left-pad", plan, "/p", undefined, own)!.reason, /^Of npm, pi on autopilot may run only test and run\./);
  assert.match(notAllowed("pip install requests", plan, "/p", undefined, own)!.reason, /^`pip` is not a command pi may run/, "only the install command as Discovery wrote it");
  assert.match(notAllowed("git checkout -- a", plan, "/p")!.reason, /^Agents only read from git/, "an agent does not put files back");
  assert.match(notAllowed("python x.py", plan, "/p")!.reason, /is not a command an agent may run/, "the project's own commands are for pi's session only");
});

test("#245 explain: every part of a command with the rule that decides it", () => {
  const p = { ...plan, rules: [{ id: "local-curl", match: "^curl http://localhost", decision: "allow", reason: "the product" }, ...(plan.rules || [])] };
  const e = explain('cd src && FOO=1 timeout 5 eslint . | head; curl http://localhost:1/x; ./tools/x.sh; $RUN y; git push; npm ci; check gates; ssh host; ls', p, "/p", (part) => part === "ls");
  assert.deepEqual(e.parts!.map((x) => [x.part, x.head, x.rule, !!x.reason]), [
    ["cd src", "cd", "a basic command (reading, searching, files)", false], ["eslint .", "eslint", "a command this project runs itself", false], ["head", "head", "a basic command (reading, searching, files)", false],
    ["curl http://localhost:1/x", "curl", 'the plan\'s rule "local-curl" allows it', false], ["./tools/x.sh", "./tools/x.sh", "a script of the project", false], ["$RUN y", "$RUN", "the command comes from a variable", true],
    ["git push", "git", "git, more than reading", true], ["npm ci", "npm", "npm, more than test and run", true], ["check gates", "check", "check is a tool", true], ["ssh host", "ssh", "not on the list", true],
    ["ls", "ls", "allowed for this session by the harness", false]]);
  assert.equal(e.refused!.head, "$RUN", "the first refused part is the answer");
  assert.deepEqual(explain("git status; /usr/local/bin/mytool x", plan, "/p").parts!.map((x) => [x.head, x.rule]), [["git", "git, reading only"], ["mytool", "not on the list"]]);
  assert.deepEqual(explain("git checkout -- a; npm ci", null, "", undefined, { who: "main", parts: ["npm ci"] }).parts!.map((x) => x.rule), ["git, putting a file back", "a command of this project, as Discovery or the tests name it"]);
  assert.deepEqual(explain("echo 'open", plan, ""), { parts: null, refused: { head: "(unreadable)", reason: "This command could not be read: a quote or a here-document is not closed. Write it as simple commands; put a longer script in a file under scratch/ and run that file." } });
  assert.deepEqual(explain("ls", plan, ""), { parts: [{ part: "ls", head: "ls", rule: "a basic command (reading, searching, files)" }], refused: null });
  assert.match(allowedSummary(null, { who: "main", heads: ["python"] }), /git checkout -- <file> to put a file back; npm test, npm run; this project's own commands \(python\)$/);
});
