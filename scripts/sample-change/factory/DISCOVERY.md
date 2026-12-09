# Discovery: greet

## Stack
- Node.js, plain ES modules (`"type": "module"`), no dependencies and no lock file.

## Commands
- install: none
- build: none
- test: `npm test`
- lint: `npm run lint`

## Test suite
- `test/*.test.mjs`, plain `node:assert` scripts; `npm test` runs them one by one and stops at the first failure.
- 2 files, 3 assertions, well under a second. One file runs with `node test/<file>`.

## Layout
- `src/`: one module per function (`greet.mjs`, `format.mjs`).
- `test/`: one test file per module, same name.

## Conventions
- Named exports, one exported function per module, a one-line doc comment above it.
- No classes, no default exports, template strings for text.

## Change areas
- `src/shout.mjs` (new): the shout function.
- `src/greet.mjs`: only if shout reuses the greeting; it must keep its behaviour.
