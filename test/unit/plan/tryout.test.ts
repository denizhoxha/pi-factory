import { test, describe, after } from "node:test";
import assert from "node:assert/strict";
import { project } from "../../helpers.ts";
import { agentBrief, tryExample, tryOrigin, tryStart, tryState, tryStop, tryoutFaults, tryoutOf, type Tryout } from "../../../src/plan/tryout.ts";

after(() => tryStop());

describe("tryoutFaults", () => {
  test("a valid tryout of each kind has no faults", () => {
    assert.deepEqual(tryoutFaults({ kind: "web", start: "static" }), []);
    assert.deepEqual(tryoutFaults({ kind: "api", start: "node s.js", examples: [{ title: "get", path: "/x" }] }), []);
    assert.deepEqual(tryoutFaults({ kind: "cli", examples: [{ title: "run", run: "node a" }] }), []);
    assert.deepEqual(tryoutFaults({ kind: "none" }), []);
  });
  test("each fault is named", () => {
    assert.deepEqual(tryoutFaults(null), ['"tryout" must be an object']);
    assert.deepEqual(tryoutFaults("web"), ['"tryout" must be an object']);
    assert.deepEqual(tryoutFaults({ kind: "desktop" }), ['"tryout.kind" must be web, api, cli or none']);
    assert.deepEqual(tryoutFaults({ kind: "web" }), ['"tryout.start" is missing: the command that starts the page ("static" serves the project folder as files)']);
    assert.deepEqual(tryoutFaults({ kind: "api", start: "static" }), ['"tryout.start": "static" only serves files, so it fits kind web, not api',
      '"tryout.examples" is empty: a service needs at least one example a person can run with one click']);
    assert.deepEqual(tryoutFaults({ kind: "api" }), ['"tryout.start" is missing: the command that starts the service ("static" serves the project folder as files)',
      '"tryout.examples" is empty: a service needs at least one example a person can run with one click']);
    assert.deepEqual(tryoutFaults({ kind: "cli", examples: [] }), ['"tryout.examples" is empty: a command-line tool needs at least one example a person can run with one click']);
    assert.deepEqual(tryoutFaults({ kind: "cli", examples: [null, { title: "t", path: "/x" }, { run: "x" }] }), [
      'every "tryout.examples" entry needs a "title"', 'tryout example "?" needs "run" (a command) or "path" (a request)',
      'tryout example "t" has a "path", but kind cli starts no service', 'every "tryout.examples" entry needs a "title"']);
    assert.deepEqual(tryoutFaults({ kind: "none", examples: "x" }), []);
    assert.deepEqual(tryoutFaults({ kind: "none", examples: [{ title: "t2" }] }), ['tryout example "t2" needs "run" (a command) or "path" (a request)']);
  });
});

test("tryoutOf: the plan's tryout, else a page found in the files, else nothing", () => {
  const t = { kind: "cli", examples: [{ title: "a", run: "x" }] };
  assert.deepEqual(tryoutOf({ tryout: t }, project()), { ...t, source: "plan" });
  assert.deepEqual(tryoutOf({ tryout: { kind: "bad" } }, project({ "public/index.html": "" })), { kind: "web", start: "static", url: "/public/index.html", source: "files",
    note: "The plan does not say how to start this product. The harness found public/index.html and will serve the project folder itself." });
  assert.equal(tryoutOf(null, project({ "index.html": "", "dist/index.html": "" })).url, "/index.html");
  assert.equal(tryoutOf({}, project({ "dist/index.html": "" })).url, "/dist/index.html");
  assert.deepEqual(tryoutOf({}, project()), { kind: "none", source: "files", note: "The plan does not say how to start this product, and no page was found in the files." });
});

