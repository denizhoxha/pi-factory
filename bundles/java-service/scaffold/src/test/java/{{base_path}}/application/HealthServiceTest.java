package {{base}}.application;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

/** The scaffold's one test: the application layer reaches the domain. Keep it or replace it. */
class HealthServiceTest {
  @Test
  void aRunningServiceIsHealthy() {
    var health = new HealthService("{{name}}").health();
    assertEquals("{{name}}", health.service());
    assertTrue(health.ok());
  }
}
