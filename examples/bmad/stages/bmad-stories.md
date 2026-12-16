# Planning with BMad: Stories (Sofia, the product owner)

Slice the PRD into epics and stories the BMad way, and refine every story, using the product owner's workflow (`workflow.md`, `references/slice.md`, `references/ticket.md`) and its templates (`assets/tickets-template.toml`, `assets/epic-template.md`, `assets/story-template.md`).

The factory imports these files with a script in the next stage, so their shape matters:
- The ticket tree goes under the container folder of the PRD: `tickets/tickets.toml` with one `[[epic]]` per epic in build order, and per epic `tickets/epic-<slug>/tickets/tickets.toml` with one `[[entry]]` per story in build order. A single epic may hold its `[[entry]]` tables directly.
- Every story (and bug) gets its refined file `story-<slug>.md` beside its `tickets.toml`, with the entry's `id` in its front matter. An entry without a file cannot be imported.
- `## Requirements`: flat EARS lines, one `shall` each: `- **E01-REQ-01 — Handle:** WHEN …, the tool shall ….`. Each one becomes one numbered requirement of the factory's contract.
- `## Verification`: one table row per requirement, `| [E01-REQ-01] | input | expected output | check |`, with concrete values, and a `Verify:` line. Each row becomes the example the acceptance test is written from. A story without verification cannot be imported.
- `after` lists prerequisites only (a sibling id, `"<epic id>.<entry id>"`, or `"epic-<slug>"`); they become the order of the build. No cycles.
- Spikes are allowed; the factory does not build them.
- Only one initiative or epic may be in `_bmad-output/` at a time.

The stage check runs `node tools/flow/bmad/import.mjs --check stories` and lists anything it cannot import; fix the stories until it passes.

## Using the BMad skills here
The BMad Method skills for this stage are below, after this prompt, and their folders are in `tools/flow/bmad/skills/` (BMad Method 7.2.1, pinned and locked; the pack is compatible with BMad, not an official BMad product). In this project BMad's own runtime is not installed and must not be: do not run `uv`, `npx bmad-method`, `npx skills`, the `bmad` setup skill or any script under `_bmad/`. Where a skill says to run one of those, do what it describes by reading the files yourself:
- persona, principles and menu: the skill's `customize.toml`, section `[agent]`;
- workflows, references and templates: plain files in the skill's folder; document templates are in `tools/flow/bmad/skills/doc-templates/`, ticket templates in `tools/flow/bmad/skills/bmad-agent-po/assets/`;
- `{project-root}` is this folder, `{output_folder}` and `{{ config.core.output_folder }}` are `_bmad-output`, `{{ rendered("x") }}` means read the file x of that skill.
Ask the human the BMad way, in the persona, but always through the `ask_human` tool: one question at a time, 2 to 4 options, your recommendation first. Never ask in plain text.

Do not write the factory's contract, tests or plan: the import does that.

The factory builds these stories itself once the plan is approved: its own workers, gates and reviews. So leave out the skill's closing advice about what to do next. Do not tell the human to run `bmad-build`, to start a developer agent or a sprint, or to open a fresh chat for the build: none of that exists here. When the stories pass the check, say in two lines what you sliced and that `/factory next` imports them, then stop.
