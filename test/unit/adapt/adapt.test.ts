// AI adapt (#50): the engine's checks of the mapping and the pack, the run with its rounds of fixes, pinning. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ADAPT_STATE, type AdaptDeps, LIMITS, MAPPING, MAX_ROUNDS, SOURCES, adaptView, collectSources, continueAdapt, draftDir, draftFaults, fetchBlock, hostsOf, htmlToText, isHtml, keysText, mappingFaults, onHosts,
  parseAdapt, pinAdapted, readAdapt, refusedItems, runAdapt, section, sourceKind, sourceLabel, sourceName, sourcesRead, validateDraft } from "../../../src/adapt/adapt.ts";
import { type Git, TESTED, runGit } from "../../../src/flow/packs.ts";
import { resolveFor } from "../../../src/flow/flow.ts";
import { project, read, write } from "../../helpers.ts";
import { MAPPING_OK, packFiles, under } from "../../fixtures/adapt/sample.ts";

const exec = async (cmd: string, cwd: string) => { try { return { code: 0, out: execFileSync("bash", ["-c", cmd], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) }; } catch (e: any) { return { code: e.status ?? 1, out: `${e.stdout || ""}${e.stderr || ""}` }; } };

/** Deps whose model answers from a script: each call takes the next answer for its label; an answer may write files. */
function deps(root: string, script: Record<string, { code?: number; text?: string; why?: string; write?: Record<string, string> }[]>, fetchText: AdaptDeps["fetchText"] = async (u) => { if (u.endsWith("/llms.txt")) throw new Error("HTTP 404"); return `page ${u}\n${WORDS}`; }) {
  const calls: { label: string; prompt: string; files?: string[]; hosts: string[] }[] = []; const events: string[] = []; let saved = 0;
  const d: AdaptDeps = {
    agent: async (prompt, o) => { calls.push({ ...o, prompt }); const list = script[o.label]; const a = list.length > 1 ? list.shift()! : list[0]; if (a.write) write(root, a.write); return { code: a.code ?? 0, text: a.text ?? "DONE", ...(a.why ? { why: a.why } : {}) }; },
    prompt: (file, vars) => `${file}\n${Object.entries(vars).map(([k, v]) => `${k}=${v}`).join("\n")}`,
    fetchText, exec, log: (e) => events.push(e), saved: () => { saved++; },
  };
  return { d, calls, events, saved: () => saved };
}
/** Enough text for a page to count as read (LIMITS.text). */
const WORDS = "We plan, build, review and ship. ".repeat(10);
const good = (id = "acme") => ({ write: under(draftDir(id), packFiles(id)) });

test("parseAdapt: an id of its own and at least one link", () => {
  assert.match((parseAdapt("") as any).error, /^use \/factory adapt/);
  assert.match((parseAdapt("acme") as any).error, /^use/);
  assert.match((parseAdapt("Acme x.md") as any).error, /"Acme" is not a pack id/);
  assert.match((parseAdapt("acme.x x.md") as any).error, /not a pack id/);
  assert.match((parseAdapt("standard https://docs.agile-method.example/") as any).error, /is a flow pi-factory ships.*acme-standard/);
  assert.deepEqual(parseAdapt("  acme  https://a.example/x  docs/how.md "), { id: "acme", links: ["https://a.example/x", "docs/how.md"] });
});

test("hostsOf and onHosts: the read session may fetch from the named hosts only", () => {
  assert.deepEqual(hostsOf(["https://b.example/x", "http://a.example:8080/y", "docs/how.md", "ftp://c.example/z", "https://b.example/other"]), ["a.example:8080", "b.example"]);
  // #108: a repository is cloned by the harness and read from its copy, so its host is not one the session may fetch from.
  assert.deepEqual(hostsOf(["https://github.com/acme/ways", "git@github.com:acme/ways.git", "https://github.com/acme/ways/blob/main/a.md", "https://github.com/acme/ways/issues/3"]), ["github.com"]);
  assert.deepEqual(hostsOf(["https://github.com/acme/ways/tree/main/docs", "github.com/acme/ways", "git:github.com/acme/ways#v1"]), []);
  assert.ok(onHosts("https://b.example/deeper/page", ["b.example"]));
  assert.equal(onHosts("https://evil.example/", ["b.example"]), false);
  assert.equal(onHosts("not a url", ["b.example"]), false);
});

test("mappingFaults: three sections, something covered, every refused step with a rule and an alternative", () => {
  assert.deepEqual(mappingFaults(MAPPING_OK), []);
  assert.deepEqual(mappingFaults("# M\n## Covered\n- a\n"), ['MAPPING.md has no "## Not covered" section', 'MAPPING.md has no "## Refused" section']);
  assert.deepEqual(mappingFaults("## Covered\n\n## Not covered\n## Refused\n"), ['"## Covered" lists no step: the pack would change nothing']);
  assert.deepEqual(mappingFaults("## Covered\n- a\n## Not covered\n## Refused\n- skip review — R9: no — instead: x\n- skip tests — no rule named\n"), [
    'Refused: "skip review — R9: no — instead: x" names no rule of the factory (R1, R2, R3, R4, R5, R6, R7, R8)',
    'Refused: "skip tests — no rule named" names no rule of the factory (R1, R2, R3, R4, R5, R6, R7, R8)',
    'Refused: "skip tests — no rule named" gives no nearest allowed alternative ("instead: …")']);
  assert.deepEqual(section("## Covered\n- a\n* b\nplain\n## Next\n- c", "Covered"), ["a", "b"]);
  assert.deepEqual(section("x", "Covered"), []);
});

test("refusedItems: the step, its rule and title, and what the pack does instead", () => {
  assert.deepEqual(refusedItems(MAPPING_OK), [{ step: "Skip review for hotfixes", rule: "R7", title: "Nothing is committed while red", instead: "a hotfix runs the same review, and a person can waive a stage on the record" }]);
  assert.deepEqual(refusedItems("## Refused\n- just this"), [{ step: "just this", rule: "", title: "", instead: "" }]);
});

