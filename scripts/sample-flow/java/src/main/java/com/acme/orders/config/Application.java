package com.acme.orders.config;

import com.acme.orders.adapter.web.HealthHandler;
import com.acme.orders.application.HealthService;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;

/** Starts orders. Wiring lives here and nowhere else. The port comes from the variable PORT. */
public final class Application {
  private Application() {}

  public static void main(String[] args) throws IOException {
    int port = Integer.parseInt(System.getenv().getOrDefault("PORT", "8080"));
    HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", port), 0);
    server.createContext("/health", new HealthHandler(new HealthService("orders")));
    server.start();
  }
}
