# Contract: Shoppers price a cart from the command line

Imported from the BMad Method stories in _bmad-output/initiative-tiny-shop/ by tools/flow/bmad/import.mjs. The requirements are generated: to change one, change its story and import again.

## Problem

Shop staff price a customer's cart by hand and make mistakes with discount codes. A small command line tool keeps the cart and prints the total, with codes applied the same way every time.

## Solution

- M1 Shoppers add items to the cart: A shopper adds an item with a price and a quantity and sees the new total.
- M2 Shoppers remove an item: A shopper removes an item by name and the total drops.
- M3 Shoppers pay less with a code: A shopper applies a percentage code and the total drops by that share.

## Requirements

- **R1** [M1 · E01-REQ-01] WHEN the shopper runs `shop add <name> <cents> <qty>`, the tool shall print the cart total in cents. Example: `shop add tea 250 2` → `total 500` (Automated test)
- **R2** [M1 · E01-REQ-02] IF the price is not a whole number of cents, THEN the tool shall print `bad price` and exit with code 2. Example: `shop add tea 2.5 1` → `bad price, exit 2` (Negative test)
- **R3** [M2 · E01-REQ-03] WHEN the shopper runs `shop remove <name>`, the tool shall drop that item and print the new total in cents. Example: `cart tea 500 + milk 120, shop remove tea` → `total 120` (Automated test)
- **R4** [M2 · E01-REQ-04] IF no item has that name, THEN the tool shall print `no such item` and leave the cart unchanged. Example: story check: Remove one of two items and the total is the other one's price.
- **R5** [M3 · E02-REQ-01] WHEN the shopper runs `shop code SAVE<n>`, the tool shall lower the total by n percent, rounded down to whole cents. Example: `cart total 1000, shop code SAVE10` → `total 900` (Automated test); `cart total 999, shop code SAVE10` → `total 900` (Automated test)
- **R6** [M3 · E02-REQ-02] IF the code does not match `SAVE` followed by 1 to 90, THEN the tool shall print `unknown code` and keep the total. Example: `shop code FREE` → `unknown code` (Negative test)

## Seams

- Architecture: _bmad-output/initiative-tiny-shop/arch-spine-tiny-shop.md

## Decisions

1. **INV-1 — Cents only:** The cart shall store every amount as a whole number of cents.
2. **INV-2 — Never below zero:** IF a code is worth more than the cart, THEN the cart shall show a total of 0.
3. Must not change: The cart file format is plain JSON that a person can read.
4. Shoppers pay less with a code waited on the spike "Which code formats the shop already prints", which the factory does not build: its answer is part of the BMad documents

## Out of scope

- Non-goal: Payment, taxes and shipping.
- Non-goal: A web or graphical interface.
- Non-goal: Codes that stack.
- Spike 2.2 "Which code formats the shop already prints": research, not built by the factory
