/**
 * A person's settings for every project on this machine (issue #110): `~/.pi-factory/config.json`.
 *
 *   { "flowSources": { "acme": "git:github.com/acme/factory-packs#acme-v1.0.0" }, "defaultFlow": "acme@1.0.0" }
 *
 * `flowSources` says where flow packs come from, by id, exactly as in a project's factory/flow.json, so
 * `/factory new --flow acme@1.0.0 <idea>` works in any folder. `defaultFlow` is the flow a project starts with when
 * neither the person nor the project names one. An organisation can hand out this one file.
 *
 * The file only says where to fetch from and what to start with. The pack is still copied into each project's
 * tools/flow/ and pinned there, so an approved run reads the project's own copy and never this file.
 *
 * Only the harness writes it, and only when a person asks (`/factory flow add`, `/factory flow default`, and the offer
 * after `/factory adapt publish`): no model tool reaches it. `PI_FACTORY_HOME` names another folder (the tests use one).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { parseRef } from "../project/bundles.ts";
import type { Mode } from "../project/brownfield.ts";
import { type FlowOffer, MODE_FLOWS } from "./flow.ts";
import { parseSource, sourceFolder, sourceVersion } from "./packs.ts";

/** The folder of the person's settings: `PI_FACTORY_HOME`, else ~/.pi-factory (where the metrics store is too). */
export const userHome = (): string => process.env.PI_FACTORY_HOME || join(homedir(), ".pi-factory");
export const userConfigFile = (): string => join(userHome(), "config.json");
/** Every key the file may have. */
export const USER_KEYS = ["flowSources", "defaultFlow"] as const;
export type UserConfig = {
  file: string; exists: boolean;
  /** The sources that can be read; a source with a fault is left out and named in `faults`. */
  flowSources: Record<string, string>; defaultFlow?: string;
  /** What in the file cannot be used, each fault naming the file. */
  faults: string[];
};

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** Why `id` → `src` cannot be a source for every project, or "". A folder must be absolute: there is no project to be relative to. */
export function sourceFault(id: string, src: unknown): string {
  if (!parseRef(`${id}@1.0.0`)) return `"${id}" is not a flow id (lower-case letters, digits and dashes)`;
  if (!parseSource(src, "/")) return `${id} must be git:<repo>#<tag>, for example git:github.com/acme/factory-packs#${id}-v1.0.0, not ${typeof src === "string" ? src : JSON.stringify(src)}`;
  const folder = sourceFolder(src);
  return folder && !isAbsolute(folder) ? `${id} names the folder ${folder}; a folder must be an absolute path here, because this file is read for every project` : "";
}

/** Reads the person's settings. It never throws: what cannot be used is left out and said in `faults`. */
export function readUserConfig(file = userConfigFile()): UserConfig {
  const out: UserConfig = { file, exists: existsSync(file), flowSources: {}, faults: [] };
  if (!out.exists) return out;
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(file, "utf8")); } catch (e: any) { out.faults.push(`${file} is not valid JSON, so nothing in it is used (${e.message})`); return out; }
  if (!isObject(raw)) { out.faults.push(`${file} must be an object with ${USER_KEYS.join(" and ")}, so nothing in it is used`); return out; }
  for (const k of Object.keys(raw)) if (!(USER_KEYS as readonly string[]).includes(k)) out.faults.push(`${file} has the key "${k}", which pi-factory does not know; its keys are ${USER_KEYS.join(", ")}`);
  if (raw.flowSources !== undefined && !isObject(raw.flowSources)) out.faults.push(`${file}: flowSources must be an object: a flow id, then git:<repo>#<tag>`);
  else for (const [id, src] of Object.entries(raw.flowSources || {})) {
    const no = sourceFault(id, src);
    if (no) out.faults.push(`${file}: flowSources: ${no}`); else out.flowSources[id] = src as string;
  }
  if (raw.defaultFlow !== undefined) {
    if (typeof raw.defaultFlow === "string" && parseRef(raw.defaultFlow)) out.defaultFlow = raw.defaultFlow;
    else out.faults.push(`${file}: defaultFlow must be a flow reference like acme@1.0.0, not ${JSON.stringify(raw.defaultFlow)}`);
  }
  return out;
}

/** Changes the file as it is written (keys this code does not know stay). Returns why not, or "". */
function change(file: string, edit: (raw: Record<string, any>) => void): string {
  let raw: unknown = {};
  if (existsSync(file)) { try { raw = JSON.parse(readFileSync(file, "utf8")); } catch { raw = null; } }
  if (!isObject(raw)) return `${file} is not a JSON object. Fix or delete it first; it was not changed`;
  edit(raw);
  mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(raw, null, 1) + "\n");
  return "";
}
/**
 * `/factory flow add <id> <git:…#tag>`: names where a pack comes from, for every project. A folder is written as an
 * absolute path (`root` is where the person typed it). Returns the source as written and the one it replaced, or why not.
 */
