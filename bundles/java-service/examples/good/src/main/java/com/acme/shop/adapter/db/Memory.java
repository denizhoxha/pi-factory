package com.acme.shop.adapter.db;

import com.acme.shop.application.Total;
import com.acme.shop.domain.Item;
import java.util.List;

/** Keeps items in memory. */
public final class Memory implements Total.Store {
  @Override
  public List<Item> items() {
    return List.of(new Item(2));
  }
}
