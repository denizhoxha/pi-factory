// Distributing an adapted pack (#110): adapt runs once, the pack is published to a packs repository, and every other
// project installs it: through the person's settings (~/.pi-factory/config.json, here a temp folder) or its own
// factory/flow.json. Real git against local bare repositories; no network, and never the real ~/.pi-factory.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import "./setup.ts";
import { project, read, write } from "../helpers.ts";
import { events, loadHarness, openWindow, useFakeWorker } from "./fake-pi.ts";
import { draftDir } from "../../src/adapt/adapt.ts";
import { PROJECT_FLOW, RESOLVED } from "../../src/flow/flow.ts";
import { installedPack } from "../../src/flow/packs.ts";
import { MAPPING_OK, packFiles, under } from "../fixtures/adapt/sample.ts";

// The commits and tags publishing makes need a name, and must not ask for a signature.
Object.assign(process.env, { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t",
  GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "commit.gpgsign", GIT_CONFIG_VALUE_0: "false", GIT_CONFIG_KEY_1: "tag.gpgsign", GIT_CONFIG_VALUE_1: "false" });
const git = (dir: string, ...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const json = (dir: string, f: string) => JSON.parse(readFileSync(join(dir, f), "utf8"));
const lastNote = (f: any) => f.notes.at(-1)!.text;
const notes = (f: any) => f.notes.map((n: any) => n.text).join("\n");
/** A fresh settings folder for this test; returns its config file. */
const home = (config?: unknown) => { const dir = project(config === undefined ? {} : { "config.json": JSON.stringify(config) }); process.env.PI_FACTORY_HOME = dir; return join(dir, "config.json"); };
const bare = () => { const dir = project(); git(dir, "init", "-q", "--bare", "-b", "main"); return dir; };
/** The pack acme at a version, as files of a folder. */
const acme = (version: string, ext = "standard@1.0.0") => packFiles("acme", ext, { pack: { version }, flow: { version } });
/** A packs repository that holds acme at these versions, each tagged acme-v<version>. */
function packsRepo(versions: string[], ext?: string): string {
  const dir = project();
  git(dir, "init", "-q", "-b", "main");
  for (const v of versions) { write(dir, under("acme", acme(v, ext))); git(dir, "add", "-A"); git(dir, "commit", "-q", "-m", `acme ${v}`); git(dir, "tag", `acme-v${v}`); }
  return dir;
}

test("J: adapt once, publish, and another folder installs it through the person's settings; adapting again writes 1.1.0", async () => {
  const cfg = home(); const packs = bare();
  const company = project({ "how.md": "We plan, build, review and ship. ".repeat(10) });
  useFakeWorker([
    { match: "^You are mapping", text: MAPPING_OK },
    { match: "^You are writing the flow pack `acme` version 1\\.1\\.0", write: under(draftDir("acme"), { ...acme("1.1.0"), "stages/acme-interview.md": "Ask like Acme does in 1.1.\n" }), text: "DONE" },
    { match: "^You are writing the flow pack", write: under(draftDir("acme"), acme("1.0.0")), text: "DONE" },
  ], company);
  const f = await loadHarness(); const c = f.ctx(company); const person = f.ctx(company, { hasUI: true });

  // Nothing to publish before a pack is pinned.
  await f.factory("adapt publish", c);
  assert.match(lastNote(f), /^factory: use \/factory adapt publish <git repository or folder> \[--push\] \[--pack <id>\]/);
  await f.factory(`adapt publish ${packs}`, c);
  assert.equal(lastNote(f), "factory: no adapted pack is pinned in tools/flow/ yet. Approve one first: /factory adapt approve");

  await f.factory("adapt acme how.md", c);
  await f.factory("adapt approve", person);
  assert.match(lastNote(f), /^factory: acme@1\.0\.0 is pinned in tools\/flow\/acme\/\. .* For your other projects, publish it once: \/factory adapt publish <git repository or folder>\nRead:\n- how\.md: file, 330 bytes$/);

  // Without --push a repository is only rehearsed: what would happen is shown, and nothing reaches it.
  await f.factory(`adapt publish ${packs}`, c);
  assert.match(f.notes.at(-2)!.text, new RegExp(`^Publish acme 1\\.0\\.0 to ${packs}:\\n  1\\. clone file://.* into a scratch folder\\n  2\\. copy tools/flow/acme/ into its folder acme/ \\(8 files: acme/MAPPING\\.md, .*\\)\\n  3\\. commit "acme 1\\.0\\.0" and tag it acme-v1\\.0\\.0\\n  4\\. push nothing and delete the scratch folder: this is a rehearsal\\.`));
  assert.match(lastNote(f), /^factory: rehearsed, nothing was pushed\./);
  assert.equal(git(packs, "tag", "--list"), "");
  // Pushing needs a person at the keyboard, who can still say no.
  await f.factory(`adapt publish ${packs} --push`, c);
  assert.match(lastNote(f), /4\. push that commit and the tag acme-v1\.0\.0 to file:\/\/.*\nfactory: nothing was done\. This writes outside the project, so a person starts it at the keyboard/);
  await f.factory(`adapt publish ${packs} --push`, f.ctx(company, { hasUI: true, ui: { ...c.ui, confirm: async () => false } }));
  assert.equal(lastNote(f), "factory: not published");
  assert.equal(git(packs, "tag", "--list"), "");
  assert.equal(existsSync(cfg), false);

  // Yes: committed, tagged, pushed; the lines the other projects need; and the offer to add it to the person's settings.
  const asked: string[] = [];
  await f.factory(`adapt publish --push ${packs}`, f.ctx(company, { hasUI: true, ui: { ...c.ui, confirm: async (q: string, detail: string) => { asked.push(`${q}\n${detail}`); return true; } } }));
  assert.equal(git(packs, "tag", "--list"), "acme-v1.0.0");
  assert.equal(git(packs, "log", "-1", "--format=%s", "main"), "acme 1.0.0");
  assert.match(asked[0], /^Publish acme 1\.0\.0 and push it\?\nPublish acme 1\.0\.0 to /);
  assert.equal(asked[1], `Add acme to your settings?\n${cfg} gets "acme": "git:${packs}#acme-v1.0.0", so /factory new --flow acme@1.0.0 <idea> works in every folder on this machine.`);
  assert.match(f.notes.at(-2)!.text, new RegExp(`^factory: acme 1\\.0\\.0 is committed in .* and tagged acme-v1\\.0\\.0\\. Both were pushed\\.\\nOther projects get it with:\\n.*"flowSources": \\{ "acme": "git:${packs}#acme-v1\\.0\\.0" \\} \\}\\n.*/factory flow add acme git:${packs}#acme-v1\\.0\\.0 `));
  assert.equal(lastNote(f), `factory: ${cfg} now names acme: git:${packs}#acme-v1.0.0`);
  assert.deepEqual(json(join(cfg, ".."), "config.json"), { flowSources: { acme: `git:${packs}#acme-v1.0.0` } });
  assert.deepEqual(events(company, "pack-published").map((e) => [e.pack, e.tag, e.pushed]), [["acme@1.0.0", "acme-v1.0.0", true]]);
  // The same version is never published twice.
  await f.factory(`adapt publish ${packs} --push`, person);
  assert.match(lastNote(f), /^factory: not published:\n- the tag acme-v1\.0\.0 exists in /);

  // Another folder, with nothing in it: the flow is named, the settings know where it comes from, and it is pinned there.
  const other = project(); const g = await loadHarness();
  await g.factory("new --flow acme@1.0.0 a shop", g.ctx(other));
  assert.deepEqual(json(other, RESOLVED).chain, ["acme@1.0.0", "standard@1.0.0"]);
  assert.deepEqual([installedPack(other, "acme")!.origin.source, installedPack(other, "acme")!.origin.from], ["git", `git:${packs}#acme-v1.0.0`]);
  assert.equal(read(other, "tools/flow/acme/MAPPING.md"), read(company, "tools/flow/acme/MAPPING.md"), "the mapping travels with the pack");
  assert.match(g.sent.at(-1)!.text, /Ask like Acme does\./);
  assert.deepEqual(json(other, PROJECT_FLOW), { extends: "acme@1.0.0" }, "remembered for the project");

  // Adapting the same id again does not write over 1.0.0: it prepares 1.1.0 and keeps the pinned copy until approval.
  await f.factory("adapt acme --version 1.0.0 how.md", c);
  assert.equal(lastNote(f), "factory: version 1.0.0 of this pack exists already, so 1.0.0 cannot be written again. Leave --version out for 1.1.0, or name a higher one");
  await f.factory("adapt acme how.md", c);
  assert.equal(f.notes.at(-2)!.text, "factory: acme 1.0.0 exists already (pinned in tools/flow/acme/), so this run writes version 1.1.0. tools/flow/acme/ stays as it is until you approve the new version");
  assert.match(lastNote(f), /^factory: the pack acme@1\.1\.0 passed the engine's checks and its self-test\.[^]*approve it with \/factory adapt approve\. Until then tools\/flow\/acme\/ stays at 1\.0\.0$/);
  assert.equal(installedPack(company, "acme")!.m.version, "1.0.0");
  await f.factory("adapt approve", person);
  assert.match(lastNote(f), /^factory: acme@1\.1\.0 is pinned in tools\/flow\/acme\//);
  assert.equal(installedPack(company, "acme")!.m.version, "1.1.0");
  assert.deepEqual([json(company, "tools/flow/acme/.origin.json").version, json(company, "tools/flow/acme/.origin.json").replaces], ["1.1.0", "1.0.0"]);
  assert.deepEqual(events(company, "adapt-pinned").map((e) => e.pack), ["acme@1.0.0", "acme@1.1.0"]);
  await f.factory(`adapt publish ${packs} --push`, person);
  assert.deepEqual(git(packs, "tag", "--list").split("\n"), ["acme-v1.0.0", "acme-v1.1.0"]);
  assert.deepEqual(json(join(cfg, ".."), "config.json"), { flowSources: { acme: `git:${packs}#acme-v1.1.0` } });

  // The other folder still plans with its pinned 1.0.0, and is told in one line that 1.1.0 exists and how to move.
  const h = await loadHarness();
  await h.factory("new --product a second shop", h.ctx(other));
  assert.ok(h.notes.some((n) => n.text === `factory: acme 1.1.0 is available: git:${packs}#acme-v1.1.0. This project plans with 1.0.0. To move, name it once: /factory new --flow acme@1.1.0 <idea>; tools/flow/acme/ is then replaced and you approve again`), notes(h));
  assert.equal(installedPack(other, "acme")!.m.version, "1.0.0", "the pinned copy is what the project reads");
  assert.equal(events(other, "pack-installed").length, 1, "fetched once");
  // Moving is one command.
  const k = await loadHarness();
  await k.factory("new --product --flow acme@1.1.0 a second shop", k.ctx(other));
  assert.equal(installedPack(other, "acme")!.m.version, "1.1.0");
  assert.match(k.sent.at(-1)!.text, /Ask like Acme does in 1\.1\./);
  assert.equal(k.notes.some((n) => /is available/.test(n.text)), false);
});

test("publish into a folder commits and tags there after a yes; an id that is only known from a source gets its next version", async () => {
  const cfg = home(); const packs = packsRepo(["1.0.0"]);
  const dir = project({ ...under("tools/flow/acme", { ...acme("1.2.0"), ".origin.json": '{ "source": "adapted" }' }), ...under("tools/flow/other", { ...packFiles("other"), ".origin.json": '{ "source": "adapted" }' }), "how.md": "We plan, build, review and ship. ".repeat(10) });
  useFakeWorker([{ match: "^You are mapping", text: "no mapping" }], dir);
  const f = await loadHarness(); const c = f.ctx(dir); const person = f.ctx(dir, { hasUI: true });
  await f.factory(`adapt publish ${packs}`, c);
  assert.equal(lastNote(f), `factory: this project holds 2 adapted packs (acme, other). Say which: /factory adapt publish ${packs} --pack <id>`);
  await f.factory(`adapt publish ${packs} --pack`, c);
  assert.match(lastNote(f), /^factory: use \/factory adapt publish/);
  await f.factory(`adapt publish ${join(dir, "nowhere")} --pack acme`, c);
  assert.match(lastNote(f), /is not a git repository\. Make one first/);
  // A commit in a folder is a write outside the project: a person says yes.
  await f.factory(`adapt publish ${packs} --pack acme`, c);
  assert.match(lastNote(f), /4\. push nothing: the commit and the tag stay in that folder[^]*\nfactory: nothing was done\./);
  await f.factory(`adapt publish ${packs} --pack acme`, person);
  assert.deepEqual(git(packs, "tag", "--list").split("\n"), ["acme-v1.0.0", "acme-v1.2.0"]);
  assert.match(f.notes.at(-2)!.text, new RegExp(`Nothing was pushed\\. Push it yourself: git -C ${packs} push origin main acme-v1\\.2\\.0\\n`));
  assert.deepEqual(json(join(cfg, ".."), "config.json"), { flowSources: { acme: `git:${packs}#acme-v1.2.0` } }, "the folder is the source: there is no remote");
  // Offered once: the settings already name this source.
  const asked: string[] = [];
  write(dir, under("tools/flow/acme", acme("1.3.0")));
  await f.factory(`adapt publish ${packs} --pack acme`, f.ctx(dir, { hasUI: true, ui: { ...c.ui, confirm: async (q: string) => { asked.push(q); return !/settings/.test(q); } } }));
  assert.deepEqual(asked, ["Publish acme 1.3.0?", "Add acme to your settings?"]);
  assert.equal(json(join(cfg, ".."), "config.json").flowSources.acme, `git:${packs}#acme-v1.2.0`, "the person said no");

  // A folder that does not hold the pack, but whose settings know it is published: adapt says so and writes the next version.
  const fresh = project({ "how.md": "We plan, build, review and ship. ".repeat(10) });
  useFakeWorker([{ match: "^You are mapping", text: "no mapping" }], fresh);
  const g = await loadHarness();
  await g.factory("adapt acme how.md", g.ctx(fresh));
  assert.equal(g.notes.at(-2)!.text, `factory: acme 1.2.0 exists already (published: git:${packs}#acme-v1.2.0), so this run writes version 1.3.0. To use 1.2.0 here, install it instead: /factory new --flow acme@1.2.0 <idea>`);
  assert.equal(json(fresh, "factory/adapt/state.json").version, "1.3.0");
  // The project's own source wins over the person's, also here; a pinned copy older than the source is said as published.
  write(fresh, { [PROJECT_FLOW]: JSON.stringify({ extends: "acme@2.0.0", flowSources: { acme: `git:${packs}#acme-v2.0.0` } }), ...under("tools/flow/acme", acme("1.0.0")) });
  await g.factory("adapt acme how.md", g.ctx(fresh));
  assert.match(g.notes.at(-2)!.text, /^factory: acme 2\.0\.0 exists already \(published: git:.*#acme-v2\.0\.0\), so this run writes version 2\.1\.0\. tools\/flow\/acme\/ stays as it is/);
});

test("/factory flow sources, add and default: the harness writes the person's settings, and only for a person at the keyboard", async () => {
  const cfg = home(); const dir = project({ [PROJECT_FLOW]: JSON.stringify({ extends: "standard@1.0.0", flowSources: { acme: "git:/srv/packs#acme-v1.1.0" } }) });
  const f = await loadHarness(); const c = f.ctx(dir); const person = f.ctx(dir, { hasUI: true });
  await f.factory("flow sources", c);
  assert.equal(lastNote(f), [
    "This project (factory/flow.json):", "  acme: git:/srv/packs#acme-v1.1.0 (version 1.1.0)",
    `Your settings (${cfg}, not written yet): none`, "Default flow: none (a project starts on the flow pi-factory ships)",
    "Add a source: /factory flow add <id> git:<repo>#<tag>. Set the default: /factory flow default <id@version> (or none).",
  ].join("\n"));
  // Not from a session without a person.
  await f.factory("flow add acme git:github.com/acme/factory-packs#acme-v1.0.0", c);
  assert.equal(lastNote(f), `factory: ${cfg} is changed by a person at the keyboard (interactive pi)`);
  await f.factory("flow default acme@1.0.0", c);
  assert.match(lastNote(f), /is changed by a person at the keyboard/);
  assert.equal(existsSync(cfg), false);

  await f.factory("flow add acme", person);
  assert.match(lastNote(f), /^factory: use \/factory flow add <id> git:<repo>#<tag>/);
  await f.factory("flow add acme github.com/acme/factory-packs", person);
  assert.match(lastNote(f), /^factory: not added: acme must be git:<repo>#<tag>/);
  await f.factory("flow add acme git:github.com/acme/factory-packs#acme-v1.0.0", person);
  assert.equal(lastNote(f), `factory: ${cfg} now names acme: git:github.com/acme/factory-packs#acme-v1.0.0. In any folder: /factory new --flow acme@1.0.0 <idea>. To start every new project with it: /factory flow default acme@1.0.0`);
  await f.factory("flow add acme git:github.com/acme/factory-packs#main", person);
  assert.equal(lastNote(f), `factory: ${cfg} now names acme: git:github.com/acme/factory-packs#main (it replaces git:github.com/acme/factory-packs#acme-v1.0.0). In any folder: /factory new --flow acme@<version> <idea>`);
  await f.factory("flow default", person);
  assert.match(lastNote(f), /^factory: use \/factory flow default <id@version>, or \/factory flow default none$/);
  await f.factory("flow default acme", person);
  assert.match(lastNote(f), /^factory: not changed: "acme" is not a flow reference/);
  await f.factory("flow default acme@1.0.0", person);
  assert.equal(lastNote(f), `factory: new projects now start with acme@1.0.0 (${cfg}), unless the project or you name another flow`);
  assert.deepEqual(json(join(cfg, ".."), "config.json"), { flowSources: { acme: "git:github.com/acme/factory-packs#main" }, defaultFlow: "acme@1.0.0" });
  await f.factory("flow sources", c);
  assert.match(lastNote(f), /\n  acme: git:github\.com\/acme\/factory-packs#main — this project names its own source for it, which wins\nDefault flow: acme@1\.0\.0\n/);
  await f.factory("flow default none", person);
  assert.equal(lastNote(f), `factory: no default flow any more (${cfg}). A project starts on the flow pi-factory ships`);
  // The model cannot change the file: not with a write tool, not from the shell. Reading it is fine.
  const call = async (toolName: string, input: any) => (await f.emit("tool_call", { toolName, input }, c))[0];
  assert.match((await call("write", { path: cfg })).reason, /holds the human's settings for every project\. You cannot change it/);
  assert.match((await call("bash", { command: `echo '{}' > ${cfg}` })).reason, /holds the human's settings/);
  assert.match((await call("bash", { command: "echo '{}' > ~/.pi-factory/config.json" })).reason, /holds the human's settings/);
  assert.equal(await call("bash", { command: `cat ${cfg}` }), undefined);
  assert.equal(await call("write", { path: "notes.txt" }), undefined);
  // A file with a fault is shown as one, and /factory flow alone is still the plan's flow.
  writeFileSync(cfg, "{ nope");
  await f.factory("flow sources", f.ctx(project({ [PROJECT_FLOW]: "{ nope" })));
  assert.equal(f.notes.at(-1)!.level, "warning");
  assert.match(lastNote(f), /^This project \(factory\/flow\.json\): none\n[^]*\nFAULT: .* is not valid JSON, so nothing in it is used/);
  await f.factory("flow", c);
  assert.equal(lastNote(f), "factory: no plan yet");
});

test("the default flow: a new product in an empty folder starts with it; a change keeps the change flow and says why", async () => {
  const packs = packsRepo(["1.0.0"]);
  const cfg = home({ flowSources: { acme: `git:${packs}#acme-v1.0.0` }, defaultFlow: "acme@1.0.0", theme: "dark" });
  const dir = project(); const f = await loadHarness();
  await f.factory("new a shop", f.ctx(dir));
  assert.deepEqual(json(dir, RESOLVED).chain, ["acme@1.0.0", "standard@1.0.0"]);
  assert.equal(json(dir, "factory/planning.json").flow, "acme@1.0.0");
  assert.match(f.notes[0].text, new RegExp(`^factory: your settings have a fault; what can be read is used:\\n- ${cfg} has the key "theme"`));
  assert.ok(f.notes.some((n) => n.text === `factory: planning with your default flow acme@1.0.0 (${cfg})`), notes(f));
  assert.deepEqual(json(dir, PROJECT_FLOW), { extends: "acme@1.0.0" }, "the project remembers what it started with, so a later default does not move it");
  assert.deepEqual(events(dir, "pack-installed").map((e) => e.packs), [["acme"]]);

  // Named on the command, the standard flow wins over the default.
  const named = project(); const g = await loadHarness();
  await g.factory("new --flow standard@1.0.0 a shop", g.ctx(named));
  assert.deepEqual(json(named, RESOLVED).chain, ["standard@1.0.0"]);
  assert.equal(existsSync(join(named, "tools/flow")), false);
  // The project's own flow file wins too.
  const own = project({ [PROJECT_FLOW]: JSON.stringify({ extends: "standard@1.0.0", title: "Ours" }) }); const h = await loadHarness();
  await h.factory("new a shop", h.ctx(own));
  assert.deepEqual(json(own, RESOLVED).chain, ["project@1.0.0", "standard@1.0.0"]);
  // And the project's remembered choice of the standard flow.
  const std = project({ "factory/settings.json": '{ "flow": "standard" }' }); const i = await loadHarness();
  await i.factory("new a shop", i.ctx(std));
  assert.deepEqual(json(std, RESOLVED).chain, ["standard@1.0.0"]);

  // A change to an existing project: acme is built on standard, so the change flow is used, and the person is told.
  const repo = project({ "package.json": '{ "name": "x", "scripts": { "test": "node --test" } }\n', "src/a.mjs": "export const a = 1;\n" });
  git(repo, "init", "-q", "-b", "main"); git(repo, "add", "-A"); git(repo, "commit", "-q", "-m", "start");
  const j = await loadHarness();
  await j.factory("new --full add b", j.ctx(repo));
  assert.ok(j.notes.some((n) => n.text === "factory: your default flow acme@1.0.0 is not used here: it is built on standard, and a change to an existing project needs a flow built on standard-change. Planning with standard-change@1.0.0. To choose another, name it with --flow"), notes(j));
  assert.deepEqual(json(repo, RESOLVED).chain, ["standard-change@1.0.0"]);
  assert.equal(existsSync(join(repo, "tools/flow")), false, "nothing of the default flow was copied in");
  assert.equal(existsSync(join(repo, PROJECT_FLOW)), false);
});

test("a default flow that cannot be fetched starts nothing and says how to go on; a missing source is still a plain fault", async () => {
  const cfg = home({ flowSources: { acme: `git:${join(project(), "gone")}#acme-v1.0.0` }, defaultFlow: "acme@1.0.0" });
  const dir = project(); const f = await loadHarness();
  await f.factory("new a shop", f.ctx(dir));
  assert.match(lastNote(f), new RegExp(`^factory: cannot get your default flow acme@1\\.0\\.0 \\(${cfg}\\):\\n- cannot fetch acme from git:.*\\nTo go on without it, name a flow: /factory new --flow standard@1\\.0\\.0 a shop; or take the default away: /factory flow default none$`));
  assert.equal(f.notes.at(-1)!.level, "error");
  assert.equal(existsSync(join(dir, "factory/planning.json")), false);
  assert.equal(events(dir, "pack-refused").length, 1);
  // Without a source anywhere, a named flow is refused as before.
  home();
  await f.factory("new --flow acme@1.0.0 a shop", f.ctx(dir));
  assert.match(lastNote(f), /^factory: cannot get the packs of acme@1\.0\.0:\n- flow "acme" does not exist/);
});

test("#115 the window publishes in the terminal's steps: the same list first, a rehearsal that pushes nothing, then the push", async () => {
  home(); const packs = bare();
  const dir = project(under("tools/flow/acme", { ...acme("1.0.0"), ".origin.json": '{ "source": "adapted" }' }));
  const f = await loadHarness(); const win = await openWindow(f, dir);
  try {
    const answer = async (m: Record<string, unknown>) => { await win.msg({ type: "adapt-publish", ...m }); return win.pushed().at(-1).adaptPublish; };
    // "Publish…": the list the terminal shows without --push, word for word, and nothing is done.
    const asked = await answer({ target: packs, go: false });
    await f.factory(`adapt publish ${packs}`, f.ctx(dir));
    const terminal = f.notes.at(-2)!.text;
    assert.match(terminal, /4\. push nothing and delete the scratch folder: this is a rehearsal\. Run it again with --push to publish$/);
    assert.deepEqual(asked, { target: packs, kind: "remote", tag: "acme-v1.0.0", pack: "acme 1.0.0", ok: true, text: terminal });
    assert.equal(events(dir, "pack-publish-rehearsed").length, 1, "only the terminal's command rehearsed; the window's question did nothing");

    // Rehearse: cloned, committed and tagged in a scratch folder. Nothing reaches the repository, and the Push button stays.
    const tried = await answer({ target: packs, go: true, push: false });
    assert.deepEqual([tried.ok, tried.rehearsed, tried.done, tried.kind, tried.tag, tried.pack], [true, true, undefined, "remote", "acme-v1.0.0", "acme 1.0.0"]);
    assert.match(tried.text, new RegExp(`^rehearsed, nothing was pushed\\. acme 1\\.0\\.0 can be committed and tagged acme-v1\\.0\\.0 in ${packs}\\. Publish it with the Push button below\\.\\nAfter that, other projects get it with:\\n`));
    assert.equal(git(packs, "tag", "--list"), "");
    assert.equal(events(dir, "pack-publish-rehearsed").length, 2);

    // Push: now it is there, and the answer is final.
    const pushed = await answer({ target: packs, go: true, push: true });
    assert.deepEqual([pushed.ok, pushed.done, pushed.rehearsed], [true, true, undefined]);
    assert.match(pushed.text, /^acme 1\.0\.0 is committed in .* and tagged acme-v1\.0\.0\. Both were pushed\./);
    assert.equal(git(packs, "tag", "--list"), "acme-v1.0.0");
    assert.deepEqual(events(dir, "pack-published").map((e) => [e.pack, e.pushed]), [["acme@1.0.0", true]]);
    // A rehearsal that fails says why and offers no push: this version is published already.
    const again = await answer({ target: packs, go: true, push: false });
    assert.deepEqual([again.ok, again.done, again.rehearsed], [false, true, undefined]);
    assert.match(again.text, /^not published:\n- the tag acme-v1\.0\.0 exists in /);

    // A folder: the list says the commit stays there. What cannot be published is said at the first click.
    const folder = packsRepo(["0.9.0"]);
    const there = await answer({ target: folder, go: false });
    assert.deepEqual([there.kind, there.ok], ["folder", true]); assert.match(there.text, /4\. push nothing: the commit and the tag stay in that folder/);
    assert.deepEqual(await answer({ target: "", go: false }), { target: "", ok: false, text: "use /factory adapt publish <git repository or folder> [--push] [--pack <id>], for example /factory adapt publish github.com/acme/factory-packs --push" });
    // A pack an older pi-factory pinned, with a key the engine no longer reads: the refusal names the way out.
    write(dir, { "tools/flow/acme/flow.json": JSON.stringify({ ...JSON.parse(read(dir, "tools/flow/acme/flow.json")), approvers: ["qa"] }) });
    const old = await answer({ target: packs, go: false });
    assert.equal(old.ok, false);
    assert.match(old.text, /^tools\/flow\/acme\/ cannot be published:\n- acme: flow\.json: the flow has the key "approvers", which the engine does not know[^]*\nThis pack was pinned by an older pi-factory\.[^]*The way out is the next version: run \/factory adapt acme <links…> again \(it writes the version after 1\.0\.0 without those keys\), approve it with \/factory adapt approve, then publish that version\.$/);
  } finally { win.close(); }
});

test("#115 MAPPING.md changed by hand at the approval stop: /factory adapt next writes the pack again, and approve waits for that", async () => {
  home();
  const dir = project({ "how.md": "We plan, build, review and ship. ".repeat(10) });
  const w = useFakeWorker([{ match: "^You are mapping", text: MAPPING_OK }, { match: "^You are writing the flow pack", write: under(draftDir("acme"), packFiles("acme")), text: "DONE" }], dir);
  const f = await loadHarness(); const person = f.ctx(dir, { hasUI: true });
  await f.factory("adapt acme how.md", person);
  assert.match(lastNote(f), /approve it with \/factory adapt approve$/);
  await f.factory("adapt next", person);
  assert.equal(lastNote(f), "factory: the pack is ready: approve it with /factory adapt approve");
  write(dir, { "factory/adapt/MAPPING.md": read(dir, "factory/adapt/MAPPING.md").replace("## Not covered\n", "## Not covered\n- The retrospective — people talk, outside pi-factory\n") });
  await f.factory("adapt approve", person);
  assert.equal(lastNote(f), "factory: factory/adapt/MAPPING.md changed after the pack was written from it: run /factory adapt next, which checks the mapping and writes the pack again");
  assert.equal(installedPack(dir, "acme"), null);
  const before = w.log().length;
  await f.factory("adapt next", person);
  assert.match(lastNote(f), /^factory: the pack acme@1\.0\.0 passed the engine's checks and its self-test\./);
  assert.equal(w.log().length, before + 1, "the pack was written again from the changed mapping; the mapping itself was not written by a model");
  assert.deepEqual(events(dir, "adapt-mapping-edited").map((e) => [e.by, e.in]), [["human", "file"]]);
  await f.factory("adapt approve", person);
  assert.match(read(dir, "tools/flow/acme/MAPPING.md"), /The retrospective — people talk/);
});
