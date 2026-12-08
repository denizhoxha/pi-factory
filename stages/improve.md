# Improve the factory from this session's data

The harness measured this session. Its numbers are below; they are evidence, not conclusions.

{signals}

Your job: decide what should move from you (the model) into deterministic code, so future sessions cost less time, tokens and context. Look at the conversation above for what each signal was really about.

For each signal, propose ONE of these, or say "leave it" with a reason:
- **Command**: a named project command for `plan.json` `commands` (name, the exact shell line, what it prints). Use this for anything you ran more than twice or wrote as an inline script.
- **Lint rule**: a project-specific check that runs after every edit, for a mistake that was made more than once. Give the rule's name, what it detects, and the message it prints.
- **Command rule**: a regex that denies a wasteful or wrong command, with the reason that tells the model what to do instead.
- **AGENTS.md line**: one general rule or fact the model kept re-discovering.
- **Plan change**: split a milestone, add steps or a `check`, mark an approach, change a budget.
- **Prompt change**: a concrete edit to one of the stage prompts.

Rules:
- Write the proposals to `factory/IMPROVEMENTS.md`: one numbered item per proposal with: the signal it answers, the kind, the exact content to add, the saving you expect (which numbers above should drop), and the risk.
- Put the three with the biggest expected saving first.
- Do NOT apply anything. The human reviews the file and decides. Do not write tools, rules or plan changes now.
- Prefer few strong proposals to many weak ones. If the session was already efficient, say so.