test("draftFaults: the asked id at 1.0.0, a flow to extend, and a way to prove itself", () => {
  assert.deepEqual(draftFaults({ id: "acme", version: "1.0.0", extends: "standard@1.0.0", selfTest: "x" }, { id: "acme", version: "1.0.0" }, "acme"), []);
  assert.deepEqual(draftFaults({ id: "acme", version: "1.0.0", extends: "standard@1.0.0", examples: [{}] }, { id: "acme", version: "1.0.0" }, "acme"), []);
  assert.equal(draftFaults(null, null, "acme").length, 4);
  assert.deepEqual(draftFaults({ id: "x", version: "2.0.0", extends: "s@1.0.0", examples: [] }, { id: "acme", version: "1.0.0" }, "acme"), [
    "the pack's id must be acme in pack.json and flow.json", "an adapted pack starts at version 1.0.0 in pack.json and flow.json",
    "the pack needs a selfTest or examples: a pack proves itself before it is used"]);
});

test("sourceKind: a link is a repository, a file in one, a web page, or a file or folder here (#108)", () => {
  const repo = (url: string, rest: object = {}) => ({ kind: "repository", url, ...rest });
  const page = (url: string) => ({ kind: "web page", url });
  const local = (path: string) => ({ kind: "local", path });
  const gh = "https://github.com/acme/ways";
  for (const [link, want] of [
    // GitHub: the repository, with or without .git, a slash, www or a query
    [gh, repo(`${gh}.git`)], [`${gh}/`, repo(`${gh}.git`)], [`${gh}.git`, repo(`${gh}.git`)],
    ["http://www.github.com/acme/ways.git?tab=readme#top", repo("http://www.github.com/acme/ways.git")],
    ["github.com/acme/ways", repo(`${gh}.git`)],
    // a branch or tag, and a folder of it
    [`${gh}/tree`, repo(`${gh}.git`)], [`${gh}/tree/main`, repo(`${gh}.git`, { ref: "main" })],
    [`${gh}/tree/main/docs/guides`, repo(`${gh}.git`, { ref: "main", path: "docs/guides" })],
    [`${gh}/tree/100%zz/x`, repo(`${gh}.git`, { ref: "100%zz", path: "x" })],
    // one file
    [`${gh}/blob/main/docs/how%20we%20ship.md`, { kind: "repository file", url: `${gh}.git`, ref: "main", path: "docs/how we ship.md" }],
    [`${gh}/raw/v1/README.md`, { kind: "repository file", url: `${gh}.git`, ref: "v1", path: "README.md" }],
    // the other pages of the host are web pages
    [`${gh}/blob/main`, page(`${gh}/blob/main`)], [`${gh}/issues/3`, page(`${gh}/issues/3`)], ["https://github.com/acme", page("https://github.com/acme")], ["https://github.com/", page("https://github.com/")],
    // GitLab: groups in the path, the rest after /-/; also self-hosted as gitlab.<company>
    ["https://gitlab.com/group/sub/repo", repo("https://gitlab.com/group/sub/repo.git")],
    ["https://gitlab.com/group/sub/repo/-/tree/main/docs", repo("https://gitlab.com/group/sub/repo.git", { ref: "main", path: "docs" })],
    ["https://gitlab.acme.example/team/ways/-/blob/v1/README.md", { kind: "repository file", url: "https://gitlab.acme.example/team/ways.git", ref: "v1", path: "README.md" }],
    ["https://gitlab.com/group/repo/-/", repo("https://gitlab.com/group/repo.git")],
    ["https://gitlab.com/group/repo/-/issues/1", page("https://gitlab.com/group/repo/-/issues/1")], ["https://gitlab.com/group", page("https://gitlab.com/group")],
    // Bitbucket
    ["https://bitbucket.org/acme/ways", repo("https://bitbucket.org/acme/ways.git")],
    ["https://bitbucket.org/acme/ways/src/main/docs", repo("https://bitbucket.org/acme/ways.git", { ref: "main", path: "docs" })],
    // git's own forms, and the form flowSources uses
    ["git@github.com:acme/ways.git", repo("git@github.com:acme/ways.git")], ["git@github.com:acme/ways.git#v2", repo("git@github.com:acme/ways.git", { ref: "v2" })],
    ["ssh://git@git.acme.example/team/ways.git", repo("ssh://git@git.acme.example/team/ways.git")], ["git://git.acme.example/ways.git", repo("git://git.acme.example/ways.git")],
    ["git:github.com/acme/ways#v1", repo(`${gh}.git`, { ref: "v1" })], ["git:github.com/acme/ways", repo(`${gh}.git`)],
    ["git:../packs#v1", repo("file:///p/packs", { ref: "v1" })],
    // any other host: a repository when the link ends with .git, else a web page
    ["https://git.acme.example/team/ways.git", repo("https://git.acme.example/team/ways.git")], ["git.acme.example/team/ways.git", repo("https://git.acme.example/team/ways.git")],
    ["https://docs.example/guide/", page("https://docs.example/guide/")], ["http://docs.example:8080/a?b=1", page("http://docs.example:8080/a?b=1")],
    // everything else is a file or folder here; without https:// only a repository is a link
    ["docs/how.md", local("docs/how.md")], ["how.md", local("how.md")], ["docs.example/guide", local("docs.example/guide")], ["github.com/acme/ways/issues", local("github.com/acme/ways/issues")],
    ["ftp://c.example/z", local("ftp://c.example/z")], ["https://", local("https://")],
  ] as [string, object][]) assert.deepEqual(sourceKind(link, "/p/q"), want, link);
  assert.match((sourceKind("git:packs#v1") as any).url, /^file:\/\/.*\/packs$/, "a path is taken from the folder pi runs in");
});

