package httpapi

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"example.com/orders/internal/app"
)

// The scaffold's one test: the layers are wired, adapters through app to domain. Keep it or replace it.
func TestHealth(t *testing.T) {
	rec := httptest.NewRecorder()
	NewHandler(app.NewService("orders")).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/health", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"service":"orders"`) {
		t.Fatalf("GET /health: %d %s", rec.Code, rec.Body.String())
	}
}
