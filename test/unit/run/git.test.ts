import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { project, read, write } from "../../helpers.ts";
import { IGNORE, runGit, type GitDeps } from "../../../src/run/git.ts";

/** pi.exec on a real git, with a global config of the test's own (`email`: whether it names a person). */
const realExec = (email: boolean) => {
  const cfg = join(project(), "gitconfig"); writeFileSync(cfg, `[init]\n\tdefaultBranch = main\n${email ? "[user]\n\tname = T\n\temail = t@example.com\n" : ""}`);
  return async (cmd: string, args: string[], o: { cwd: string }) => {
    const r = spawnSync(cmd, args, { cwd: o.cwd, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: cfg, GIT_CONFIG_NOSYSTEM: "1" } });
    return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
  };
};
const setup = (dir: string, over: Partial<GitDeps> = {}) => {
  const events: any[] = [];
  const d: GitDeps = { exec: realExec(true), root: () => dir, plan: () => ({ name: "Demo App" }), log: (event, data = {}) => events.push({ event, ...data }), folderName: () => "folder", lockBroken: () => false, off: false, ...over };
  return { g: runGit(d), events };
};
const sh = (dir: string, ...args: string[]) => spawnSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" } }).stdout.trim();

test("#227: what the plan's bundles say their build writes joins the .gitignore, so it is never committed", async () => {
  const dir = project({ "a.txt": "a", "tools/bundle/j/bundle.json": JSON.stringify({ id: "j", version: "1.0.0", title: "J", ignore: ["target/"] }), "tools/bundle/k/bundle.json": JSON.stringify({ id: "k", version: "1.0.0", title: "K", ignore: ["target/", "dist/"] }),
    "tools/bundle/n/bundle.json": JSON.stringify({ id: "n", version: "1.0.0", title: "N" }) });
  const { g } = setup(dir, { plan: () => ({ name: "Demo App", bundles: ["j@1.0.0", "k@1.0.0", "n@1.0.0"] }) as any });
  await g.gitSetup();
  assert.deepEqual(read(dir, ".gitignore").trim().split("\n"), [...IGNORE, "target/", "dist/"]);
  assert.ok(IGNORE.includes(".venv") && IGNORE.includes(".tools"), "the tools of the bundles are not the product either");
  write(dir, { "target/app.jar": "x", "dist/index.js": "x", ".tools/lib/c.jar": "x", "src/a.txt": "kept" }); await g.commitAll("M1");
  assert.equal(sh(dir, "ls-files", "target", "dist", ".tools"), ""); assert.equal(sh(dir, "ls-files", "src"), "src/a.txt");
});

test("gitSetup starts the run on its own branch, with a .gitignore and a first commit", async () => {
  const dir = project({ "a.txt": "a" }); const { g, events } = setup(dir);
  assert.equal(g.on, false); assert.equal(await g.commitAll("nothing"), "");
  await g.gitSetup();
  assert.equal(g.on, true); assert.equal(g.branch, "factory/demo-app"); assert.deepEqual(g.ident, []);
  assert.deepEqual(read(dir, ".gitignore").trim().split("\n"), IGNORE);
  assert.equal(sh(dir, "log", "--format=%s"), "factory: start of run");
  assert.deepEqual(events.at(-1), { event: "git", on: true, branch: "factory/demo-app", base: "main", commit: sh(dir, "rev-parse", "--short", "HEAD") });
  // Nothing new: no commit unless asked; asked: an empty one.
  assert.equal(await g.commitAll("same"), sh(dir, "rev-parse", "--short", "HEAD"));
  await g.commitAll("forced", true); assert.equal(sh(dir, "log", "-1", "--format=%s"), "forced");
  // A changed approved file: nothing is committed over it.
  const locked = setup(dir, { lockBroken: () => true }); await locked.g.gitSetup(); write(dir, { "b.txt": "b" });
  assert.equal(await locked.g.commitAll("over the lock"), sh(dir, "rev-parse", "--short", "HEAD"));
  assert.equal(sh(dir, "log", "-1", "--format=%s"), "forced");
});

