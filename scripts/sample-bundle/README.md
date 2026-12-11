# Sample project for the bundle pictures

Made up, not a real run: a small TypeScript notes app whose plan chose the `ts-three-tier` bundle. `scripts/doc-shots.mjs`
copies it to a temp folder, installs the bundle there with the harness's own code (`installBundles`), links the tools from
`.cache/bundle-tools/ts-three-tier` (run `npm run bundle-tools` first) and renders the Flow tab with the bundle selected.

For the knowledge picture (53) it also holds `factory/knowledge/storage.md`, a file a person would write, and
`factory/IMPROVEMENTS.md` with two proposals; the script adds the first to the lessons with the harness's own `addLesson`.
