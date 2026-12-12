// Downloads: the plan declares a file from outside, the harness fetches it. Nothing here touches the network: `fetch` is a table.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join } from "node:path";
import { CONTRACT, REPO, fakeExec, fakeWeb, project, read, tarOf, tgzOf, validPlan, validProject, write } from "../../helpers.ts";
import { DOWNLOADS, DRAFT_DOWNLOADS, MAX_BYTES, type Recorded, declaredDownloads, draftFaults, mergeDraft, readDraft, downloadFaults, downloadsOf, downloadsView, fetchBytes, fetchDownloads, readRecords, sha256, tarMember, writeRecords } from "../../../src/plan/downloads.ts";
import { checkStage, validatePlan } from "../../../src/planning/planning.ts";

const URL_JS = "https://cdn.example/lib-1.2.3.js";
const URL_TGZ = "https://registry.npmjs.org/lib/-/lib-1.2.3.tgz";
const LIB = "export const lib = 1;\n";
const HASH = sha256(Buffer.from(LIB));
const now = () => Date.parse("2026-01-02T03:04:05.000Z");

describe("the plan's downloads are checked with the plan", () => {
  test("a plan without downloads, and a good list, have no fault", () => {
    assert.deepEqual(downloadFaults({}), []);
    assert.deepEqual(downloadFaults(null), []);
    assert.deepEqual(downloadFaults({ downloads: [] }), []);
    assert.deepEqual(downloadFaults({ downloads: [{ url: URL_JS, to: "vendor/lib.js", sha256: HASH }, { url: `${URL_TGZ}?x=1`, to: "./vendor/lib.module.js", unpack: "package/build/lib.module.js" },
      { url: "https://example.org/a.tar.gz", to: "data/a.csv", unpack: "a/a.csv" }], milestones: [{ id: "M1", steps: [{ id: "a", files: ["src/a.js"] }] }, { id: "M2" }] }), []);
  });
  test("every fault names its entry, in plain words", () => {
    assert.deepEqual(downloadFaults({ downloads: "vendor/lib.js" }), ['"downloads" must be a list of files to fetch, e.g. [{ "url": "https://…", "to": "vendor/lib.js" }]']);
    const plan = { downloads: [
      "https://x.example/a.js", null, ["a"],
      { url: "http://cdn.example/lib.js", to: "vendor/a.js" }, { url: "ftp://cdn.example/lib.js", to: "vendor/b.js" }, { url: "not a url", to: "vendor/c.js" }, { url: 7, to: "vendor/d.js" }, { to: "vendor/e.js" },
      { url: URL_JS }, { url: URL_JS, to: " " }, { url: URL_JS, to: "/etc/lib.js" }, { url: URL_JS, to: "C:/lib.js" }, { url: URL_JS, to: "vendor\\lib.js" }, { url: URL_JS, to: "vendor/../../lib.js" },
      { url: URL_JS, to: "vendor/" }, { url: URL_JS, to: "./" }, { url: URL_JS, to: "factory/acceptance/x.mjs" }, { url: URL_JS, to: "./tools/lint.mjs" }, { url: URL_JS, to: ".git/hooks/pre-commit" }, { url: URL_JS, to: ".worktrees/x" }, { url: URL_JS, to: "factory" },
      { url: URL_JS, to: "vendor/ok.js" }, { url: URL_JS, to: "./vendor/ok.js" },
      { url: URL_JS, to: "vendor/h1.js", sha256: "abc" }, { url: URL_JS, to: "vendor/h2.js", sha256: 5 },
      { url: URL_JS, to: "vendor/u1.js", unpack: "package/lib.js" }, { url: URL_TGZ, to: "vendor/u2.js", unpack: "" }, { url: URL_TGZ, to: "vendor/u3.js", unpack: 3 },
    ] };
    const f = downloadFaults(plan);
    const place = (n: number, to: string, why: string) => `download ${n} (${to}): ${why}`;
    const inside = '"to" must be a relative path inside the project, with forward slashes';
    const outside = '"to" must not be under factory/, tools/, .git or .worktrees';
    assert.deepEqual(f, [
      'download 1: must be an object with "url" and "to"', 'download 2: must be an object with "url" and "to"', 'download 3: must be an object with "url" and "to"',
      place(4, "vendor/a.js", '"url" must be an https:// address'), place(5, "vendor/b.js", '"url" must be an https:// address'), place(6, "vendor/c.js", '"url" must be an https:// address'),
      place(7, "vendor/d.js", '"url" must be an https:// address'), place(8, "vendor/e.js", '"url" must be an https:// address'),
      'download 9: "to" is missing: the path in the project where the file goes, e.g. "vendor/three.module.js"', place(10, " ", '"to" is missing: the path in the project where the file goes, e.g. "vendor/three.module.js"'),
      place(11, "/etc/lib.js", inside), place(12, "C:/lib.js", inside), place(13, "vendor\\lib.js", inside), place(14, "vendor/../../lib.js", '"to" must stay inside the project (no "..")'),
      place(15, "vendor/", '"to" must name a file, not a folder'), place(16, "./", '"to" must name a file, not a folder'),
      place(17, "factory/acceptance/x.mjs", outside), place(18, "./tools/lint.mjs", outside), place(19, ".git/hooks/pre-commit", outside), place(20, ".worktrees/x", outside), place(21, "factory", outside),
      place(23, "./vendor/ok.js", 'another download has the same "to"'),
      place(24, "vendor/h1.js", '"sha256" must be 64 hex characters (leave it out and the harness records the hash at the first fetch)'), place(25, "vendor/h2.js", '"sha256" must be 64 hex characters (leave it out and the harness records the hash at the first fetch)'),
      place(26, "vendor/u1.js", '"unpack" needs a url that ends in .tgz or .tar.gz'),
      place(27, "vendor/u2.js", '"unpack" must name one file inside the archive, e.g. "package/build/three.module.js"'), place(28, "vendor/u3.js", '"unpack" must name one file inside the archive, e.g. "package/build/three.module.js"'),
    ]);
  });
  test("no step writes a file the harness fetches", () => {
    const plan = { downloads: [{ url: URL_JS, to: "vendor/lib.js" }], milestones: [{ id: "M1", steps: [{ id: "a", files: ["src/a.js", "./vendor/lib.js", 5] }, null, { id: "b" }] }, null] };
    assert.deepEqual(downloadFaults(plan), ["M1/a: ./vendor/lib.js is a download. The harness fetches it, so no step writes it: take it out of the step's files"]);
    assert.deepEqual(downloadFaults({ downloads: [{ url: URL_JS, to: "vendor/lib.js" }], milestones: "none" }), []);
  });
  test("the plan check (plan-valid) reports them", () => {
    assert.deepEqual(validatePlan(validProject(validPlan({ downloads: [{ url: URL_JS, to: "vendor/lib.js" }] }))), []);
    assert.deepEqual(validatePlan(validProject(validPlan({ downloads: [{ url: "http://cdn.example/lib.js", to: "tools/lib.js" }] }))),
      ['download 1 (tools/lib.js): "url" must be an https:// address', 'download 1 (tools/lib.js): "to" must not be under factory/, tools/, .git or .worktrees']);
  });
  test("downloadsOf: the entries as the harness uses them", () => {
    assert.deepEqual(downloadsOf(null), []); assert.deepEqual(downloadsOf({ downloads: "x" }), []);
    assert.deepEqual(downloadsOf({ downloads: [null, { url: 1, to: "a" }, { url: URL_JS }, { url: URL_JS, to: "" }, { url: URL_JS, to: "././vendor/lib.js", sha256: HASH.toUpperCase(), unpack: 4 }, { url: URL_TGZ, to: "v/m.js", unpack: "package/m.js", sha256: 9 }] }),
      [{ url: URL_JS, to: "vendor/lib.js", sha256: HASH }, { url: URL_TGZ, to: "v/m.js", unpack: "package/m.js" }]);
  });
});

