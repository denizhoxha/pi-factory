import { resolve } from "node:path";
/** Command rules for shell commands: what a command really runs, and whether an agent the harness started may run it. */
export const segments = (cmd: string) => cmd.split(/&&|\|\||;|\||\n/).map((x) => x.trim()).filter(Boolean);
/**
 * The command a segment really runs, after Gojko Adzic's regulator: a rule must judge `curl x`, not `timeout 8 curl x`,
 * `FOO=1 curl x`, `/usr/bin/curl x` or `bash -c "curl x"`. Wrappers and their flags are removed, a system path prefix
 * is dropped, and a quoted shell script is opened and split again.
 */
const WRAPPERS = new Set(["time", "nohup", "nice", "stdbuf", "xargs", "env", "timeout", "command", "exec", "caffeinate"]);
export function unwrap(seg: string, depth = 0): string[] {
  let t = seg.trim().replace(/^[({!]\s*/, "");
  for (let i = 0; i < 8; i++) {
    const before = t;
    t = t.replace(/^(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|\S*)\s+)+/, "");
    const head = (/^(\S+)/.exec(t) || [])[1] || "";
    if (WRAPPERS.has(head)) {
      t = t.slice(head.length).trim();
      for (;;) { const m = /^(?:-I\s+\S+|--?[A-Za-z0-9][\w-]*(?:=\S+)?|\d+(?:\.\d+)?[smhd]?|[A-Za-z_]\w*=\S*)\s+/.exec(t); if (!m) break; t = t.slice(m[0].length); }
    }
    t = t.replace(/^(?:\/usr\/local\/bin\/|\/usr\/bin\/|\/usr\/sbin\/|\/opt\/homebrew\/bin\/|\/sbin\/|\/bin\/)/, "");
    if (t === before) break;
  }
  const sh = /^(?:ba|z)?sh\s+(?:-\w+\s+)*?-\w*c\s+(["'])([\s\S]*)\1\s*$/.exec(t);
  if (sh && depth < 3) return segments(sh[2]).flatMap((x) => unwrap(x, depth + 1));
  return t ? [t] : [];
}
/** Every form of a command the rules look at: the whole text, each segment as written, and each segment unwrapped. */
export const judged = (cmd: string) => [...new Set([cmd.trim(), ...segments(cmd), ...segments(cmd).flatMap((x) => unwrap(x))])];
/** A loop that only sleeps and cannot end early is a timer (also from Gojko's regulator). Returns the seconds it would hold, or 0. */
export function bareWait(cmd: string): number {
  if (!/\b(?:for|while|until)\b[\s\S]*?\bdo\b[\s\S]*?\bdone\b/.test(cmd) || /\bbreak\b/.test(cmd) || /\bwhile\s+(?!true\b|:(?=[\s;]|$))|\buntil\s+(?!false\b)/.test(cmd)) return 0;
  const sleeps = [...cmd.matchAll(/\bsleep\s+(\d+(?:\.\d+)?)\b/g)].map((m) => Number(m[1])); if (!sleeps.length) return 0;
  const n = /\bseq\s+(?:1\s+)?(\d+)\b/.exec(cmd); const times = n ? Number(n[1]) : /\bwhile\s+(?:true|:)|\buntil\s+false\b/.test(cmd) ? Infinity : 0;
  return times * Math.max(...sleeps);
}

// find / grep -r / rg / ls -R / du aimed at the disk root or the home folder
export const DISK_SCAN = /(^|[;&|(]\s*)(sudo\s+)?(find|ls\s+-[a-zA-Z]*R[a-zA-Z]*|du|rg|grep\s+-[a-zA-Z]*[rR][a-zA-Z]*|locate|mdfind)\b[^;&|]*?\s(\/|~\/?|\$HOME\/?|\/Users(\/[\w.-]+)?\/?)(\s|$|;|\||&|\))/;

// ---------- allow-list for agents the harness starts (after the catch-all in Gojko Adzic's regulator) ----------
/**
 * The simple commands a shell command runs, split with quotes, here-documents and comments respected, and with the
 * commands inside $( ) and backticks listed too. null when it cannot be read (an unclosed quote or here-document).
 */
export function shellParts(cmd: string, depth = 0, why: { text?: string } = {}): string[] | null {
  if (depth > 4) return null;
  const out: string[] = []; let cur = ""; let dq = false; const here: string[] = [];
  const sub = (inner: string) => { const p = shellParts(inner, depth + 1, why); if (!p) return false; out.push(...p); return true; };
  const flush = () => { if (cur.trim()) out.push(cur.trim()); cur = ""; };
  const inTest = () => /(^|\s)\[\[\s(?![\s\S]*\s\]\])/.test(cur);
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i], n = cmd[i + 1];
    if (c === "\\") { cur += c + (n ?? ""); i++; continue; }
    if (c === "'" && !dq) { const e = cmd.indexOf("'", i + 1); if (e < 0) return null; cur += cmd.slice(i, e + 1); i = e; continue; }
    if (c === "$" && n === "(" && cmd[i + 2] === "(") { const e = cmd.indexOf("))", i); if (e < 0) return null; cur += cmd.slice(i, e + 2); i = e + 1; continue; }
    if (c === "$" && n === "(") {
      let d = 1, j = i + 2;
      for (; j < cmd.length && d; j++) { const ch = cmd[j]; if (ch === "\\") j++; else if (ch === "'") { j = cmd.indexOf("'", j + 1); if (j < 0) return null; } else if (ch === "(") d++; else if (ch === ")") d--; }
      if (d || !sub(cmd.slice(i + 2, j - 1))) return null;
      cur += "$()"; i = j - 1; continue;
    }
    if (c === "`") { const e = cmd.indexOf("`", i + 1); if (e < 0 || !sub(cmd.slice(i + 1, e))) return null; cur += "$()"; i = e; continue; }
    if (c === '"') { dq = !dq; cur += c; continue; }
    if (dq) { cur += c; continue; }
    if (c === "#" && (!cur || /\s$/.test(cur))) { const e = cmd.indexOf("\n", i); i = (e < 0 ? cmd.length : e) - 1; continue; }
    // A process substitution, <(…) or >(…), runs a command where a file name stands: not followed, so not readable (#245).
    if ((c === "<" || c === ">") && n === "(" && !inTest()) { why.text = "process"; return null; }
    if (c === "<" && n === "<" && cmd[i + 2] === "<") { cur += "<<<"; i += 2; continue; }
    if (c === "<" && n === "<") { const m = /^<<-?\s*(["']?)([A-Za-z_]\w*)\1/.exec(cmd.slice(i)); if (m) { here.push(m[2]); cur += m[0]; i += m[0].length - 1; continue; } }
    if (c === "\n") {
      while (here.length) { const m = new RegExp(`\\n\\t*${here.shift()}[ \\t]*(?=\\n|$)`).exec(cmd.slice(i)); if (!m) return null; i += m.index + m[0].length; }
      flush(); continue;
    }
    if (c === ";") { flush(); continue; }
    if (c === "|") { if (n === "|" && inTest()) { cur += "||"; i++; continue; } flush(); if (n === "|" || n === "&") i++; continue; }
    if (c === "&") {
      if (n === "&") { if (inTest()) { cur += "&&"; i++; continue; } flush(); i++; continue; }
      if (n === ">" || /[<>]$/.test(cur)) { cur += c; continue; }
      flush(); continue;
    }
    if (c === "(" && !cur.trim()) continue;
    if (c === ")") { flush(); continue; }
    cur += c;
  }
  if (dq || here.length) return null;
  flush(); return out;
}

const KEYWORD = /^(?:if|then|else|elif|do|while|until|!|\{|time)\s+/;
/** Parts that run nothing themselves: loop and branch words (`done 2>/dev/null` too, #160), plain assignments, a bare redirect. */
const NOISE = /^(?:(?:fi|done|esac)(?:\s*\d*[<>&][\s\S]*)?|then|else|do|\{|\}|for\s+\w+(?:\s+in\b[\s\S]*)?|for\s*\(\([\s\S]*|(?:[A-Za-z_]\w*(?:\[[^\]]*\])?\+?=(?:"[^"]*"|'[^']*'|\S*)\s*)+|(?:export|local|declare|readonly)\s[\s\S]*|[<>][\s\S]*)$/;
/** What any agent may run without the plan saying so: reading, searching, and file handling. */
const BASIC = new Set(("cd pwd ls cat head tail wc grep egrep fgrep rg find sort uniq cut tr sed awk diff cmp comm tee echo printf test [ [[ true false : " +
  "mkdir touch cp mv rm rmdir date sleep which type basename dirname realpath stat file xxd od hexdump shasum md5 jq column nl seq expr bc " +
  "read wait set unset shift return exit break continue kill git npm").split(" "));
/** What pi's own session may also do with git on autopilot: put a file back as it was. The harness tells it to (#239). */
const GIT_PUT_BACK = /^git\s+(?:-C\s+\S+\s+)*checkout\s+(?:\S+\s+)?--\s+\S/;
const GIT_READ = /^git\s+(?:-C\s+\S+\s+|--no-pager\s+)*(?:status|diff|log|show|ls-files|rev-parse|blame|grep|branch|describe|cat-file|restore|worktree\s+list)\b/;
const NPM_RUN = /^npm\s+(?:test|t|run|run-script|start|ls|list|-v|--version)\b/;

const strip = (p: string) => { let t = p.trim(); for (let i = 0; i < 6 && KEYWORD.test(t); i++) t = t.replace(KEYWORD, ""); return t; };
/* node:coverage ignore next */ // why: every part reaching headOf is trimmed and non-empty, so the regex always matches
const headOf = (p: string) => ((/^(\S+)/.exec(p) || [])[1] || "").replace(/^["']|["']$/g, "");
/** The commands each part of a shell command really runs, wrappers removed. null when the command cannot be read. */
function ran(cmd: string, why?: { text?: string }): string[] | null {
  const parts = shellParts(cmd, 0, why); if (!parts) return null;
  return parts.map(strip).filter((p) => p && !NOISE.test(p)).flatMap((p) => unwrap(p)).map(strip).filter((p) => p && !NOISE.test(p));
}
/** The same, for a caller outside: the parts of commands a person named (Discovery's commands, the tests' runner), to allow them as written. */
export const partsOf = (cmd: string): string[] => ran(cmd) || [];
/** The commands those parts start with, as the allow-list knows a command: by its first word. */
export const headsOf = (cmds: string[]): string[] => [...new Set(cmds.flatMap(partsOf).map(headOf).filter((h) => /^[\w.-]+$/.test(h) && !BASIC.has(h)))].sort();
const headsCache = new WeakMap<object, string[]>();
/** Commands the plan itself runs (gates, step checks, lint, named commands). The human approved those, so agents may run them too. */
export function projectHeads(plan: any): string[] {
  if (!plan || typeof plan !== "object") return [];
  const known = headsCache.get(plan); if (known) return known;
  const lines: string[] = [];
  for (const m of plan.milestones || []) { if (m.gate) lines.push(m.gate); for (const s of m.steps || []) if (s.check) lines.push(s.check); }
  for (const l of plan.lint || []) if (l.run) lines.push(l.run);
  for (const c of Object.values(plan.commands || {}) as any[]) if (c?.run) lines.push(c.run);
  const heads = headsOf(lines.map(String));
  headsCache.set(plan, heads); return heads;
}
/**
 * Who is judged. An agent the harness started (the default), or pi's own session on autopilot (#245), which may also run
 * the commands Discovery found and the tests' runner (`heads`, and `parts` as they are written).
 */
export type Judged = { who?: "agent" | "main"; heads?: string[]; parts?: string[] };
/** One line for the model and the window: what an agent may run in this project. */
export function allowedSummary(plan: any, o: Judged = {}): string {
  const own = [...new Set([...projectHeads(plan), ...(o.heads || [])])].sort(); const extra = (plan?.rules || []).filter((r: any) => r.decision === "allow" && r.match !== undefined).map((r: any) => r.id);
  return ["reading and searching (ls, cat, head, tail, grep, rg, find, sed, awk, diff, wc, sort, jq)", "files inside the project (mkdir, touch, cp, mv, rm)", `git status, diff, log, show${o.who === "main" ? ", and git checkout -- <file> to put a file back" : ""}`, "npm test, npm run",
    own.length ? `this project's own commands (${own.join(", ")})` : "", extra.length ? `what the plan allows by rule (${extra.join(", ")})` : ""].filter(Boolean).join("; ");
}
/** What the allow-list says about one part of a command: the rule that decided, and the reason when that rule refuses. */
export type PartVerdict = { part: string; head: string; rule: string; reason?: string };
function judgePart(p: string, plan: any, root: string, also: ((part: string) => boolean) | undefined, o: Judged): PartVerdict {
  const main = o.who === "main";
  // Tool rules (with "tool", no "match") judge tool calls, not shell commands (allowlist.ts).
  const rule = (plan?.rules || []).find((r: any) => r.match !== undefined && new RegExp(r.match, "s").test(p));
  let head = headOf(p);
  if (rule?.decision === "allow") return { part: p, head, rule: `the plan's rule "${rule.id}" allows it` };
  if (also?.(p)) return { part: p, head, rule: "allowed for this session by the harness" };
  if ((o.parts || []).includes(p)) return { part: p, head, rule: "a command of this project, as Discovery or the tests name it" };
  if (/^\$|\$\(/.test(head)) return { part: p, head, rule: "the command comes from a variable", reason: "The command to run comes from a variable or a substitution, so it cannot be checked. Name the command directly." };
  if (/^\.\/|^(?!\.\.)[\w.-]+\//.test(head) || (root && head.startsWith(root + "/"))) return { part: p, head, rule: "a script of the project" };
  if (head.startsWith("/")) head = head.split("/").pop() || head;
  const tail = main ? "Do not try another way of running the same thing. If the stage cannot be done without it, say so in your last message and stop."
    : "Do not try another way of running the same thing. If your step cannot be done without it, stop and say so in your report.";
  if (head === "git" && GIT_READ.test(p)) return { part: p, head, rule: "git, reading only" };
  if (head === "git" && main && GIT_PUT_BACK.test(p)) return { part: p, head, rule: "git, putting a file back" };
  if (head === "git") return { part: p, head, rule: "git, more than reading", reason: main ? `On autopilot pi only reads from git (status, diff, log, show) and puts a file back (git checkout -- <file>); the harness makes the commits. ${tail}` : `Agents only read from git (status, diff, log, show); the harness makes the commits. ${tail}` };
  if (head === "npm" && !NPM_RUN.test(p)) return { part: p, head, rule: "npm, more than test and run", reason: `Of npm, ${main ? "pi on autopilot" : "agents"} may run only test and run. ${tail}` };
  if (BASIC.has(head)) return { part: p, head, rule: "a basic command (reading, searching, files)" };
  if (projectHeads(plan).includes(head) || (o.heads || []).includes(head)) return { part: p, head, rule: "a command this project runs itself" };
  // `check` is the harness's tool, not a shell command: say how to call it (#155; `check:lint` too, #164).
  if (/^check(?::|$)/.test(head)) return { part: p, head, rule: "check is a tool", reason: "`check` is a tool, not a shell command. Call the check tool with the project command's name as `name` and its arguments as `args`; name \"list\" lists the commands." };
  return { part: p, head, rule: "not on the list", reason: main
    ? `\`${head}\` is not a command pi may run while autopilot is on: nobody is there to see what it does. You may run: ${allowedSummary(plan, o)}. ${tail}`
    : `\`${head}\` is not a command an agent may run in this project. You may run: ${allowedSummary(plan, o)}. ${tail}` };
}
const UNREADABLE = {
  process: "This command uses a process substitution, <(…) or >(…), which runs a command where a file name stands, so it cannot be checked. Write that command's output to a file under scratch/ first, then name the file.",
  open: "This command could not be read: a quote or a here-document is not closed. Write it as simple commands; put a longer script in a file under scratch/ and run that file.",
};
/**
 * Every part of a command with the rule that decides it (`/factory why`, #245). `parts` is null when the command cannot be
 * read; `refused` is the first part the allow-list refuses, which is what `notAllowed` answers with.
 */
export function explain(cmd: string, plan: any, root: string, also?: (part: string) => boolean, o: Judged = {}): { parts: PartVerdict[] | null; refused: { head: string; reason: string } | null } {
  const why: { text?: string } = {}; const parts = ran(cmd, why);
  if (!parts) return { parts: null, refused: { head: "(unreadable)", reason: why.text === "process" ? UNREADABLE.process : UNREADABLE.open } };
  const judgedParts = parts.map((p) => judgePart(p, plan, root, also, o)); const no = judgedParts.find((x) => x.reason);
  return { parts: judgedParts, refused: no ? { head: no.head, reason: no.reason! } : null };
}
/**
 * Allow-list: an agent the harness started may run only the basic commands, the commands the plan itself runs, and what
 * a plan rule allows. Returns why a command is refused, or null when every part of it is allowed.
 */
export function notAllowed(cmd: string, plan: any, root: string, also?: (part: string) => boolean, o: Judged = {}): { head: string; reason: string } | null {
  return explain(cmd, plan, root, also, o).refused;
}
/** rm aimed outside the project and the temp folders. Returns the path, or "". */
export function outsideDelete(cmd: string, root: string, cwd: string, tmp: string): string {
  const ok = [root, cwd, tmp, "/tmp", "/private/tmp", "/var/folders", "/private/var/folders"].filter(Boolean).map((x) => x.replace(/\/+$/, ""));
  for (const p of ran(cmd) || []) {
    if (!/^(?:rm|rmdir)\s/.test(p)) continue;
    for (const raw of p.split(/\s+/).slice(1)) {
      const a = raw.replace(/^["']|["']$/g, ""); if (!a || a.startsWith("-") || /^[<>&|]|^\d*>/.test(a)) continue;
      if (/^~|^\$HOME\b|^\$\{HOME\}/.test(a)) return a;
      const full = resolve(cwd || root, a); if (!ok.some((b) => full === b || full.startsWith(b + "/")) || full === root) return a;
    }
  }
  return "";
}
/**
 * The files a command's shell redirects write to (`> f`, `>> f`, `2> f`). A `>` inside quotes is text, not a redirect:
 * `node -e "x => x > 1"` writes nothing (bug #151). A string handed to a shell (`sh -c "…"`, `bash -c '…'`, `eval "…"`) is
 * read as a command again, so its redirects count. Quotes around a target are dropped.
 */
export function redirectTargets(cmd: string): string[] {
  const out: string[] = []; let i = 0;
  const word = (from: number) => {
    let j = from, w = "";
    while (j < cmd.length && /\s/.test(cmd[j])) j++;
    while (j < cmd.length && !/[\s;|&<>()]/.test(cmd[j])) {
      const q = cmd[j];
      if (q === '"' || q === "'") { const end = cmd.indexOf(q, j + 1); if (end < 0) { w += cmd.slice(j + 1); j = cmd.length; break; } w += cmd.slice(j + 1, end); j = end + 1; }
      else { w += q; j++; }
    }
    return { w, j };
  };
  while (i < cmd.length) {
    const c = cmd[i];
    if (c === '"' || c === "'") {
      const end = cmd.indexOf(c, i + 1), inner = cmd.slice(i + 1, end < 0 ? cmd.length : end);
      if (/(?:^|[\s;|&(])(?:(?:ba|z|da|k)?sh\s+(?:-\w+\s+)*-c|eval)\s+$/.test(cmd.slice(0, i))) out.push(...redirectTargets(inner));
      i = end < 0 ? cmd.length : end + 1; continue;
    }
    if (c === "\\") { i += 2; continue; }
    if (c === ">" && !/[&>]/.test(cmd[i - 1] || "")) {
      let j = i + 1; if (cmd[j] === ">") j++;
      if (cmd[j] === "&" || cmd[j] === "(") { i = j + 1; continue; }   // >&2 duplicates a stream; >(…) is a process
      const { w, j: next } = word(j); if (w) out.push(w); i = Math.max(next, j); continue;
    }
    i++;
  }
  return out;
}
