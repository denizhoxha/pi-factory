// Distributing a pack (#110): the tag a version is published under, publishing into a packs repository, fetching it
// back from there, the flows a person's settings offer, and the default flow that is installed only where it fits.
// Real git, local repositories only: nothing here needs a network. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { project, read, shippedWithPack, write } from "../../helpers.ts";
const SHIPPED = shippedWithPack();
import { chainEnd, flowPick, listFlows } from "../../../src/flow/flow.ts";
import { type Git, ORIGIN, fetchPack, installIfEndsAt, installedPack, newerPacks, newerText, newerThan, packTag, runGit, sourceFolder, sourceVersion, tagVersion } from "../../../src/flow/packs.ts";
import { adaptedPacks, installLines, publish, publishPlan, publishPreview, publishedText } from "../../../src/adapt/publish.ts";

// The commits and tags these tests make need a name, and must not ask for a signature.
Object.assign(process.env, { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t",
  GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "commit.gpgsign", GIT_CONFIG_VALUE_0: "false", GIT_CONFIG_KEY_1: "tag.gpgsign", GIT_CONFIG_VALUE_1: "false" });
const git = (dir: string, ...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
/** A pinned pack in tools/flow/<id>/, as adapt leaves it. */
const pinned = (id: string, version = "1.0.0", ext = "standard@1.0.0", origin: any = { source: "adapted" }) => ({
  [`tools/flow/${id}/pack.json`]: JSON.stringify({ id, version, title: `${id} pack`, extends: ext }),
  [`tools/flow/${id}/flow.json`]: JSON.stringify({ id, version, title: id, extends: ext, stages: [] }),
  [`tools/flow/${id}/MAPPING.md`]: "# Mapping\n", [`tools/flow/${id}/stages/x.md`]: "x\n",
  [`tools/flow/${id}/${ORIGIN}`]: JSON.stringify(origin),
});
/** An empty bare repository, as a new packs repository on a server is. */
const bare = () => { const dir = project(); git(dir, "init", "-q", "--bare", "-b", "main"); return dir; };
/** A working repository with one commit. */
const working = () => { const dir = project({ "README.md": "packs\n" }); git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-q", "-m", "start"); return dir; };
const plan = (root: string, id: string, target: string) => { const p = publishPlan(root, id, target); assert.ok(!("error" in p), JSON.stringify(p)); return p as Exclude<typeof p, { error: string }>; };

test("tagVersion, sourceVersion, newerThan: the version a tag names, read from its text", () => {
  assert.equal(packTag("acme", "1.1.0"), "acme-v1.1.0");
  assert.equal(tagVersion("acme-v1.1.0", "acme"), "1.1.0");
  assert.equal(tagVersion("acme-agile-v2.0.3", "acme-agile"), "2.0.3");
  assert.equal(tagVersion("v1.0.0", "acme"), "1.0.0");
  assert.equal(tagVersion("1.0.0", "acme"), "1.0.0");
  assert.equal(tagVersion("other-v1.1.0", "acme"), null, "a tag of another pack");
  for (const t of ["main", "v1.0", "acme-v1", "v1.0.0-rc1"]) assert.equal(tagVersion(t, "acme"), null, t);
  assert.equal(sourceVersion("git:github.com/acme/p#acme-v1.2.0", "acme"), "1.2.0");
  assert.equal(sourceVersion("github.com/acme/p", "acme"), null);
  assert.deepEqual([newerThan("1.1.0", "1.0.9"), newerThan("2.0.0", "1.9.9"), newerThan("1.0.10", "1.0.9"), newerThan("1.0.0", "1.0.0"), newerThan("1.0.0", "1.1.0")], [true, true, true, false, false]);
});

test("sourceFolder: the folder a source names, or nothing for an address", () => {
  assert.equal(sourceFolder("git:/srv/packs#v1"), "/srv/packs");
  assert.equal(sourceFolder("git:../packs#v1"), "../packs");
  for (const s of ["git:github.com/acme/p#v1", "git:https://x.example/p#v1", "git:git@github.com:acme/p.git#v1", "nothing", undefined]) assert.equal(sourceFolder(s), "", String(s));
});

test("newerPacks: a source that points at a higher version of a pack in the chain", () => {
  const sources = { acme: "git:github.com/acme/p#acme-v1.1.0", agile: "git:github.com/acme/p#main", same: "git:github.com/acme/p#same-v1.0.0" };
  assert.deepEqual(newerPacks(["project@1.0.0", "acme@1.0.0", "agile@7.2.1", "same@1.0.0", "standard@1.0.0", "not a ref"], sources),
    [{ id: "acme", have: "1.0.0", version: "1.1.0", source: "git:github.com/acme/p#acme-v1.1.0" }]);
  assert.deepEqual(newerPacks(["acme@1.1.0"], sources), []);
});

test("newerText: the head pack is moved by the project; a pack deeper in the chain by the pack that extends it", () => {
  const sources = { acme: "git:github.com/acme/p#acme-v1.1.0", base: "git:github.com/acme/p#base-v2.0.0" };
  const [head, parent] = newerPacks(["acme@1.0.0", "base@1.4.0", "standard@1.0.0"], sources);
  assert.deepEqual([head.under, parent.under], [undefined, "acme@1.0.0"]);
  assert.equal(newerText(head), "factory: acme 1.1.0 is available: git:github.com/acme/p#acme-v1.1.0. This project plans with 1.0.0. To move, name it once: /factory new --flow acme@1.1.0 <idea>; tools/flow/acme/ is then replaced and you approve again");
  assert.equal(newerText(parent), 'factory: base 2.0.0 is available: git:github.com/acme/p#base-v2.0.0. This project plans with 1.4.0. It is not named by this project but by acme@1.0.0, which extends base@1.4.0. To move, acme needs a new version with "extends": "base@2.0.0" in its pack.json and flow.json; then name that version of acme. /factory new --flow base@2.0.0 <idea> would plan without acme');
  // Under the project's own factory/flow.json the pack is still the one the project names.
  assert.deepEqual(newerPacks(["project@1.0.0", "base@1.4.0"], sources).map((n) => n.under), [undefined]);
});

test("publishPlan: decided from the files alone; a folder is used where it is, an address is cloned", () => {
  const root = project({ ...pinned("acme"), ...pinned("fetched", "1.0.0", "standard@1.0.0", { source: "git" }), "tools/flow/plain/flow.json": "{}",
    "tools/flow/bad/pack.json": JSON.stringify({ id: "bad", version: "1.0.0", title: "b" }) });
  assert.deepEqual(adaptedPacks(root), ["acme"]);
  assert.deepEqual(adaptedPacks(project()), []);
  const files = ["acme/MAPPING.md", "acme/flow.json", "acme/pack.json", "acme/stages/x.md"];
  const head = { id: "acme", version: "1.0.0", tag: "acme-v1.0.0", message: "acme 1.0.0", files };
  assert.deepEqual(publishPlan(root, "acme", "github.com/acme/factory-packs"), { ...head, target: "github.com/acme/factory-packs", kind: "remote", at: "https://github.com/acme/factory-packs.git", where: "github.com/acme/factory-packs" });
  const work = working(); const b = bare(); const empty = project();
  assert.deepEqual(publishPlan(root, "acme", work), { ...head, target: work, kind: "folder", at: work, where: work });
  assert.deepEqual(publishPlan(root, "acme", b), { ...head, target: b, kind: "remote", at: pathToFileURL(b).href, where: b });
  assert.deepEqual(publishPlan(root, "acme", empty), { error: `${empty} is not a git repository. Make one first (git init), or name the address of one` });
  assert.deepEqual(publishPlan(root, "acme", "a#b"), { error: '"a#b" is not a repository: name a folder, or an address such as github.com/acme/factory-packs' });
  assert.deepEqual(publishPlan(root, "nope", work), { error: "tools/flow/nope/ holds no pack. A pack is published after it is pinned: /factory adapt approve" });
  assert.deepEqual(publishPlan(root, "bad", work), { error: "tools/flow/bad/ cannot be published:\n- bad: flow.json is missing or not valid JSON" });
});

test("publishPreview: what will happen, in order, before it does", () => {
  const root = project({ ...pinned("acme"), ...Object.fromEntries([1, 2, 3, 4].map((n) => [`tools/flow/acme/more/${n}.md`, "x"])) });
  const b = bare(); const work = working();
  assert.equal(publishPreview(plan(root, "acme", b), true), [
    `Publish acme 1.0.0 to ${b}:`,
    `  1. clone ${pathToFileURL(b).href} into a scratch folder`,
    "  2. copy tools/flow/acme/ into its folder acme/ (8 files: acme/MAPPING.md, acme/flow.json, acme/more/1.md, acme/more/2.md, acme/more/3.md, acme/more/4.md, and 2 more)",
    '  3. commit "acme 1.0.0" and tag it acme-v1.0.0',
    `  4. push that commit and the tag acme-v1.0.0 to ${pathToFileURL(b).href}`,
  ].join("\n"));
  assert.match(publishPreview(plan(root, "acme", b), false), /4\. push nothing and delete the scratch folder: this is a rehearsal\. Run it again with --push to publish$/);
  const small = project(pinned("acme"));
  assert.match(publishPreview(plan(small, "acme", work), false), new RegExp(`1\\. use the repository in ${work} as it is[^]*\\(4 files: acme/MAPPING.md, acme/flow.json, acme/pack.json, acme/stages/x.md\\)[^]*4\\. push nothing: the commit and the tag stay in that folder`));
  assert.match(publishPreview(plan(small, "acme", work), true), /4\. push that commit and the tag acme-v1\.0\.0 to the repository's remote "origin"$/);
});

test("publish to a repository address: rehearsed without --push, pushed with it, and fetched back by its tag from the folder named after the id", () => {
  const root = project(pinned("acme")); const b = bare(); const p = plan(root, "acme", b);
  // Without --push nothing reaches the repository.
  const dry = publish(root, p, false);
  assert.deepEqual([dry.faults, dry.pushed, dry.branch, dry.where], [[], false, "main", b]);
  assert.equal(git(b, "tag", "--list").trim(), "");
  assert.match(publishedText(p, dry), new RegExp(`^factory: rehearsed, nothing was pushed\\. acme 1\\.0\\.0 can be committed and tagged acme-v1\\.0\\.0 in ${b}\\. Publish it with: /factory adapt publish ${b} --push\\n`));

  const done = publish(root, p, true);
  assert.deepEqual([done.faults, done.pushed, done.unchanged], [[], true, undefined]);
  assert.equal(git(b, "tag", "--list").trim(), "acme-v1.0.0");
  assert.equal(git(b, "log", "-1", "--format=%s", "main").trim(), "acme 1.0.0");
  assert.equal(git(b, "rev-parse", "main").trim(), done.commit);
  assert.deepEqual(git(b, "ls-tree", "-r", "--name-only", "acme-v1.0.0").trim().split("\n"), ["acme/MAPPING.md", "acme/flow.json", "acme/pack.json", "acme/stages/x.md"], "the project's own origin record stays behind");
  assert.equal(publishedText(p, done), [
    `factory: acme 1.0.0 is committed in ${b} (${done.commit!.slice(0, 7)}, branch main) and tagged acme-v1.0.0. Both were pushed.`,
    "Other projects get it with:",
    `  in a project's factory/flow.json:  { "extends": "acme@1.0.0", "flowSources": { "acme": "git:${b}#acme-v1.0.0" } }`,
    `  or once per person:                /factory flow add acme git:${b}#acme-v1.0.0   then /factory new --flow acme@1.0.0 <idea> in any folder`,
  ].join("\n"));

  // Another project fetches it: the pack is in the folder named after its id, at the tag <id>-v<version>.
  const other = project();
  assert.deepEqual(fetchPack(other, "acme", "1.0.0", `git:${b}#acme-v1.0.0`, false), []);
  assert.equal(installedPack(other, "acme")!.m.version, "1.0.0");
  assert.equal(read(other, "tools/flow/acme/MAPPING.md"), "# Mapping\n");
  assert.equal(installedPack(other, "acme")!.origin.commit, done.commit);

  // A published version is never changed: the tag exists, so publishing it again is refused.
  assert.deepEqual(publish(root, p, true).faults, [`the tag acme-v1.0.0 exists in ${b}: acme 1.0.0 was published before, and a published version is never changed. For a new version run /factory adapt acme <links…> again; it writes the next one`]);

  // The next version goes next to it: same folder, its own tag; a second pack gets its own folder.
  write(root, { ...pinned("acme", "1.1.0"), ...pinned("other") });
  assert.deepEqual(publish(root, plan(root, "acme", b), true).faults, []);
  assert.deepEqual(publish(root, plan(root, "other", b), true).faults, []);
  assert.deepEqual(git(b, "tag", "--list").trim().split("\n"), ["acme-v1.0.0", "acme-v1.1.0", "other-v1.0.0"]);
  assert.deepEqual(fetchPack(other, "acme", "1.1.0", `git:${b}#acme-v1.1.0`, false), []);
  assert.deepEqual(fetchPack(project(), "acme", "1.0.0", `git:${b}#acme-v1.0.0`, false), [], "the older version is still there");
});

test("publish into a folder: committed and tagged there, other files untouched; pushed to its origin only when asked", () => {
  const root = project(pinned("acme")); const b = bare();
  const work = working(); writeFileSync(join(work, "notes.txt"), "mine\n");
  const p = plan(root, "acme", work);
  const r = publish(root, p, false);
  assert.deepEqual([r.faults, r.pushed, r.branch, r.where], [[], false, "main", work], "no remote: the folder itself is the source");
  assert.equal(git(work, "log", "-1", "--format=%s").trim(), "acme 1.0.0");
  assert.equal(git(work, "status", "--porcelain").trim(), "?? notes.txt", "a file that was lying there is not committed");
  assert.match(publishedText(p, r), new RegExp(`Nothing was pushed\\. Push it yourself: git -C ${work} push origin main acme-v1\\.0\\.0\\n`));
  assert.deepEqual(fetchPack(project(), "acme", "1.0.0", `git:${work}#acme-v1.0.0`, false), []);
  assert.match(publish(root, p, false).faults[0], /^the tag acme-v1\.0\.0 exists in /);

  // The same files again under a new tag: nothing to commit, only the tag is new. With a remote, its address is the source.
  git(work, "tag", "-d", "acme-v1.0.0"); git(work, "remote", "add", "origin", b);
  const again = publish(root, p, true);
  assert.deepEqual([again.faults, again.unchanged, again.pushed, again.where], [[], true, true, b]);
  assert.equal(git(b, "tag", "--list").trim(), "acme-v1.0.0");
  assert.match(publishedText(p, again), /^factory: acme 1\.0\.0 is already in .* and tagged acme-v1\.0\.0\. Both were pushed\./);
});

test("publish: what git refuses is said, with the step it failed at; a scratch clone is always deleted", () => {
  const root = project(pinned("acme")); const work = working();
  const gone = publish(root, { ...plan(root, "acme", bare()), at: pathToFileURL(join(project(), "nowhere")).href }, true);
  assert.match(gone.faults[0], /^git clone failed for .*: .+/);
  // A folder with no remote cannot be pushed; a folder on no branch is refused before anything is copied.
  assert.match(publish(root, plan(root, "acme", work), true).faults[0], /^git push failed for /);
  const detached = working(); git(detached, "checkout", "-q", "--detach");
  assert.deepEqual(publish(root, plan(root, "acme", detached), false).faults, [`${detached} is on no branch (a detached HEAD): check out the branch to publish to`]);
  assert.equal(existsSync(join(detached, "acme")), false);
  const failing: Git = (args, cwd) => { if (args[0] === "commit") throw "no identity"; return runGit(args, cwd); };
  assert.deepEqual(publish(root, plan(root, "acme", working()), false, failing).faults.map((f) => f.replace(/for .*: /, "")), ["git commit failed no identity"]);
  assert.deepEqual(installLines({ id: "a", version: "1.0.0", tag: "a-v1.0.0" }, "x").length, 2);
  // What git said: the last two lines of its error output, else the error's message, and never more than 300 characters.
  const says = (thrown: unknown) => publish(root, plan(root, "acme", working()), false, (args, cwd) => { if (args[0] === "commit") throw thrown; return runGit(args, cwd); }).faults[0].replace(/^git commit failed for .*?: /, "");
  assert.equal(says({ stderr: "hint: one\nfatal: two\nfatal: three\n" }), "fatal: two fatal: three");
  assert.equal(says(new Error("spawn git ENOENT")), "spawn git ENOENT");
  assert.equal(says({ stderr: "", message: "x".repeat(400) }), "x".repeat(300));
});

test("publishPlan: the pack's own files only, and a bare repository is told from any folder with a HEAD", () => {
  // A pack folder may hold a .git or node_modules of its own (a self-test with dependencies): neither is published.
  const root = project({ ...pinned("acme"), "tools/flow/acme/.git/config": "x", "tools/flow/acme/node_modules/dep/index.js": "x", "tools/flow/acme/stages/node_modules.md": "kept\n" });
  assert.deepEqual(plan(root, "acme", working()).files, ["acme/MAPPING.md", "acme/flow.json", "acme/pack.json", "acme/stages/node_modules.md", "acme/stages/x.md"]);
  const head = project({ HEAD: "ref: refs/heads/main\n" }); const objects = project({ "objects/keep": "" });
  for (const dir of [head, objects]) assert.deepEqual(publishPlan(root, "acme", dir), { error: `${dir} is not a git repository. Make one first (git init), or name the address of one` });
});

test("#115 a pack an older pi-factory pinned, with keys the engine no longer reads: the refusal says why and names the way out", () => {
  const root = project({ ...pinned("old", "1.2.0"), "tools/flow/old/flow.json": JSON.stringify({ id: "old", version: "1.2.0", title: "old", extends: "standard@1.0.0", stages: [], approvers: ["qa"] }) });
  const p = publishPlan(root, "old", working()) as { error: string };
  assert.match(p.error, /^tools\/flow\/old\/ cannot be published:\n- old: flow\.json: the flow has the key "approvers", which the engine does not know; a flow's keys are [^\n]+\n/);
  assert.equal(p.error.split("\n").at(-1), "This pack was pinned by an older pi-factory. Its flow.json has keys this version does not read, so it would promise steps that never run. A pinned pack is not changed, and the keys are not dropped for you: what was approved stays as it is. The way out is the next version: run /factory adapt old <links…> again (it writes the version after 1.2.0 without those keys), approve it with /factory adapt approve, then publish that version.");
  // Another fault is said as before, without that advice.
  const bad = project({ ...pinned("bad"), "tools/flow/bad/pack.json": JSON.stringify({ id: "bad", version: "1.0.0", extends: "standard@1.0.0" }) });
  assert.deepEqual(publishPlan(bad, "bad", working()), { error: "tools/flow/bad/ cannot be published:\n- bad: title is missing" });
});

test("listFlows and flowPick: the flows the person's settings name a source for are offered, and the default flow is shown first where it fits", () => {
  const offers = [{ id: "acme", version: "1.0.0", source: "git:/srv/p#acme-v1.0.0" }, { id: "notag", version: null, source: "git:/srv/p#main" }, { id: "agile", version: "7.2.1", source: "git:/srv/p#v7.2.1" }];
  const fresh = project();
  assert.deepEqual(listFlows(fresh, "new", SHIPPED, offers).map((f) => [f.ref, f.where, f.fault || ""]), [
    ["standard@1.0.0", "shipped", ""], ["agile@7.2.1", "shipped", ""],
    ["acme@1.0.0", "settings", ""],
    ["notag", "settings", "the tag of git:/srv/p#main names no version, so name the flow yourself: /factory new --flow notag@<version> <idea>"],
  ]);
  assert.deepEqual(listFlows(fresh, "new", undefined, offers).find((f) => f.id === "acme"), { ref: "acme@1.0.0", id: "acme", version: "1.0.0", title: "acme", where: "settings", source: "git:/srv/p#acme-v1.0.0", head: false });
  // A project that holds the pack at that version is offered its own copy only; another version of it is offered too.
  const has = project(pinned("acme"));
  assert.deepEqual(listFlows(has, "new", undefined, offers).filter((f) => f.id === "acme").map((f) => f.where), ["installed"]);
  assert.deepEqual(listFlows(has, "new", undefined, [{ id: "acme", version: "1.1.0", source: "s" }, { id: "acme", version: null, source: "s" }]).filter((f) => f.id === "acme").map((f) => [f.ref, f.where]), [["acme@1.0.0", "installed"], ["acme@1.1.0", "settings"]]);

  // The default flow: preselected for a new product; for a change only when it is known to be built on the change flow.
  const user = { offers, defaultFlow: "acme@1.0.0" };
  assert.deepEqual([flowPick(fresh, "new", false, undefined, user).preselect, flowPick(fresh, "new", false, undefined, user).default], ["acme@1.0.0", "acme@1.0.0"]);
  assert.equal(flowPick(fresh, "change", false, undefined, user).preselect, "standard-change@1.0.0", "not fetched yet, so nobody knows it is for changes");
  assert.equal(flowPick(fresh, "new", true, undefined, user).preselect, "standard@1.0.0", "the standard flow was chosen for this project");
  assert.equal(flowPick(fresh, "new", false, undefined, { offers, defaultFlow: "gone@1.0.0" }).preselect, "standard@1.0.0", "a default nothing offers");
  assert.equal(flowPick(fresh, "new", false, SHIPPED, { defaultFlow: "agile@7.2.1" }).preselect, "agile@7.2.1", "a shipped pack as the default");
  assert.equal(flowPick(fresh, "new").default, "");
  const change = project(pinned("fix", "1.0.0", "standard-change@1.0.0"));
  const pick = flowPick(change, "change", true, undefined, { defaultFlow: "fix@1.0.0" });
  assert.equal(pick.preselect, "standard-change@1.0.0", "the project chose the standard flow");
  assert.equal(flowPick(project({ ...pinned("fix", "1.0.0", "standard-change@1.0.0"), "factory/flow.json": '{ "extends": "fix@1.0.0" }' }), "change", false, undefined, { defaultFlow: "fix@1.0.0" }).preselect, "", "the project's own flow file decides");
});

test("chainEnd: the flow a chain ends at, from the project's copies and the shipped flows; unknown when a flow is missing", () => {
  const root = project({ ...pinned("acme", "1.0.0", "agile@7.2.1"), ...pinned("fix", "1.0.0", "standard-change@1.0.0"), ...pinned("a", "1.0.0", "b@1.0.0"), ...pinned("b", "1.0.0", "a@1.0.0"), ...pinned("lost", "1.0.0", "nowhere@1.0.0") });
  assert.equal(chainEnd(root, "acme@1.0.0", SHIPPED), "standard");
  assert.equal(chainEnd(root, "acme@1.0.0"), null, "#279: the pack it extends is not shipped, and the project does not hold it");
  assert.equal(chainEnd(root, "fix@1.0.0"), "standard-change");
  assert.equal(chainEnd(root, "standard@1.0.0"), "standard");
  assert.equal(chainEnd(root, "a@1.0.0"), null, "a circle");
  assert.equal(chainEnd(root, "lost@1.0.0"), null);
  assert.equal(chainEnd(root, "not a ref"), null);
  mkdirSync(join(root, "tools/flow/odd")); writeFileSync(join(root, "tools/flow/odd/flow.json"), JSON.stringify({ id: "odd", version: "1.0.0", extends: "nonsense" }));
  assert.equal(chainEnd(root, "odd@1.0.0"), null);
});

test("installIfEndsAt: a default flow is put into the project only when its chain ends at the mode's flow", () => {
  const b = bare(); const src = project({ ...pinned("acme", "1.0.0", "agile@7.2.1"), ...pinned("patch", "1.0.0", "standard-change@1.0.0") });
  assert.deepEqual(publish(src, plan(src, "acme", b), true).faults, []); assert.deepEqual(publish(src, plan(src, "patch", b), true).faults, []);
  const sources = { acme: `git:${b}#acme-v1.0.0`, patch: `git:${b}#patch-v1.0.0` };
  const root = project({ "tools/flow/keep/flow.json": "{}" });
  assert.deepEqual(installIfEndsAt(root, "acme@1.0.0", "standard", sources, runGit, SHIPPED), { faults: [], installed: ["acme", "agile"], end: "standard" });
  assert.equal(installedPack(root, "acme")!.origin.from, `git:${b}#acme-v1.0.0`);
  assert.ok(installedPack(root, "agile"), "the shipped pack it extends came along");
  // A flow for changes is not installed into a new product, and the other way round.
  assert.deepEqual(installIfEndsAt(root, "patch@1.0.0", "standard", sources), { faults: [], installed: [], end: "standard-change" });
  assert.equal(existsSync(join(root, "tools/flow/patch")), false);
  const fresh = project();
  assert.deepEqual(installIfEndsAt(fresh, "acme@1.0.0", "standard-change", sources, runGit, SHIPPED), { faults: [], installed: [], end: "standard" });
  assert.equal(existsSync(join(fresh, "tools")), false, "nothing was written");
  assert.deepEqual(installIfEndsAt(fresh, "patch@1.0.0", "standard-change", sources), { faults: [], installed: ["patch"], end: "standard-change" });
  // What cannot be fetched is a fault, and nothing is written; a copy that is there already is kept as it is.
  const no = installIfEndsAt(project(), "gone@1.0.0", "standard", {});
  assert.deepEqual([no.installed, no.end], [[], ""]); assert.match(no.faults[0], /^flow "gone" does not exist/);
  rmSync(b, { recursive: true, force: true });
  assert.deepEqual(installIfEndsAt(root, "acme@1.0.0", "standard", sources, runGit, SHIPPED), { faults: [], installed: [], end: "standard" }, "fetched once: the source is gone and it still resolves");
  assert.equal(readFileSync(join(root, "tools/flow/keep/flow.json"), "utf8"), "{}");
});
