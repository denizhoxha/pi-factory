// Command server starts orders. Wiring lives here and nowhere else.
package main

import (
	"flag"
	"log/slog"
	"net/http"
	"os"
	"time"

	"example.com/orders/internal/adapters/httpapi"
	"example.com/orders/internal/app"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:8080", "the address to listen on")
	flag.Parse()
	srv := &http.Server{Addr: *addr, Handler: httpapi.NewHandler(app.NewService("orders")), ReadHeaderTimeout: 5 * time.Second}
	slog.Info("listening", "addr", *addr)
	if err := srv.ListenAndServe(); err != nil {
		slog.Error("the server stopped", "err", err)
		os.Exit(1)
	}
}
