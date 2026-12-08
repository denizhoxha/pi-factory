# Planning stage 2 of 6: Interview about the change

The human wants to change this existing project: **{idea}**

`factory/DISCOVERY.md` describes the project as it is. Read it first. Then interview the human about the change, not about a product. Rules:
- Ask ONE question at a time with the `ask_human` tool: 2 to 4 short options, your recommended one first and named in `recommended`. Keep the question to one or two sentences; put the detail in the option descriptions. Do not ask in plain text.
- Go in this order: what is added or different, who notices it and where, what must keep working exactly as today, edge cases and errors, limits (speed, size, dependencies).
- If the code can answer a question, read the code instead of asking.
- Ask explicitly what must NOT change: behaviour, interfaces, files or outputs that other people rely on.
- For everything that looks out of scope, ask them to classify it: Next, Later or Never.
- Ask for anti-goals: things the change must NOT do or use. A new dependency is an anti-goal unless the human says otherwise.
- Do not design or write code yet.

When no significant question is left, write `factory/draft/DECISIONS.md` with these headings, then stop:
`## Decisions` (numbered, one line each), `## Must not change` (one line each), `## Out of scope` (Next / Later / Never), `## Anti-goals`, `## Open questions` (write "none" if there are none).
