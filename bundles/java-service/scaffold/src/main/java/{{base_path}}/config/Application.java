package {{base}}.config;

import com.sun.net.httpserver.HttpServer;
import {{base}}.adapter.web.HealthHandler;
import {{base}}.application.HealthService;
import java.io.IOException;
import java.net.InetSocketAddress;

/** Starts {{name}}. Wiring lives here and nowhere else. The port comes from the variable PORT. */
public final class Application {
  private Application() {}

  public static void main(String[] args) throws IOException {
    int port = Integer.parseInt(System.getenv().getOrDefault("PORT", "8080"));
    HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", port), 0);
    server.createContext("/health", new HealthHandler(new HealthService("{{name}}")));
    server.start();
  }
}
