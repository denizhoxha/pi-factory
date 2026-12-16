# Mapping for acme-agile

## Covered
- Intake brief (problem, who has it, how solved, tracker ticket id) — stage prompt on the contract stage: an extra ask that requires the one-page brief and the ACME-xxxx ticket id before the contract is drafted, plus a skill that turns a brief into numbered contract requirements
- PRD with numbered requirements — contract stage (numbered requirements are already required by R2; the stage prompt asks that each trace to a brief and a ticket id)
- "Nobody changes a requirement after the PRD is signed" — R1: approved files are hashed and locked, so the product manager's protection is enforced automatically; no extra work
- Architecture note with a "Data protection" section — plan stage: an extra ask that the plan includes an architecture note and a named "Data protection" section listing personal data touched
- Security sign-off by the security engineer before stories are written — human approval pause recorded before approve (R8 records every pause; the approve stage cannot pass until the sign-off is recorded)
- Stories with acceptance checks — plan stage: each story becomes a numbered requirement with its own acceptance test (R2)
- ACME licence header on every source file — build stage added to every milestone, with a check command that exits non-zero if a touched source file lacks the header
- Code review by a second person before merge — the second reviewer is the accepting person in the approve/accept flow; a hook before the delivery commit can require the review record
- QA sign-off by a tester when things go normally — human acceptance at the end (R8), recorded like every other pause
- Release notes line after each delivered story — hook on delivered: append the line to the release notes file

## Not covered
- Posting to the #acme-builds channel — a chat tool pi-factory cannot reach (no allowed hosts, and R5 keeps sessions offline); the delivered hook writes the release-notes line, a person or CI posts it
- The tracker itself (creating/updating ACME tickets) — an external tool; the pack only requires the ticket id to be named in the brief and contract

## Refused
- QA sign-off by hand instead of automated tests when the team is in a hurry — R3: tests must exist, fail before the build and be tested, and skipping them because of hurry removes the failing-first test check — instead: acceptance tests are always written and run as exit-code gates; manual QA can be an added human pass on top, never a replacement
- Hotfixes skip code review — R8: a person must approve before the build and accept at the end, with no bypass, and every skip must be recorded — instead: hotfixes still pass the approve and accept stages (a shorter, recorded approval); if a deadline forces a skip, the waiver is recorded and the gate failure still blocks the commit under R7
- A story is done when the developer says it is done — R4: done must be a command's exit code, never a person's or model's verdict — instead: "done" is the check command (tests, licence-header check) exiting zero, plus the recorded human acceptance
