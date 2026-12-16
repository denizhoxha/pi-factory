---
id: 1   # tickets.toml entry id
type: story
title: "Shoppers add items to the cart"
parent: "epic-cart"
covers: ["E01-REQ-01", "E01-REQ-02"]
invariants: ["INV-1"]
context: ["{project-root}/_agile-output/initiative-tiny-shop/arch-spine-tiny-shop.md"]
after: []
refined: true
hitl: false
risk: low
---

# Shoppers add items to the cart

## Description

A shopper adds an item with a price and a quantity and sees the new total.

## Requirements

- **E01-REQ-01 — Add an item:** WHEN the shopper runs `shop add <name> <cents> <qty>`, the tool shall print the cart total in cents.
- **E01-REQ-02 — Refuse a bad price:** IF the price is not a whole number of cents, THEN the tool shall print `bad price` and exit with code 2.

## Invariants & Boundaries

- Binding invariants: `INV-1` (Cents only)
- Must not change: The cart file format is plain JSON that a person can read.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| [E01-REQ-01] | shop add tea 250 2 | total 500 | Automated test |
| [E01-REQ-02] | shop add tea 2.5 1 | bad price, exit 2 | Negative test |

Verify: Add tea at 250 twice and milk at 120 once; the total printed is 620.
