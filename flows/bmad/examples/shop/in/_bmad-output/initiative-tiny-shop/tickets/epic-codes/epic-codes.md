---
type: epic
title: "Shoppers pay less with codes"
parent: "initiative-tiny-shop"
refined: true
risk: medium
---

# Shoppers pay less with codes

## Description

A valid code lowers the total.

## Invariants

- **INV-2 — Never below zero:** IF a code is worth more than the cart, THEN the cart shall show a total of 0.

## Boundaries

- Non-goal: Codes that stack.
