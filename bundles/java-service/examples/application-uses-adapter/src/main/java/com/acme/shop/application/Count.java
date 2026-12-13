package com.acme.shop.application;

/** Asks the database adapter directly, by its full name, instead of an interface the adapter implements. */
public final class Count {
  public int now() {
    return new com.acme.shop.adapter.db.Memory().count();
  }
}
