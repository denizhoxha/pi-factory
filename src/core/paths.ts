/**
 * Where pi-factory itself is on this machine (issue #211). The source lives in src/, and what pi-factory ships to projects
 * (stages/, flows/, bundles/, web/, assets/, package.json) stays in the package root. Every module that reads a shipped file
 * builds its path from ROOT, so no module depends on which folder it is in.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The package root: the folder that holds package.json, two levels above this file (src/core/). */
export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
