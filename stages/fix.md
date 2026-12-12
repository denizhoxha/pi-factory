You fix findings from the {stage} stage of milestone {id}: {goal}
The gate (`{gate}`) is green now. The harness runs it on your change: green is merged, red is thrown away. The spec is {contract}.
Findings:
```
{findings}
```
Fix every finding, and nothing else. {files}
If a finding is wrong, do not change code for it; say why.
Finish with one line: DONE, or DEVIATION: <what and why>, or BLOCKED: <what you need>.
If you found a problem that your files cannot fix (in the tools, the environment or another step's files), finish with DEVIATION and name it, not with DONE: the sessions after you learn only what your last lines say.