test("htmlToText: a page as text, with headings, lists, links and code, without scripts, styles and navigation (#108)", () => {
  const html = `<!DOCTYPE html>
<html><head><title>The  Way &amp; the method</title><style>p { color: red }</style><script>var a = "<p>no</p>";</script></head>
<body>
<!-- a comment <p>hidden</p> -->
<nav><a href="/">Home</a><a href="/docs">Docs</a></nav>
<header><h1 class="t">How   we
ship</h1></header>
<main>
<p>We ship in <b>four</b> steps&nbsp;&mdash; see <a href="/guide/steps.html">the steps</a>, <a href='https://other.example/x?a=1&amp;b=2'>elsewhere</a>, <a href=#top>top</a>, <a href="mailto:a@b.c">mail</a> and <a href="/img"><img src="x.png"></a>.</p>
<h2 id="roles">Roles</h2>
<ul><li>Analyst: writes the <code>brief</code></li><li>Developer &#8212; builds &#x2014; it&#160;&#99999999; &#0; &unknown; &Amp; 1 &lt; 2</li></ul>
<pre class="x"><code>
if (a &lt; b) {
    ship();
}
</code></pre>
<table><tr><th>Step</th><th>Owner</th></tr><tr><td>PRD</td><td>PM</td></tr></table>
<svg><path d="M0 0"/></svg><noscript>Turn on scripts</noscript>
line one<br>line two<br/>
</main>
</body></html>`;
  assert.equal(htmlToText(html, "https://docs.example/guide/"), [
    "The Way & the method", "", "# How we ship", "",
    "We ship in four steps — see [the steps](https://docs.example/guide/steps.html), [elsewhere](https://other.example/x?a=1&b=2), top, mail and .", "",
    "## Roles", "", "- Analyst: writes the `brief`", "- Developer — builds — it &#99999999; &#0; &unknown; & 1 < 2", "",
    "```", "if (a < b) {", "    ship();", "}", "```", "", "Step | Owner |", "PRD | PM |", "", "line one", "line two", ""].join("\n"));
  // Without a base a relative link stays as written; a link that is no URL too. No title: the text alone.
  assert.equal(htmlToText(`<body><a href="/x">rel</a> <a href="http://[bad">odd</a><p>plain</p>`), "[rel](/x) [odd](http://[bad)\n\nplain\n");
  assert.equal(htmlToText(`<a href="http://[bad">odd</a>`, "https://docs.example/"), "[odd](http://[bad)\n");
  assert.ok(isHtml(html) && isHtml("<html lang=en><body>x") && isHtml("  <body>\nx"));
  assert.ok(!isHtml("# Roles\n\n<details>kept</details>\n") && !isHtml('{"a": 1}'));
});

test("collectSources: files and folders are copied, pages saved as text; what cannot be read is named", async () => {
  const root = project({ "docs/how.md": "we ship", "fw/a.md": "a", "fw/.git/HEAD": "x", "fw/sub/b.md": "bb", "fw/node_modules/x/i.js": "x", "my notes.md": "n" });
  mkdirSync(join(root, "empty")); writeFileSync(join(root, "shot.png"), Buffer.from([137, 80, 0, 71]));
  const elsewhere = project({ "sdlc.md": "abs" });
  const r = await collectSources(root, ["https://docs.example/guide/", "docs/how.md", "fw", join(elsewhere, "sdlc.md"), "missing.md", "https://down.example/", "https://odd.example/", "my notes.md", "empty", "shot.png"],
    async (u) => { if (u.includes("down") || u.endsWith("/llms.txt")) throw new Error("HTTP 404"); if (u.includes("odd")) throw "socket closed"; return WORDS; });
  assert.deepEqual(r.sources, [
    { link: "https://docs.example/guide/", file: `${SOURCES}/01-docs-example-guide.txt`, kind: "web page", bytes: 330 }, { link: "docs/how.md", file: `${SOURCES}/02-how.md`, kind: "file", bytes: 7 },
    { link: "fw", file: `${SOURCES}/03-fw/`, kind: "folder", files: 2, bytes: 3 }, { link: join(elsewhere, "sdlc.md"), file: `${SOURCES}/04-sdlc.md`, kind: "file", bytes: 3 },
    { link: "my notes.md", file: `${SOURCES}/08-my-notes.md`, kind: "file", bytes: 1 }]);
  assert.deepEqual(r.faults, ["missing.md is neither a URL nor a file or folder here", "cannot fetch https://down.example/: HTTP 404", "cannot fetch https://odd.example/: socket closed",
    "empty gave nothing to read: it holds no text file under 1.0 MB", "shot.png gave nothing to read: it is not a text file under 1.0 MB"]);
  assert.equal(read(root, `${SOURCES}/01-docs-example-guide.txt`), WORDS);
  assert.deepEqual(readdirSync(join(root, SOURCES, "03-fw")).sort(), ["a.md", "sub"]);
  assert.equal(sourceName(0, "https://"), "01-page.txt");
});

/** A git repository with a tag v1 and a branch feature/x, and a git that reads https://<forge>/acme/ways.git from it. */
function ways() {
  const dir = project({ "README.md": `# Ways\n${WORDS}`, "docs/how.md": "we ship on Fridays\n", "docs/roles/analyst.md": "writes the brief\n", "node_modules/x/index.js": "x\n", "src/a.js": "a\n" });
  writeFileSync(join(dir, "logo.png"), Buffer.from([137, 80, 78, 71, 0, 1, 2])); write(dir, { "img/pic.bin": "\0\0" });
  symlinkSync("/etc/hosts", join(dir, "hosts"));
  const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...a], { cwd: dir, encoding: "utf8", stdio: "pipe" });
  g("init", "-q", "-b", "main"); g("config", "uploadpack.allowAnySHA1InWant", "true"); g("add", "-A"); g("commit", "-q", "-m", "first"); g("tag", "v1"); g("tag", "feature");   // a tag "feature" and a branch "feature/x": the longest name a link starts with is its ref
  g("checkout", "-q", "-b", "feature/x"); write(dir, { "docs/new.md": "only on the branch\n" }); g("add", "-A"); g("commit", "-q", "-m", "second"); g("checkout", "-q", "main");
  const calls: string[][] = [];
  const git: Git = (args, cwd) => { calls.push(args); return runGit(args.map((a) => a.replace(/^https:\/\/(github\.com|gitlab\.com|bitbucket\.org)\/acme\/ways\.git$/, pathToFileURL(dir).href)), cwd); };
  return { dir, git, calls, sha: g("rev-parse", "v1").trim() };
}
const noFetch = async () => { throw new Error("a repository is not fetched as a page"); };

