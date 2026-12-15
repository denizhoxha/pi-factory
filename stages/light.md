# Light plan

The human wants a small change: **{idea}**

Write the minimum that makes a proper build possible. No interview. Use `ask_human` only when you cannot write the test without a decision that is the human's.
Read the existing code first, so the file list and the test are right.

1. The contract, `factory/CONTRACT.md`. {existing}
   - Task: what changes, as one behaviour, in 1 to 3 lines.
   - Not doing: what stays out, so the build does not grow.
   - Requirements: {numbering} each with one concrete example (input and expected result).
2. One acceptance test, `factory/acceptance/<short-name>.test.mjs`: plain Node, no dependencies, one `PASS <Rn> …` or `FAIL <Rn> …: why` line per requirement, exit code 1 when any fails. It tests the behaviour through the product's real interface. It must fail now because the behaviour is missing, and it must be able to pass on this machine: no test may need something that is not installed.
3. The plan, `factory/plan.json`. It exists already with the harness defaults. Set "name". Add exactly one milestone "M1" with "goal", "gate" and "steps":
   - gate: runs the new test{regress}.
   - steps: 1 or 2, each with "id", "goal" and "files". All steps together list at most {limits.files} files. These are the only files the build may write.
   - Keep "budget", "cap", "lint", "rules", "commands", "approved" and "locked" as they are.

If the change needs more than {limits.files} files or a new dependency, do not squeeze it in: stop and say that it needs the full plan.
When the three files are written, stop and say in 3 lines what the build will do.
