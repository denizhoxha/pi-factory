package com.acme.orders.adapter.web;

import com.acme.orders.application.HealthService;
import com.acme.orders.domain.Health;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/** The HTTP adapter for GET /health: it turns a request into a call of the application layer. */
public final class HealthHandler implements HttpHandler {
  private final HealthService service;

  public HealthHandler(HealthService service) {
    this.service = service;
  }

  @Override
  public void handle(HttpExchange exchange) throws IOException {
    Health health = service.health();
    byte[] body =
        ("{\"service\":\"" + health.service() + "\",\"ok\":" + health.ok() + "}")
            .getBytes(StandardCharsets.UTF_8);
    exchange.getResponseHeaders().set("Content-Type", "application/json");
    exchange.sendResponseHeaders(200, body.length);
    try (OutputStream out = exchange.getResponseBody()) {
      out.write(body);
    }
  }
}
