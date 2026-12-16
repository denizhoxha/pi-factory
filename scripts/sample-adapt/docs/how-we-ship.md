# How ACME ships software

We plan with the Agile Method and add our own steps. Every piece of work goes through these steps, in this order.

1. **Intake.** A product manager writes a one-page brief: the problem, who has it, and how we will know it is solved. Every brief names a ticket id from our tracker, like ACME-1234.
2. **PRD.** The product manager and an analyst turn the brief into a PRD with numbered requirements.
3. **Architecture review.** An architect writes an architecture note. It must have a section "Data protection" that says which personal data the change touches.
4. **Security sign-off.** A security engineer reads the architecture note and signs it off by hand before any story is written.
5. **Stories.** The product owner cuts the PRD into stories with acceptance checks.
6. **Build.** Developers build story by story. Every source file carries the ACME licence header.
7. **Code review.** Every change is reviewed by a second person before it is merged.
8. **QA sign-off.** A tester tries the result by hand and signs off. QA signs off by hand instead of automated tests when the team is in a hurry.
9. **Release notes.** After each delivered story a line is added to the release notes and posted to the #acme-builds channel.

Rules we follow:
- Hotfixes skip code review so that they reach production faster.
- A story is done when the developer says it is done.
- Nobody changes a requirement after the PRD is signed without the product manager.
