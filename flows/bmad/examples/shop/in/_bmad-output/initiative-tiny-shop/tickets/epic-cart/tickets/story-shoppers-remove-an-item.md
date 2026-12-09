---
id: 2
type: story
title: "Shoppers remove an item"
parent: "epic-cart"
covers: ["E01-REQ-03"]
after: [1]
refined: true
hitl: false
risk: low
---

# Shoppers remove an item

## Description

A shopper removes an item by name and the total drops.

## Requirements

- **E01-REQ-03 — Remove an item:** WHEN the shopper runs `shop remove <name>`, the tool shall drop that item and print the new total in cents.
- **E01-REQ-04 — Unknown item:** IF no item has that name, THEN the tool shall print `no such item` and leave the cart unchanged.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| [E01-REQ-03] | cart tea 500 + milk 120, shop remove tea | total 120 | Automated test |

Verify: Remove one of two items and the total is the other one's price.
