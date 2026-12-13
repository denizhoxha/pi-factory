package com.acme.orders.application;

import com.acme.orders.domain.Health;

/**
 * The use cases of orders. What a use case needs from outside is an interface defined in this
 * package.
 */
public final class HealthService {
  private final String name;

  public HealthService(String name) {
    this.name = name;
  }

  /** Reports the health of the service. */
  public Health health() {
    return Health.of(name);
  }
}
