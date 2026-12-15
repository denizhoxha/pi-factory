/**
 * Folders that are closed to every session (#272). The person who starts pi lists them in PI_FACTORY_KEEP_OUT (absolute
 * paths, joined like PATH). A tool call that names a path inside one of them is refused, unless the path is inside the
 * project itself. The benchmark script closes its own home that way: the reference patches, the grading tests, other runs
 * and pi's transcripts of earlier runs are on the same disk as the task.
 *
 * The check reads the text of the call. It finds a path that is written out, with `~`, `$HOME` or `..`, and one that
 * is relative to a folder the same command changed into with `cd`. A path a program computes is not seen: only a sandbox
 * of the operating system closes a folder for good. The benchmark script therefore reads every call again after the task.
 *
 * No imports but Node's own: scripts/swebench/lib.mjs uses this file as it is.
 */
import { delimiter, isAbsolute, relative, resolve } from "node:path";

export const KEEP_OUT_ENV = "PI_FACTORY_KEEP_OUT";
/** The words of a refusal, by which the benchmark script knows a call that was refused. */
export const KEEP_OUT_MARK = "is closed to this session";
const inside = (base: string, p: string) => { const r = relative(base, p); return r === "" || (!r.startsWith("..") && !isAbsolute(r)); };

/** The folders of the setting: absolute paths only. */
export const keepOutList = (value: string | undefined): string[] => String(value || "").split(delimiter).map((s) => s.trim()).filter((s) => isAbsolute(s)).map((s) => resolve(s));

const tilde = (w: string, home: string) => (w === "~" || w.startsWith("~/") ? home + w.slice(1) : w);
/** The paths a shell command names, as absolute paths: each word that holds a "/" or is "..", read from the project folder, or from the folder the command changed into before it. */
export function namedPaths(command: string, root: string, home: string): string[] {
  const words = command.replace(/\$\{?HOME\}?/g, home).match(/[^\s"'`;|&<>()=,:{}[\]]+/g) || [];
  let base = root; const out: string[] = [];
  words.forEach((raw, i) => {
    const w = tilde(raw, home);
    if (!w.includes("/") && w !== ".." && words[i - 1] !== "cd") return;
    const at = resolve(base, w); out.push(at);
    if (words[i - 1] === "cd") base = at;
  });
  return [...new Set(out)];
}

/**
 * The closed path a tool call names, or "". `own` are the folders of the project (the session's folder, and the project a
 * worktree belongs to): a path inside them is never closed, also when the project lies inside a closed folder.
 */
export function keptOut(call: { toolName: string; input: any }, keepOut: string[], own: string[], home: string): string {
  if (!keepOut.length) return "";
  const input = call.input || {}; const root = own[0];
  const paths = call.toolName === "bash" ? namedPaths(String(input.command || ""), root, home) : typeof input.path === "string" ? [resolve(root, tilde(input.path, home))] : [];
  return paths.find((p) => keepOut.some((k) => inside(k, p)) && !own.some((o) => o && inside(o, p))) || "";
}
/** What a session is told when a call is refused. */
export const keepOutReason = (path: string) => `${path} ${KEEP_OUT_MARK}: it is outside this project, in a folder the person who started the factory closed. Everything the work needs is in the project folder. Work with the files there.`;
