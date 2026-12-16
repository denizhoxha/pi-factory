# Examples

Packs that show how an existing way of working is brought to pi-factory. Nothing here is part of the factory: pi-factory does not ship these packs, and a project fetches one the way it fetches any company's pack, from a git source it names.

## `bmad/`: the BMad Method

`bmad@7.2.1` plans the [BMad Method](https://github.com/bmad-code-org/BMAD-METHOD) way: BMad's analyst, product manager, architect and product owner do the asking, a script imports their stories into the factory's contract and plan, and the tests, the test check, the approval, the gates and the review stay the factory's own. It is compatible with BMad Method 7.2.1 and is not an official BMad product.

Use it by naming its source once:

```
/factory flow add bmad git:github.com/denizhoxha/pi-factory#bmad-v7.2.1
/factory new --flow bmad@7.2.1 <idea>
```

| File | What it shows |
| --- | --- |
| `flow.json` | The overlay on `standard@1.0.0`: BMad's stages placed in front of the contract, the prompts and skills each stage gets, the added checks. |
| `stages/` | The prompts of BMad's stages, which have the model read the skill files. |
| `pack.json` | The pack's id and version, and every copied BMad skill with its source, commit and sha256. |
| `skills/` | BMad's own skills, copied unchanged. `scripts/vendor-bmad.mjs` fetches them. |
| `import.mjs` | The hand-over by code: BMad's stories become `factory/CONTRACT.md` and the milestones of `factory/plan.json`. |
| `self-test.mjs`, `pack-check.mjs`, `examples/shop/` | The pack's own test: every copied file against its pin, and a sample converted into its expected contract and plan. |

[Writing a flow](https://denizhoxha.github.io/pi-factory/writing-flows.html#bmad) walks through the steps for a process of your own.

A new version of the pack gets a new version in `pack.json` and `flow.json`, the same version in `flows/moved.json`, and a tag `bmad-v<version>` on the commit that holds it.
