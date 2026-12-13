// @slow End to end for the java-service bundle (#137): an empty folder, the bundle's scaffold, one milestone built by the
// fake worker, and the real pinned tools for lint, architecture, the gate and the end-to-end stage. One green run, and one
// red run per check: a forbidden use, and a handler that passes the gate but answers wrongly over HTTP.
// Needs a JDK 21, Maven 3.9 and `node scripts/bundle-tools.mjs` (google-java-format, Checkstyle).
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { approveAndRun, makeProject, plan } from "../harness/setup.ts";
import { REPO } from "../helpers.ts";
import { events, loadHarness, useFakeWorker } from "../harness/fake-pi.ts";
import { BASE, BUILTIN, bundleFaults, installBundles } from "../../src/project/bundles.ts";

const TOOLS = join(REPO, ".cache/bundle-tools/tools");
const PKG = "com.acme.orders";
const SRC = "src/main/java/com/acme/orders";
const GATE = `import ${PKG}.application.Greeter;

/** The acceptance test of M1, a single-file program run against the compiled product. */
public final class M1HelloTest {
  private M1HelloTest() {}

  public static void main(String[] args) {
    String got = new Greeter().hello("Ada");
    if (!"Hello, Ada!".equals(got)) {
      System.out.println("FAIL ${SRC}/application/Greeter.java: got " + got);
      System.exit(1);
    }
  }
}
`;
const SPEC = `import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;

/** The end-to-end spec of M1: the started service greets over HTTP. */
public final class M1HelloE2E {
  private M1HelloE2E() {}

  public static void main(String[] args) throws Exception {
    URI uri = URI.create(System.getenv("E2E_URL")).resolve("/hello?name=Ada");
    HttpResponse<String> response =
        HttpClient.newHttpClient()
            .send(HttpRequest.newBuilder(uri).build(), HttpResponse.BodyHandlers.ofString());
    if (response.statusCode() != 200 || !"Hello, Ada!".equals(response.body())) {
      System.err.println("GET /hello?name=Ada: " + response.statusCode() + " " + response.body());
      System.exit(1);
    }
  }
}
`;
const GREETER = `package ${PKG}.application;

/** Greets by name. */
public final class Greeter {
  /** The greeting for a name. */
  public String hello(String name) {
    return "Hello, " + name + "!";
  }
}
`;
const handler = (answer: string) => `package ${PKG}.adapter.web;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;
import ${PKG}.application.Greeter;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/** The HTTP adapter for GET /hello?name=. */
public final class HelloHandler implements HttpHandler {
  private final Greeter greeter;

  public HelloHandler(Greeter greeter) {
    this.greeter = greeter;
  }

  @Override
  public void handle(HttpExchange exchange) throws IOException {
    String query = String.valueOf(exchange.getRequestURI().getQuery());
    String name = query.startsWith("name=") ? query.substring(5) : "";
    byte[] body = ${answer}.getBytes(StandardCharsets.UTF_8);
    exchange.sendResponseHeaders(200, body.length);
    try (OutputStream out = exchange.getResponseBody()) {
      out.write(body);
    }
  }
}
`;
const APPLICATION = `package ${PKG}.config;

import com.sun.net.httpserver.HttpServer;
import ${PKG}.adapter.web.HealthHandler;
import ${PKG}.adapter.web.HelloHandler;
import ${PKG}.application.Greeter;
import ${PKG}.application.HealthService;
import java.io.IOException;
import java.net.InetSocketAddress;

/** Starts orders. Wiring lives here and nowhere else. The port comes from the variable PORT. */
public final class Application {
  private Application() {}

  public static void main(String[] args) throws IOException {
    int port = Integer.parseInt(System.getenv().getOrDefault("PORT", "8080"));
    HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", port), 0);
    server.createContext("/health", new HealthHandler(new HealthService("orders")));
    server.createContext("/hello", new HelloHandler(new Greeter()));
    server.start();
  }
}
`;
const CLOCK = `package ${PKG}.adapter.clock;

import java.time.Instant;

/** Tells the time. */
public final class SystemClock {
  /** The time now. */
  public Instant now() {
    return Instant.now();
  }
}
`;
const BAD_DOMAIN = `package ${PKG}.domain;

import ${PKG}.adapter.clock.SystemClock;
import java.time.Instant;

/** Reaches from the domain into an adapter. */
public final class Today {
  /** The time now. */
  public Instant now() {
    return new SystemClock().now();
  }
}
`;
const FILES = ["application/Greeter.java", "adapter/web/HelloHandler.java", "config/Application.java", "domain/Today.java", "adapter/clock/SystemClock.java"].map((f) => `${SRC}/${f}`);