describe("one file out of a .tgz", () => {
  test("by its path inside the archive: a plain name, a ustar prefix, a pax header, a GNU long name", () => {
    const deep = `package/${"d".repeat(120)}/deep.js`;
    const tgz = tgzOf([
      { name: "package/", type: "5" },
      { name: "package/package.json", body: "{}" },
      { name: "package/build/lib.js", body: LIB },
      { name: "old.js", body: "old", type: "\0" },
      { name: "lib.js", prefix: "package/prefixed", body: "P" },
      { name: "PaxHeader", type: "x", body: `20 mtime=1700000000\n${String(deep.length + 9).length + deep.length + 7} path=${deep}\n` },
      { name: "package/short.js", body: "PAX" },
      { name: "PaxHeader", type: "x", body: "20 mtime=1700000000\n" },
      { name: "package/after-pax.js", body: "A" },
      { name: "././@LongLink", type: "L", body: "package/gnu-long-name.js\0" },
      { name: "package/gnu-lo", body: "GNU" },
      { name: "package/link.js", type: "2", body: "" },
    ]);
    assert.equal(tarMember(tgz, "package/build/lib.js").toString(), LIB);
    assert.equal(tarMember(tgz, "./package/build/lib.js").toString(), LIB, "a leading ./ is the same file");
    assert.equal(tarMember(tgz, "old.js").toString(), "old", "an old tar marks a file with a zero byte");
    assert.equal(tarMember(tgz, "package/prefixed/lib.js").toString(), "P");
    assert.equal(tarMember(tgz, deep).toString(), "PAX");
    assert.equal(tarMember(tgz, "package/after-pax.js").toString(), "A", "a pax header without a path changes no name");
    assert.equal(tarMember(tgz, "package/gnu-long-name.js").toString(), "GNU");
    assert.throws(() => tarMember(tgz, "package/short.js"), /the archive has no file "package\/short\.js"/, "the pax path is the name");
    assert.throws(() => tarMember(tgz, "package/link.js"), /the archive has no file/, "a link is not a file");
    assert.throws(() => tarMember(tgz, "package"), /the archive has no file "package"/, "nor is a folder");
  });
  test("a name that fills its field to the last byte, with no end mark, is read whole", () => {
    const name = `package/${"d".repeat(89)}.js`;
    assert.equal(name.length, 100);
    assert.equal(tarMember(tgzOf([{ name, body: LIB }]), name).toString(), LIB);
  });
  test("an archive the system's tar wrote is read the same way", () => {
    const dir = project({ "package/build/lib.js": LIB, "package/readme.md": "hi\n" });
    execFileSync("tar", ["-czf", "lib.tgz", "package"], { cwd: dir });
    assert.equal(tarMember(readFileSync(join(dir, "lib.tgz")), "package/build/lib.js").toString(), LIB);
  });
  test("what is not a good archive is said in plain words", () => {
    assert.throws(() => tarMember(Buffer.from("<html>not found</html>"), "a.js"), /^Error: it is not a gzip archive$/);
    assert.throws(() => tarMember(tgzOf([{ name: "a.js", body: "x", size: "zzzz" }]), "a.js"), /^Error: it is not a tar archive$/);
    assert.throws(() => tarMember(gzipSync(tarOf([{ name: "a.js", body: "x".repeat(600) }]).subarray(0, 700)), "a.js"), /^Error: the archive is cut short$/);
    assert.throws(() => tarMember(gzipSync(tarOf([{ name: "b.js", body: "x" }], false)), "a.js"), /the archive has no file "a\.js"/, "an archive without its end blocks is read to its last byte");
    assert.throws(() => tarMember(tgzOf([{ name: "a.js", body: "x".repeat(2000) }]), "a.js", 1024), /^Error: "a\.js" is larger than 0 MB$/);
    assert.throws(() => tarMember(tgzOf([{ name: "a.js", body: "x".repeat(9000) }]), "a.js", 1024), /^Error: the archive unpacks to more than 0 MB$/);
    assert.equal(MAX_BYTES, 50 * 1024 * 1024, "50 MB a file");
  });
});

