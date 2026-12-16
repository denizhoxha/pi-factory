You are writing the flow pack `{id}` version {version} for pi-factory, from the mapping below. Write files only under `{dir}/`. Nothing else in the project may change, and you have no network.

The mapping (checked by code; the person will see it next to your pack):

{mapping}

The person's sources, if you need detail: 
{sources}

Write:
- `{dir}/pack.json`: `{ "id": "{id}", "version": "{version}", "title": "…", "description": "…", "extends": "<flow it builds on>", "selfTest": "node {pack}/self-test.mjs" }`. `extends` is `standard@1.0.0`, or a pack the mapping builds on: one the project already holds in `tools/flow/`, or one whose source it names in `"flowSources"`. If you copy files from the sources (skills, templates), list each under `"sources": [{ "repo": "<where it is from>", "tag": "<its version>", "path": "<where it is in the pack>" }]`.
- `{dir}/flow.json`: the same id, version and extends, and only what changes: `stages` (patches by id; new stages need `before`, `title`, `kind` ask|agent|command, and a `prompt` or `run`), stage `checks` as commands `{ "run": "…", "about": "…" }` that exit 0 when the stage is done, `skills` by path (`{pack}/skills/<name>`), `beforeAccept`, `hooks` (`beforeCommit`, `on`: approved, delivered, stage-blocked, done), `pipeline.add` (build stages for every milestone) and `signoffs`. `{pack}` is the pack's folder once installed.
- Every step of the mapping where a person decides is an entry of `signoffs`, with the id the mapping names: `{ "id": "security-review", "title": "Security review", "when": "milestone", "role": "security engineer", "fields": [{ "id": "reviewer", "label": "Reviewer", "required": true }] }`. `when` is `planning` (before the plan is approved), `milestone` (before each milestone's commit; `only` may name milestone ids) or `run` (once, before the run is done). The window asks the person and the harness records the answer in `factory/signoffs.json`. Do not build it yourself: no ask or agent stage, no beforeAccept hook, no command that checks for a file a person should have written. A hook that needs the answers reads `$FACTORY_SIGNOFFS`.
- Every Covered line of the mapping names what carries it. Give that stage, check (`about`), skill, hook (`about`), build stage or sign-off the id or title the line uses: the engine refuses a Covered line that names nothing in the flow.
- A command that refuses (a check, a beforeAccept hook, a beforeCommit hook, a command stage) prints, before it exits non-zero, exactly what is missing and how to provide it: the file and the lines it expects, or the command to run. The person sees only that output. "check failed" is not enough.
- `{dir}/stages/<file>.md` for every prompt the flow names that pi-factory does not have. In flow.json a prompt is the bare file name (`"prompt": "intake.md"`): the engine looks it up in the pack's `stages/` folder.
- `{dir}/self-test.mjs`: a Node script, no dependencies, run from the project root, that exits 0 only when the pack's own scripts and checks behave: run each check script on a small good input and a small bad input and compare the exit codes.

{keys}

Rules you cannot change, whatever the mapping says:
{rules}
Put nothing from the mapping's "Refused" section into the pack. Checks only add; nothing removes a check, a stage of standard, or a rule.
{faults}
Answer with one line: DONE, or BLOCKED and why.
