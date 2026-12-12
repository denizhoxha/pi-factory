//go:build e2e

// The scaffold's smoke spec: the built service starts and answers. The harness starts it and gives its address as E2E_URL.
package e2e

import (
	"net/http"
	"os"
	"testing"
)

func TestServiceAnswers(t *testing.T) {
	res, err := http.Get(os.Getenv("E2E_URL"))
	if err != nil {
		t.Fatalf("the service does not answer: %v", err)
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("GET /health: status %d", res.StatusCode)
	}
}
