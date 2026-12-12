// A person's settings for every project (#110): ~/.pi-factory/config.json with flowSources and defaultFlow, read with
// plain faults, written only by the harness, and the order in which the flow of a planning start is chosen.
// No test reads the real ~/.pi-factory: every one names its own file. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { project, read } from "../../helpers.ts";
import { addUserSource, flowOrigin, knownSources, readUserConfig, setUserDefault, sourceFault, sourcesText, userConfigFile, userHome, userOffers } from "../../../src/flow/userconfig.ts";

const cfg = (text: string) => join(project({ "config.json": text }), "config.json");

test("userHome: PI_FACTORY_HOME names the folder, else ~/.pi-factory", () => {
  const before = process.env.PI_FACTORY_HOME;
  try {
    process.env.PI_FACTORY_HOME = "/tmp/pf-home-x";
    assert.equal(userConfigFile(), "/tmp/pf-home-x/config.json");
    delete process.env.PI_FACTORY_HOME;
    assert.equal(userHome(), join(homedir(), ".pi-factory"));
  } finally { if (before === undefined) delete process.env.PI_FACTORY_HOME; else process.env.PI_FACTORY_HOME = before; }
});

test("readUserConfig: no file is no settings; a good file gives its sources and default", () => {
  const none = join(project(), "config.json");
  assert.deepEqual(readUserConfig(none), { file: none, exists: false, flowSources: {}, faults: [] });
  const f = cfg(JSON.stringify({ flowSources: { acme: "git:github.com/acme/factory-packs#acme-v1.0.0", local: "git:/srv/packs#v2.0.0" }, defaultFlow: "acme@1.0.0" }));
  assert.deepEqual(readUserConfig(f), { file: f, exists: true, flowSources: { acme: "git:github.com/acme/factory-packs#acme-v1.0.0", local: "git:/srv/packs#v2.0.0" }, defaultFlow: "acme@1.0.0", faults: [] });
  assert.deepEqual(readUserConfig(cfg("{}")).faults, []);
});

test("readUserConfig: every fault names the file; what can be read is still used", () => {
  const bad = cfg("{ not json");
  assert.match(readUserConfig(bad).faults[0], new RegExp(`^${bad.replace(/[/.]/g, "\\$&")} is not valid JSON, so nothing in it is used \\(`));
  const list = cfg("[]");
  assert.deepEqual(readUserConfig(list).faults, [`${list} must be an object with flowSources and defaultFlow, so nothing in it is used`]);
  const f = cfg(JSON.stringify({ flowSources: { acme: "git:github.com/acme/p#v1.0.0", Bad: "git:github.com/a/b#v1", url: "https://x", rel: "git:../packs#v1.0.0" }, defaultFlow: "acme", extra: 1 }));
  const c = readUserConfig(f);
  assert.deepEqual(c.flowSources, { acme: "git:github.com/acme/p#v1.0.0" });
  assert.equal(c.defaultFlow, undefined);
  assert.deepEqual(c.faults, [
    `${f} has the key "extra", which pi-factory does not know; its keys are flowSources, defaultFlow`,
    `${f}: flowSources: "Bad" is not a flow id (lower-case letters, digits and dashes)`,
    `${f}: flowSources: url must be git:<repo>#<tag>, for example git:github.com/acme/factory-packs#url-v1.0.0, not https://x`,
    `${f}: flowSources: rel names the folder ../packs; a folder must be an absolute path here, because this file is read for every project`,
    `${f}: defaultFlow must be a flow reference like acme@1.0.0, not "acme"`,
  ]);
  const odd = cfg(JSON.stringify({ flowSources: ["x"], defaultFlow: 3 }));
  assert.deepEqual(readUserConfig(odd).faults, [`${odd}: flowSources must be an object: a flow id, then git:<repo>#<tag>`, `${odd}: defaultFlow must be a flow reference like acme@1.0.0, not 3`]);
  assert.match(sourceFault("acme", 7), /not 7$/);
});

