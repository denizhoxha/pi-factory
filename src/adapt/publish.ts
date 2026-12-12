/**
 * Publish (issue #110): a pack that is pinned in one project goes into a packs repository, so every other project
 * installs it instead of running adapt again. `/factory adapt publish <git repo or folder> [--push]`:
 *
 *   plan     code reads the pinned pack in tools/flow/<id>/ and says what it will do, before anything is done
 *   place    the pack is copied into the folder <id>/ of the repository (a clone in a scratch folder, or the folder named)
 *   commit   "<id> <version>", and the tag <id>-v<version>; a tag that exists is never moved
 *   push     only with --push, and only after a person said yes
 *
 * No model takes part. The project's own copy in tools/flow/ is not changed: it stays what the project's runs read.
 */
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { INSTALLED_FLOWS } from "../flow/flow.ts";
import { type Git, ORIGIN, installedPack, packFaults, packTag, parseSource, runGit, sourceFolder } from "../flow/packs.ts";

export type PublishPlan = {
  id: string; version: string; tag: string;
  /** The commit message, and the tag's. */
  message: string;
  /** What the person named. */
  target: string;
  /** `folder`: a repository on this machine, used where it is. `remote`: cloned into a scratch folder. */
  kind: "folder" | "remote";
  /** The folder of a `folder` target, or what a `remote` target is cloned from. */
  at: string;
  /** The <where> other projects write in `git:<where>#<tag>`; a `folder` with a remote gets that remote's address once it is known. */
  where: string;
  /** The pack's files, as they will be in the repository. */
  files: string[];
};
export type Published = { faults: string[]; commit?: string; branch?: string; pushed?: boolean; where?: string;
  /** The repository already held exactly these files, so only the tag is new. */
  unchanged?: boolean };

/** Every file under `dir`, relative and sorted, without .git, node_modules and the project's own record of where the pack came from. */
function filesOf(dir: string, at = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(dir, at)).sort()) {
    const p = at ? `${at}/${name}` : name;
    if (name === ".git" || name === "node_modules" || p === ORIGIN) continue;
    statSync(join(dir, p)).isDirectory() ? out.push(...filesOf(dir, p)) : out.push(p);
  }
  return out;
}

/** A fault of flow.json that names a key the engine does not read (flow.ts, writtenFaults). */
const UNKNOWN_KEY = /which the engine does not know/;
/**
 * Why a pack with such keys is here, and the way out. An older pi-factory pinned it when it still read them. A pinned
 * pack is never changed, not even to drop a key: what a person approved stays as it is. The next version is written anew.
 */
const oldKeys = (id: string, version: string) => `\nThis pack was pinned by an older pi-factory. Its flow.json has keys this version does not read, so it would promise steps that never run. A pinned pack is not changed, and the keys are not dropped for you: what was approved stays as it is. The way out is the next version: run /factory adapt ${id} <links…> again (it writes the version after ${version} without those keys), approve it with /factory adapt approve, then publish that version.`;

/** The packs in tools/flow/ that adapt wrote: what `/factory adapt publish` means when no pack is named. */
export function adaptedPacks(root: string): string[] {
  const dir = join(root, INSTALLED_FLOWS);
  return existsSync(dir) ? readdirSync(dir).sort().filter((id) => installedPack(root, id)?.origin.source === "adapted") : [];
}

/**
 * What publishing would do, decided from the files alone: nothing is cloned or written. `target` is a repository address
 * (as in flowSources: github.com/acme/factory-packs, a URL, git@…) or a folder: a working repository is used where it
 * is, a bare one is cloned. Returns why not, when it cannot be.
 */
export function publishPlan(root: string, id: string, target: string): PublishPlan | { error: string } {
  const pack = installedPack(root, id);
  if (!pack) return { error: `${INSTALLED_FLOWS}/${id}/ holds no pack. A pack is published after it is pinned: /factory adapt approve` };
  const faults = packFaults(pack.dir);
  if (faults.length) return { error: `${INSTALLED_FLOWS}/${id}/ cannot be published:\n- ${faults.join("\n- ")}${faults.some((x) => UNKNOWN_KEY.test(x)) ? oldKeys(id, pack.m.version) : ""}` };
  const head = { id, version: pack.m.version, tag: packTag(id, pack.m.version), message: `${id} ${pack.m.version}`, target, files: filesOf(pack.dir).map((f) => `${id}/${f}`) };
  const folder = sourceFolder(`git:${target}#tag`);
  if (!folder) {
    const s = parseSource(`git:${target}#tag`, root);
    return s ? { ...head, kind: "remote", at: s.url, where: target } : { error: `"${target}" is not a repository: name a folder, or an address such as github.com/acme/factory-packs` };
  }
  const dir = resolve(root, folder);
  if (existsSync(join(dir, ".git"))) return { ...head, kind: "folder", at: dir, where: dir };
  if (existsSync(join(dir, "HEAD")) && existsSync(join(dir, "objects"))) return { ...head, kind: "remote", at: pathToFileURL(dir).href, where: dir };
  return { error: `${dir} is not a git repository. Make one first (git init), or name the address of one` };
}

