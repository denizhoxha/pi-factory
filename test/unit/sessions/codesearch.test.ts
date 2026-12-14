// Code search (#168): Semble found, its models fetched once and pinned, the server checked. Nothing here starts Semble or
// touches the network: the runner is a table, and "fetching" writes a Hugging Face cache the way huggingface_hub lays it out.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DIR, LOCK, MODELS, SEMBLE_VERSION, SERVER, type Runner, findSemble, getsSearch, hashDir, lookFor, planningLine, prepare, readLock, searchLine, serverFor, snapshotOf, userServers } from "../../../src/sessions/codesearch.ts";

const temp = (p = "pf-cs-") => mkdtempSync(join(tmpdir(), p));

/** Lay out a model in a Hugging Face cache: refs/main names the commit, the snapshot links to a blob. */
function putModel(hf: string, name: string, commit: string, content = `weights of ${name}`) {
  const base = join(hf, "hub", `models--${name.replace("/", "--")}`);
  mkdirSync(join(base, "refs"), { recursive: true }); mkdirSync(join(base, "blobs"), { recursive: true }); mkdirSync(join(base, "snapshots", commit, "sub"), { recursive: true });
  writeFileSync(join(base, "refs", "main"), commit + "\n");
  writeFileSync(join(base, "blobs", "b1"), content); rmSync(join(base, "snapshots", commit, "model.safetensors"), { force: true }); symlinkSync(join(base, "blobs", "b1"), join(base, "snapshots", commit, "model.safetensors"));
  writeFileSync(join(base, "snapshots", commit, "sub", "config.json"), "{}");
}

type Call = { command: string; args: string[]; env: Record<string, string> };
/** A runner that answers by what is asked: `--version`, a search (which "downloads" the models), or the server itself. */
function runner(o: { semble?: number; uvx?: number; search?: number; serve?: number | null; commit?: string; serveOut?: string; noModels?: boolean; version?: string } = {}): Runner & { calls: Call[] } {
  const calls: Call[] = [];
  const r: any = async (command: string, args: string[], { env }: { env: Record<string, string> }) => {
    calls.push({ command, args, env });
    if (args.at(-1) === "--version") return command === "uvx" ? { code: o.uvx ?? 1, out: "uv 0.9.0" } : { code: o.semble ?? 0, out: `${o.version ?? "0.9.0"}\n` };
    if (args.includes("search")) {
      if (!o.noModels && (o.search ?? 0) === 0) for (const name of Object.values(MODELS)) putModel(env.HF_HOME, name, o.commit || "c0ffee");
      return { code: o.search ?? 0, out: o.search ? "Traceback\nRuntimeError: Could not download model" : "start.py:1" };
    }
    return { code: "serve" in o ? o.serve! : 0, out: o.serveOut ?? "" };
  };
  r.calls = calls; return r;
}
const base = (root: string, run: Runner, over: any = {}) => prepare(root, run, { plan: {}, projectServers: null, env: { PATH: "/bin" }, home: temp("pf-home-"), userEnv: {}, ...over });

