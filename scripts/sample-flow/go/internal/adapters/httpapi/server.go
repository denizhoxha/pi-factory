// Package httpapi is the HTTP adapter of orders: it turns requests into calls of the app layer.
package httpapi

import (
	"encoding/json"
	"net/http"

	"example.com/orders/internal/app"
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
	return mux
}