export function addUserSource(id: string, src: string, root: string, file = userConfigFile()): { error: string } | { source: string; replaced?: string } {
  const folder = sourceFolder(src);
  const source = folder && !isAbsolute(folder) ? `git:${resolve(root, folder)}#${src.slice(src.indexOf("#") + 1)}` : src;
  let replaced: string | undefined;
  const error = sourceFault(id, source) || change(file, (raw) => {
    if (!isObject(raw.flowSources)) raw.flowSources = {};
    if (typeof raw.flowSources[id] === "string" && raw.flowSources[id] !== source) replaced = raw.flowSources[id];
    raw.flowSources[id] = source;
  });
  return error ? { error } : { source, ...(replaced ? { replaced } : {}) };
}
/** `/factory flow default <id@version>|none`: the flow new projects start with, or none. Returns why not, or "". */
export function setUserDefault(ref: string, file = userConfigFile()): string {
  if (ref !== "none" && !parseRef(ref)) return `"${ref}" is not a flow reference: use id@version, for example acme@1.0.0, or none`;
  return change(file, (raw) => { if (ref === "none") delete raw.defaultFlow; else raw.defaultFlow = ref; });
}

/** Where the flow of a planning start comes from, by precedence (#110). */
export type FlowFrom = "named" | "project" | "plan" | "ask" | "standard" | "default" | "mode";
/**
 * Which flow planning starts with, highest first:
 *   named     the person named it (`--flow`, or the window's Flow list)
 *   project   the project's own factory/flow.json
 *   plan      a pack the project's plan pins
 *   ask       the project holds a flow in tools/flow/ and nobody chose yet: planning asks (#111)
 *   standard  the person chose the standard flow for this project (factory/settings.json)
 *   default   the person's `defaultFlow`
 *   mode      the flow pi-factory ships for the mode
 */
export function flowOrigin(o: { named?: string; own: boolean; planned?: string; ask: boolean; standardChosen: boolean; defaultFlow?: string; mode: Mode }): { from: FlowFrom; ref?: string } {
  if (o.named) return { from: "named", ref: o.named };
  if (o.own) return { from: "project" };
  if (o.planned) return { from: "plan", ref: o.planned };
  if (o.ask) return { from: "ask" };
  if (o.standardChosen) return { from: "standard", ref: MODE_FLOWS[o.mode] };
  // A default that is the mode's own shipped flow changes nothing.
  if (o.defaultFlow && o.defaultFlow !== MODE_FLOWS[o.mode]) return { from: "default", ref: o.defaultFlow };
  return { from: "mode", ref: MODE_FLOWS[o.mode] };
}
/** The sources planning knows, by id: the project's own win over its plan's, and both over the person's. */
export const knownSources = (user: Record<string, string> = {}, planned: Record<string, string> = {}, own: Record<string, string> = {}): Record<string, string> => ({ ...user, ...planned, ...own });

/** `/factory flow sources`: the project's sources, the person's, and the default flow, with which one wins. */
export function sourcesText(project: Record<string, string>, user: UserConfig): string {
  const line = (id: string, src: string, note = "") => `  ${id}: ${src}${sourceVersion(src, id) ? ` (version ${sourceVersion(src, id)})` : ""}${note}`;
  const mine = Object.entries(project); const theirs = Object.entries(user.flowSources);
  return [
    `This project (factory/flow.json):${mine.length ? "" : " none"}`, ...mine.map(([id, src]) => line(id, src)),
    `Your settings (${user.file}${user.exists ? "" : ", not written yet"}):${theirs.length ? "" : " none"}`,
    ...theirs.map(([id, src]) => line(id, src, project[id] && project[id] !== src ? " — this project names its own source for it, which wins" : "")),
    `Default flow: ${user.defaultFlow || "none (a project starts on the flow pi-factory ships)"}`,
    ...user.faults.map((f) => `FAULT: ${f}`),
    "Add a source: /factory flow add <id> git:<repo>#<tag>. Set the default: /factory flow default <id@version> (or none).",
  ].join("\n");
}
/**
 * The flows the settings name a source for, as the Flow list offers them. The version is the one the source's tag names;
 * a tag without a version takes it from `defaultFlow` when that names the same flow.
 */
export const userOffers = (u: Pick<UserConfig, "flowSources" | "defaultFlow">): FlowOffer[] => Object.entries(u.flowSources).map(([id, source]) => {
  const def = parseRef(u.defaultFlow);
  return { id, source, version: sourceVersion(source, id) ?? (def?.id === id ? def.version : null) };
});
