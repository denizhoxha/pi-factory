// @slow End to end for the go-service bundle (#136): an empty folder, the bundle's scaffold, one milestone built by the
// fake worker, and the real pinned tools for lint, architecture, the gate and the end-to-end stage. One green run, and one
// red run per check: a forbidden import, and a handler that passes its package's tests but answers wrongly over HTTP.
// Needs go 1.24 or newer and `node scripts/bundle-tools.mjs` (golangci-lint).
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { approveAndRun, makeProject, plan } from "../harness/setup.ts";
import { REPO } from "../helpers.ts";
import { events, loadHarness, useFakeWorker } from "../harness/fake-pi.ts";
import { BASE, BUILTIN, bundleFaults, installBundles } from "../../src/project/bundles.ts";

const TOOLS = join(REPO, ".cache/bundle-tools/tools");
const MOD = "example.com/orders";
const GATE = `package m1_test

import (
	"testing"

	"${MOD}/internal/app"
)

func TestHello(t *testing.T) {
	if got := app.NewService("orders").Hello("Ada"); got != "Hello, Ada!" {
		t.Fatalf("FAIL internal/app/hello.go: got %q", got)
	}
}
`;
const SPEC = `//go:build e2e

package e2e

import (
	"io"
	"net/http"
	"net/url"
	"os"
	"testing"
)

func TestHelloOverHTTP(t *testing.T) {
	u, err := url.Parse(os.Getenv("E2E_URL"))
	if err != nil {
		t.Fatal(err)
	}
	u.Path, u.RawQuery = "/hello", "name=Ada"
	res, err := http.Get(u.String())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	body, _ := io.ReadAll(res.Body)
	if res.StatusCode != http.StatusOK || string(body) != "Hello, Ada!" {
		t.Fatalf("GET /hello?name=Ada: %d %q", res.StatusCode, body)
	}
}
`;
const HELLO = `package app

// Hello greets by name.
func (s *Service) Hello(name string) string {
	return "Hello, " + name + "!"
}
`;
const server = (answer: string) => `// Package httpapi is the HTTP adapter of orders: it turns requests into calls of the app layer.
package httpapi

import (
	"encoding/json"
	"io"
	"net/http"

	"${MOD}/internal/app"
)

// NewHandler routes the requests of the service.
func NewHandler(svc *app.Service) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if err := json.NewEncoder(w).Encode(svc.Health()); err != nil {
			http.Error(w, "cannot encode the answer", http.StatusInternalServerError)
		}
	})
	mux.HandleFunc("GET /hello", func(w http.ResponseWriter, r *http.Request) {
		if _, err := io.WriteString(w, ${answer}); err != nil {
			http.Error(w, "cannot write the answer", http.StatusInternalServerError)
		}
	})
	return mux
}
`;
const CLOCK = `// Package clock tells the time.
package clock

import "time"

// Now is the time now.
func Now() time.Time { return time.Now() }
`;
const BAD_DOMAIN = `package domain

import (
	"time"

	"${MOD}/internal/adapters/clock"
)

// Today reaches from the domain into an adapter.
func Today() time.Time { return clock.Now() }
`;

function goProject() {
  assert.ok(existsSync(join(TOOLS, "bin/golangci-lint")), "run `node scripts/bundle-tools.mjs` first: it builds golangci-lint (needs go 1.24 or newer)");
  const p = plan({ name: "orders", bundles: ["go-service@1.0.0"], scaffold: { name: "orders", module: MOD }, maxAttempts: 1,
    milestones: [{ id: "M1", goal: "GET /hello greets by name", gate: "go test -count=1 ./factory/acceptance/m1/",
      steps: [{ id: "hello", goal: "app.Hello and the /hello route", files: ["internal/app/hello.go", "internal/adapters/httpapi/server.go", "internal/domain/reach.go", "internal/adapters/clock/clock.go"] }] }] });
  delete (p as any).tryout;   // the bundle says how the service is started
  const dir = makeProject(p, { "factory/acceptance/m1/hello_test.go": GATE, "factory/acceptance/e2e/m1_hello_test.go": SPEC });
  mkdirSync(join(dir, "tools"), { recursive: true }); cpSync(join(BUILTIN, BASE, "lint.mjs"), join(dir, "tools/lint.mjs"));
  symlinkSync(TOOLS, join(dir, ".tools"), "dir");
  assert.deepEqual(installBundles(dir, p), []); assert.deepEqual(bundleFaults(dir, p), []);
  return dir;
}
const stage = (dir: string, id: string) => events(dir, "stage").filter((e) => e.stage === id).at(-1);

test("go-service: the scaffold, then a milestone that is green at the gate, the layer check and the end-to-end stage", { timeout: 280_000 }, async () => {
  const dir = goProject();
  useFakeWorker([{ match: "^Step M1/hello:", write: { "internal/app/hello.go": HELLO, "internal/adapters/httpapi/server.go": server('svc.Hello(r.URL.Query().Get("name"))') }, text: "DONE" }], dir);
  const f = await loadHarness(); await approveAndRun(f, dir);
  const sc = events(dir, "scaffold")[0];
  assert.equal(sc.ok, true, f.notes.at(-1)?.text);
  assert.ok(sc.checks.some((c: any) => c.name === "end to end: the product starts" && c.ok) && sc.checks.some((c: any) => c.name === "architecture (go-service)"));
  assert.match(readFileSync(join(dir, "go.mod"), "utf8"), /^module example\.com\/orders$/m);
  assert.equal(events(dir, "gate").at(-1).pass, true, f.notes.at(-1)?.text);
  assert.equal(stage(dir, "e2e")?.pass, true, JSON.stringify(events(dir, "stage")));
  assert.equal(events(dir, "done").length, 1, f.notes.at(-1)?.text);
});

test("go-service: the domain importing an adapter turns the milestone red at the layer check", { timeout: 280_000 }, async () => {
  const dir = goProject();
  useFakeWorker([{ match: "^Step M1/hello:", write: { "internal/app/hello.go": HELLO, "internal/domain/reach.go": BAD_DOMAIN, "internal/adapters/clock/clock.go": CLOCK }, text: "DONE" }], dir);
  const f = await loadHarness(); await approveAndRun(f, dir);
  assert.equal(events(dir, "done").length, 0);
  assert.match(JSON.stringify(events(dir, "architecture").at(-1)), /the domain layer may not use the adapters layer/, f.notes.at(-1)?.text);
});

test("go-service: a handler that answers wrongly passes the gate and turns the milestone red at the end-to-end stage", { timeout: 280_000 }, async () => {
  const dir = goProject();
  useFakeWorker([{ match: "^Step M1/hello:", write: { "internal/app/hello.go": HELLO, "internal/adapters/httpapi/server.go": server('"Hello, stranger!"') }, text: "DONE" }], dir);
  const f = await loadHarness(); await approveAndRun(f, dir);
  assert.equal(events(dir, "gate").at(-1).pass, true, f.notes.at(-1)?.text);
  assert.equal(stage(dir, "e2e")?.pass, false, JSON.stringify(events(dir, "stage")));
  assert.equal(events(dir, "done").length, 0);
});