describe("finding Semble", () => {
  test("an installed semble is used as it is; else uvx with the pinned version; else none", async () => {
    assert.deepEqual(await findSemble(runner(), {}), { command: "semble", args: [], fetchArgs: [], version: "0.9.0", via: "semble" });
    const uv = await findSemble(runner({ semble: 127, uvx: 0 }), {});
    assert.deepEqual(uv, { command: "uvx", args: ["--offline", "--from", `semble[mcp]==${SEMBLE_VERSION}`, "semble"], fetchArgs: ["--from", `semble[mcp]==${SEMBLE_VERSION}`, "semble"], version: SEMBLE_VERSION, via: "uvx" });
    assert.equal(await findSemble(runner({ semble: 127, uvx: 127 }), {}), null);
  });
  test("PI_FACTORY_SEMBLE names the program, or turns it off", async () => {
    const r = runner();
    assert.equal((await findSemble(r, { PI_FACTORY_SEMBLE: "/opt/semble" }))!.command, "/opt/semble");
    assert.equal(r.calls[0].command, "/opt/semble");
    assert.equal(await findSemble(runner({ semble: 1, uvx: 0 }), { PI_FACTORY_SEMBLE: "/opt/semble" }), null, "a named program that does not run is not replaced by uvx");
    assert.equal(await findSemble(runner(), { PI_FACTORY_SEMBLE: "off" }), null);
    assert.equal((await findSemble(async () => ({ code: 0, out: "" }), { PI_FACTORY_SEMBLE: "/opt/semble" }))!.version, "?");
  });
  test("an installed semble of another version is left alone: uvx runs the pinned one, and without uvx the reason names both versions", async () => {
    // Semble 0.5 keeps one model under another name: the factory would look for the pinned version's two and find none.
    const old = await lookFor(runner({ version: "semble 0.5.5", uvx: 0 }), {});
    assert.equal(old.installed, "0.5.5"); assert.equal(old.launch!.via, "uvx"); assert.equal(old.launch!.version, SEMBLE_VERSION);
    assert.deepEqual(await lookFor(runner({ version: "0.5.5", uvx: 127 }), {}), { launch: null, installed: "0.5.5" });
    assert.deepEqual(await lookFor(runner({ semble: 127, uvx: 127 }), {}), { launch: null });
    assert.equal((await lookFor(runner({ version: `semble ${SEMBLE_VERSION}` }), {})).launch!.via, "semble");
    // The program the user names is used whatever its version.
    assert.equal((await findSemble(runner({ version: "0.5.5" }), { PI_FACTORY_SEMBLE: "/opt/semble" }))!.version, "0.5.5");
    const root = temp();
    const r = await base(root, runner({ version: "0.5.5", uvx: 127 })); assert.equal(r.ok, false);
    assert.match((r as any).why, /^the installed Semble is 0\.5\.5 and the factory needs 0\.9\.0 \(another version keeps other models\), and uvx is not on the PATH/);
    const named = await base(root, runner({ version: "0.5.5", noModels: true }), { env: { PATH: "/bin", PI_FACTORY_SEMBLE: "/opt/semble" } });
    assert.equal((named as any).why, "Semble ran, but its models are not in factory/.semble/hf (it is Semble 0.5.5; the factory looks for the models of 0.9.0: minishlab/blink-code-16M-int8, minishlab/shimmer)");
    const same = await base(temp(), runner({ noModels: true })); assert.equal((same as any).why, "Semble ran, but its models are not in factory/.semble/hf");
  });
  test("the planning session's line names the tools and what to look for; without search there is none", async () => {
    assert.equal(planningLine(null), "");
    const r = await base(temp(), runner()); assert.equal(r.ok, true);
    const line = planningLine((r as any).ready);
    assert.match(line, /^\n\nCode search: you have the factory_semble MCP tools mcp__factory_semble__search /);
    assert.match(line, /call find_related on the place you want to change\. Code like it elsewhere \(a sibling class, a second copy, an override\) may need the same change: say for each such place whether it does\./);
    assert.match(line, /names the semble MCP server \(mcp__semble__search\), these are the tools it means here\.$/);
  });
});