test("addUserSource and setUserDefault: the harness writes the file, keeps what is there, and says what it replaced", () => {
  const dir = project(); const f = join(dir, "home/config.json");
  assert.deepEqual(addUserSource("acme", "git:github.com/acme/p#acme-v1.0.0", "/proj", f), { source: "git:github.com/acme/p#acme-v1.0.0" });
  assert.equal(read(dir, "home/config.json"), '{\n "flowSources": {\n  "acme": "git:github.com/acme/p#acme-v1.0.0"\n }\n}\n');
  assert.deepEqual(addUserSource("acme", "git:github.com/acme/p#acme-v1.0.0", "/proj", f), { source: "git:github.com/acme/p#acme-v1.0.0" }, "the same again replaces nothing");
  assert.deepEqual(addUserSource("acme", "git:github.com/acme/p#acme-v1.1.0", "/proj", f), { source: "git:github.com/acme/p#acme-v1.1.0", replaced: "git:github.com/acme/p#acme-v1.0.0" });
  // A folder is written as an absolute path: the file is read for every project.
  assert.deepEqual(addUserSource("local", "git:../packs#v1.0.0", "/work/proj", f), { source: "git:/work/packs#v1.0.0" });
  assert.match((addUserSource("Bad", "git:x.example/a#v1", "/p", f) as any).error, /"Bad" is not a flow id/);
  assert.match((addUserSource("acme", "github.com/acme/p", "/p", f) as any).error, /acme must be git:<repo>#<tag>/);
  assert.equal(setUserDefault("acme@1.1.0", f), "");
  assert.deepEqual(readUserConfig(f), { file: f, exists: true, flowSources: { acme: "git:github.com/acme/p#acme-v1.1.0", local: "git:/work/packs#v1.0.0" }, defaultFlow: "acme@1.1.0", faults: [] });
  assert.equal(setUserDefault("none", f), "");
  assert.equal(readUserConfig(f).defaultFlow, undefined);
  assert.equal(setUserDefault("acme", f), '"acme" is not a flow reference: use id@version, for example acme@1.0.0, or none');
  // A file that is not an object is not written over; flowSources that is not an object is replaced by one.
  const broken = cfg("{ nope"); const list = cfg("[1]"); const odd = cfg('{ "flowSources": 3, "keep": true }');
  assert.equal(setUserDefault("acme@1.0.0", broken), `${broken} is not a JSON object. Fix or delete it first; it was not changed`);
  assert.match((addUserSource("acme", "git:github.com/acme/p#v1", "/p", list) as any).error, /is not a JSON object/);
  assert.equal(read(join(broken, ".."), "config.json"), "{ nope");
  assert.deepEqual(addUserSource("acme", "git:github.com/acme/p#v1", "/p", odd), { source: "git:github.com/acme/p#v1" });
  assert.deepEqual(JSON.parse(read(join(odd, ".."), "config.json")), { flowSources: { acme: "git:github.com/acme/p#v1" }, keep: true });
  assert.equal(existsSync(join(homedir(), ".pi-factory-test-never")), false);
});

test("flowOrigin: named, then the project's flow file, its plan's pack, its remembered choice, the default flow, the mode's flow", () => {
  const all = { named: "x@1.0.0", own: true, planned: "p@1.0.0", ask: true, standardChosen: true, defaultFlow: "d@1.0.0", mode: "new" as const };
  assert.deepEqual(flowOrigin(all), { from: "named", ref: "x@1.0.0" });
  assert.deepEqual(flowOrigin({ ...all, named: undefined }), { from: "project" });
  assert.deepEqual(flowOrigin({ ...all, named: undefined, own: false }), { from: "plan", ref: "p@1.0.0" });
  assert.deepEqual(flowOrigin({ ...all, named: undefined, own: false, planned: undefined }), { from: "ask" });
  assert.deepEqual(flowOrigin({ ...all, named: undefined, own: false, planned: undefined, ask: false }), { from: "standard", ref: "standard@1.0.0" });
  assert.deepEqual(flowOrigin({ own: false, ask: false, standardChosen: false, defaultFlow: "d@1.0.0", mode: "change" }), { from: "default", ref: "d@1.0.0" });
  assert.deepEqual(flowOrigin({ own: false, ask: false, standardChosen: false, defaultFlow: "standard@1.0.0", mode: "new" }), { from: "mode", ref: "standard@1.0.0" }, "a default that is the mode's own flow changes nothing");
  assert.deepEqual(flowOrigin({ own: false, ask: false, standardChosen: false, mode: "change" }), { from: "mode", ref: "standard-change@1.0.0" });
});

test("knownSources: the project's sources win over its plan's, and both over the person's", () => {
  assert.deepEqual(knownSources({ a: "user", b: "user", c: "user" }, { b: "plan", c: "plan" }, { c: "own" }), { a: "user", b: "plan", c: "own" });
  assert.deepEqual(knownSources(), {});
});

test("userOffers: the flows the settings name a source for, with the version the tag names", () => {
  assert.deepEqual(userOffers({ flowSources: { acme: "git:github.com/acme/p#acme-v1.2.0", old: "git:github.com/acme/p#main", pin: "git:github.com/acme/p#stable" }, defaultFlow: "pin@2.0.0" }), [
    { id: "acme", source: "git:github.com/acme/p#acme-v1.2.0", version: "1.2.0" },
    { id: "old", source: "git:github.com/acme/p#main", version: null },
    { id: "pin", source: "git:github.com/acme/p#stable", version: "2.0.0" },
  ]);
  assert.deepEqual(userOffers({ flowSources: {} }), []);
});

test("sourcesText: the project's sources, the person's, the default, and which one wins", () => {
  const file = "/home/you/.pi-factory/config.json";
  assert.equal(sourcesText({}, { file, exists: false, flowSources: {}, faults: [] }), [
    "This project (factory/flow.json): none",
    `Your settings (${file}, not written yet): none`,
    "Default flow: none (a project starts on the flow pi-factory ships)",
    "Add a source: /factory flow add <id> git:<repo>#<tag>. Set the default: /factory flow default <id@version> (or none).",
  ].join("\n"));
  assert.equal(sourcesText({ acme: "git:/srv/packs#acme-v1.1.0" }, { file, exists: true, flowSources: { acme: "git:github.com/acme/p#acme-v1.0.0", other: "git:github.com/acme/p#main" }, defaultFlow: "acme@1.0.0", faults: ["x is wrong"] }), [
    "This project (factory/flow.json):",
    "  acme: git:/srv/packs#acme-v1.1.0 (version 1.1.0)",
    `Your settings (${file}):`,
    "  acme: git:github.com/acme/p#acme-v1.0.0 (version 1.0.0) — this project names its own source for it, which wins",
    "  other: git:github.com/acme/p#main",
    "Default flow: acme@1.0.0",
    "FAULT: x is wrong",
    "Add a source: /factory flow add <id> git:<repo>#<tag>. Set the default: /factory flow default <id@version> (or none).",
  ].join("\n"));
  assert.doesNotMatch(sourcesText({ acme: "git:/s#v1.0.0" }, { file, exists: true, flowSources: { acme: "git:/s#v1.0.0" }, faults: [] }), /which wins/);
});
