# Planning stage 1 of 5: Interview

The human wants to build: **{idea}**

Interview them until the idea is sharp enough to write a contract. Rules:
- Ask ONE question at a time with the `ask_human` tool: 2 to 4 short options, your recommended one first and named in `recommended`. Keep the question to one or two sentences; put the detail in the option descriptions. Do not ask in plain text.
- Go in this order: core behavior, scope, interfaces (files, functions, UI), edge cases and errors, limits (speed, size, dependencies).
- If something in the codebase can answer a question, read the code instead of asking.
- For everything that looks out of scope, ask them to classify it: Next, Later or Never.
- Ask for anti-goals: things the result must NOT do or use.
- Do not design or write code yet.

When no significant question is left, write `factory/draft/DECISIONS.md` with these headings, then stop:
`## Decisions` (numbered, one line each), `## Out of scope` (Next / Later / Never), `## Anti-goals`, `## Open questions` (write "none" if there are none).
