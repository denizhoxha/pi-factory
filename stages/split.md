Step {id} of the plan was too big for one worker session of this model: {why}.
Its goal: {goal}
Its files: {files}
The milestone's gate (the definition of done for the whole milestone, do not change or run it now): {gate}
The spec is {contract}. Read the parts you need, and the code that is there.
{known}
Split this step into 2 to 6 stages that build on each other, so that one worker session can finish each. Change nothing: you only answer.
- Each stage has a `goal`: one to three sentences, at most {goalMax} characters, that say what this stage builds. The harness refuses a longer one.
- Each stage names the files it writes. Use only the step's files; a later stage may write a file again that an earlier stage started. Every file of the step must be in at least one stage.
- Each stage has a `check`: one command line of at most {checkMax} characters that fails now and passes when that stage is done, and that a worker can run in the project folder. Prefer something that runs the code of the stage (a small test, a script with an exit code) over a check that a file exists.{commands}
- A stage may carry a test file of its own, when no existing command can say that the stage is done (the milestone's gate is all or nothing): add `"test": {"file": "<stage>.test.mjs", "code": "<the whole file>"}` to the stage. The harness writes it to `factory/splits/{key}/<file>`, where no worker can change it, and the stage's `check` must run exactly that path, for example `node factory/splits/{key}/<file>`. Keep it short: it tests only what this stage builds, exits with 0 when that is there and with another code when it is not. Write it in the language and with the test runner the project's own tests use.
- The first stage should be small: a skeleton that runs.
- The stages run in the order you give them.

End your answer with one JSON block in exactly this form, and nothing after it:
```json
{"stages": [{"id": "skeleton", "goal": "what this stage builds, in at most {goalMax} characters", "files": ["a/file"], "check": "one command"}, {"id": "next", "goal": "…", "files": ["a/file"], "check": "node factory/splits/{key}/next.test.mjs", "test": {"file": "next.test.mjs", "code": "…"}}]}
```
An `id` is a short name of lower-case letters, digits and "-".