function javaProject() {
  assert.ok(existsSync(join(TOOLS, "lib/google-java-format.jar")) && existsSync(join(TOOLS, "lib/checkstyle.jar")), "run `node scripts/bundle-tools.mjs` first: it fetches google-java-format and Checkstyle");
  const p = plan({ name: "orders", bundles: ["java-service@1.0.0"], scaffold: { name: "orders", base: PKG }, maxAttempts: 1,
    milestones: [{ id: "M1", goal: "GET /hello greets by name", gate: "mvn -o -q -B compile && java -cp target/classes factory/acceptance/M1HelloTest.java",
      steps: [{ id: "hello", goal: "Greeter and the /hello route", files: FILES }] }] });
  delete (p as any).tryout;   // the bundle says how the service is started
  const dir = makeProject(p, { "factory/acceptance/M1HelloTest.java": GATE, "factory/acceptance/e2e/M1HelloE2E.java": SPEC });
  mkdirSync(join(dir, "tools"), { recursive: true }); cpSync(join(BUILTIN, BASE, "lint.mjs"), join(dir, "tools/lint.mjs"));
  symlinkSync(TOOLS, join(dir, ".tools"), "dir");
  assert.deepEqual(installBundles(dir, p), []); assert.deepEqual(bundleFaults(dir, p), []);
  return dir;
}
const stage = (dir: string, id: string) => events(dir, "stage").filter((e) => e.stage === id).at(-1);
const GOOD = { [`${SRC}/application/Greeter.java`]: GREETER, [`${SRC}/config/Application.java`]: APPLICATION };

test("java-service: the scaffold, then a milestone that is green at the gate, the layer check and the end-to-end stage", { timeout: 280_000 }, async () => {
  const dir = javaProject();
  useFakeWorker([{ match: "^Step M1/hello:", write: { ...GOOD, [`${SRC}/adapter/web/HelloHandler.java`]: handler("greeter.hello(name)") }, text: "DONE" }], dir);
  const f = await loadHarness(); await approveAndRun(f, dir);
  const sc = events(dir, "scaffold")[0];
  assert.equal(sc.ok, true, f.notes.at(-1)?.text);
  assert.ok(sc.checks.some((c: any) => c.name === "end to end: the product starts" && c.ok) && sc.checks.some((c: any) => c.name === "architecture (java-service)"));
  assert.match(readFileSync(join(dir, "pom.xml"), "utf8"), /<mainClass>com\.acme\.orders\.config\.Application<\/mainClass>/);
  assert.equal(events(dir, "gate").at(-1).pass, true, f.notes.at(-1)?.text);
  assert.equal(stage(dir, "e2e")?.pass, true, JSON.stringify(events(dir, "stage")));
  assert.equal(events(dir, "done").length, 1, f.notes.at(-1)?.text);
});

test("java-service: the domain using an adapter turns the milestone red at the layer check", { timeout: 280_000 }, async () => {
  const dir = javaProject();
  useFakeWorker([{ match: "^Step M1/hello:", write: { [`${SRC}/application/Greeter.java`]: GREETER, [`${SRC}/domain/Today.java`]: BAD_DOMAIN, [`${SRC}/adapter/clock/SystemClock.java`]: CLOCK }, text: "DONE" }], dir);
  const f = await loadHarness(); await approveAndRun(f, dir);
  assert.equal(events(dir, "done").length, 0);
  assert.match(JSON.stringify(events(dir, "architecture").at(-1)), /the domain layer may not use the adapter layer/, f.notes.at(-1)?.text);
});

test("java-service: a handler that answers wrongly passes the gate and turns the milestone red at the end-to-end stage", { timeout: 280_000 }, async () => {
  const dir = javaProject();
  useFakeWorker([{ match: "^Step M1/hello:", write: { ...GOOD, [`${SRC}/adapter/web/HelloHandler.java`]: handler('"Hello, stranger!"') }, text: "DONE" }], dir);
  const f = await loadHarness(); await approveAndRun(f, dir);
  assert.equal(events(dir, "gate").at(-1).pass, true, f.notes.at(-1)?.text);
  assert.equal(stage(dir, "e2e")?.pass, false, JSON.stringify(events(dir, "stage")));
  assert.equal(events(dir, "done").length, 0);
});
