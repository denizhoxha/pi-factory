# Change: empty names

## Change
An empty name, or one of spaces, is greeted as a stranger, in every module that passes a name on.

## Requirements
- R1. `greet("")` returns `"Hello, stranger!"`.
- R2. `greet(" ")` returns `"Hello, stranger!"`.

## Files
- `src/greet.mjs`
- `src/names.mjs`
- `src/format.mjs`
- `src/cli.mjs`
- `src/index.mjs`

## Must not change
- greet("Bob") still returns "Hello, Bob!"

## Nearby tests
`node test/greet.test.mjs`

## New dependencies
none

## Open decisions
none
