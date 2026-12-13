import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;

/**
 * The scaffold's smoke spec: the packaged service starts and answers. The harness starts it and
 * gives its address as E2E_URL. Run as a single file: java M0SmokeE2E.java
 */
public final class M0SmokeE2E {
  private M0SmokeE2E() {}

  public static void main(String[] args) throws Exception {
    HttpRequest request = HttpRequest.newBuilder(URI.create(System.getenv("E2E_URL"))).build();
    HttpResponse<String> response =
        HttpClient.newHttpClient().send(request, HttpResponse.BodyHandlers.ofString());
    if (response.statusCode() != 200 || !response.body().contains("\"ok\":true")) {
      System.err.println("GET /health: " + response.statusCode() + " " + response.body());
      System.exit(1);
    }
  }
}