/** What will happen, in the order it happens, for the person to read before it does. */
export function publishPreview(p: PublishPlan, push: boolean): string {
  const some = p.files.slice(0, 6).join(", ") + (p.files.length > 6 ? `, and ${p.files.length - 6} more` : "");
  return [
    `Publish ${p.id} ${p.version} to ${p.target}:`,
    p.kind === "folder" ? `  1. use the repository in ${p.at} as it is (its other files are not touched)` : `  1. clone ${p.at} into a scratch folder`,
    `  2. copy ${INSTALLED_FLOWS}/${p.id}/ into its folder ${p.id}/ (${p.files.length} files: ${some})`,
    `  3. commit "${p.message}" and tag it ${p.tag}`,
    push ? `  4. push that commit and the tag ${p.tag} to ${p.kind === "folder" ? "the repository's remote \"origin\"" : p.at}`
      : p.kind === "folder" ? "  4. push nothing: the commit and the tag stay in that folder until you push them, or run this again with --push"
      : "  4. push nothing and delete the scratch folder: this is a rehearsal. Run it again with --push to publish",
  ].join("\n");
}

const said = (e: any) => String(e?.stderr || e?.message || e).trim().split("\n").slice(-2).join(" ").slice(0, 300);
/**
 * Does what the plan says. A tag that exists stops it: a published version is never changed. With `push` false nothing
 * leaves this machine; for a `remote` target that makes it a rehearsal, since its scratch clone is deleted.
 */
export function publish(root: string, p: PublishPlan, push: boolean, git: Git = runGit): Published {
  const tmp = mkdtempSync(join(tmpdir(), `pf-publish-${p.id}-`));
  try { return publishIn(root, p, push, git, tmp); } finally { rmSync(tmp, { recursive: true, force: true }); }
}
function publishIn(root: string, p: PublishPlan, push: boolean, git: Git, tmp: string): Published {
  const remote = p.kind === "remote"; let step = "clone";
  try {
    if (remote) git(["clone", "--quiet", "--depth", "1", "--", p.at, "repo"], tmp);
    const work = remote ? join(tmp, "repo") : p.at;
    step = "tag";
    const tagged = remote ? git(["ls-remote", "--tags", "origin", `refs/tags/${p.tag}`], work) : git(["tag", "--list", p.tag], work);
    if (tagged.trim()) return { faults: [`the tag ${p.tag} exists in ${p.target}: ${p.id} ${p.version} was published before, and a published version is never changed. For a new version run /factory adapt ${p.id} <links…> again; it writes the next one`] };
    let branch: string;
    try { branch = git(["symbolic-ref", "--short", "HEAD"], work).trim(); } catch { return { faults: [`${p.target} is on no branch (a detached HEAD): check out the branch to publish to`] }; }
    rmSync(join(work, p.id), { recursive: true, force: true });
    cpSync(join(root, INSTALLED_FLOWS, p.id), join(work, p.id), { recursive: true, filter: (f) => !/[\\/](\.git|node_modules|\.origin\.json)([\\/]|$)/.test(f) });
    step = "commit";
    git(["add", "--all", "--", p.id], work);
    const unchanged = !git(["status", "--porcelain", "--", p.id], work).trim();
    if (!unchanged) git(["commit", "--quiet", "-m", p.message, "--", p.id], work);
    step = "tag";
    git(["tag", "-a", p.tag, "-m", p.message], work);
    const commit = git(["rev-parse", "HEAD"], work).trim();
    let where = p.where;
    if (!remote) { try { where = git(["remote", "get-url", "origin"], work).trim(); } catch { /* no remote: the folder itself is the source */ } }
    if (push) { step = "push"; git(["push", "--quiet", "origin", `HEAD:refs/heads/${branch}`, `refs/tags/${p.tag}`], work); }
    return { faults: [], commit, branch, pushed: push, where, ...(unchanged ? { unchanged } : {}) };
  } catch (e) {
    return { faults: [`git ${step} failed for ${p.target}: ${said(e)}`] };
  }
}

/** The two lines another project needs, with the tag: the entry for its factory/flow.json, and the command for a person's settings. */
export function installLines(p: Pick<PublishPlan, "id" | "version" | "tag">, where: string): string[] {
  const src = `git:${where}#${p.tag}`;
  return [
    `  in a project's factory/flow.json:  { "extends": "${p.id}@${p.version}", "flowSources": { "${p.id}": "${src}" } }`,
    `  or once per person:                /factory flow add ${p.id} ${src}   then /factory new --flow ${p.id}@${p.version} <idea> in any folder`,
  ];
}
/** What publishing did, and how the other projects get the pack. */
export function publishedText(p: PublishPlan, r: Published): string {
  const short = r.commit!.slice(0, 7); const lines = installLines(p, r.where!);
  if (p.kind === "remote" && !r.pushed) return [`factory: rehearsed, nothing was pushed. ${p.id} ${p.version} can be committed and tagged ${p.tag} in ${p.target}. Publish it with: /factory adapt publish ${p.target} --push`, "After that, other projects get it with:", ...lines].join("\n");
  return [
    `factory: ${p.id} ${p.version} is ${r.unchanged ? "already" : "committed"} in ${p.target} (${short}, branch ${r.branch}) and tagged ${p.tag}. ${r.pushed ? "Both were pushed." : `Nothing was pushed. Push it yourself: git -C ${p.at} push origin ${r.branch} ${p.tag}`}`,
    "Other projects get it with:", ...lines,
  ].join("\n");
}