describe("the Hugging Face cache", () => {
  test("a snapshot is found by refs/main, and hashed by content through the links", () => {
    const hf = temp(); putModel(hf, "org/m", "abc");
    const s = snapshotOf(hf, "org/m")!; assert.equal(s.commit, "abc"); assert.match(s.dir, /models--org--m\/snapshots\/abc$/);
    const h = hashDir(s.dir); assert.deepEqual(Object.keys(h), ["model.safetensors", "sub/config.json"]); assert.match(h["model.safetensors"], /^[0-9a-f]{64}$/);
    assert.equal(snapshotOf(hf, "org/none"), null);
    rmSync(s.dir, { recursive: true }); assert.equal(snapshotOf(hf, "org/m"), null, "a ref without its snapshot is no model");
  });
  test("user-level pi servers named semble or factory_semble are noticed; a missing or broken file has none", () => {
    const home = temp(); const none = { clash: false, own: false }; assert.deepEqual(userServers(home, {}), none);
    mkdirSync(join(home, ".pi", "agent"), { recursive: true }); writeFileSync(join(home, ".pi", "agent", "mcp.json"), "{");
    assert.deepEqual(userServers(home, {}), none);
    writeFileSync(join(home, ".pi", "agent", "mcp.json"), JSON.stringify({ mcpServers: { semble: { command: "uvx" } } }));
    assert.deepEqual(userServers(home, {}), { clash: false, own: true });
    writeFileSync(join(home, ".pi", "agent", "mcp.json"), JSON.stringify({ mcpServers: { factory_semble: { command: "x" } } }));
    assert.deepEqual(userServers(home, {}), { clash: true, own: false });
    // pi told another folder (PI_CODING_AGENT_DIR): that file counts, and ~/.pi/agent/mcp.json does not (#205)
    const agent = temp(); writeFileSync(join(agent, "mcp.json"), JSON.stringify({ mcpServers: { semble: { command: "uvx" } } }));
    assert.deepEqual(userServers(home, { PI_CODING_AGENT_DIR: agent }), { clash: false, own: true });
    assert.deepEqual(userServers(home, { PI_CODING_AGENT_DIR: temp() }), none);
    assert.equal(typeof userServers().clash, "boolean");
  });
});

