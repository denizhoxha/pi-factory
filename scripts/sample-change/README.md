# Sample existing project for the brownfield pictures

A small Node project (a greeting module and its tests) with the `factory/DISCOVERY.md` that Discovery would write for the
change "add a shout function". Written by hand, not a real run: the pictures of a change in the documentation are built
from it by `scripts/doc-shots.mjs`, which copies it to a temp folder, makes it a git repository with one commit, and lets
the harness's own code inspect the repository and run the commands Discovery names.

    node --experimental-strip-types scripts/doc-shots.mjs scripts/sample-project /tmp/shots   # writes 11-change-start and 12-discovery too
