package com.acme.shop.config;

import com.acme.shop.adapter.db.Memory;
import com.acme.shop.application.Total;

/** Wires the shop. */
public final class Main {
  private Main() {}

  public static void main(String[] args) {
    Total.of(new Memory());
  }
}