test("collectSources: a repository is fetched by the harness and its text files are copied; the link's branch, tag, folder or file is kept (#108)", async () => {
  const { dir, git, calls, sha } = ways(); const root = project(); const gh = "https://github.com/acme/ways";
  const r = await collectSources(root, [gh, `${gh}/tree/v1`, `${gh}/tree/feature/x/docs`, `${gh}/tree/feature/x`, `${gh}/blob/main/docs/how.md`, "https://gitlab.com/acme/ways/-/blob/v1/README.md",
    "https://bitbucket.org/acme/ways/src/main/docs/roles", `git:${dir}#v1`, "github.com/acme/ways", `${gh}/tree/${sha}/docs`, "https://bitbucket.org/acme/ways/src/main/docs/how.md"], noFetch, git);
  assert.deepEqual(r.faults, []);
  assert.deepEqual(r.sources.map((x) => [x.file.replace(/pf-test-\w+/, "DIR"), x.kind, x.ref, x.files, x.left]), [
    [`${SOURCES}/01-ways/`, "repository", undefined, 4, 3], [`${SOURCES}/02-ways/`, "repository", "v1", 4, 3],
    [`${SOURCES}/03-docs/`, "repository", "feature/x", 3, undefined], [`${SOURCES}/04-ways/`, "repository", "feature/x", 5, 3],
    [`${SOURCES}/05-how.md`, "repository file", "main", undefined, undefined], [`${SOURCES}/06-README.md`, "repository file", "v1", undefined, undefined],
    [`${SOURCES}/07-roles/`, "repository", "main", 1, undefined], [`${SOURCES}/08-DIR/`, "repository", "v1", 4, 3], [`${SOURCES}/09-ways/`, "repository", undefined, 4, 3],
    [`${SOURCES}/10-docs/`, "repository", sha, 2, undefined], [`${SOURCES}/11-how.md`, "repository file", "main", undefined, undefined]]);
  assert.deepEqual(r.sources.map((x) => x.link), [gh, `${gh}/tree/v1`, `${gh}/tree/feature/x/docs`, `${gh}/tree/feature/x`, `${gh}/blob/main/docs/how.md`, "https://gitlab.com/acme/ways/-/blob/v1/README.md",
    "https://bitbucket.org/acme/ways/src/main/docs/roles", `git:${dir}#v1`, "github.com/acme/ways", `${gh}/tree/${sha}/docs`, "https://bitbucket.org/acme/ways/src/main/docs/how.md"]);
  // Text files only: no .git, no node_modules, no binary file, no link out of the repository.
  assert.deepEqual(readdirSync(join(root, SOURCES, "01-ways")).sort(), ["README.md", "docs", "src"]);
  assert.equal(read(root, `${SOURCES}/01-ways/docs/roles/analyst.md`), "writes the brief\n");
  assert.equal(read(root, `${SOURCES}/03-docs/new.md`), "only on the branch\n");
  assert.ok(!existsSync(join(root, SOURCES, "02-ways/docs/new.md")), "the tag, not the branch");
  assert.equal(read(root, `${SOURCES}/05-how.md`), "we ship on Fridays\n");
  assert.equal(r.sources[4].bytes, 19); assert.equal(r.sources[0].bytes, 337 + 19 + 17 + 2);
  assert.equal(sourceLabel(r.sources[0]), "repository, 4 files, 375 bytes, 3 left out (not text, or too large)");
  // One commit is fetched, at the ref; the repository is asked for its branches only when the link has a path after the ref.
  assert.deepEqual(calls.slice(0, 3), [["init", "--quiet", "repo"], ["fetch", "--quiet", "--depth", "1", "--", `${gh}.git`, "HEAD"], ["-c", "advice.detachedHead=false", "checkout", "--quiet", "FETCH_HEAD"]]);
  assert.deepEqual(calls[4], ["fetch", "--quiet", "--depth", "1", "--", `${gh}.git`, "v1"]);
  assert.equal(calls.filter((c) => c[0] === "ls-remote").length, 7);
  // The limits: a file over the limit, and what would take the source over its total, are left out and counted.
  const small = await collectSources(root, [gh, gh], noFetch, git, { ...LIMITS, file: 18 });
  assert.deepEqual(small.sources.map(sourceLabel), Array(2).fill("repository, 2 files, 19 bytes, 5 left out (not text, or too large)"));
  const capped = await collectSources(root, [gh], noFetch, git, { ...LIMITS, total: 40 });
  assert.deepEqual([capped.sources[0].files, capped.sources[0].bytes, capped.sources[0].left], [3, 38, 4]);
});

