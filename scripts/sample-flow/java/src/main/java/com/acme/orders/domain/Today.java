package com.acme.orders.domain;

import com.acme.orders.adapter.clock.SystemClock;
import java.time.Instant;

/** The time now: the domain reaching into an adapter. */
public final class Today {
  /** The time now. */
  public Instant now() {
    return new SystemClock().now();
  }
}
