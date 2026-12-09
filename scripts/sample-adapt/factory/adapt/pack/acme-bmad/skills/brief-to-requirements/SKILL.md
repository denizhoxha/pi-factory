---
name: brief-to-requirements
description: Turn an ACME intake brief into numbered contract requirements. Use when drafting the contract/PRD from an intake brief, or when checking that a requirement traces to a brief and a ticket id.
---

# Brief to numbered requirements

Read the intake brief (problem, who has it, how solved, `ACME-xxxx` ticket id). If the brief has no ticket id, stop and ask for it.

Produce a numbered requirement list for the contract:

1. One requirement per observable need in the brief — short, testable sentences.
2. Each requirement states, beside its number, the brief section it comes from and the `ACME-xxxx` ticket id it delivers.
3. Each requirement names the acceptance check (a test) that will prove it — a requirement without a test does not go on the list.
4. Keep the numbers stable: once the person approves the contract, the file is hashed and locked (R1) and no requirement can be edited afterwards.

Do not invent requirements the brief does not support, and do not write or touch tracker tickets — the pack only needs the id named.