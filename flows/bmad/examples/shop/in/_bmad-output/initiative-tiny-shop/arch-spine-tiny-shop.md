---
type: architecture
title: "Tiny shop architecture"
---

# Tiny shop architecture

## Decisions

- **AD-1 — One module:** `src/cart.mjs` holds the cart and its rules as pure functions; `bin/shop.mjs` is the command line around it.
- **AD-2 — State file:** the cart lives in `cart.json` in the working folder, written whole after every command.
- **AD-3 — No dependencies:** Node 22 and its standard library only.