describe("making code search ready for a run", () => {
  test("the first run fetches the models into the project, pins them, and checks the server offline", async () => {
    const root = temp(); const r = runner();
    const out = await base(root, r); assert.ok(out.ok);
    const { server, fetched, lock } = out.ready;
    assert.equal(fetched, true);
    assert.equal(lock.version, "0.9.0"); assert.equal(lock.via, "semble");
    assert.deepEqual(Object.values(lock.models).map((m) => `${m.name}@${m.commit}`), Object.values(MODELS).map((n) => `${n}@c0ffee`));
    assert.deepEqual(readLock(root), lock, "written to the lock");
    const search = r.calls.find((c) => c.args.includes("search"))!;
    assert.equal(search.env.HF_HOME, join(root, DIR, "hf"), "the models go into the project");
    assert.notEqual(search.env.SEMBLE_CACHE_LOCATION, join(root, DIR, "index"), "the throwaway folder's index is thrown away with it");
    assert.equal(search.env.PATH, "/bin");
    assert.equal(search.env.SEMBLE_GRAMMARS_CACHE_DIR, join(root, DIR, "grammars"), "the grammars are unpacked into the project, not ~/.cache");
    assert.equal(server.env.SEMBLE_GRAMMARS_CACHE_DIR, join(root, DIR, "grammars"));
    assert.equal(server.command, "semble"); assert.deepEqual(server.args, []); assert.equal(server.cwd, "."); assert.equal(server.exposure, "direct");
    assert.equal(server.env.HF_HUB_OFFLINE, "1"); assert.equal(server.env.SEMBLE_CACHE_LOCATION, join(root, DIR, "index"));
    assert.equal(server.env.SEMBLE_MODEL_NAME, join(root, DIR, "hf/hub/models--minishlab--blink-code-16M-int8/snapshots/c0ffee"));
    assert.ok(existsSync(server.env.SEMBLE_SPARSE_MODEL_NAME), "the sparse model is a local folder");
    const probe = r.calls.at(-1)!; assert.deepEqual([probe.command, probe.args], ["semble", []]); assert.equal(probe.env.HF_HUB_OFFLINE, "1");
    assert.equal(out.ready.warning, undefined);
  });
  test("a later run checks the pinned files and does not fetch; a changed file is fetched again", async () => {
    const root = temp(); await base(root, runner());
    const lockText = readFileSync(join(root, LOCK), "utf8");
    const r = runner(); const out = await base(root, r);
    assert.ok(out.ok && !out.ready.fetched); assert.equal(r.calls.some((c) => c.args.includes("search")), false);
    assert.equal(readFileSync(join(root, LOCK), "utf8"), lockText, "the lock is not rewritten");
    writeFileSync(join(snapshotOf(join(root, DIR, "hf"), MODELS.SEMBLE_MODEL_NAME)!.dir, "sub", "config.json"), "{\"x\":1}");
    const again = await base(root, runner()); assert.ok(again.ok && again.ready.fetched, "the same commit comes back and matches the lock");
  });
  test("a model that changed against the lock is not taken: code search is off and the lock stays", async () => {
    const root = temp(); await base(root, runner());
    rmSync(join(root, DIR, "hf"), { recursive: true });
    const out = await base(root, runner({ commit: "beef00" }));
    assert.ok(!out.ok); assert.match(out.why, /model changed against factory\/\.semble\/lock\.json: minishlab\/blink-code-16M-int8 \(c0ffee -> beef00\), minishlab\/shimmer \(c0ffee -> beef00\)\. Delete factory\/\.semble\/lock\.json to accept it/);
    assert.equal(Object.values(readLock(root)!.models)[0].commit, "c0ffee");
    const lock = readLock(root)!; delete (lock.models as any).SEMBLE_SPARSE_MODEL_NAME; writeFileSync(join(root, LOCK), JSON.stringify(lock));
    rmSync(join(root, DIR, "hf"), { recursive: true });
    const one = await base(root, runner({ commit: "c0ffee" })); assert.ok(!one.ok); assert.match(one.why, /minishlab\/shimmer \(none -> c0ffee\)/, "a model the lock lacks counts as changed");
  });
  test("uvx fetches with the network and serves offline, at the pinned version", async () => {
    const root = temp(); const r = runner({ semble: 127, uvx: 0 });
    const out = await base(root, r); assert.ok(out.ok);
    assert.deepEqual(r.calls.find((c) => c.args.includes("search"))!.args.slice(0, 3), ["--from", "semble[mcp]==0.9.0", "semble"]);
    assert.deepEqual(out.ready.server.args, ["--offline", "--from", "semble[mcp]==0.9.0", "semble"]);
    assert.equal(out.ready.lock.via, "uvx");
  });
  test("every way it can fail says why, and the plan or the project can take it over quietly", async () => {
    const root = temp();
    assert.deepEqual(await base(root, runner(), { plan: { codeSearch: false } }), { ok: false, why: 'the plan turns code search off ("codeSearch": false)', quiet: true });
    const own = await base(root, runner(), { projectServers: { semble: { command: "x" } } }); assert.ok(!own.ok && own.quiet); assert.match(own.why, /factory\/mcp.json defines its own "semble" server/);
    const named = await base(root, runner(), { projectServers: { factory_semble: { command: "x" } } }); assert.ok(!named.ok && named.quiet); assert.match(named.why, /its own "factory_semble" server/);
    const none = await base(root, runner({ semble: 127, uvx: 127 })); assert.ok(!none.ok && !none.quiet); assert.match(none.why, /Semble is not installed: neither semble nor uvx is on the PATH \(uv tool install 'semble\[mcp\]==0\.9\.0'\)/);
    const offline = await base(temp(), runner({ search: 1 })); assert.ok(!offline.ok); assert.match(offline.why, /could not fetch Semble's models \(the first run needs the network\): Traceback \| RuntimeError: Could not download model/);
    const empty = await base(temp(), runner({ noModels: true })); assert.ok(!empty.ok); assert.match(empty.why, /Semble ran, but its models are not in factory\/\.semble\/hf/);
    const noMcp = await base(temp(), runner({ serve: 1, serveOut: "MCP dependencies are not installed. Run: pip install 'semble[mcp]'\n" }));
    assert.ok(!noMcp.ok); assert.equal(noMcp.why, "the Semble MCP server did not start: MCP dependencies are not installed. Run: pip install 'semble[mcp]'");
    const killed = await base(temp(), runner({ serve: null, serveOut: "" })); assert.ok(!killed.ok); assert.equal(killed.why, "the Semble MCP server did not start: exit null");
  });
  test("a user's own semble server no longer replaces the factory's (#174): it is named; one by the factory's name is warned about", async () => {
    const home = temp(); mkdirSync(join(home, ".pi", "agent"), { recursive: true });
    writeFileSync(join(home, ".pi", "agent", "mcp.json"), JSON.stringify({ mcpServers: { semble: { command: "uvx" } } }));
    const own = await base(temp(), runner(), { home }); assert.ok(own.ok);
    assert.equal(own.ready.warning, '~/.pi/agent/mcp.json defines a "semble" server; it also starts in the factory\'s sessions, with its tools switched off (they get "factory_semble")');
    writeFileSync(join(home, ".pi", "agent", "mcp.json"), JSON.stringify({ mcpServers: { factory_semble: { command: "x" } } }));
    const clash = await base(temp(), runner(), { home }); assert.ok(clash.ok);
    assert.equal(clash.ready.warning, '~/.pi/agent/mcp.json defines a "factory_semble" server; pi lets it replace the factory\'s in every session');
    assert.equal((await base(temp(), runner(), { home: temp() })).ok && (await base(temp(), runner(), { home: temp() }) as any).ready.warning, undefined);
    // #205: the warning is about the file pi reads, and names it
    const agent = temp(); writeFileSync(join(agent, "mcp.json"), JSON.stringify({ mcpServers: { semble: { command: "uvx" } } }));
    const told = await base(temp(), runner(), { home, userEnv: { PI_CODING_AGENT_DIR: agent } }); assert.ok(told.ok);
    assert.equal(told.ready.warning, `${join(agent, "mcp.json")} defines a "semble" server; it also starts in the factory's sessions, with its tools switched off (they get "factory_semble")`);
    const quiet = await base(temp(), runner(), { home, userEnv: { PI_CODING_AGENT_DIR: temp() } }); assert.ok(quiet.ok);
    assert.equal(quiet.ready.warning, undefined, "the clash in ~/.pi/agent is not in the folder pi was told");
  });
});

describe("who gets it, and what they are told", () => {
  test("workers and fixers get the server and a line in their task; others, and a run without it, do not", async () => {
    const out = await base(temp(), runner()); assert.ok(out.ok); const ready = out.ready;
    assert.equal(getsSearch(ready, "worker"), true); assert.equal(getsSearch(ready, "fixer"), true);
    assert.equal(getsSearch(ready, "reviewer"), false); assert.equal(getsSearch(null, "worker"), false);
    assert.match(searchLine(ready, "worker"), /^\nCode search: the factory_semble MCP tools mcp__factory_semble__search .* mcp__factory_semble__find_related .* Pass repo: "\."\. .* Where AGENTS\.md or another file names the semble MCP server \(mcp__semble__search, mcp__semble__find_related\), it means these tools here\.$/);
    assert.equal(searchLine(ready, "checker"), ""); assert.equal(searchLine(null, "fixer"), "");
    assert.equal(SERVER, "factory_semble");
    assert.deepEqual(Object.keys(serverFor("/p", ready.launch, ready.lock).env).sort(), ["HF_HOME", "HF_HUB_OFFLINE", "SEMBLE_CACHE_LOCATION", "SEMBLE_GRAMMARS_CACHE_DIR", "SEMBLE_MODEL_NAME", "SEMBLE_SPARSE_MODEL_NAME"]);
  });
  test("a broken lock reads as none", () => {
    const root = temp(); mkdirSync(join(root, DIR), { recursive: true }); writeFileSync(join(root, LOCK), "{");
    assert.equal(readLock(root), null);
  });
});