test("gitSetup: a second run on the factory branch keeps the base the first run named", async () => {
  const dir = project({ "a.txt": "a", ".gitignore": "node_modules" }); const ex = realExec(true);
  await ex("git", ["init", "-q", "-b", "main"], { cwd: dir }); await ex("git", ["add", "-A"], { cwd: dir }); await ex("git", ["commit", "-q", "-m", "first"], { cwd: dir });
  const one = setup(dir); await one.g.gitSetup();
  assert.equal(one.events.at(-1).base, "main"); assert.equal(read(dir, ".gitignore").split("\n")[0], "node_modules");
  write(dir, { "factory/progress.jsonl": one.events.map((e) => JSON.stringify(e)).join("\n") + "\n" });
  const two = setup(dir); await two.g.gitSetup();
  assert.equal(two.events.at(-1).base, "main"); assert.equal(two.g.branch, "factory/demo-app");
  // The branch exists and another is checked out: the factory's is checked out again.
  await ex("git", ["checkout", "-q", "main"], { cwd: dir });
  write(dir, { "factory/progress.jsonl": "" });
  const three = setup(dir); await three.g.gitSetup();
  assert.equal(sh(dir, "branch", "--show-current"), "factory/demo-app"); assert.equal(three.events.at(-1).base, "main"); assert.equal(three.g.on, true);
  // #169: the person's branch is left as it was, its .gitignore too.
  assert.equal(sh(dir, "show", "main:.gitignore"), "node_modules"); assert.equal(sh(dir, "status", "--porcelain"), "");
  // Back on the factory's branch with no record of a base: none is named.
  const four = setup(dir); await four.g.gitSetup(); assert.equal(four.events.at(-1).base, "");
});

test("gitSetup: no git when the plan says so, in a worker, in a subfolder of a repository, or when git fails", async () => {
  const dir = project({ "a.txt": "a" });
  const off = setup(dir, { plan: () => ({ name: "x", git: false }) }); await off.g.gitSetup(); assert.equal(off.g.on, false); assert.deepEqual(off.events, []);
  const worker = setup(dir, { off: true }); await worker.g.gitSetup(); assert.equal(worker.g.on, false);
  const outer = project(); await realExec(true)("git", ["init", "-q"], { cwd: outer }); mkdirSync(join(outer, "sub"));
  const sub = setup(join(outer, "sub")); await sub.g.gitSetup();
  assert.deepEqual(sub.events, [{ event: "git", on: false, why: "the project is a subfolder of another git repository" }]);
  // git init fails, checkout fails, and git throws.
  const fake = (fail: string, why = "no") => async (_c: string, args: string[], o: any) => (args[0] === fail || (fail === "checkout" && args[0] === "checkout") ? { code: 1, stderr: why } : realExec(false)("git", args, o));
  const noInit = setup(project(), { exec: async (_c, args) => (args[0] === "rev-parse" ? { code: 128 } : { code: 1, stdout: "cannot init" }) }); await noInit.g.gitSetup();
  assert.deepEqual(noInit.events, [{ event: "git", on: false, why: "cannot init" }]);
  const repo = project({ "a.txt": "a" }); const ex = realExec(true);
  await ex("git", ["init", "-q", "-b", "main"], { cwd: repo }); await ex("git", ["add", "-A"], { cwd: repo }); await ex("git", ["commit", "-q", "-m", "first"], { cwd: repo });
  const noCheckout = setup(repo, { exec: fake("checkout", "locked") }); await noCheckout.g.gitSetup();
  assert.deepEqual(noCheckout.events, [{ event: "git", on: false, why: "locked" }]); assert.equal(noCheckout.g.on, false);
  const throws = setup(repo, { exec: async () => { throw new Error("boom"); } }); await throws.g.gitSetup();
  assert.deepEqual(throws.events, [{ event: "git", on: false, why: "boom" }]);
  const throwsText = setup(repo, { exec: async () => { throw "plain"; } }); await throwsText.g.gitSetup();
  assert.deepEqual(throwsText.events, [{ event: "git", on: false, why: "plain" }]);
});

