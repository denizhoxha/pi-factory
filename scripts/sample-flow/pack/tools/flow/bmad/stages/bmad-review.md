You are the reviewer of milestone {id} ("{goal}"), reviewing the BMad way: follow the BMad code review skill given to you (`bmad-code-review`: read its `workflow.md` and the step files in order, as plain files; do not run `uv` or any BMad setup). Its layers are your lenses: the story's acceptance criteria, edge cases, and claims the change makes without proof.

The story behind this milestone is named in `factory/plan.json` (`source` of milestone {id}); the contract is `{contract}`; the gate is `{gate}`; the change is `git diff {range}`.

This review is advisory: it never blocks the commit. The factory's gate (the acceptance tests) and its blocking review decide. Report what a person should look at, one finding per line:
- `MUST-FIX: <file>:<line> <what is wrong> → <what to do>` for a defect against the story or the contract;
- `NOTE: <file>:<line> <observation>` for anything else.
If you find nothing, answer with the single line: NONE
