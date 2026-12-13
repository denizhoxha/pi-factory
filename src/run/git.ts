/**
 * Git for a run (issue #149, split out of index.ts): one integration branch, one worktree per parallel worker, one commit per
 * delivered milestone. What it needs from the harness comes in as arguments, so it runs against a real git in a test folder.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readEvents } from "../view/ui.ts";
import { worktreeLinks } from "../planning/planning.ts";
import { installedBundles } from "../project/bundles.ts";
import { CACHES, FACTORY_FOLDERS } from "../project/brownfield.ts";

/** What a run's git work is done with. `exec` is pi.exec; `off`: this process never touches git (a worker, a read-only look). */
export type GitDeps = {
  exec: (cmd: string, args: string[], opts: { cwd: string; timeout: number }) => Promise<{ code: number; stdout?: string; stderr?: string }>;
  root: () => string;
  plan: () => { name?: string; git?: boolean; worktreeLinks?: string[] } | null;
  log: (event: string, data?: Record<string, unknown>) => void;
  folderName: () => string;
  /** R1 (#127): an approved file changed, and the run was stopped. Nothing is committed over it. */
  lockBroken: () => boolean;
  off: boolean;
};
export type Worktree = { dir: string; branch: string };
/** What git ignores in a project the factory builds. */
export const IGNORE = [...FACTORY_FOLDERS, ...CACHES, "factory/.snapshots", "factory/.sessions", "factory/.semble", "factory/.accepted", "factory/.approved", "factory/.archive", "factory/.run.lock", "factory/progress.jsonl", "factory/agents.jsonl", "factory/sessions.jsonl", "factory/planning.json"];