test("collectSources: a repository that cannot be read, a path it does not have, and one with nothing to read are faults that name the link (#108)", async () => {
  const { git } = ways(); const root = project(); const gh = "https://github.com/acme/ways";
  const down: Git = (args, cwd) => {
    if (args.includes("https://github.com/acme/gone.git")) throw Object.assign(new Error("Command failed: git fetch"), { stderr: "remote: Repository not found.\nfatal: repository 'https://github.com/acme/gone.git/' not found\n" });
    if (args.includes("git@github.com:acme/odd.git")) throw new Error("spawn git ENOENT");
    return git(args, cwd);
  };
  const r = await collectSources(root, ["https://github.com/acme/gone", "git@github.com:acme/odd.git", `${gh}/tree/main/nothing/here`, `${gh}/tree/main/..%2F..%2Fetc`, `${gh}/blob/main/logo.png`, `${gh}/tree/main/img`, `${gh}/tree/nobranch`], noFetch, down);
  assert.deepEqual(r.sources, []);
  assert.deepEqual(r.faults.slice(0, 6), [
    "cannot read the repository https://github.com/acme/gone: remote: Repository not found. fatal: repository 'https://github.com/acme/gone.git/' not found",
    "cannot read the repository git@github.com:acme/odd.git: spawn git ENOENT",
    `${gh}/tree/main/nothing/here: the repository has no nothing/here at main`,
    `${gh}/tree/main/..%2F..%2Fetc: the repository has no ../../etc at main`,
    `${gh}/blob/main/logo.png gave nothing to read: it is not a text file under 1.0 MB`,
    `${gh}/tree/main/img gave nothing to read: it holds no text file under 1.0 MB`]);
  assert.match(r.faults[6], /^cannot read the repository https:\/\/github\.com\/acme\/ways\/tree\/nobranch: .*nobranch/);
  assert.deepEqual(readdirSync(join(root, SOURCES)), []);
});

test("collectSources: a web page is saved as its text; almost no text is a fault; a site's llms.txt is named (#108)", async () => {
  const root = project(); const asked: string[] = [];
  const page = (body: string) => `<!doctype html><html><head><title>Guide</title><script>x()</script></head><body><nav><a href="/">Home</a></nav><h1>How we ship</h1><p>${body}</p><a href="roles.html">Roles</a></body></html>`;
  const fetchText = async (u: string) => {
    asked.push(u);
    if (u === "https://docs.example/llms.txt") return "# Docs\n- [Roles](https://docs.example/roles.md)\n";
    if (u === "https://md.example/llms.txt") return " \n";
    if (u.startsWith("https://app.example/")) return `<!doctype html><html><head><script src="app.js"></script></head><body><div id="root"></div></body></html>`;
    if (u.endsWith(".md")) return `# Roles\n\n<details>kept as written</details>\n${WORDS}`;
    return page(WORDS);   // soft.example answers every address with a page, also /llms.txt
  };
  const r = await collectSources(root, ["https://docs.example/guide/", "https://docs.example/guide/more", "https://app.example/start", "https://md.example/roles.md", "https://soft.example/x"], fetchText);
  const text = `Guide\n\n# How we ship\n\n${WORDS.trim()}\n\n[Roles](https://docs.example/guide/roles.html)\n`; const hint = "https://docs.example/llms.txt lists the pages of this site";
  assert.deepEqual(r.sources, [
    { link: "https://docs.example/guide/", file: `${SOURCES}/01-docs-example-guide.txt`, kind: "web page", bytes: text.length, hint },
    { link: "https://docs.example/guide/more", file: `${SOURCES}/02-docs-example-guide-more.txt`, kind: "web page", bytes: text.length, hint },
    { link: "https://md.example/roles.md", file: `${SOURCES}/04-md-example-roles-md.txt`, kind: "web page", bytes: 374 },
    { link: "https://soft.example/x", file: `${SOURCES}/05-soft-example-x.txt`, kind: "web page", bytes: text.length - 6 }]);
  assert.equal(read(root, `${SOURCES}/01-docs-example-guide.txt`), text);
  assert.equal(read(root, `${SOURCES}/04-md-example-roles-md.txt`), `# Roles\n\n<details>kept as written</details>\n${WORDS}`, "Markdown is saved as it came");
  assert.deepEqual(r.faults, ["https://app.example/start gave almost no text (0 characters). A page that a script draws in the browser has none: name a page that holds the text itself, or the repository the documentation is written in"]);
  assert.equal(asked.filter((u) => u === "https://docs.example/llms.txt").length, 1, "asked once for a site");
  assert.ok(!asked.includes("https://app.example/llms.txt"));
});

test("sourceLabel and sourcesRead: what each source was read as, and how much (#108)", () => {
  assert.equal(sourceLabel({ link: "l", file: "f", kind: "web page", bytes: 12_345 }), "web page, 12 kB of text");
  assert.equal(sourceLabel({ link: "l", file: "f", kind: "repository", files: 214, bytes: 1_234_567 }), "repository, 214 files, 1.2 MB");
  assert.equal(sourceLabel({ link: "l", file: "f", kind: "repository", ref: "v1", files: 1, bytes: 10, left: 3 }), "repository at v1, 1 file, 10 bytes, 3 left out (not text, or too large)");
  assert.equal(sourceLabel({ link: "l", file: "f", kind: "folder", files: 2, bytes: 2000 }), "folder, 2 files, 2 kB");
  assert.equal(sourceLabel({ link: "l", file: "f", kind: "repository file", ref: "main", bytes: 999 }), "file from a repository at main, 999 bytes");
  assert.equal(sourceLabel({ link: "l", file: "f", kind: "file", bytes: 7 }), "file, 7 bytes");
  assert.equal(sourceLabel({ link: "l", file: "f" }), "", "a run older than #108");
  assert.equal(sourcesRead({ sources: [] } as any), "");
  assert.equal(sourcesRead({ sources: [{ link: "https://github.com/acme/ways", file: "f/", kind: "repository", files: 214, bytes: 1_234_567 }, { link: "old.md", file: "factory/adapt/sources/01-old.md" }] } as any),
    "Read:\n- https://github.com/acme/ways: repository, 214 files, 1.2 MB\n- old.md: factory/adapt/sources/01-old.md\n");
});