describe("fetching, with a time limit and a size limit", () => {
  test("the bytes of a full answer", async () => {
    const web = fakeWeb({ [URL_JS]: LIB });
    assert.equal((await fetchBytes(URL_JS, web.fetch)).toString(), LIB);
  });
  test("an HTTP error, an empty answer, a file over the limit and a slow server each stop it with the reason", async () => {
    const big = new Uint8Array(3000);
    const web = fakeWeb({ "https://x.example/gone": 410, "https://x.example/empty": () => new Response(null), "https://x.example/big": big,
      "https://x.example/big-said": () => new Response("x", { headers: { "content-length": "9999999" } }),
      "https://x.example/big-stream": () => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(600)); c.enqueue(new Uint8Array(600)); c.close(); } })) });
    await assert.rejects(fetchBytes("https://x.example/gone", web.fetch), /^Error: HTTP 410$/);
    await assert.rejects(fetchBytes("https://x.example/nothing", web.fetch), /^Error: HTTP 404$/);
    await assert.rejects(fetchBytes("https://x.example/empty", web.fetch), /^Error: the answer was empty$/);
    await assert.rejects(fetchBytes("https://x.example/big", web.fetch, 1000), /^Error: it is larger than 0 MB$/);
    await assert.rejects(fetchBytes("https://x.example/big-said", web.fetch, 1024 * 1024), /^Error: it is larger than 1 MB$/, "the announced length is enough to refuse");
    await assert.rejects(fetchBytes("https://x.example/big-stream", web.fetch, 1000), /^Error: it is larger than 0 MB$/, "and so is the length that arrives");
    const slow = (_url: string, init: { signal: AbortSignal }) => new Promise<Response>((_ok, no) => init.signal.addEventListener("abort", () => no(init.signal.reason)));
    await assert.rejects(fetchBytes(URL_JS, slow, 1000, 30), /^Error: no full answer within 0 s$/);
    await assert.rejects(fetchBytes(URL_JS, async () => { throw new Error("getaddrinfo ENOTFOUND cdn.example"); }), /ENOTFOUND/);
  });
});

