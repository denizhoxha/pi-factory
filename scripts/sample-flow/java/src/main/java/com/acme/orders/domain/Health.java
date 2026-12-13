package com.acme.orders.domain;

/** Whether the service can do its work. The domain holds rules and data, and uses the JDK only. */
public record Health(String service, boolean ok) {

  /** The health of a service that runs. */
  public static Health of(String service) {
    return new Health(service, true);
  }
}
