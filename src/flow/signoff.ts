/**
 * Sign-offs (issue #113): a decision only a person can make, declared by a flow (`signoffs` in flow.json) and asked for
 * in the Factory window or with `/factory signoff`. This module holds the record and the rules around an answer; index.ts
 * decides when a sign-off is due and what the person is shown.
 *
 * The record is factory/signoffs.json: a list that only grows, written by the harness and by nothing else. Each entry says
 * which sign-off was answered, for which milestone, the decision, the fields and the note, when, the OS user at the
 * keyboard, and hashes of what that person was shown. The model is blocked from the file like it is from the approvals.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";
import type { Signoff } from "./flow.ts";

export const SIGNOFFS = "factory/signoffs.json";
/** Every file the harness writes sign-off answers to: the record itself, and each milestone's copy in its evidence folder. */
export const isSignoffFile = (rel: string) => rel === SIGNOFFS || /^factory\/evidence\/[^/]+\/signoffs\.json$/.test(rel);

/** What the person was shown: the commit it stood on, the hash of the changes, and the hash of every file listed. */
export type Shown = { commit?: string; diff?: string; files: Record<string, string> };
export type SignoffRecord = {
  id: string; title: string; when: Signoff["when"]; role?: string; milestone?: string;
  decision: "approve" | "reject"; fields: Record<string, string>; note: string;
  /** When it was answered, and the OS user of the pi process that recorded it. */
  at: string; user: string; shown: Shown;
};

export const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
/** The OS user at the keyboard. This is all the factory knows about who answered. */
export function osUser(info: () => { username: string } = userInfo): string {
  try { return info().username || "unknown"; } catch { return "unknown"; }
}

/** Every answer on record, oldest first. A missing or unreadable file reads as none. */
export function readSignoffs(root: string): SignoffRecord[] {
  try { const v = JSON.parse(readFileSync(join(root, SIGNOFFS), "utf8")); return Array.isArray(v) ? v : []; } catch { return []; }
}
/** Add one answer to the record. Earlier answers are never changed or dropped. */
export function recordSignoff(root: string, rec: SignoffRecord): SignoffRecord[] {
  const all = [...readSignoffs(root), rec];
  writeJson(join(root, SIGNOFFS), all);
  return all;
}
export function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(value, null, 1) + "\n");
}

/** The sign-offs asked at one moment; for a milestone, those that apply to it (`only`). */
export const signoffsAt = (defs: Signoff[] | undefined, when: Signoff["when"], milestone = ""): Signoff[] =>
  (defs || []).filter((d) => d.when === when && (!milestone || !d.only || d.only.includes(milestone)));

/** The answer that counts: the last one for this sign-off and milestone given at or after `since` (the last approval). */
export function lastAnswer(records: SignoffRecord[], id: string, milestone = "", since = 0): SignoffRecord | null {
  return records.filter((r) => r.id === id && (r.milestone || "") === milestone && Date.parse(r.at) >= since).pop() || null;
}
/**
 * Does an approval still stand for what is there now? It must be an approval, of the same changes (`diff`), and, for a
 * planning sign-off, of the same documents: every file to approve now must have the hash the person was shown.
 */
export function stands(rec: SignoffRecord | null, now: Shown): boolean {
  if (!rec || rec.decision !== "approve") return false;
  return (rec.shown.diff || "") === (now.diff || "") && Object.entries(now.files).every(([f, h]) => rec.shown.files[f] === h);
}

/** The declared fields of an answer, trimmed and bounded. What was not declared is dropped. */
export function cleanFields(def: Signoff, fields: unknown): Record<string, string> {
  const given: Record<string, unknown> = fields && typeof fields === "object" ? (fields as Record<string, unknown>) : {};
  const out: Record<string, string> = {};
  for (const f of def.fields || []) { const v = String(given[f.id] ?? "").trim().slice(0, 500); if (v) out[f.id] = v; }
  return out;
}
/** Why an answer cannot be recorded: an unknown decision, an approval without a required field, a rejection without a reason. */
export function answerFaults(def: Signoff, decision: unknown, fields: Record<string, string>, note: string): string[] {
  if (decision !== "approve" && decision !== "reject") return ["the decision is approve or reject"];
  if (decision === "reject") return note.trim() ? [] : ["a rejection needs a reason: add a note"];
  return (def.fields || []).filter((f) => f.required && !fields[f.id]).map((f) => `"${f.label || f.id}" is required`);
}

/** `/factory signoff <id>[@<milestone>] approve|reject [field=value …] [note…]`, taken apart. Null: not in that form. */
export function parseAnswer(rest: string): { id: string; milestone: string; decision: string; words: string[] } | null {
  const [target, decision, ...words] = rest.trim().split(/\s+/).filter(Boolean);
  if (!target || !decision) return null;
  const [id, milestone = ""] = target.split("@");
  return { id, milestone, decision, words };
}
/** The words after the decision: leading `field=value` words of declared fields, then the note. */
export function splitWords(def: Signoff, words: string[]): { fields: Record<string, string>; note: string } {
  const ids = (def.fields || []).map((f) => f.id); const fields: Record<string, string> = {}; let i = 0;
  for (; i < words.length; i++) { const m = /^([\w-]+)=(.*)$/.exec(words[i]); if (!m || !ids.includes(m[1])) break; fields[m[1]] = m[2]; }
  return { fields, note: words.slice(i).join(" ") };
}

/** The files a diff touches, with the lines added and removed in each: from `git diff` or `diff -ruN` output. */
export function diffStat(diff: string): { file: string; add: number; del: number }[] {
  const out: { file: string; add: number; del: number }[] = []; const lines = diff.split("\n");
  const name = (l: string) => l.slice(4).split("\t")[0].replace(/^(a\/|b\/|\.\/)/, "").trim();
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]; const cur = out[out.length - 1];
    // A file's header is two lines, "--- old" then "+++ new". A deleted file's new name is /dev/null.
    if (l.startsWith("--- ") && (lines[i + 1] || "").startsWith("+++ ")) { const to = name(lines[++i]); out.push({ file: to === "/dev/null" ? name(l) : to, add: 0, del: 0 }); }
    else if (cur && l.startsWith("+")) cur.add++;
    else if (cur && l.startsWith("-")) cur.del++;
  }
  return out;
}

/** One answer as a line of text, for the terminal and the evidence view. */
export function answerLine(r: SignoffRecord): string {
  const fields = Object.entries(r.fields).map(([k, v]) => `${k}: ${v}`).join(", ");
  return `${r.decision === "approve" ? "approved" : "rejected"} by ${r.user} at ${r.at}${r.role ? ` as ${r.role}` : ""}${fields ? ` (${fields})` : ""}${r.note ? `: ${r.note}` : ""}`;
}