describe("fetchDownloads: every declared file in place, or nothing written", () => {
  const list = () => downloadsOf({ downloads: [{ url: URL_JS, to: "vendor/lib.js" }, { url: URL_TGZ, to: "vendor/lib.module.js", unpack: "package/build/lib.module.js" }] });
  const pages = () => ({ [URL_JS]: LIB, [URL_TGZ]: tgzOf([{ name: "package/build/lib.module.js", body: "export default 2;\n" }]) });

  test("the first fetch writes the files and gives the record; the next one fetches nothing", async () => {
    const dir = project(); const web = fakeWeb(pages());
    const r = await fetchDownloads(dir, list(), [], { fetch: web.fetch, now });
    assert.ok(r.ok);
    assert.equal(read(dir, "vendor/lib.js"), LIB); assert.equal(read(dir, "vendor/lib.module.js"), "export default 2;\n");
    assert.deepEqual(readdirSync(join(dir, "vendor")).sort(), ["lib.js", "lib.module.js"], "no .part file stays");
    const at = "2026-01-02T03:04:05.000Z";
    assert.deepEqual(r.records, [{ to: "vendor/lib.js", url: URL_JS, sha256: HASH, bytes: LIB.length, at },
      { to: "vendor/lib.module.js", url: URL_TGZ, unpack: "package/build/lib.module.js", sha256: sha256(Buffer.from("export default 2;\n")), bytes: 18, at }]);
    assert.deepEqual(r.fetched, r.records.map((x) => ({ ...x, ms: 0 })));
    const again = await fetchDownloads(dir, list(), r.records, { fetch: web.fetch });
    assert.deepEqual(again, { ok: true, fetched: [], records: r.records });
    assert.equal(web.calls.length, 2, "nothing was fetched a second time");
  });
  test("a missing or changed file is fetched again and must have the recorded hash", async () => {
    const dir = project(); const web = fakeWeb(pages());
    const first = await fetchDownloads(dir, list(), [], { fetch: web.fetch, now }); assert.ok(first.ok);
    writeFileSync(join(dir, "vendor/lib.js"), "tampered\n");
    const r = await fetchDownloads(dir, list(), first.records, { fetch: web.fetch, now }); assert.ok(r.ok);
    assert.deepEqual(r.fetched.map((x) => x.to), ["vendor/lib.js"]); assert.equal(read(dir, "vendor/lib.js"), LIB);
    assert.deepEqual(r.records, first.records);
  });
  test("a different file at the same url stops it: changed since it was first fetched", async () => {
    const dir = project(); const web = fakeWeb(pages());
    const first = await fetchDownloads(dir, list(), [], { fetch: web.fetch }); assert.ok(first.ok);
    writeFileSync(join(dir, "vendor/lib.js"), "local edit\n"); web.pages[URL_JS] = "export const lib = 666;\n";
    const r = await fetchDownloads(dir, list(), first.records, { fetch: web.fetch });
    assert.deepEqual(r, { ok: false, why: `vendor/lib.js: the file at ${URL_JS} changed since it was first fetched (sha256 then ${HASH}, now ${sha256(Buffer.from("export const lib = 666;\n"))}). Nothing was written. If the change is meant, reopen planning and pin the new sha256 in the plan's downloads.` });
    assert.equal(read(dir, "vendor/lib.js"), "local edit\n", "nothing was written");
  });
  test("a new url for the same place is a new file: its hash is recorded in place of the old one", async () => {
    const dir = project(); const web = fakeWeb({ ...pages(), "https://cdn.example/lib-2.0.0.js": "export const lib = 2;\n" });
    const first = await fetchDownloads(dir, list(), [], { fetch: web.fetch }); assert.ok(first.ok);
    const r = await fetchDownloads(dir, downloadsOf({ downloads: [{ url: "https://cdn.example/lib-2.0.0.js", to: "vendor/lib.js" }] }), first.records, { fetch: web.fetch }); assert.ok(r.ok);
    assert.deepEqual(r.records.map((x) => [x.to, x.url]), [["vendor/lib.js", "https://cdn.example/lib-2.0.0.js"]], "and the place the plan no longer names is dropped");
    assert.equal(read(dir, "vendor/lib.js"), "export const lib = 2;\n");
  });
  test("a pinned sha256 that does not match stops it and writes nothing, not even the files that were right", async () => {
    const dir = project(); const web = fakeWeb(pages());
    const wrong = "0".repeat(64);
    const r = await fetchDownloads(dir, downloadsOf({ downloads: [{ url: URL_TGZ, to: "vendor/m.js", unpack: "package/build/lib.module.js" }, { url: URL_JS, to: "vendor/lib.js", sha256: wrong }] }), [], { fetch: web.fetch });
    assert.deepEqual(r, { ok: false, why: `vendor/lib.js: the file at ${URL_JS} has sha256 ${HASH}, and the plan says ${wrong}. Nothing was written. If the plan's hash is wrong, reopen planning and correct it.` });
    assert.equal(existsSync(join(dir, "vendor")), false);
  });
  test("a pinned sha256 that matches: fetched once, and a file that is already right is not fetched at all", async () => {
    const dir = project(); const web = fakeWeb(pages()); const pinned = downloadsOf({ downloads: [{ url: URL_JS, to: "vendor/lib.js", sha256: HASH.toUpperCase() }] });
    const r = await fetchDownloads(dir, pinned, [], { fetch: web.fetch }); assert.ok(r.ok); assert.equal(r.records[0].sha256, HASH);
    const other = project({ "vendor/lib.js": LIB });
    assert.deepEqual(await fetchDownloads(other, pinned, [], { fetch: web.fetch }), { ok: true, fetched: [], records: [] });
    assert.equal(web.calls.length, 1);
    // The pin decides, not an older record.
    const old: Recorded[] = [{ to: "vendor/lib.js", url: URL_JS, sha256: "1".repeat(64), bytes: 1, at: "" }];
    const third = await fetchDownloads(project(), pinned, old, { fetch: web.fetch });
    assert.equal(third.ok, false, "a record with another hash for the same url still stops it");
  });
  test("a failed fetch stops it with the url and the reason, and nothing half-written stays", async () => {
    const dir = project(); const web = fakeWeb({ [URL_JS]: LIB, [URL_TGZ]: 503 });
    assert.deepEqual(await fetchDownloads(dir, list(), [], { fetch: web.fetch }), { ok: false, why: `could not fetch ${URL_TGZ} for vendor/lib.module.js: HTTP 503. Nothing was written.` });
    assert.equal(existsSync(join(dir, "vendor")), false, "the first file was fetched but not written");
    web.pages[URL_TGZ] = tgzOf([{ name: "package/other.js", body: "x" }]);
    assert.deepEqual(await fetchDownloads(dir, list(), [], { fetch: web.fetch }), { ok: false, why: `could not fetch ${URL_TGZ} for vendor/lib.module.js: the archive has no file "package/build/lib.module.js". Nothing was written.` });
    assert.deepEqual(await fetchDownloads(dir, list(), [], { fetch: web.fetch, maxBytes: 5 }), { ok: false, why: `could not fetch ${URL_JS} for vendor/lib.js: it is larger than 0 MB. Nothing was written.` });
  });
  test("a file is never written outside the project, through a link or by its path", async () => {
    const dir = project({ "real/keep.txt": "k" }); const outside = project(); const web = fakeWeb(pages());
    symlinkSync(outside, join(dir, "vendor")); symlinkSync(join(outside, "x.js"), join(dir, "linked.js"));
    const one = (to: string) => fetchDownloads(dir, [{ url: URL_JS, to }], [], { fetch: web.fetch });
    assert.deepEqual(await one("vendor/deep/lib.js"), { ok: false, why: "download vendor/deep/lib.js: vendor/deep/lib.js would land outside the project (a folder on its way is a link). Nothing was written." });
    assert.deepEqual(await one("linked.js"), { ok: false, why: "download linked.js: linked.js is a link: the harness does not write through it. Nothing was written." });
    assert.deepEqual(await one("../x.js"), { ok: false, why: 'download ../x.js: "to" must stay inside the project (no ".."). Nothing was written.' });
    assert.equal(web.calls.length, 0, "refused before anything was fetched"); assert.deepEqual(readdirSync(outside), []);
  });
  test("a file that cannot be written takes back what was written before it", async () => {
    const dir = project({ "blocked/lib.module.js/inside.txt": "a folder is in the way" }); const web = fakeWeb(pages());
    const r = await fetchDownloads(dir, downloadsOf({ downloads: [{ url: URL_JS, to: "vendor/lib.js" }, { url: URL_JS, to: "blocked/lib.module.js" }] }), [], { fetch: web.fetch });
    assert.equal(r.ok, false); assert.match((r as any).why, /^could not write a download: .*\. Nothing was kept\.$/);
    assert.equal(existsSync(join(dir, "vendor/lib.js")), false); assert.deepEqual(readdirSync(join(dir, "blocked")), ["lib.module.js"]);
  });
});

