# QA sign-off by a tester (added human pass)

A human pause, recorded like every other pause (R8): a tester tries the result by hand and records the sign-off (name, date, result) before acceptance.

This is an addition on top of the gates, never a replacement: the acceptance tests are always written, run as exit-code gates, and must be green before this pass and before acceptance. A manual QA pass can never substitute for the tests — not when the team is in a hurry, and not on a hotfix. If a gate is red, this pass does not happen and the run stays blocked.