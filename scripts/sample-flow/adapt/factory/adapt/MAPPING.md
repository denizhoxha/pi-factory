# Mapping for acme-agile

## Covered
- Analyst and PM clarify the idea; architect; product owner cuts stories — the agile@7.2.1 pack's stages
- Every story has an owner — Contract stage, check node {pack}/check.mjs
- Lint before every commit — beforeCommit hook

## Not covered
- The weekly release meeting — a meeting of people, outside pi-factory

## Refused
- Hotfixes skip code review — R7: a hotfix would be committed while its blocking review is not green — instead: a hotfix runs the same review; a person can waive a stage, and the waiver is recorded