export function runGit(d: GitDeps) {
  let gitOn = false; let branch = ""; let ident: string[] = [];
  const root = () => d.root();
  const abs = (p: string) => join(root(), p);   // every path here is relative: worktreeLinks refuses an absolute one
  const log = d.log;
  const git = async (args: string[], cwd = root()) => { const r = await d.exec("git", args, { cwd, timeout: 60_000 }); return { ok: r.code === 0, out: `${r.stdout || ""}${r.stderr || ""}`.trim() }; };
  async function commitAll(msg: string, always = false, dir = root()): Promise<string> {
    if (!gitOn) return "";
    if (d.lockBroken()) return (await git(["rev-parse", "--short", "HEAD"], dir)).out;   // nothing is committed over a changed approved file (#127)
    await git(["add", "-A"], dir);
    if (always || !(await git(["diff", "--cached", "--quiet"], dir)).ok) await git([...ident, "commit", "-q", "--allow-empty", "-m", msg], dir);
    return (await git(["rev-parse", "--short", "HEAD"], dir)).out;
  }
  const factoryBranch = () => `factory/${(d.plan()!.name || d.folderName()).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "build"}`;
  /** The run works on its own branch (factory/<project>), so the human's branch stays as it was until they merge. */
  async function gitSetup(): Promise<void> {
    gitOn = false; branch = "";
    if (d.plan()!.git === false || d.off) return;
    try {
      const top = await git(["rev-parse", "--show-toplevel"]);
      if (top.ok && realpathSync(top.out) !== realpathSync(root())) { log("git", { on: false, why: "the project is a subfolder of another git repository" }); return; }
      if (!top.ok) { const r = await git(["init", "-q"]); if (!r.ok) { log("git", { on: false, why: r.out.slice(0, 200) }); return; } }
      ident = (await git(["config", "user.email"])).out ? [] : ["-c", "user.name=pi-factory", "-c", "user.email=pi-factory@localhost"];
      const want = factoryBranch(); const base = (await git(["branch", "--show-current"])).out;
      if (!(await git(["rev-parse", "--verify", "-q", "HEAD"])).ok) await git(["symbolic-ref", "HEAD", `refs/heads/${want}`]);
      else if ((await git(["branch", "--show-current"])).out !== want) {
        const exists = (await git(["rev-parse", "--verify", "-q", `refs/heads/${want}`])).ok;
        const r = await git(exists ? ["checkout", "-q", want] : ["checkout", "-q", "-b", want]);
        if (!r.ok) { log("git", { on: false, why: r.out.slice(0, 200) }); return; }
      }
      // Only on the factory's branch: written before the checkout, it would be a change on the person's branch that stops it (#169).
      const have = existsSync(abs(".gitignore")) ? readFileSync(abs(".gitignore"), "utf8").split("\n") : []; const missing = [...IGNORE, ...new Set(installedBundles(root(), d.plan()).flatMap((b) => b.m.ignore || []))].filter((l) => !have.includes(l));   // the bundles' build output too (#227)
      if (missing.length) appendFileSync(abs(".gitignore"), `${have.length && have[have.length - 1] !== "" ? "\n" : ""}${missing.join("\n")}\n`);
      await git(["worktree", "prune"]);
      gitOn = true; branch = want; const start = await commitAll("factory: start of run"); log("git", { on: true, branch, base: base === want ? readEvents(root()).reverse().find((e) => e.event === "git" && e.base)?.base || "" : base, commit: start });
    } catch (e: any) { gitOn = false; log("git", { on: false, why: String(e?.message || e).slice(0, 200) }); }
  }
  /**
   * What git ignores but the suite needs (#40): node_modules, and whatever plan.worktreeLinks names (".cache", ".venv"), is linked
   * from the project folder into a worktree. Git's exclude file names each link without a trailing slash: a pattern like
   * ".cache/" matches only a folder, so `git add -A` in the worktree would otherwise commit the link itself.
   */
  function linkShared(dir: string) {
    const links = worktreeLinks(d.plan()).filter((l) => existsSync(abs(l)));
    for (const l of links) {
      try { mkdirSync(dirname(join(dir, l)), { recursive: true }); if (!existsSync(join(dir, l))) symlinkSync(abs(l), join(dir, l)); } catch { /* left out: the gate says what is missing */ }
    }
    if (!links.length) return;
    try {
      const ex = join(realpathSync(abs(".git")), "info", "exclude"); mkdirSync(dirname(ex), { recursive: true });
      const have = existsSync(ex) ? readFileSync(ex, "utf8") : ""; const add = links.map((l) => `/${l}`).filter((l) => !have.split("\n").includes(l));
      if (add.length) writeFileSync(ex, `${have}${have && !have.endsWith("\n") ? "\n" : ""}# pi-factory: links into worktrees\n${add.join("\n")}\n`);
    } catch { /* not a plain .git folder */ }
  }
  /** A worker's worktree, branched from the HEAD of `from`: the project folder, or the worktree of the milestone it works for. */
  async function makeWorktree(name: string, from = root()): Promise<Worktree | null> {
    if (!gitOn) return null;
    const dir = join(root(), ".worktrees", name); const br = `factory/wt-${name}`;
    await git(["worktree", "remove", "--force", dir]); await git(["branch", "-D", br]);   // left over from a stopped run
    const r = await git(["worktree", "add", "-q", "-b", br, dir, "HEAD"], from);
    if (!r.ok) { log("git-fault", { what: "worktree", name, out: r.out.slice(0, 300) }); return null; }
    linkShared(dir);
    return { dir, branch: br };
  }
  /**
   * R6 (bug #52): a file a worker wrote outside its step's list never reaches the run's branch, however it was written
   * (a shell command too). It is put back as HEAD has it; scratch/ stays the worker's. Returns the paths dropped.
   */
  async function dropOffList(wt: Worktree, allowed: string[], staged?: string[]): Promise<string[]> {
    if (!allowed.length) return [];
    if (!staged) { await git(["add", "-A"], wt.dir); staged = (await git(["diff", "--cached", "--name-only"], wt.dir)).out.split("\n").filter(Boolean); }
    const off = staged.filter((n) => !allowed.includes(n) && !n.startsWith("scratch/"));
    if (!off.length) return off;
    await git(["reset", "-q", "--", ...off], wt.dir);
    for (const n of off) { if ((await git(["cat-file", "-e", `HEAD:${n}`], wt.dir)).ok) await git(["checkout", "-q", "HEAD", "--", n], wt.dir); else rmSync(join(wt.dir, n), { force: true }); }
    log("off-plan-reverted", { branch: wt.branch, paths: off });
    return off;
  }
  /** Throw a worker's worktree away with what is in it: nothing of it reaches the run's branch. */
  const dropWorktree = (wt: Worktree) => serial(async () => { await git(["worktree", "remove", "--force", wt.dir]); await git(["branch", "-D", wt.branch]); });
  let mergeChain: Promise<unknown> = Promise.resolve();
  /** Commit what the worker wrote in its worktree and merge it into the run's branch. Merges run one at a time. */
  function mergeWorktree(wt: Worktree, msg: string, allowed: string[], into = root()): Promise<{ ok: boolean; commit: string; offPlan: string[]; changed: string[] }> {
    const job = async () => {
      await git(["add", "-A"], wt.dir);
      const all = (await git(["diff", "--cached", "--name-only"], wt.dir)).out.split("\n").filter(Boolean);
      const off = await dropOffList(wt, allowed, all);
      const names = all.filter((n) => !off.includes(n));
      let commit = "", ok = true;
      if (names.length) {
        await git([...ident, "commit", "-q", "-m", msg], wt.dir); commit = (await git(["rev-parse", "--short", "HEAD"], wt.dir)).out;
        const mr = await git([...ident, "merge", "--no-ff", "--no-edit", "-q", wt.branch], into);
        if (!mr.ok) { ok = false; await git(["merge", "--abort"], into); log("git-fault", { what: "merge", branch: wt.branch, out: mr.out.slice(0, 300) }); }
      }
      await git(["worktree", "remove", "--force", wt.dir]); if (ok) await git(["branch", "-D", wt.branch]);
      return { ok, commit, offPlan: all.filter((n) => !allowed.includes(n)), changed: all };
    };
    return serial(job);
  }
  /** Git work that changes branches runs one job at a time, whichever worktree it is in. */
  function serial<T>(job: () => Promise<T>): Promise<T> { const p = mergeChain.then(job, job); mergeChain = p.catch(() => {}); return p; }
  return {
    /** Whether this run uses git: set by gitSetup. */
    get on() { return gitOn; },
    /** The run's integration branch, "" without git. */
    get branch() { return branch; },
    /** The -c name and email a commit needs when the machine has none. */
    get ident() { return ident; },
    git, commitAll, factoryBranch, gitSetup, linkShared, makeWorktree, dropOffList, dropWorktree, mergeWorktree, serial,
  };
}
