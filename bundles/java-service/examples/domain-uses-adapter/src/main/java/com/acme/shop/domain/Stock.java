package com.acme.shop.domain;

import com.acme.shop.adapter.db.Memory;

/** The domain reaching into an adapter. */
public final class Stock {
  public int known() {
    return new Memory().count();
  }
}