test("runAdapt: a repository is read from its copy, and the prompt says what each source was read as (#108)", async () => {
  const { git } = ways(); const root = project();
  const { d, calls } = deps(root, { "adapt-read": [{ text: MAPPING_OK }], "adapt-generate": [good()] }, async (u) => (u.endsWith("/llms.txt") ? "# Pages\n" : `<html><body><h1>Guide</h1><p>${WORDS}</p></body></html>`));
  const s = await runAdapt(root, "acme", ["https://github.com/acme/ways/tree/v1", "https://docs.example/guide"], { ...d, git });
  assert.equal(s.step, "approve", s.faults.join("\n"));
  assert.deepEqual([s.hosts, calls[0].hosts], [["docs.example"], ["docs.example"]], "the repository's host is not needed: its files are here");
  assert.match(calls[0].prompt, /\nsources=- factory\/adapt\/sources\/01-ways\/ \(repository at v1, 4 files, 375 bytes, 3 left out \(not text, or too large\), from https:\/\/github\.com\/acme\/ways\/tree\/v1\)\n- factory\/adapt\/sources\/02-docs-example-guide\.txt \(web page, 339 bytes of text, from https:\/\/docs\.example\/guide\)\. https:\/\/docs\.example\/llms\.txt lists the pages of this site\n/);
  assert.deepEqual(adaptView(root)!.sources.map((x) => x.read), ["repository at v1, 4 files, 375 bytes, 3 left out (not text, or too large)", "web page, 339 bytes of text"]);
  const prompt = readFileSync(join(import.meta.dirname, "../../../stages/adapt-read.md"), "utf8");
  assert.match(prompt, /each line says what it was read as:\n\{sources\}\n/); assert.match(prompt, /A repository \(a path that ends with "\/"\) is a copy of its files/);
});

test("runAdapt: a page with almost no text, or a repository git cannot read, stops it before any model runs (#108)", async () => {
  const root = project();
  const { d, calls } = deps(root, { "adapt-read": [{}] }, async () => "<html><body><div id=app></div></body></html>");
  const s = await runAdapt(root, "acme", ["https://app.example/", "https://github.com/acme/ways"], { ...d, git: () => { throw new Error("fatal: unable to access 'https://github.com/acme/ways.git/'"); } });
  assert.deepEqual([s.step, calls.length, s.sources], ["sources", 0, []]);
  assert.match(s.faults[0], /^https:\/\/app\.example\/ gave almost no text \(0 characters\)/);
  assert.equal(s.faults[1], "cannot read the repository https://github.com/acme/ways: fatal: unable to access 'https://github.com/acme/ways.git/'");
});

test("runAdapt: mapping, pack, engine check and self-test, then it waits for a person", async () => {
  const root = project({ "docs/how.md": "Skip review for hotfixes." });
  const { d, calls, events, saved } = deps(root, { "adapt-read": [{ text: `Here it is.\n${MAPPING_OK}` }], "adapt-generate": [good()] });
  const s = await runAdapt(root, "acme", ["https://docs.example/", "docs/how.md"], d);
  assert.equal(s.step, "approve", s.faults.join("\n"));
  assert.ok(read(root, MAPPING).startsWith("# Mapping for acme"), "only the mapping is kept, from its heading on");
  assert.deepEqual(calls.map((c) => [c.label, c.files, c.hosts]), [["adapt-read", undefined, ["docs.example"]], ["adapt-generate", [`${draftDir("acme")}/`], []]]);
  assert.match(calls[0].prompt, /^adapt-read\.md\nid=acme\nsources=- factory\/adapt\/sources\/01-docs-example.txt \(web page, 357 bytes of text, from https:\/\/docs.example\/\)\n- factory\/adapt\/sources\/02-how\.md \(file, 25 bytes, from docs\/how\.md\)\n/);
  assert.match(calls[1].prompt, /dir=factory\/adapt\/pack\/acme/);
  // #96: the generator is told every key there is, so it does not invent one.
  assert.match(calls[1].prompt, /\nkeys=These are all the keys flow\.json may have\. The engine refuses any other key[^\n]*\n- the flow: id, version, title, description, extends, profile, mode, entry, limits, exits, stages, flowSources, hooks, pipeline, signoffs\n- a stage \(an entry of "stages"\): id, before, remove, title, kind, prompt, run, action, produces, checks, skills, beforeAccept\n/);
  assert.match(keysText(), /- a build stage \(an entry of "pipeline\.add"\): id, title, kind, prompt, run, skills, blocking, only, needs, rounds, fixCycles\n/);
  assert.match(readFileSync(join(import.meta.dirname, "../../../stages/adapt-generate.md"), "utf8"), /^\{keys\}$/m);
  assert.deepEqual(s.chain, ["acme@1.0.0", "standard@1.0.0"]);
  assert.deepEqual(s.changes, ["Interview: prompt 1-interview.md → acme-interview.md", "Interview: adds the skill tools/flow/acme/skills/acme-analyst", "Contract: prompt from tools/flow/acme/stages/2-contract.md",
    'Contract: adds the check "CONTRACT.md says what changes and what must not change"', 'Contract: adds the check "The contract names an owner"', "before each delivery commit, runs node tools/flow/acme/check.mjs"]);
  assert.deepEqual(events, ["adapt-start", "adapt-mapping", "adapt-validate"]);
  assert.ok(saved() >= 4 && readAdapt(root)!.sha256);
  const v = adaptView(root)!;
  assert.equal(v.ref, "acme@1.0.0"); assert.equal(v.covered.length, 3); assert.equal(v.notCovered.length, 1); assert.equal(v.refused[0].rule, "R7");
});

test("runAdapt: sources that cannot be read stop it before any model runs", async () => {
  const root = project();
  const { d, calls } = deps(root, { "adapt-read": [{}] });
  const s = await runAdapt(root, "acme", ["nothing.md"], d);
  assert.deepEqual([s.step, s.faults, calls.length], ["sources", ["nothing.md is neither a URL nor a file or folder here"], 0]);
});

