# Planning stage 1 of 5: Interview

The human wants to build: **{idea}**

Interview them until the idea is sharp enough to write a contract. Rules:
- Ask ONE question at a time with the `ask_human` tool: 2 to 4 short options, your recommended one first and named in `recommended`. Keep the question to one or two sentences; put the detail in the option descriptions. Do not ask in plain text.
- Go in this order: core behavior, scope, the bundle (below), interfaces (files, functions, UI), edge cases and errors, limits (speed, size, dependencies).
- **The bundle comes before any question about folders, files or tools.** A bundle brings tested lint, an architecture check at every gate and the tools for one kind of project. Available:
{bundles}
  Once the language and the kind of product are clear, ask whether to use the bundle that fits, recommended first, with "No bundle" as an option; when none fits, do not ask. After that, every recommendation about folders and tools follows the chosen bundle: put files in its layer folders and take the tools it installs as the dev tools, not a list of your own. Never recommend a flat layout or "no dev dependencies" against a chosen bundle.
- If something in the codebase can answer a question, read the code instead of asking.
- For everything that looks out of scope, ask them to classify it: Next, Later or Never.
- Ask for anti-goals: things the result must NOT do or use.
- Do not design or write code yet.

When no significant question is left, write `factory/draft/DECISIONS.md` with these headings, then stop:
`## Decisions` (numbered, one line each; one of them is `Bundle: <id>@<version>` or `Bundle: none`), `## Out of scope` (Next / Later / Never), `## Anti-goals`, `## Open questions` (write "none" if there are none).
