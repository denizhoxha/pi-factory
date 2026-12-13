package com.acme.shop.application;

import com.acme.shop.domain.Item;
import java.util.List;

/** Adds prices. */
public final class Total {
  /** What the application needs from storage. */
  public interface Store {
    List<Item> items();
  }

  private Total() {}

  public static int of(Store store) {
    return store.items().stream().mapToInt(Item::price).sum();
  }
}
