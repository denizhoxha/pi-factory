package com.acme.orders.adapter.clock;

import java.time.Instant;

/** Tells the time. */
public final class SystemClock {
  /** The time now. */
  public Instant now() {
    return Instant.now();
  }
}
