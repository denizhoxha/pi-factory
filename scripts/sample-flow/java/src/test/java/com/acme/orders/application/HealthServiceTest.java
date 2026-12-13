package com.acme.orders.application;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

/** The scaffold's one test: the application layer reaches the domain. Keep it or replace it. */
class HealthServiceTest {
  @Test
  void aRunningServiceIsHealthy() {
    var health = new HealthService("orders").health();
    assertEquals("orders", health.service());
    assertTrue(health.ok());
  }
}