describe("the record and the window", () => {
  test("factory/downloads.json: written by the harness, read as a list, and a broken file is an empty list", () => {
    const dir = project(); assert.deepEqual(readRecords(dir), []);
    const rec: Recorded = { to: "vendor/lib.js", url: URL_JS, sha256: HASH, bytes: 22, at: "2026-01-02T03:04:05.000Z" };
    writeRecords(dir, [rec]);
    assert.equal(read(dir, DOWNLOADS), JSON.stringify([rec], null, 1) + "\n"); assert.deepEqual(readRecords(dir), [rec]);
    write(dir, { [DOWNLOADS]: JSON.stringify([rec, null, { to: 1 }, { to: "a", url: "b" }]) }); assert.deepEqual(readRecords(dir), [rec]);
    write(dir, { [DOWNLOADS]: "{}" }); assert.deepEqual(readRecords(dir), []);
    write(dir, { [DOWNLOADS]: "not json" }); assert.deepEqual(readRecords(dir), []);
  });
  test("downloadsView: what the person approves, with the hash that is pinned or was recorded", () => {
    const plan = { downloads: [{ url: URL_JS, to: "vendor/lib.js", sha256: HASH }, { url: URL_TGZ, to: "vendor/m.js", unpack: "package/m.js" }, { url: URL_JS, to: "vendor/new.js" }] };
    const known: Recorded[] = [{ to: "vendor/m.js", url: URL_TGZ, unpack: "package/m.js", sha256: "a".repeat(64), bytes: 9, at: "2026-01-02T03:04:05.000Z" }, { to: "vendor/new.js", url: "https://other.example/x.js", sha256: "b".repeat(64), bytes: 1, at: "" }];
    assert.deepEqual(downloadsView(plan, known), [
      { url: URL_JS, to: "vendor/lib.js", unpack: "", pinned: true, sha256: HASH, bytes: 0, at: "" },
      { url: URL_TGZ, to: "vendor/m.js", unpack: "package/m.js", pinned: false, sha256: "a".repeat(64), bytes: 9, at: "2026-01-02T03:04:05.000Z" },
      { url: URL_JS, to: "vendor/new.js", unpack: "", pinned: false, sha256: "", bytes: 0, at: "" },
    ]);
    assert.deepEqual(downloadsView(null, []), []);
  });
});

