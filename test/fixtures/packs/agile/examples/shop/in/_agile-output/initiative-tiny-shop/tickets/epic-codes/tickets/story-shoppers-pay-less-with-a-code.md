---
id: 1
type: story
title: "Shoppers pay less with a code"
parent: "epic-codes"
covers: ["E02-REQ-01", "E02-REQ-02"]
invariants: ["INV-1", "INV-2"]
after: [2]
refined: true
risk: medium
---

# Shoppers pay less with a code

## Description

A shopper applies a percentage code and the total drops by that share.

## Requirements

- **E02-REQ-01 — Apply a code:** WHEN the shopper runs `shop code SAVE<n>`, the tool shall lower the total by n percent, rounded down to whole cents.
- **E02-REQ-02 (OKR-1) — Refuse an unknown code:** IF the code does not match `SAVE` followed by 1 to 90, THEN the tool shall print `unknown code` and keep the total.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| [E02-REQ-01] | cart total 1000, shop code SAVE10 | total 900 | Automated test |
| [E02-REQ-01] | cart total 999, shop code SAVE10 | total 900 | Automated test |
| [E02-REQ-02] | shop code FREE | unknown code | Negative test |