test("gitSetup without a person in git's config commits as pi-factory; the branch falls back to the folder, then to build", async () => {
  const dir = project({ "a.txt": "a" }); const { g } = setup(dir, { exec: realExec(false), plan: () => ({}) });
  await g.gitSetup();
  assert.deepEqual(g.ident, ["-c", "user.name=pi-factory", "-c", "user.email=pi-factory@localhost"]);
  assert.equal(g.branch, "factory/folder"); assert.equal(sh(dir, "log", "--format=%an"), "pi-factory");
  assert.equal(setup(dir, { plan: () => ({ name: "!!!" }) }).g.factoryBranch(), "factory/build");
});

test("worktrees: a worker's work is merged, its off-list files are dropped, and a conflict is aborted", async () => {
  const dir = project({ "a.txt": "a", "keep.txt": "k", "node_modules/x.js": "x", ".cache/c": "c", ".gitignore": ".cache\n" });
  const { g, events } = setup(dir, { plan: () => ({ name: "w", worktreeLinks: [".cache", ".missing"] }) });
  assert.equal(await g.makeWorktree("none"), null);
  await g.gitSetup(); rmSync(join(dir, ".git/info/exclude"), { force: true });
  const wt = (await g.makeWorktree("m1-a"))!;
  assert.equal(wt.branch, "factory/wt-m1-a"); assert.ok(lstatSync(join(wt.dir, "node_modules")).isSymbolicLink()); assert.ok(lstatSync(join(wt.dir, ".cache")).isSymbolicLink());
  assert.match(readFileSync(join(dir, ".git/info/exclude"), "utf8"), /# pi-factory: links into worktrees\n\/node_modules\n\/\.cache\n$/);
  write(wt.dir, { "src/a.js": "1", "keep.txt": "changed", "extra.txt": "new", "scratch/n.txt": "mine" });
  const r = await g.mergeWorktree(wt, "M1/a: write a", ["src/a.js"]);
  assert.equal(r.ok, true); assert.deepEqual(r.offPlan.sort(), ["extra.txt", "keep.txt"]); assert.deepEqual(r.changed.sort(), ["extra.txt", "keep.txt", "src/a.js"]);
  assert.equal(read(dir, "src/a.js"), "1"); assert.equal(read(dir, "keep.txt"), "k"); assert.equal(existsSync(join(dir, "extra.txt")), false);
  assert.deepEqual(events.find((e) => e.event === "off-plan-reverted").paths.sort(), ["extra.txt", "keep.txt"]);
  assert.equal(existsSync(wt.dir), false); assert.equal(sh(dir, "branch", "--list", wt.branch), "");
  // Nothing on the list was written: no commit, the worktree is removed.
  const empty = (await g.makeWorktree("m1-b"))!; const e = await g.mergeWorktree(empty, "nothing", ["src/b.js"]);
  assert.deepEqual(e, { ok: true, commit: "", offPlan: [], changed: [] });
  // The exclude file already names the links: nothing is added. A second worktree of the same name replaces the first.
  const before = readFileSync(join(dir, ".git/info/exclude"), "utf8");
  const one = (await g.makeWorktree("m1-c"))!; const two = (await g.makeWorktree("m1-c"))!;
  assert.equal(readFileSync(join(dir, ".git/info/exclude"), "utf8"), before); assert.equal(one.dir, two.dir);
  // Two workers change the same line: the second merge conflicts and is aborted, its branch kept.
  const other = (await g.makeWorktree("m1-d"))!;
  write(two.dir, { "src/a.js": "two" }); write(other.dir, { "src/a.js": "other" });
  assert.equal((await g.mergeWorktree(two, "two", ["src/a.js"])).ok, true);
  const c = await g.mergeWorktree(other, "other", ["src/a.js"]);
  assert.equal(c.ok, false); assert.equal(read(dir, "src/a.js"), "two"); assert.ok(sh(dir, "branch", "--list", other.branch));
  assert.equal(events.at(-1).event, "git-fault"); assert.equal(events.at(-1).what, "merge");
  // Thrown away: nothing of it reaches the branch.
  const gone = (await g.makeWorktree("m1-e"))!; write(gone.dir, { "src/a.js": "gone" }); await g.dropWorktree(gone);
  assert.equal(existsSync(gone.dir), false); assert.equal(read(dir, "src/a.js"), "two");
});

test("dropOffList: nothing to check without a list; stages by itself when not told what is staged", async () => {
  const dir = project({ "a.txt": "a" }); const { g } = setup(dir); await g.gitSetup();
  const wt = (await g.makeWorktree("x"))!;
  assert.deepEqual(await g.dropOffList(wt, []), []);
  assert.deepEqual(await g.dropOffList(wt, ["a.txt"]), []);
  write(wt.dir, { "a.txt": "changed", "b.txt": "new" });
  assert.deepEqual((await g.dropOffList(wt, ["c.txt"])).sort(), ["a.txt", "b.txt"]);
  assert.equal(read(wt.dir, "a.txt"), "a"); assert.equal(existsSync(join(wt.dir, "b.txt")), false);
});

test("makeWorktree: a failed git worktree add is logged, and there is no worktree", async () => {
  const dir = project({ "a.txt": "a" }); const ex = realExec(true);
  const { g, events } = setup(dir, { exec: async (c, args, o) => (args[0] === "worktree" && args[1] === "add" ? { code: 1, stderr: "disk full" } : ex(c, args, o)) });
  await g.gitSetup();
  assert.equal(await g.makeWorktree("y"), null);
  assert.deepEqual(events.at(-1), { event: "git-fault", what: "worktree", name: "y", out: "disk full" });
});

test("linkShared: a link that cannot be made is left out, and a .git that is not a folder is passed over", async () => {
  const dir = project({ ".cache/c": "c", ".git": "gitdir: elsewhere" });
  const { g } = setup(dir, { plan: () => ({ worktreeLinks: [".cache"] }) });
  const target = project({ ".cache": "a file in the way" });
  g.linkShared(target); assert.equal(read(target, ".cache"), "a file in the way");
  const noLinks = setup(dir, { plan: () => ({ worktreeLinks: [".nothing"] }) });
  const t2 = project(); noLinks.g.linkShared(t2); assert.equal(existsSync(join(t2, ".nothing")), false);
  // The exclude file exists without a final newline: the links go on a new line.
  const repo = project({ ".cache/c": "c" }); await realExec(true)("git", ["init", "-q"], { cwd: repo });
  writeFileSync(join(repo, ".git/info/exclude"), "# own");
  setup(repo, { plan: () => ({ worktreeLinks: [".cache"] }) }).g.linkShared(project());
  assert.match(readFileSync(join(repo, ".git/info/exclude"), "utf8"), /^# own\n# pi-factory: links into worktrees\n\/\.cache\n$/);
  // A link whose folder cannot be made (a file is in the way) is left out.
  write(repo, { "deep/x": "x" }); const t3 = project({ "deep": "file" });
  setup(repo, { plan: () => ({ worktreeLinks: ["deep/x"] }) }).g.linkShared(t3); assert.equal(read(t3, "deep"), "file");
});

test("serial runs git jobs one at a time, and a failed job does not stop the next", async () => {
  const { g } = setup(project()); const order: string[] = [];
  const a = g.serial(async () => { await new Promise((r) => setTimeout(r, 20)); order.push("a"); throw new Error("a failed"); });
  const b = g.serial(async () => { order.push("b"); return 2; });
  await assert.rejects(a, /a failed/); assert.equal(await b, 2); assert.deepEqual(order, ["a", "b"]);
});