describe("the starter rule no-network", () => {
  const rule = JSON.parse(readFileSync(join(REPO, "bundles/js-plain/bundle.json"), "utf8")).rules.find((r: any) => r.id === "no-network");
  const denied = (cmd: string) => new RegExp(rule.match, "s").test(cmd);
  test("denies every way to reach the network or add a dependency, the loophole of the first run included", () => {
    for (const cmd of ["npm pack three@0.150.1", "curl -O https://x.example/a.js", "wget https://x.example/a.js", "git clone https://github.com/x/y", "git pull", "git fetch origin", "git push", "git ls-remote origin", "git submodule update --init",
      "npm i", "npm install left-pad", "npm add left-pad", "npm view three version", "npm info three", "npm exec cowsay", "npm create vite", "npm ci", "npm update", "npm dlx x", "npx cowsay",
      "yarn", "yarn add left-pad", "yarn install", "yarn dlx x", "pnpm", "pnpm add left-pad", "pnpm install", "pnpm i", "pnpm dlx create-vite", "pnpm update", "bun add x", "bun install", "bun x cowsay", "bunx cowsay",
      "pip install requests", "pip3 install requests", "pip download requests", "pip3 download requests", "brew install wget", "nc example.com 80", "ncat example.com 80", "ssh host", "scp a host:b", "sftp host", "rsync -a a host:b", "ftp host"])
      assert.equal(denied(cmd), true, cmd);
  });
  test("leaves the project's own commands alone", () => {
    for (const cmd of ["npm test", "npm run build", "npm run pack", "node tools/lint.mjs a.js", "git status", "git commit -m x", "git log --oneline", "yarn test", "yarn run build", "pnpm test", "pnpm run lint", "pnpm exec vitest", "bun test", "bun run build",
      "pip list", "brew list", "ncdu .", "sshd-check", "cat curl.txt", "ls vendor"])
      assert.equal(denied(cmd), false, cmd);
  });
  test("its reason says how a needed file gets in", () => {
    assert.equal(rule.reason, "No network and no new dependencies. A file the project needs from outside is declared in the plan's downloads and fetched by the harness after you approve.");
  });
});