test("runAdapt: a mapping refused three times waits for the person; next checks it again", async () => {
  const root = project({ "how.md": "x" });
  const { d, calls } = deps(root, { "adapt-read": [{ code: 1 }, { text: "# M\n## Covered\n- a\n" }], "adapt-generate": [good()] });
  const s = await runAdapt(root, "acme", ["how.md"], d);
  assert.equal(calls.length, MAX_ROUNDS);
  assert.match(calls[1].prompt, /faults=\n\nYour last answer was refused by the engine. Fix exactly this:\n- the read session ended with exit 1/);
  assert.deepEqual([s.step, s.faults], ["mapping", ['MAPPING.md has no "## Not covered" section', 'MAPPING.md has no "## Refused" section']]);
  const again = await continueAdapt(root, d) as any;
  assert.deepEqual([again.step, calls.length], ["mapping", MAX_ROUNDS], "nothing changed: no model call");
  writeFileSync(join(root, MAPPING), MAPPING_OK);
  const fixed = await continueAdapt(root, d) as any;
  assert.equal(fixed.step, "approve"); assert.equal(calls.at(-1)!.label, "adapt-generate");
  write(root, { [MAPPING]: "" }); execFileSync("rm", [join(root, MAPPING)]);
  writeFileSync(join(root, ADAPT_STATE), JSON.stringify({ ...readAdapt(root), step: "mapping" }));
  assert.deepEqual((await continueAdapt(root, d) as any).faults, [`${MAPPING} is missing`]);
});

test("runAdapt: a pack that fails three rounds waits; the person fixes it, or gives it three more", async () => {
  const root = project({ "how.md": "x" });
  const bad = { write: under(draftDir("acme"), packFiles("acme", "standard@1.0.0", { selfTest: "process.exit(3);\n" })) };
  const { d, calls } = deps(root, { "adapt-read": [{ text: MAPPING_OK }], "adapt-generate": [{ code: 2 }, bad] });
  const s = await runAdapt(root, "acme", ["how.md"], d);
  assert.equal(s.step, "validate"); assert.equal(calls.filter((c) => c.label === "adapt-generate").length, MAX_ROUNDS);
  assert.match(s.faults[0], /^acme: its self-test \(node \{pack\}\/self-test\.mjs\) failed with exit 3/);
  assert.match(calls[2].prompt, /- the generate session ended with exit 2/);
  // Another three rounds: the model gets the faults and the draft stays.
  const more = await continueAdapt(root, d) as any;
  assert.equal(more.step, "validate"); assert.match(calls.at(-1)!.prompt, /self-test/);
  assert.equal(calls.filter((c) => c.label === "adapt-generate").length, 2 * MAX_ROUNDS);
  // Fixed by hand: it passes without a model call.
  write(root, { [`${draftDir("acme")}/self-test.mjs`]: "process.exit(0);\n" });
  const n = calls.length; const ok = await continueAdapt(root, d) as any;
  assert.deepEqual([ok.step, calls.length], ["approve", n]);
  assert.match((await continueAdapt(root, d) as any).error, /approve it with \/factory adapt approve/);
  // A run cut off while it wrote the pack is checked again.
  writeFileSync(join(root, ADAPT_STATE), JSON.stringify({ ...readAdapt(root), step: "generate" }));
  assert.equal((await continueAdapt(root, d) as any).step, "approve");
  writeFileSync(join(root, ADAPT_STATE), JSON.stringify({ ...readAdapt(root), step: "read" }));
  const reads = calls.filter((c) => c.label === "adapt-read").length; await continueAdapt(root, d);
  assert.equal(calls.filter((c) => c.label === "adapt-read").length, reads + 1, "a run cut off while reading starts again");
});

test("continueAdapt: nothing to continue", async () => {
  const root = project(); const { d } = deps(root, { "adapt-read": [{}] });
  assert.match((await continueAdapt(root, d) as any).error, /^nothing to continue: start with/);
  write(root, { [ADAPT_STATE]: JSON.stringify({ id: "acme", step: "pinned", faults: [] }) });
  assert.equal((await continueAdapt(root, d) as any).error, "nothing to continue (pinned)");
});

