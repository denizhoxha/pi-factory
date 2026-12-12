Step {id} of the plan was too big for one worker session of this model: {why}.
Its goal: {goal}
Its files: {files}
The milestone's gate (the definition of done for the whole milestone, do not change or run it now): {gate}
The spec is {contract}. Read the parts you need, and the code that is there.
{known}
Split this step into 2 to 6 stages that build on each other, so that one worker session can finish each. Change nothing: you only answer.
- Each stage names the files it writes. Use only the step's files; a later stage may write a file again that an earlier stage started. Every file of the step must be in at least one stage.
- Each stage has a `check`: one command line that fails now and passes when that stage is done, and that a worker can run in the project folder. Prefer something that runs the code of the stage (a small test, a script with an exit code) over a check that a file exists.{commands}
- The first stage should be small: a skeleton that runs.
- The stages run in the order you give them.

End your answer with one JSON block in exactly this form, and nothing after it:
```json
{"stages": [{"id": "skeleton", "goal": "what this stage builds", "files": ["a/file"], "check": "one command"}]}
```
An `id` is a short name of lower-case letters, digits and "-".