describe("a download declared before the plan exists (factory/draft/downloads.json)", () => {
  const entry = { url: URL_JS, to: "vendor/lib.js" };
  const notJson = `${DRAFT_DOWNLOADS} is not valid JSON: write a list, e.g. [{ "url": "https://…", "to": "vendor/lib.js" }]`;
  test("the contract stage's check refuses a bad list in plain words, and accepts a good one or none", async () => {
    const exec = fakeExec({});
    const stage = (extra: Record<string, string>, id = "contract") => checkStage(project({ "factory/CONTRACT.md": CONTRACT, ...extra }), id, exec);
    assert.deepEqual(await stage({}), []);
    assert.deepEqual(await stage({ [DRAFT_DOWNLOADS]: JSON.stringify([entry, { url: URL_TGZ, to: "vendor/m.js", unpack: "package/m.js" }]) }), [], "the stage passes with a good list");
    assert.deepEqual(await stage({ [DRAFT_DOWNLOADS]: "[{ url:" }), [notJson]);
    assert.deepEqual(await stage({ [DRAFT_DOWNLOADS]: JSON.stringify({ downloads: [entry] }) }), [`${DRAFT_DOWNLOADS}: "downloads" must be a list of files to fetch, e.g. [{ "url": "https://…", "to": "vendor/lib.js" }]`]);
    assert.deepEqual(await stage({ [DRAFT_DOWNLOADS]: JSON.stringify([{ url: "http://cdn.example/lib.js", to: "../lib.js" }, entry, entry]) }), [
      `${DRAFT_DOWNLOADS}: download 1 (../lib.js): "url" must be an https:// address`, `${DRAFT_DOWNLOADS}: download 1 (../lib.js): "to" must stay inside the project (no "..")`,
      `${DRAFT_DOWNLOADS}: download 3 (vendor/lib.js): another download has the same "to"`]);
    // The same file is checked in the stages after it, whatever checks the flow lists there.
    assert.equal((await stage({ [DRAFT_DOWNLOADS]: "nope" }, "plan"))[0], notJson);
    assert.deepEqual(draftFaults(project()), []);
  });
  test("readDraft and declaredDownloads: the plan's list first, then what only the draft names", () => {
    assert.deepEqual(readDraft(project()), []); assert.deepEqual(readDraft(project({ [DRAFT_DOWNLOADS]: "{}" })), []); assert.deepEqual(readDraft(project({ [DRAFT_DOWNLOADS]: "x" })), []);
    const dir = project({ [DRAFT_DOWNLOADS]: JSON.stringify([{ url: "https://cdn.example/other.js", to: "./vendor/lib.js" }, { url: URL_TGZ, to: "vendor/m.js", unpack: "package/m.js" }, null]) });
    assert.deepEqual(declaredDownloads(null, dir), [{ url: "https://cdn.example/other.js", to: "vendor/lib.js" }, { url: URL_TGZ, to: "vendor/m.js", unpack: "package/m.js" }]);
    assert.deepEqual(declaredDownloads({ downloads: [entry] }, dir), [entry, { url: URL_TGZ, to: "vendor/m.js", unpack: "package/m.js" }], "the plan's entry for a place wins");
    assert.deepEqual(declaredDownloads({ downloads: [entry] }, project()), [entry]);
  });
  test("mergeDraft: the draft's new entries are added to the plan's list as written, once", () => {
    const m = { url: URL_TGZ, to: "vendor/m.js", unpack: "package/m.js", sha256: HASH };
    const dir = project({ [DRAFT_DOWNLOADS]: JSON.stringify([{ url: "https://cdn.example/other.js", to: "./vendor/lib.js" }, m, m, null, { url: 1, to: "a" }, { url: URL_JS }, { url: URL_JS, to: "" }]) });
    assert.deepEqual(mergeDraft({ downloads: [entry] }, dir), [entry, m]);
    assert.deepEqual(mergeDraft({}, dir), [{ url: "https://cdn.example/other.js", to: "./vendor/lib.js" }, m]);
    assert.deepEqual(mergeDraft(null, dir), [{ url: "https://cdn.example/other.js", to: "./vendor/lib.js" }, m]);
    assert.equal(mergeDraft({ downloads: [entry, m] }, dir), null, "nothing to add");
    assert.equal(mergeDraft({ downloads: [entry] }, project()), null);
  });
});
