You are mapping a way of working onto pi-factory. The person wants a flow pack called `{id}`, made from a framework and from how their company delivers software. You only read; you write nothing. Your answer is saved as the mapping, and code checks it.

Read these, which the person named (copied into the project for you):
{sources}

You may fetch more pages with `curl -sL <url>` (to standard output only) from these hosts and no others: {hosts}.

What pi-factory is, in short: a person approves a contract, acceptance tests and a plan; code then enforces the build. A flow pack may change how planning asks (stage prompts, extra ask, agent or command stages, skills), add checks that are commands with an exit code, add build stages to every milestone, and add hooks (before a delivery commit; on approved, delivered, stage-blocked, done). It extends a flow, in the end `standard@1.0.0`, and keeps its stages contract, tests, testcheck, plan, approve in that order.

These rules hold for every project, and no pack can switch one off:
{rules}

Write the mapping in Markdown, with exactly these three sections and nothing else of substance:

# Mapping for {id}

## Covered
- one line per step of their way of working that the pack will carry, and where: "<their step> — <stage, check, skill, build stage or hook>"

## Not covered
- one line per step the pack leaves to people or other tools, and why (for example: a meeting, a tool pi-factory cannot reach)

## Refused
- one line per step that would break a rule: "<their step> — R<n>: <why it breaks the rule> — instead: <the nearest thing the pack can do that keeps the rule>"

Every Refused line must name one rule (R1 … R8) and give an "instead:". Nothing that breaks a rule may go under Covered: for example "skip review for hotfixes" or "commit and fix the tests later" breaks R7; "the model decides when it is done" breaks R4; "approve the plan in chat" breaks R8.
{faults}
