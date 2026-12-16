---
type: initiative
title: "Shoppers price a cart from the command line"
covers: []
okrs: []
invariants: ["INV-1"]
refined: true
risk: low
---

# Shoppers price a cart from the command line

## Description

Shop staff price a customer's cart by hand and make mistakes with discount codes. A small command line tool keeps the cart and prints the total, with codes applied the same way every time.

## Outcome

Staff get the right total for a cart, codes included, in one command.

## Invariants

- **INV-1 — Cents only:** The cart shall store every amount as a whole number of cents.

## Boundaries

- Non-goal: Payment, taxes and shipping.
- Non-goal: A web or graphical interface.

## References

- brief — _agile-output/brief-tiny-shop.md
