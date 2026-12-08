Before any code for milestone {id} ({goal}): write `approach/{id}.md`, then stop. The human approves it before you build.
Write it for a reader who has two minutes. Use exactly these headings, each followed by 2 to 5 short bullets (one line each, no paragraphs, at most 40 lines in all):

## Method
The algorithm or design, by name if it has one, and the steps it takes.
## Contract
Quote the contract decision or requirement this follows. If your method differs from what the contract decides in any way, the first bullet must start with `DEPARTS:` and say what differs and why. Do not keep the contract's name for a method that is not that method.
## Data
Main structures, and the size of every table or cache.
## Cost
Expected run time and memory. Start each bullet with `Measured:` only if you ran code for it now (say what you ran); otherwise start it with `Estimated:`.
## Risks
What could make this fail the gate.
## Fallback
The simplest other way, if this one does not work.

Do not write implementation code now.
