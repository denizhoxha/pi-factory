# Extra ask: stories with acceptance checks

Cut the PRD into stories, but a story is not free text: each story becomes a numbered requirement in the contract (continuing the numbering), and each one has its own acceptance test, so every story traces to a brief section, a ticket id, and an automated check.

Write the acceptance test so it fails before the build and passes only when the story is done. "Done" is the check command exiting zero — never the developer's or the model's verdict. A story without an acceptance test does not go into the plan.