// Adapt's web sources (#115): one page is fetched as text, and a link that sends more than the limit is refused with
// the reason, before or while it arrives. A real local server and stand-in answers; no network. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { MAX_PAGE, collectSources, fetchPage } from "../../../src/adapt/adapt.ts";
import { project } from "../../helpers.ts";

const TOO_BIG = (cap: string) => `it sends more than ${cap}, the most adapt reads from one web link. Name a smaller page, or the repository the text is written in`;
/** An answer whose body arrives in pieces, with no announced size. `cancelled` says the rest was not waited for. */
function pieces(parts: string[], headers: Record<string, string> = {}) {
  const seen = { pulled: 0, cancelled: false };
  const body = new ReadableStream<Uint8Array>({ pull(c) { if (seen.pulled < parts.length) c.enqueue(new TextEncoder().encode(parts[seen.pulled++])); else c.close(); }, cancel() { seen.cancelled = true; } });
  return { seen, get: async () => new Response(body, { headers }) };
}

test("#115 fetchPage: a page is read whole up to the limit; more than that is refused with the reason", async () => {
  assert.equal(MAX_PAGE, 5_000_000);
  const ok = pieces(["# How we ", "ship\n", "größer"]);
  assert.equal(await fetchPage("https://docs.example/a", ok.get, 30), "# How we ship\ngrößer");
  // Exactly the limit is read; one byte more is not.
  assert.equal(await fetchPage("https://docs.example/a", pieces(["12345", "67890"]).get, 10), "1234567890");
  const over = pieces(["12345", "67890", "1", "never read"]);
  await assert.rejects(fetchPage("https://docs.example/big", over.get, 10), { message: TOO_BIG("10 bytes") });
  assert.equal(over.seen.cancelled, true, "the rest of the body is not waited for");

  // A server that says how much it will send is refused before anything is read; one that says less than it sends is still counted.
  const announced = pieces(["x"], { "content-length": "5000001" });
  await assert.rejects(fetchPage("https://docs.example/big", announced.get), { message: TOO_BIG("5.0 MB") });
  assert.equal(announced.seen.cancelled, true);
  assert.equal(await fetchPage("https://docs.example/a", pieces(["abc"], { "content-length": "10" }).get, 10), "abc");
  await assert.rejects(fetchPage("https://docs.example/liar", pieces(["123456", "789012"], { "content-length": "3" }).get, 10), { message: TOO_BIG("10 bytes") });

  // An answer that is not a page, and one without a body.
  await assert.rejects(fetchPage("https://docs.example/none", async () => new Response("gone", { status: 404 })), { message: "HTTP 404" });
  assert.equal(await fetchPage("https://docs.example/empty", async () => new Response(null, { status: 204 })), "");
});

test("#115 fetchPage against a real server, and the fault adapt shows for a link that is too large", async () => {
  const server = createServer((req, res) => { if (req.url === "/big") res.end("x".repeat(20_000)); else if (req.url === "/slow") { /* never answers */ } else res.end("# Guide\n" + "We review every change. ".repeat(20)); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    assert.match(await fetchPage(`${at}/guide`), /^# Guide\nWe review every change\. /);
    await assert.rejects(fetchPage(`${at}/big`, fetch, 10_000), { message: TOO_BIG("10 kB") });
    await assert.rejects(fetchPage(`${at}/slow`, fetch, 10_000, 50), /timeout|aborted/i);
    // In a run of adapt the link is named with the reason, and no model is called for it.
    const root = project();
    const r = await collectSources(root, [`${at}/big`, `${at}/guide`], (u) => fetchPage(u, fetch, 10_000));
    assert.deepEqual(r.faults, [`cannot fetch ${at}/big: ${TOO_BIG("10 kB")}`]);
    assert.deepEqual(r.sources.map((s) => [s.link, s.kind]), [[`${at}/guide`, "web page"]]);
  } finally { server.closeAllConnections(); server.close(); }
});
