package httpapi

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"{{module}}/internal/app"
)

// The scaffold's one test: the layers are wired, adapters through app to domain. Keep it or replace it.
func TestHealth(t *testing.T) {
	rec := httptest.NewRecorder()
	NewHandler(app.NewService("{{name}}")).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/health", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"service":"{{name}}"`) {
		t.Fatalf("GET /health: %d %s", rec.Code, rec.Body.String())
	}
}
