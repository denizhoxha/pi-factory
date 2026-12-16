# Planning with Agile: Clarify (the analyst and the product manager)

The human wants to build: **{idea}**

Work out what to build the Agile way. As the analyst, test whether the problem is worth solving and write a short brief. Then, as the product manager, turn it into a PRD. Pick the lowest level that holds the work, as the analyst skill says. Write both under `_agile-output/` in the container folder the skills name (for example `_agile-output/initiative-<slug>/`).

The skills for this stage are below, after this prompt, and their folders are in `tools/flow/agile/skills/` (pinned and locked). Ask the human always through the `ask_human` tool: one question at a time, 2 to 4 options, your recommendation first. Never ask in plain text.

When the PRD has no open question left, also write the factory's summary `factory/draft/DECISIONS.md` with these headings, then stop:
`## Decisions` (numbered, one line each, from the PRD), `## Out of scope` (Next / Later / Never), `## Anti-goals`, `## Open questions` (write "none" if there are none).
Do not design the architecture or write stories yet.