describe("running the product (real processes, on this machine only)", () => {
  test("a cli tool: nothing starts, every example runs, output is checked", async () => {
    const dir = project({ "a.mjs": "console.log('hello ' + process.argv[2]);" });
    const t: Tryout = { kind: "cli", examples: [{ title: "ok", run: "node a.mjs you", expect: "hello you" }, { title: "wrong", run: "node a.mjs x", expect: "hello you" }, { title: "fails", run: "exit 3" }, { title: "stderr", run: "echo e >&2" }, { title: "killed", run: "kill -9 $$" }] };
    let changes = 0; const seen: any[] = [];
    await tryStart(dir, t, () => { changes++; const r = tryState().results[0]; if (r && !seen.length) seen.push({ ...r }); });
    assert.deepEqual([seen[0].busy, seen[0].ok, seen[0].status], [true, false, "running"], "while an example runs, the window shows it busy");
    const s = tryState();
    assert.equal(s.run.state, "on"); assert.equal(s.run.how, "nothing to start: the examples run one at a time");
    assert.deepEqual([s.results[0].ok, s.results[0].status, s.results[0].out], [true, "exit code 0", "hello you"]);
    assert.deepEqual([s.results[1].ok, s.results[1].status], [false, 'exit code 0, but the output does not contain "hello you"']);
    assert.deepEqual([s.results[2].ok, s.results[2].status], [false, "exit code 3"]);
    assert.deepEqual([s.results[3].ok, s.results[3].out], [true, "e"]);
    assert.deepEqual([s.results[4].ok, s.results[4].status], [false, "exit code 1"], "a command killed by a signal counts as exit code 1");
    assert.ok(changes >= 7); assert.equal(tryOrigin(), "");
    await tryExample(dir, t, 9, () => {});
    assert.equal(Object.keys(tryState().results).length, 5);
    await tryExample(dir, { kind: "cli" }, 0, () => {});
    assert.equal(agentBrief(t, ["it greets"]), "Nothing is running: this product is used through commands.\n\nExamples from the plan:\n- ok: `node a.mjs you`\n- wrong: `node a.mjs x`\n- fails: `exit 3`\n- stderr: `echo e >&2`\n- killed: `kill -9 $$`\n\nThe checks:\n1. it greets");
    tryStop();
    assert.equal(tryState().run.state, "off");
    assert.match(tryState().run.log.at(-1)!, /stopped$/);
  });

  test("an example's output is cut to its last 40 lines", async () => {
    await tryStart(project(), { kind: "cli", examples: [{ title: "long", run: "seq 1 50" }] }, () => {});
    const out = tryState().results[0].out.split("\n");
    assert.equal(out.length, 40); assert.equal(out[0], "11"); assert.equal(out[39], "50");
    tryStop();
  });

  test("a request to a product that is not running is not sent; a command example still runs", async () => {
    const t: Tryout = { kind: "none", examples: [{ title: "get", path: "/x" }, { title: "port", run: "echo {url}:{port}" }] };
    await tryStart(project(), t, () => {});
    assert.deepEqual([tryState().results[0].ok, tryState().results[0].status], [false, "not sent: the product is not running"]);
    assert.equal(tryState().results[1].out, ":0");
    assert.equal(agentBrief({ kind: "none" }, []), "Nothing is running: this product is used through commands.\n\nThe checks:\n");
    tryStop("bye");
  });

  test("static: the harness serves the project folder, and the smoke check follows what the page loads", async () => {
    const dir = project({
      "index.html": `<html><script type="importmap">{"imports":{"x":"https://cdn.example/x.js"}}</script><link href="style.css"><script src="app.js"></script><img src="missing.png">
        <a href="#top"></a><img src="data:x"><script src="http://[bad"></script><img src="https://cdn.example/y.png"></html>`,
      "app.js": "import './lib.mjs'; import('./lazy.js');", "lib.mjs": "export const a = 1;", "lazy.js": "1", "style.css": "body { background: url('bg.png') } a { background: url(data:x) }",
      "bg.png": "png", "page.json": "{}", "noext": "x", ".secret": "s", "sub/index.html": "<p>sub</p>", "deep1.html": "<script src='deep2.js'></script>", "deep2.js": "import './deep3.js'", "deep3.js": "import './deep4.js'", "deep4.js": "import './deep5.js'", "deep5.js": "",
    });
    const t: Tryout = { kind: "web", start: "static", url: "/index.html", examples: [
      { title: "json", path: "/page.json", expect: "{}" }, { title: "post", method: "POST", path: "/x", body: "{}" }, { title: "hidden", path: "/.secret" }, { title: "root", path: "/sub/" }] };
    await tryStart(dir, t, () => {});
    const s = tryState();
    assert.equal(s.run.state, "on"); assert.match(s.run.url, /^http:\/\/127\.0\.0\.1:\d+\/index\.html$/);
    assert.equal(s.run.how, "the harness's own file server, serving the project folder");
    assert.equal(s.smoke!.ok, false);
    const items = Object.fromEntries(s.smoke!.items.map((i) => [i.what, i.detail]));
    assert.equal(items["/index.html"], "loads (200)"); assert.equal(items["/app.js"], "loads (200)"); assert.equal(items["/lib.mjs"], "loads (200)");
    assert.equal(items["/lazy.js"], "loads (200)"); assert.equal(items["/style.css"], "loads (200)"); assert.equal(items["/bg.png"], "loads (200)");
    assert.equal(items["/missing.png"], "does not load (404), needed by /index.html");
    assert.deepEqual(s.smoke!.external, ["cdn.example"]);
    assert.deepEqual(Object.values(s.results).map((r) => [r.ok, r.status]), [[true, "answered 200"], [false, "answered 404"], [false, "answered 404"], [true, "answered 200"]]);
    const origin = tryOrigin(); assert.equal(origin, new URL(s.run.url).origin);
    assert.equal(agentBrief(t, ["c"]).split("\n")[0], `The product is running at ${s.run.url}. You may send requests to ${origin} with curl; no other address.`);
    assert.match(agentBrief(t, ["c"]), new RegExp(`- post: POST ${origin}/x with body \\{\\}`));
    // deep links are followed three levels, no more; odd paths are answered, not crashed on
    for (const [p, want] of [["/deep1.html", 200], ["/%E0%A4%A", 200], ["/../../etc/passwd", 404], ["/noext", 200], ["/", 200], ["/sub/", 200]] as const) assert.equal((await fetch(origin + p)).status, want, p);
    assert.equal((await fetch(origin + "/noext")).headers.get("content-type"), "application/octet-stream");
    tryStop();
    await tryStart(dir, { kind: "web", start: "static", url: "/deep1.html" }, () => {});
    assert.deepEqual(tryState().smoke!.items.map((i) => i.what), ["/deep1.html", "/deep2.js", "/deep3.js", "/deep4.js"], "followed three levels deep, no more");
    tryStop();
  });

  test("a start command: waits until it answers; a request that gets no answer says so", async () => {
    const dir = project({ "srv.mjs": "import http from 'node:http'; http.createServer((q, s) => { if (q.url === '/hang') { s.destroy(); return; } if (q.url === '/bad') { s.statusCode = 400; s.end('bad'); return; } if (q.url === '/hmm') { s.statusCode = 399; s.end('?'); return; } s.end('pong ' + q.method); }).listen(process.env.PORT);" });
    const t: Tryout = { kind: "api", start: "node srv.mjs --port {port}", url: "/", examples: [{ title: "ping", path: "/ping", expect: "pong GET" }, { title: "hang", path: "/hang" }, { title: "bare", method: "PUT" }, { title: "bad", path: "/bad" }, { title: "hmm", path: "/hmm" }] };
    await tryStart(dir, t, () => {});
    const s = tryState();
    assert.equal(s.run.state, "on"); assert.match(s.run.how, /^node srv\.mjs --port \d+$/);
    assert.equal(s.smoke, null);
    assert.deepEqual([s.results[0].ok, s.results[0].status], [true, "answered 200"]);
    assert.match(s.results[1].status, /^no answer: /);
    assert.deepEqual([s.results[2].ok, s.results[2].out], [true, "pong PUT"]);
    assert.deepEqual([s.results[3].ok, s.results[3].status, s.results[4].ok], [false, "answered 400", true]);
    tryStop("done here");
    assert.match(tryState().run.log.at(-1)!, /done here$/);
  });

  test("a full address with {port}, and a product that stops by itself", async () => {
    const dir = project({ "srv.mjs": "import http from 'node:http'; let n = 0; http.createServer((q, r) => { if (q.url === '/hang') return r.destroy(); if (q.url === '/plain') return r.end('p'); if (q.url === '/e400') { r.statusCode = 400; return r.end(); } if (q.url === '/e399') { r.statusCode = 399; return r.end(); } r.setHeader('content-type', 'text/html'); r.end('<script src=\"/hang\"></script><script src=\"/plain\"></script><img src=\"/e400\"><img src=\"/e399\">'); if (++n === 2) setTimeout(() => process.exit(4), 300); }).listen(process.env.PORT);" });
    const changed: string[] = [];
    await tryStart(dir, { kind: "web", start: "node srv.mjs", url: "http://127.0.0.1:{port}/" }, () => changed.push(tryState().run.state));
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(tryState().run.state, "ended"); assert.equal(tryState().run.why, "The product stopped by itself (exit code 4).");
    assert.deepEqual(tryState().smoke!.items.map((i) => [i.what, i.ok]), [["/", true], ["/hang", false], ["/plain", true], ["/e400", false], ["/e399", true]]);
    assert.match(tryState().smoke!.items[1].detail, /^no answer \(.*\), needed by \/$/);
    assert.ok(changed.includes("ended"));
  });

  test("stopping ends the whole process group the start command made", async () => {
    const dir = project({ "srv.mjs": "import http from 'node:http'; http.createServer((q, r) => r.end('x')).listen(process.env.PORT);" });
    await tryStart(dir, { kind: "api", start: "node srv.mjs; echo after", examples: [] }, () => {});
    const origin = tryOrigin(); assert.equal((await fetch(origin)).status, 200);
    tryStop();
    await new Promise((r) => setTimeout(r, 300));
    await assert.rejects(fetch(origin, { signal: AbortSignal.timeout(2000) }), "the server under bash is gone too");
  });

  test("a start command that ends before it answers fails the start, at once", { timeout: 10_000 }, async () => {
    await tryStart(project(), { kind: "api", start: "echo starting; echo oops >&2; exit 2", examples: [{ title: "x", path: "/" }] }, () => {});
    const s = tryState();
    assert.equal(s.run.state, "failed"); assert.equal(s.run.why, "The start command ended (exit code 2) before the product answered.");
    assert.ok(s.run.log.some((l) => l.endsWith("starting"))); assert.ok(s.run.log.some((l) => l.endsWith("oops")));
    assert.deepEqual(s.results, {});
  });

  test("a port that cannot be used fails the static server", async (t) => {
    const net = await import("node:net");
    const real = net.Server.prototype.listen;
    t.mock.method(net.Server.prototype, "listen", function (this: any, ...a: any[]) { if (a[0] !== 0) { process.nextTick(() => this.emit("error", new Error("EADDRINUSE fake"))); return this; } return real.apply(this, a as any); });
    await tryStart(project({ "index.html": "" }), { kind: "web", start: "static" }, () => {});
    assert.deepEqual([tryState().run.state, tryState().run.why], ["failed", "EADDRINUSE fake"]);
    tryStop();
  });

  test("a page that does not load, a page with many files, and a log that grows past 400 lines", async () => {
    const imgs = Array.from({ length: 70 }, (_, i) => `<img src="i${i}.png">`).join("");
    await tryStart(project({ "index.html": imgs }), { kind: "web", start: "static", url: "/nope.html" }, () => {});
    assert.deepEqual(tryState().smoke!.items, [{ what: "/nope.html", ok: false, detail: "does not load (404)" }]);
    const origin = tryOrigin();
    const many = await (await fetch(origin + "/index.html")).text(); assert.ok(many.length > 0);
    for (let i = 0; i < 405; i++) await fetch(origin + "/x" + i);
    assert.equal(tryState().run.log.length, 40, "the window gets the last 40");
    assert.match(tryState().run.log.at(-1)!, /GET \/x404 404$/);
    tryStop();
    await tryStart(project({ "index.html": imgs }), { kind: "web", start: "static" }, () => {});
    assert.equal(tryState().smoke!.items.length, 60, "the smoke check stops at 60 files");
    tryStop();
  });
});
