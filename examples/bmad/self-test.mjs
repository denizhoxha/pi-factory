#!/usr/bin/env node
// The bmad pack's self-test (#49): the engine runs it from the project root before planning with this pack (pack.json
// "selfTest"). It checks the vendored BMad files against their pins and converts every example byte for byte (pack-check.mjs).
import { selfTest } from "./pack-check.mjs";

process.exitCode = selfTest();
