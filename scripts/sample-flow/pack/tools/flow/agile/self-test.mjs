#!/usr/bin/env node
// The agile pack's self-test (#49): the engine runs it from the project root before planning with this pack (pack.json
// "selfTest"). It converts every example byte for byte, twice (pack-check.mjs).
import { selfTest } from "./pack-check.mjs";

process.exitCode = selfTest();