test("validateDraft: the pack, its flow against the rules, its self-test", async () => {
  const root = project({ "tools/flow/other/flow.json": JSON.stringify({ id: "other", version: "1.0.0", title: "o", stages: [] }) });
  const draft = (files: Record<string, string>) => { execFileSync("rm", ["-rf", join(root, draftDir("acme"))]); write(root, under(draftDir("acme"), files)); };
  assert.deepEqual((await validateDraft(root, "acme", exec)).faults, ["the draft has no pack.json in factory/adapt/pack/acme/"]);
  draft({ ...packFiles("acme"), "pack.json": "{}" });
  assert.match((await validateDraft(root, "acme", exec)).faults[0], /id and version/);
  draft(packFiles("acme", "nowhere@1.0.0"));
  assert.match((await validateDraft(root, "acme", exec)).faults[0], /^flow "nowhere" does not exist/);
  draft(packFiles("acme", "standard@1.0.0", { flow: { stages: [{ id: "x", before: "nope", title: "X", kind: "ask", prompt: "acme-interview.md" }] } }));
  assert.match((await validateDraft(root, "acme", exec)).faults[0], /^shape: the pack's flow cannot be resolved: stage "x" goes before "nope"/);
  draft(packFiles("acme", "standard@1.0.0", { flow: { stages: [{ id: "approve", kind: "ask", prompt: "acme-interview.md" }] } }));
  assert.deepEqual((await validateDraft(root, "acme", exec)).faults, ['R8: "approve" must be a human stage, not ask: only a person approves']);
  draft(packFiles("acme", "standard@1.0.0", { flow: { stages: [{ id: "contract", skills: ["{pack}/skills/owner.md"] }] } }));
  assert.match((await validateDraft(root, "acme", exec)).faults[0], /^shape: .*tools\/flow\/acme\/skills\/owner\.md/);
  // #96: keys the engine does not read, and a hook written as an object instead of a list, are named in plain words.
  draft(packFiles("acme", "standard@1.0.0", { flow: { skills: ["x"], stages: [{ id: "contract", extraAsk: [{ title: "Intake brief" }] }], hooks: { beforeCommit: { run: "node {pack}/check.mjs", about: "x" } } } }));
  assert.deepEqual((await validateDraft(root, "acme", exec)).faults, [
    "acme: flow.json: hooks.beforeCommit must be a list of commands, each a string or { run, about, timeoutSec }",
    'acme: flow.json: the flow has the key "skills", which the engine does not know; a flow\'s keys are id, version, title, description, extends, profile, mode, entry, limits, exits, stages, flowSources, hooks, pipeline, signoffs',
    'acme: flow.json: stage "contract" has the key "extraAsk", which the engine does not know; a stage\'s keys are id, before, remove, title, kind, prompt, run, action, produces, checks, skills, beforeAccept']);
  // A prompt written as {pack}/stages/<file> is the pack's own prompt.
  draft(packFiles("acme", "standard@1.0.0", { flow: { stages: [{ id: "interview", prompt: "{pack}/stages/acme-interview.md" }] } }));
  assert.deepEqual((await validateDraft(root, "acme", exec)).faults, []);
  draft(packFiles("acme"));
  const ok = await validateDraft(root, "acme", exec);
  assert.deepEqual(ok.faults, []); assert.ok(!existsSync(join(root, "tools/flow/acme")), "checked in a scratch copy, nothing pinned");
});

test("pinAdapted: only what passed, unchanged since; then it is a plain pack", async () => {
  const root = project({ "how.md": "x" });
  assert.equal(pinAdapted(root), "there is no adapted pack waiting for approval");
  const { d } = deps(root, { "adapt-read": [{ text: MAPPING_OK }], "adapt-generate": [good()] });
  await runAdapt(root, "acme", ["how.md"], d);
  write(root, { [`${draftDir("acme")}/extra.md`]: "x" });
  assert.match(pinAdapted(root), /^the draft changed after it passed/);
  execFileSync("rm", [join(root, draftDir("acme"), "extra.md")]);
  write(root, { [TESTED]: JSON.stringify({ "agile@7.2.1": { piFactory: "0.2.0" } }) });
  assert.equal(pinAdapted(root), "");
  assert.deepEqual(JSON.parse(read(root, "tools/flow/acme/.origin.json")).from, ["how.md"]);
  assert.equal(read(root, "tools/flow/acme/MAPPING.md"), read(root, MAPPING));
  assert.deepEqual(Object.keys(JSON.parse(read(root, TESTED))), ["agile@7.2.1", "acme@1.0.0"]);
  assert.equal(readAdapt(root)!.step, "pinned");
  assert.deepEqual(resolveFor(root, "acme@1.0.0").chain, ["acme@1.0.0", "standard@1.0.0"]);
  assert.equal(pinAdapted(root), "there is no adapted pack waiting for approval");
  // Pinning again (a second adapt of the same id) replaces the old copy; a project without a test record gets one.
  const again = project({ "how.md": "x", "tools/flow/acme/old.md": "old" });
  await runAdapt(again, "acme", ["how.md"], deps(again, { "adapt-read": [{ text: MAPPING_OK }], "adapt-generate": [good()] }).d);
  assert.equal(pinAdapted(again), ""); assert.ok(!existsSync(join(again, "tools/flow/acme/old.md")) && existsSync(join(again, TESTED)));
});

test("adaptView: none before adapt; the mapping may be missing", () => {
  const root = project();
  assert.equal(adaptView(root), null);
  mkdirSync(join(root, "factory/adapt"), { recursive: true });
  writeFileSync(join(root, ADAPT_STATE), JSON.stringify({ id: "acme", step: "read", faults: [] }));
  assert.deepEqual([adaptView(root)!.covered, adaptView(root)!.refused], [[], []]);
  assert.ok(readFileSync(join(root, ADAPT_STATE), "utf8"));
});

test("fetchBlock: curl GET from the named hosts only, nothing saved, no other network tool", () => {
  const h = ["docs.example"];
  assert.equal(fetchBlock("curl -sL https://docs.example/a | head -50 && ls", h), "");
  assert.equal(fetchBlock("curl -X GET https://docs.example/a", h), "");
  assert.equal(fetchBlock("grep -r owner factory/adapt/sources", h), "");
  assert.match(fetchBlock("curl https://evil.example/x", h), /^https:\/\/evil.example\/x is not on the hosts you were given \(docs.example\)/);
  assert.match(fetchBlock("curl docs.example/a", h), /needs a full http\(s\):\/\/ URL/);
  for (const c of ["curl -o page.html https://docs.example/a", "curl -d x=1 https://docs.example/a", "curl -X POST https://docs.example/a", "curl --data-binary @f https://docs.example/a", "curl -O https://docs.example/a"])
    assert.match(fetchBlock(c, h), /may only read a page to standard output/, c);
  for (const c of ["wget https://docs.example/a", "git clone https://docs.example/r", "sudo nc docs.example 80", "ssh x"])
    assert.match(fetchBlock(c, h), /reaches the network/, c);
  assert.match(fetchBlock("curl https://docs.example/a", []), /no host: this session works offline/);
});

test("#119 runAdapt: a model that does not answer spends no further round, and what was written stays", async () => {
  const why = "the model did not answer: 400 memory guard (local/qwen)";
  const root = project({ "how.md": "x" });
  const { d, calls } = deps(root, { "adapt-read": [{ code: 1, text: "", why }, { text: MAPPING_OK }], "adapt-generate": [{ code: 1, why }, good()] });
  const s = await runAdapt(root, "acme", ["how.md"], d);
  assert.deepEqual([s.step, s.round, s.faults, calls.length], ["read", 1, [why], 1], "one call, not three");
  assert.equal(existsSync(join(root, MAPPING)), false, "an error text is not saved as the mapping");
  // The person goes on when the model answers: the read step runs again, then the writer fails once the same way.
  const again = await continueAdapt(root, d) as any;
  assert.deepEqual([again.step, again.faults, calls.map((c) => c.label)], ["validate", [why], ["adapt-read", "adapt-read", "adapt-generate"]]);
  assert.equal(readFileSync(join(root, MAPPING), "utf8"), MAPPING_OK);
  assert.equal((await continueAdapt(root, d) as any).step, "approve");
});
